/**
 * Command-line entry point of the listing guard. Builds the real
 * {@link GuardDeps} and exits with the status from {@link runGuard}.
 *
 * Run from the repository root:
 * `node --disable-warning=ExperimentalWarning tools/listing-guard/src/cli.ts (<path>... | --staged | --all | --hook)`
 *
 * @packageDocumentation
 */
import { execFileSync } from 'node:child_process'
import { closeSync, openSync, readFileSync, readSync, statSync } from 'node:fs'
import { runGuard } from './run.ts'
import type { GuardDeps } from './run.ts'

/** Room for `git ls-files -z` on a large tree; the default is 1 MiB. */
const GIT_MAX_BUFFER = 64 * 1024 * 1024

/** Reads STDIN to the end; resolves `''` at once when STDIN is a terminal. */
function readStdin(): Promise<string> {
  if (process.stdin.isTTY) return Promise.resolve('')
  return new Promise((resolvePromise, reject) => {
    const chunks: Buffer[] = []
    process.stdin.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
    })
    process.stdin.on('end', () => resolvePromise(Buffer.concat(chunks).toString('utf8')))
    process.stdin.on('error', reject)
  })
}

const cwd = process.cwd()

const deps: GuardDeps = {
  cwd,
  readStdin,
  // execFileSync runs git directly, never through a shell, and throws on a non-zero exit.
  git: (args) =>
    execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      maxBuffer: GIT_MAX_BUFFER,
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  stat: (absPath) => {
    try {
      const stats = statSync(absPath, { throwIfNoEntry: false })
      if (stats === undefined) return 'missing'
      return stats.isFile() ? 'file' : 'other'
    } catch {
      // ENOTDIR, EACCES, or a path string Node rejects (e.g. one containing NUL).
      return 'missing'
    }
  },
  readHead: (absPath, bytes) => {
    const buffer = new Uint8Array(bytes)
    const fd = openSync(absPath, 'r')
    try {
      const read = readSync(fd, buffer, 0, bytes, 0)
      return buffer.subarray(0, read)
    } finally {
      closeSync(fd)
    }
  },
  readText: (absPath) => readFileSync(absPath, 'utf8'),
  out: (line) => {
    process.stdout.write(`${line}\n`)
  },
  err: (line) => {
    process.stderr.write(`${line}\n`)
  },
}

process.exit(await runGuard(process.argv.slice(2), deps))
