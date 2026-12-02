// Feature: typesetter-corpus, Property 9: Validation rejects a defect and writes nothing
//
// For all Valid_Programs and every defect kind of Requirement 4, injecting
// one defect of that kind and running the Typeset_Command on the defective
// input through a recording fake CliIo exits with code 1, prints
// `<input path>:<source line>: <kind>: <message>` to standard error at the
// defective source line, and makes no `mkdirp` or `writeFile` call: the only
// recorded I/O is the read of the input.
//
// The source reaches the command as bytes from the fake `readFile`, one byte
// per character (Latin-1), which the command decodes back (Req 11.12). The
// `charset` defect only injects code points up to $FF, so every source is
// byte-encodable; the test asserts this rather than skipping any sample.
//
// **Validates: Requirements 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 11.7, 11.10, 15.2**
// - 4.3–4.10: each kind (`charset` with its column, `syntax`, `empty-text`,
//   `line-number-range`, `line-order`, `leading-space`, `leading-digit`,
//   `trailing-space`, `too-long`, `not-canonical`, `empty-program`) is
//   reported at the defective line.
// - 11.7: the report is `<path>:<line>: <kind>: <message>` and the exit is 1.
// - 11.10: exit 1 leaves the filesystem untouched (no mkdirp, no writeFile).
// - 15.2: the property is generated over the shared arbitraries.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { TypesetInputErrorKind } from '@revenant/typesetter'
import { runTypeset } from '../../src/cli/typeset.ts'
import { fakeIo } from '../helpers/fake-io.ts'
import {
  defect,
  programLines,
} from '../../../../packages/typesetter/test/arbitraries.ts'

const DIALECT = 'compute-c64-proofreader-2'

/**
 * 11 defect kinds drawn uniformly: 330 runs give about 30 samples a kind, so
 * the chance that a kind goes unsampled is about 11·(10/11)^330 < 10⁻¹².
 */
const NUM_RUNS = 330

// Each run builds and parses a program of up to 120 lines.
const TIMEOUT_MS = 60_000

/** Input paths whose derived name and title are valid (Req 6.7). */
const inputPath = fc.constantFrom('game.bas', 'in/listing.bas', 'a/b/prog.BAS')

/** Encodes each character as one byte; every code point must be ≤ $FF. */
function latin1(source: string): Uint8Array {
  const bytes = new Uint8Array(source.length)
  for (let i = 0; i < source.length; i++) {
    const c = source.charCodeAt(i)
    if (c > 0xff) throw new Error(`code point ${c} is not one Latin-1 byte`)
    bytes[i] = c
  }
  return bytes
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

describe('Property 9: validation rejects a defect and writes nothing', () => {
  it(
    'any single defect exits 1, names path, line and kind on stderr, and writes nothing',
    async () => {
      const seen: Record<TypesetInputErrorKind, number> = {
        'empty-program': 0,
        charset: 0,
        syntax: 0,
        'empty-text': 0,
        'line-number-range': 0,
        'line-order': 0,
        'leading-space': 0,
        'leading-digit': 0,
        'trailing-space': 0,
        'too-long': 0,
        'not-canonical': 0,
      }
      await fc.assert(
        fc.asyncProperty(
          programLines,
          defect,
          inputPath,
          async (lines, d, path) => {
            const bad = d.mutate(lines)
            const f = fakeIo([path, '--dialect', DIALECT, '--out', 'out'], {
              [path]: latin1(bad.source),
            })

            expect(await runTypeset(f.io)).toBe(1)
            // Only the input was read: no directory created, no file written.
            expect(f.calls).toEqual([`read ${path}`])
            expect(f.written.size).toBe(0)
            expect(f.out).toEqual([])
            expect(f.err).toHaveLength(1)
            const line = f.err[0] as string
            expect(line).toMatch(
              new RegExp(
                `^${escapeRegExp(path)}:${bad.sourceLine}: ${d.kind}: \\S`,
              ),
            )
            if (d.kind === 'charset') {
              expect(line).toContain(`at column ${bad.column}`)
            }
            seen[d.kind]++
          },
        ),
        { numRuns: NUM_RUNS },
      )
      for (const [kind, count] of Object.entries(seen)) {
        expect(count, `defect kind ${kind} was never sampled`).toBeGreaterThan(0)
      }
    },
    TIMEOUT_MS,
  )
})
