/**
 * The `repair` command (Repair_Command, ocr-adapters Req 13): reads an image
 * of a printed listing page, runs an OCR adapter on it, keeps the listing
 * rows, repairs each row against its printed checksum code and prints one
 * result per row, a summary and, with `--json`, a JSON report.
 *
 * All file and console I/O goes through the injected {@link RepairIo}; the
 * environment, `fetch` and the adapter factories come from the injected
 * {@link RepairDeps}, so tests replace both. The command reads no standard
 * input and asks no questions. It hands `fetch` to an adapter only for
 * `--adapter vision` with `REVENANT_VISION_API_KEY` and
 * `REVENANT_VISION_MODEL` set, and prints which host the image goes to
 * before the request (Req 13.10, 16.1).
 *
 * This module is the package's `./cli` entry, so it also re-exports
 * {@link nodeRepairDeps} for the dispatcher.
 *
 * @packageDocumentation
 */
import { dirname } from 'node:path'
import { DIALECTS, findDialect } from '@revenant/dialects'
import {
  DEFAULT_VISION_BASE_URL,
  OcrAdapterError,
  createCachedAdapter,
  createVisionAdapter,
  selectRows,
  sha256Hex,
  sniffMediaType,
  tesseractIdentity,
  type CacheStore,
  type FetchLike,
  type ImageCodec,
  type OcrAdapter,
  type TesseractAdapterOptions,
  type TesseractPaths,
} from '@revenant/ocr'
import { exportable, repairPage } from '@revenant/repair'
import {
  buildReport,
  formatLineResult,
  indexWidth,
  summarise,
  type CacheOutcome,
} from './report.ts'

export { nodeRepairDeps } from './node-deps.ts'
export type { CacheOutcome, RepairReport, ReportLine } from './report.ts'

/**
 * The input/output surface of the command: a structural copy of the
 * typesetter app's `CliIo`, so this app does not depend on another app for
 * a type (design, "CLI: asynchronous command, synchronous I/O").
 */
