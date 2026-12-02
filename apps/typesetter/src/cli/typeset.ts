/**
 * The `typeset` command (Typeset_Command, Req 11): turns a Program_File and a
 * dialect id into `<out>/<name>.html`, `<out>/<name>.pdf` and, with
 * `--truth`, a Truth_File.
 *
 * The command is a thin I/O shell over `@revenant/typesetter`. All I/O goes
 * through the injected {@link CliIo}, so tests can replace it. It reads no
 * standard input, asks no questions and makes no network calls (Req 11.11).
 *
 * @packageDocumentation
 */
import { createHash } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { findDialect, DIALECTS } from '@revenant/dialects'
import {
  TypesetInputError,
  TypesetOptionsError,
  buildTruth,
  layout,
  parseProgram,
  renderHtml,
  renderPdf,
  renderTruth,
} from '@revenant/typesetter'
import type { PageLayout } from '@revenant/typesetter'

/**
 * The input/output surface of a CLI command (CLI_IO). The dispatcher
 * builds the real one from `node:fs` and `node:process`; tests pass a fake.
 */
export interface CliIo {
  /** The arguments after the command name. */
  readonly argv: readonly string[]
  /** Reads a whole file as bytes; throws on failure. */
  readFile(path: string): Uint8Array
  /** Creates a directory and its missing parents; throws on failure. */
  mkdirp(path: string): void
  /** Writes a whole file, replacing it; throws on failure. */
  writeFile(path: string, data: Uint8Array | string): void
  /** Writes one line (no terminator included) to standard output. */
  out(line: string): void
  /** Writes one line (no terminator included) to standard error. */
  err(line: string): void
}

/**
 * The exit codes `runTypeset` returns (Req 11): 0 success, 1 invalid
 * program, 2 usage error, 3 I/O error. Any other failure is thrown, and the
 * dispatcher maps it to 4.
 */
export type TypesetExitCode = 0 | 1 | 2 | 3

/** The usage text printed for `--help` and after a usage error (Req 11.3). */
export const TYPESET_USAGE = [
  'Usage: revenant typeset <file.bas> --dialect <id> --out <dir> [options]',
  '',
  'Typesets a BASIC program as a printable listing with a checksum code',
  'beside each line, and writes <out>/<name>.html and <out>/<name>.pdf.',
  '',
  'Options:',
  '  --dialect <id>   checksum dialect (required); one of:',
  ...DIALECTS.map(d => `                     ${d.id}`),
  '  --out <dir>      output directory (required); created if missing',
  '  --name <base>    output base name (default: the input name without .bas)',
  '  --title <text>   page header title (default: the --name default, uppercased)',
  '  --truth <file>   also write the truth JSON to <file>',
  '  --help           print this help and exit',
  '',
  'Exit codes:',
  '  0  success',
  '  1  the input is not a valid program',
  '  2  usage error (bad arguments, unknown dialect, bad name or title)',
  '  3  the input could not be read or an output could not be written',
  '  4  internal error',
].join('\n')

/** The options that take a value, by flag. */
const VALUE_OPTIONS = [
  '--dialect',
  '--out',
  '--name',
  '--title',
  '--truth',
] as const
type ValueOption = (typeof VALUE_OPTIONS)[number]

/** Parsed arguments of one run. */
interface TypesetArgs {
  readonly input: string
  readonly dialect: string
  readonly out: string
  readonly name?: string
  readonly title?: string
  readonly truth?: string
}

/** A rejected command line; carries the message printed to stderr. */
class UsageError extends Error {}

/** An input that is not a Valid_Program; carries the `<path>:<line>: …` line. */
class InvalidProgram extends Error {}

/** A failed read or write; carries the path and the system error. */
class IoError extends Error {}

function isValueOption(arg: string): arg is ValueOption {
  return (VALUE_OPTIONS as readonly string[]).includes(arg)
}

/** Reads `argv` into {@link TypesetArgs}; throws {@link UsageError}. */
function parseArgs(argv: readonly string[]): TypesetArgs {
  const options = new Map<ValueOption, string>()
  const positionals: string[] = []
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] as string
    if (isValueOption(arg)) {
      const value = argv[i + 1]
      if (value === undefined || value.startsWith('--')) {
        throw new UsageError(`${arg} needs a value`)
      }
      if (options.has(arg))
        throw new UsageError(`${arg} is given more than once`)
      options.set(arg, value)
      i++
    } else if (arg.startsWith('-') && arg !== '-') {
      throw new UsageError(`unknown option ${arg}`)
    } else {
      positionals.push(arg)
    }
  }
  if (positionals.length === 0) throw new UsageError('missing the input file')
  if (positionals.length > 1) {
    throw new UsageError(`expected one input file, got ${positionals.length}`)
  }
  const input = positionals[0] as string
  if (input.length === 0) throw new UsageError('the input path is empty')
  const dialect = options.get('--dialect')
  if (dialect === undefined) throw new UsageError('missing --dialect <id>')
  const out = options.get('--out')
  if (out === undefined) throw new UsageError('missing --out <dir>')
  if (out.length === 0) throw new UsageError('the --out directory is empty')
  const truth = options.get('--truth')
  if (truth !== undefined && truth.length === 0) {
    throw new UsageError('the --truth path is empty')
  }
  const name = options.get('--name')
  const title = options.get('--title')
  return {
    input,
    dialect,
    out,
    ...(name !== undefined ? { name } : {}),
    ...(title !== undefined ? { title } : {}),
    ...(truth !== undefined ? { truth } : {}),
  }
}

