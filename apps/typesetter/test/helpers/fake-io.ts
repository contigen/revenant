/**
 * A recording fake {@link CliIo} over an in-memory file map, shared by the
 * Typeset_Command tests. Every `readFile`, `mkdirp` and `writeFile` call is
 * logged in `calls` in order, so a test can assert that a run touched
 * nothing but its input.
 */
import type { CliIo } from '../../src/cli/typeset.ts'

/** The fake, plus everything it recorded. */
export interface FakeIo {
  readonly io: CliIo
  /** `read <path>`, `mkdirp <path>` and `write <path>`, in call order. */
  readonly calls: string[]
  /** Every written file, by path. */
  readonly written: Map<string, Uint8Array | string>
  /** Lines written to standard output. */
  readonly out: string[]
  /** Lines written to standard error. */
  readonly err: string[]
}

/** Builds a fake CliIo whose `readFile` serves `files` and throws ENOENT otherwise. */
export function fakeIo(
  argv: string[],
  files: Record<string, Uint8Array> = {},
): FakeIo {
  const calls: string[] = []
  const written = new Map<string, Uint8Array | string>()
  const out: string[] = []
  const err: string[] = []
  const io: CliIo = {
    argv,
    readFile(path) {
      calls.push(`read ${path}`)
      const data = files[path]
      if (data === undefined) throw new Error(`ENOENT: no such file, open '${path}'`)
      return data
    },
    mkdirp(path) {
      calls.push(`mkdirp ${path}`)
    },
    writeFile(path, data) {
      calls.push(`write ${path}`)
      written.set(path, data)
    },
    out: line => out.push(line),
    err: line => err.push(line),
  }
  return { io, calls, written, out, err }
}