export interface RepairIo {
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
 * Everything the command needs besides file and console I/O (assumption
 * O7). The dispatcher passes {@link nodeRepairDeps}; tests pass fakes.
 */
export interface RepairDeps {
  /** The process environment; only the three `REVENANT_VISION_*` names are read. */
  readonly env: Readonly<Record<string, string | undefined>>
  /** Given to the vision adapter only, and only when it is fully configured. */
  readonly fetch: FetchLike
  /** The Image_Codec for the Tesseract adapter. */
  readonly codec: () => Promise<ImageCodec>
  /** The local Model_Files for the Tesseract adapter. */
  readonly tesseractPaths: () => TesseractPaths
  /** A Cache_Store over a directory. */
  readonly fileStore: (dir: string) => CacheStore
  /** Builds the Tesseract adapter; the command closes it when it is done. */
  readonly createTesseract: (
    o: TesseractAdapterOptions,
  ) => OcrAdapter & { close(): Promise<void> }
}

/**
 * The exit codes `runRepair` returns (Req 13.7–13.9, design "Exit codes of
 * `repair`"): 0 exportable page, 1 the page needs a person or the input gave
 * no usable result, 2 usage error, 3 I/O error. Any other failure is thrown,
 * and the dispatcher maps it to 4.
 */
export type RepairExitCode = 0 | 1 | 2 | 3

/** The adapters `--adapter` accepts; the first is the default. */
const ADAPTERS = ['tesseract', 'cached', 'vision'] as const
type AdapterName = (typeof ADAPTERS)[number]

/** The cache directory `--adapter cached` reads when `--cache` is not given. */
const DEFAULT_CACHE_DIR = 'corpus/ocr'

/** The environment variables of `--adapter vision` (design, "Environment variables"). */
const ENV_API_KEY = 'REVENANT_VISION_API_KEY'
const ENV_MODEL = 'REVENANT_VISION_MODEL'
const ENV_BASE_URL = 'REVENANT_VISION_BASE_URL'

/** The usage text printed for `--help` and after a usage error (Req 13.11). */
export const REPAIR_USAGE = [
  'Usage: revenant repair <image> --dialect <id> [options]',
  '',
  'Reads a photo or scan of a printed listing page (PNG, JPEG or WebP),',
  'finds its listing rows with OCR, and verifies or repairs each row',
  'against the checksum code printed beside it. Prints each row as',
  'VERIFIED, AMBIGUOUS or UNRESOLVED, then a summary.',
  '',
  'Options:',
  '  --dialect <id>     checksum dialect (required); one of:',
  ...DIALECTS.map(d => `                       ${d.id}`),
  '  --adapter <name>   OCR adapter (default: tesseract); one of:',
  '                       tesseract  Tesseract on this machine; the image',
  '                                  stays on this machine',
  '                       cached     only the OCR cache in --cache (default',
  `                                  ${DEFAULT_CACHE_DIR}); no OCR engine runs`,
  '                       vision     a vision model behind an OpenAI-compatible',
  '                                  endpoint; SENDS THE IMAGE to that endpoint',
  '                                  and needs the environment variables below',
  '  --cache <dir>      OCR cache directory; tesseract and vision read and',
  '                     write it, cached only reads it',
  '  --json <file>      also write a JSON report to <file>',
  '  --help             print this help and exit',
  '',
  'Environment (read only for --adapter vision):',
  `  ${ENV_API_KEY}    API key (required)`,
  `  ${ENV_MODEL}      model name (required; there is no default)`,
  `  ${ENV_BASE_URL}   endpoint base URL (default ${DEFAULT_VISION_BASE_URL})`,
  '',
  'Exit codes:',
  '  0  every row is VERIFIED and the page is exportable',
  '  1  the page needs a person, or the input gave no usable result: not a',
  '     PNG, JPEG or WebP image, undecodable, no listing rows, a cache miss',
  '     or an OCR adapter error',
  '  2  usage error (bad arguments, unknown dialect or adapter, a vision',
  '     environment variable missing)',
  '  3  the image, the cache directory or the report could not be read or',
  '     written',
  '  4  internal error',
].join('\n')

/** The options that take a value, by flag. */
const VALUE_OPTIONS = ['--dialect', '--adapter', '--json', '--cache'] as const
type ValueOption = (typeof VALUE_OPTIONS)[number]

/** Parsed arguments of one run. */
interface RepairArgs {
  readonly input: string
  readonly dialect: string
  readonly adapter: AdapterName
  readonly json?: string
  readonly cache?: string
}

/** The settings of a fully configured vision adapter. */
interface VisionSettings {
  readonly apiKey: string
  readonly model: string
  readonly baseUrl: string
  /** The base URL's host, named in the notice before the request. */
  readonly host: string
}

/** A rejected command line; carries the message printed to stderr. */
class UsageError extends Error {}

/** An input that gave no usable result (exit 1); carries the message. */
class NoResult extends Error {}

/** A failed read or write; carries the path and the system error. */
class IoError extends Error {}

function isValueOption(arg: string): arg is ValueOption {
  return (VALUE_OPTIONS as readonly string[]).includes(arg)
}

function isAdapterName(name: string): name is AdapterName {
  return (ADAPTERS as readonly string[]).includes(name)
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Reads `argv` into {@link RepairArgs}; throws {@link UsageError}. */
function parseArgs(argv: readonly string[]): RepairArgs {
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
  if (positionals.length === 0) throw new UsageError('missing the image file')
  if (positionals.length > 1) {
    throw new UsageError(`expected one image file, got ${positionals.length}`)
  }
  const input = positionals[0] as string
  if (input.length === 0) throw new UsageError('the image path is empty')
  const dialect = options.get('--dialect')
  if (dialect === undefined) throw new UsageError('missing --dialect <id>')
  const adapter = options.get('--adapter') ?? ADAPTERS[0]
  if (!isAdapterName(adapter)) {
    throw new UsageError(
      `unknown adapter "${adapter}"; known: ${ADAPTERS.join(', ')}`,
    )
  }
  const json = options.get('--json')
  if (json !== undefined && json.length === 0) {
    throw new UsageError('the --json path is empty')
  }
  const cache = options.get('--cache')
  if (cache !== undefined && cache.length === 0) {
    throw new UsageError('the --cache directory is empty')
  }
  return {
    input,
    dialect,
    adapter,
    ...(json !== undefined ? { json } : {}),
    ...(cache !== undefined ? { cache } : {}),
  }
}

/**
 * Reads the vision settings from the environment (Req 13.8, 13.10). The key
 * and the model are required; the base URL defaults to
 * {@link DEFAULT_VISION_BASE_URL} when the variable is unset or empty.
 *
 * @throws UsageError when a required variable is missing or the base URL is
 *   not an `http:` or `https:` URL.
 */
function visionSettings(env: RepairDeps['env']): VisionSettings {
  const apiKey = env[ENV_API_KEY] ?? ''
  const model = env[ENV_MODEL] ?? ''
  const missing = [
    ...(apiKey.trim() === '' ? [ENV_API_KEY] : []),
    ...(model.trim() === '' ? [ENV_MODEL] : []),
  ]
  if (missing.length > 0) {
    throw new UsageError(
      `--adapter vision needs ${missing.join(' and ')} in the environment`,
    )
  }
  const fromEnv = env[ENV_BASE_URL] ?? ''
  const baseUrl = fromEnv.trim() === '' ? DEFAULT_VISION_BASE_URL : fromEnv
  const url = URL.canParse(baseUrl) ? new URL(baseUrl) : undefined
  if (url === undefined || !['http:', 'https:'].includes(url.protocol)) {
    throw new UsageError(
      `${ENV_BASE_URL} must be an http: or https: URL; got ${JSON.stringify(baseUrl)}`,
    )
  }
  return { apiKey, model, baseUrl, host: url.host }
}

/**
 * The store of `dir`, with every filesystem failure turned into an
 * {@link IoError} naming the directory (Req 13.9). Adapter errors pass
 * through unchanged.
 */
function cacheStore(dir: string, deps: RepairDeps): CacheStore {
  const fail = (error: unknown): never => {
    if (error instanceof OcrAdapterError) throw error
    throw new IoError(`cache ${dir}: ${errorText(error)}`)
  }
  let store: CacheStore
  try {
    store = deps.fileStore(dir)
  } catch (error) {
    return fail(error)
  }
  return {
    async get(key) {
      try {
        return await store.get(key)
      } catch (error) {
        return fail(error)
      }
    },
    async put(key, json) {
      try {
        await store.put(key, json)
      } catch (error) {
        fail(error)
      }
    },
  }
}

/** `adapter` with `before` called right before each of its `recognize` calls. */
function announcing(adapter: OcrAdapter, before: () => void): OcrAdapter {
  return {
    identity: adapter.identity,
    provenance: () => adapter.provenance(),
    recognize(image, options) {
      before()
      return adapter.recognize(image, options)
    },
  }
}

/** The adapter of one run, how its result was found, and how to release it. */
interface Session {
  readonly adapter: OcrAdapter
  readonly cache: () => CacheOutcome
  readonly close: () => Promise<void>
}

const NOTHING_TO_CLOSE = (): Promise<void> => Promise.resolve()

/**
 * Builds the adapter `args.adapter` names (Req 13.3). Only a Tesseract
 * adapter needs closing; a Cached_Adapter has no `close`, so the session
 * closes the inner Tesseract adapter itself.
 */
async function openSession(
  args: RepairArgs,
  vision: VisionSettings | undefined,
  io: RepairIo,
  deps: RepairDeps,
): Promise<Session> {
  if (args.adapter === 'cached') {
    const adapter = createCachedAdapter({
      store: cacheStore(args.cache ?? DEFAULT_CACHE_DIR, deps),
      identity: tesseractIdentity(),
      readOnly: true,
    })
    // A miss rejects `cache-miss`, so a result always comes from the cache.
    return { adapter, cache: () => 'hit', close: NOTHING_TO_CLOSE }
  }
  let inner: OcrAdapter
  let close = NOTHING_TO_CLOSE
  if (vision !== undefined) {
    const adapter = createVisionAdapter({
      enabled: true,
      apiKey: vision.apiKey,
      model: vision.model,
      baseUrl: vision.baseUrl,
      fetch: deps.fetch,
    })
    // Printed right before the request, so a cache hit sends nothing and
    // prints nothing (Req 13.10).
    inner = announcing(adapter, () =>
      io.err(
        `repair: sending the image ${args.input} to the vision endpoint at ${vision.host}`,
      ),
    )
  } else {
    const paths = deps.tesseractPaths()
    const codec = await deps.codec()
    const tesseract = deps.createTesseract({ paths, codec })
    inner = tesseract
    close = () => tesseract.close()
  }
  if (args.cache === undefined) {
    return { adapter: inner, cache: () => 'none', close }
  }
  const adapter = createCachedAdapter({
    store: cacheStore(args.cache, deps),
    inner,
  })
  return {
    adapter,
    cache: () => (adapter.lastHit === true ? 'hit' : 'miss'),
    close,
  }
}

/** The message printed for an adapter error (exit 1). */
function adapterMessage(error: OcrAdapterError, args: RepairArgs): string {
  const hint =
    error.kind === 'cache-miss' && args.adapter === 'cached'
      ? `; fill the cache with --adapter tesseract --cache ${args.cache ?? DEFAULT_CACHE_DIR}`
      : ''
  return `repair: OCR failed (${error.kind}): ${error.message}${hint}`
}

/**
 * Runs the repair command over `io` and `deps` and returns its exit code
 * (Req 13.2–13.11). Usage errors are found before the image is read; the
 * Tesseract adapter is created only after the image's media type is known,
 * and is closed in a `finally` block. Errors other than usage, no-result,
 * adapter and I/O errors are rethrown.
 */
export async function runRepair(
  io: RepairIo,
  deps: RepairDeps,
): Promise<RepairExitCode> {
  if (io.argv.includes('--help')) {
    io.out(REPAIR_USAGE)
    return 0
  }
  let args: RepairArgs | undefined
  let session: Session | undefined
  try {
    args = parseArgs(io.argv)
    const dialect = findDialect(args.dialect)
    if (dialect === undefined) {
      throw new UsageError(
        `unknown dialect "${args.dialect}"; known: ${DIALECTS.map(d => d.id).join(', ')}`,
      )
    }
    const vision =
      args.adapter === 'vision' ? visionSettings(deps.env) : undefined

    let bytes: Uint8Array
    try {
      bytes = io.readFile(args.input)
    } catch (error) {
      throw new IoError(`${args.input}: ${errorText(error)}`)
    }
    const mediaType = sniffMediaType(bytes)
    if (mediaType === null) {
      throw new NoResult(
        `repair: ${args.input} is not a PNG, JPEG or WebP image`,
      )
    }

    session = await openSession(args, vision, io, deps)
    const page = await session.adapter.recognize({ bytes, mediaType }, {})
    const selection = selectRows(page, dialect)
    if (selection.rows.length === 0) {
      throw new NoResult(
        `repair: no listing rows found in ${args.input} (${selection.dropped.length} OCR lines dropped)`,
      )
    }
    const repair = repairPage(selection.rows, dialect)
    const cache = session.cache()

    const width = indexWidth(selection.rows.length)
    selection.rows.forEach((row, i) => {
      const line = repair.lines[i]
      if (line === undefined) throw new Error(`no repair for row ${i}`)
      for (const printed of formatLineResult(i, row, line, width)) {
        io.out(printed)
      }
    })
    io.out(summarise(repair, selection, session.adapter.identity.id, cache))

    if (args.json !== undefined) {
      const report = buildReport({
        image: {
          path: args.input,
          sha256: await sha256Hex(bytes),
          byteLength: bytes.byteLength,
          mediaType,
        },
        identity: session.adapter.identity,
        cache,
        page,
        selection,
        repair,
      })
      const dir = dirname(args.json)
      try {
        io.mkdirp(dir)
      } catch (error) {
        throw new IoError(`${dir}: ${errorText(error)}`)
      }
      try {
        io.writeFile(args.json, `${JSON.stringify(report, null, 2)}\n`)
      } catch (error) {
        throw new IoError(`${args.json}: ${errorText(error)}`)
      }
      io.out(`wrote ${args.json}`)
    }
    return exportable(repair) ? 0 : 1
  } catch (error) {
    if (error instanceof UsageError) {
      io.err(`repair: ${error.message}`)
      io.err(REPAIR_USAGE)
      return 2
    }
    if (error instanceof NoResult) {
      io.err(error.message)
      return 1
    }
    if (error instanceof OcrAdapterError && args !== undefined) {
      io.err(adapterMessage(error, args))
      return 1
    }
    if (error instanceof IoError) {
      io.err(`repair: ${error.message}`)
      return 3
    }
    throw error
  } finally {
    await session?.close()
  }
}