/** Decodes each byte as the code point of the same value (Latin-1, Req 11.12). */
function decodeLatin1(bytes: Uint8Array): string {
  const CHUNK = 0x8000
  let text = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    text += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return text
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** One output file, fully computed before anything is written. */
interface Output {
  readonly path: string
  readonly data: Uint8Array | string
}

/**
 * Runs the typeset command over `io` and returns its exit code (Req 11.4 to
 * 11.8, 11.10 to 11.12). Every output is computed in memory before the first
 * `mkdirp` or `writeFile`, so exits 1 and 2 leave the filesystem untouched.
 * Errors other than usage, invalid-program and I/O errors are rethrown.
 */
export async function runTypeset(io: CliIo): Promise<TypesetExitCode> {
  if (io.argv.includes('--help')) {
    io.out(TYPESET_USAGE)
    return 0
  }
  try {
    const outputs = await prepare(io)
    for (const dir of new Set(outputs.map(o => dirname(o.path)))) {
      try {
        io.mkdirp(dir)
      } catch (error) {
        throw new IoError(`${dir}: ${errorText(error)}`)
      }
    }
    for (const { path, data } of outputs) {
      try {
        io.writeFile(path, data)
      } catch (error) {
        throw new IoError(`${path}: ${errorText(error)}`)
      }
      io.out(`wrote ${path}`)
    }
    return 0
  } catch (error) {
    if (error instanceof InvalidProgram) {
      io.err(error.message)
      return 1
    }
    if (error instanceof UsageError) {
      io.err(`typeset: ${error.message}`)
      io.err('Run "revenant typeset --help" for usage.')
      return 2
    }
    if (error instanceof IoError) {
      io.err(`typeset: ${error.message}`)
      return 3
    }
    throw error
  }
}

/** Validates the arguments, reads the input and renders every output. */
async function prepare(io: CliIo): Promise<Output[]> {
  const args = parseArgs(io.argv)
  const dialect = findDialect(args.dialect)
  if (dialect === undefined) {
    throw new UsageError(
      `unknown dialect "${args.dialect}"; known: ${DIALECTS.map(d => d.id).join(', ')}`,
    )
  }
  const sourceName = basename(args.input)
  const name = args.name ?? sourceName.replace(/\.bas$/i, '')
  if (name.length === 0) {
    throw new UsageError('the output name is empty; pass --name <base>')
  }
  if (/[/\\]/.test(name)) {
    throw new UsageError(`--name "${name}" must not contain a path separator`)
  }
  const title = args.title ?? name.toUpperCase()
  const codeLength = dialect.checksum(0, '').length
  // Laying out an empty program checks only the title and the header fit,
  // so option errors are reported before the input is read.
  try {
    layout([], dialect, codeLength, title)
  } catch (error) {
    if (error instanceof TypesetOptionsError) {
      const hint = args.title === undefined ? ' (pass --title <text>)' : ''
      throw new UsageError(`${error.message}${hint}`)
    }
    throw error
  }

  let bytes: Uint8Array
  try {
    bytes = io.readFile(args.input)
  } catch (error) {
    throw new IoError(`${args.input}: ${errorText(error)}`)
  }

  let page: PageLayout
  try {
    page = layout(parseProgram(decodeLatin1(bytes)), dialect, codeLength, title)
  } catch (error) {
    if (error instanceof TypesetInputError) {
      throw new InvalidProgram(
        `${args.input}:${error.sourceLine}: ${error.kind}: ${error.description}`,
      )
    }
    throw error
  }

  const outputs: Output[] = [
    { path: join(args.out, `${name}.html`), data: renderHtml(page) },
    { path: join(args.out, `${name}.pdf`), data: await renderPdf(page) },
  ]
  if (args.truth !== undefined) {
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    outputs.push({
      path: args.truth,
      data: renderTruth(buildTruth(page, sourceName, sha256)),
    })
  }
  return outputs
}
