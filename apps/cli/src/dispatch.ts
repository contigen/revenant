/**
 * The logic of the `pnpm revenant <command>` dispatcher (CLI_Dispatcher,
 * Req 11.1 to 11.3, 11.9): read the command name, run the command that owns
 * it with the remaining arguments, and return the command's exit code. The
 * process entry is `main.ts`; this module has no side effects on import, so
 * tests can drive {@link runCli} with a fake I/O surface.
 *
 * It reads no standard input, asks no questions and makes no network calls
 * (Req 11.11).
 *
 * @packageDocumentation
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { nodeRepairDeps, runRepair } from '@revenant/photo-to-playable/cli'
import { runTypeset } from '@revenant/typesetter-app/cli'
import type { CliIo } from '@revenant/typesetter-app/cli'

/** One dispatchable command. */
export interface Command {
  /** Runs the command over `io` (with `io.argv` after the command name). */
  readonly run: (io: CliIo) => Promise<number>
  /** One-line description shown in the usage. */
  readonly summary: string
}

/** The commands `revenant` knows, by name. */
export const COMMANDS: Readonly<Record<string, Command>> = {
  typeset: {
    run: runTypeset,
    summary: 'typeset a BASIC program as a printable listing with checksums',
  },
  repair: {
    // `nodeRepairDeps` loads no native module and no OCR engine; those load
    // only when a run asks for them.
    run: io => runRepair(io, nodeRepairDeps()),
    summary: 'OCR a listing page and verify or repair each line by checksum',
  },
}

/** The usage text, listing every command and the exit codes (Req 11.2, 11.3). */
export function usage(
  commands: Readonly<Record<string, Command>> = COMMANDS,
): string {
  const names = Object.keys(commands)
  const width = Math.max(...names.map(n => n.length))
  return [
    'Usage: revenant <command> [arguments]',
    '',
    'Commands:',
    ...names.map(n => `  ${n.padEnd(width)}  ${commands[n]?.summary ?? ''}`),
    '',
    'Run "revenant <command> --help" for the arguments of a command.',
    '',
    'Exit codes:',
    '  0  success',
    '  1  the input is not valid for the command',
    '  2  usage error (no or unknown command, bad arguments)',
    '  3  a file could not be read or written',
    '  4  internal error',
  ].join('\n')
}

/**
 * Runs the dispatcher and returns the exit code. `args` are the arguments
 * after the script path (`process.argv.slice(2)`): `args[0]` is the command
 * and the rest become the command's `io.argv`. A missing or unknown command
 * prints the usage to stderr and returns 2; `--help` or `-h` as the command
 * prints it to stdout and returns 0; a command that throws has the error
 * printed to stderr and returns 4.
 */
export async function runCli(
  args: readonly string[],
  io: Omit<CliIo, 'argv'>,
  commands: Readonly<Record<string, Command>> = COMMANDS,
): Promise<number> {
  const [name, ...rest] = args
  if (name === '--help' || name === '-h') {
    io.out(usage(commands))
    return 0
  }
  const command =
    name !== undefined && Object.hasOwn(commands, name)
      ? commands[name]
      : undefined
  if (command === undefined) {
    io.err(
      name === undefined
        ? 'revenant: missing command'
        : `revenant: unknown command "${name}"`,
    )
    io.err(usage(commands))
    return 2
  }
  try {
    return await command.run({ ...io, argv: rest })
  } catch (error) {
    const detail =
      error instanceof Error ? (error.stack ?? error.message) : String(error)
    io.err(`revenant: internal error in "${name}": ${detail}`)
    return 4
  }
}

/** The real I/O surface over `node:fs` and the process output streams. */
export function nodeIo(): Omit<CliIo, 'argv'> {
  return {
    readFile: path => readFileSync(path),
    mkdirp: path => {
      mkdirSync(path, { recursive: true })
    },
    writeFile: (path, data) => writeFileSync(path, data),
    out: line => {
      process.stdout.write(`${line}\n`)
    },
    err: line => {
      process.stderr.write(`${line}\n`)
    },
  }
}
