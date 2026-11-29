// Feature: project-foundation, Property 2: Byte-dump finding appears exactly at the threshold, with exact lines
//
// For any non-exempt path, any m from 0 to 40, and any interleaving of m
// byteDumpLine lines (of any of the three forms) with 0–200 ordinaryLine
// lines, scanText(path, text) contains a `byte-dump` finding if and only if
// m >= DUMP_THRESHOLD; when present, its count is m, its threshold is
// DUMP_THRESHOLD and its lines are the 1-based positions of the dump lines in
// ascending order; and a second call returns a deeply equal result.
//
// **Validates: Requirements 10.2, 10.3, 10.6**
// - 10.2: at least Dump_Threshold Byte_Dump_Line lines give a `byte-dump`
//         finding with the count, the threshold and the matching line numbers.
// - 10.3: fewer than Dump_Threshold give no `byte-dump` finding.
// - 10.6: equal arguments give deeply equal results.
//
// A DATA line with a trailing code may also be a Listing_Line, so this
// property makes no claim about the `listing` finding.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { DUMP_THRESHOLD, scanText } from '../../src/scan.ts'
import { byteDumpLine, nonExemptPath, ordinaryLine } from '../arbitraries.ts'

const RUNS = { numRuns: 200 }

/** One generated line, tagged with whether it is a dump line. */
interface TaggedLine {
  readonly dump: boolean
  readonly text: string
}

/** Exactly `n` values from `arb`, with `n` drawn uniformly from `min`–`max`. */
function arrayOfCount<T>(
  arb: fc.Arbitrary<T>,
  min: number,
  max: number,
): fc.Arbitrary<T[]> {
  return fc
    .integer({ min, max })
    .chain((n) => fc.array(arb, { minLength: n, maxLength: n }))
}

/** m = 0–40 dump lines and 0–200 ordinary lines, in a random order. */
const interleaved: fc.Arbitrary<TaggedLine[]> = fc
  .tuple(arrayOfCount(byteDumpLine, 0, 40), arrayOfCount(ordinaryLine, 0, 200))
  .chain(([dumps, ordinary]) => {
    const tagged: TaggedLine[] = [
      ...dumps.map((text) => ({ dump: true, text })),
      ...ordinary.map((text) => ({ dump: false, text })),
    ]
    return fc.shuffledSubarray(tagged, {
      minLength: tagged.length,
      maxLength: tagged.length,
    })
  })

describe('Property 2: Byte-dump finding appears exactly at the threshold, with exact lines', () => {
  it('reports byte-dump iff m >= DUMP_THRESHOLD, with exact count, threshold and lines', () => {
    fc.assert(
      fc.property(nonExemptPath, interleaved, (path, lines) => {
        const text = lines.map((line) => line.text).join('\n')
        const expectedLines = lines.flatMap((line, i) => (line.dump ? [i + 1] : []))
        const m = expectedLines.length

        const findings = scanText(path, text)
        const dump = findings.find((finding) => finding.kind === 'byte-dump')

        if (m >= DUMP_THRESHOLD) {
          expect(dump).toEqual({
            kind: 'byte-dump',
            count: m,
            threshold: DUMP_THRESHOLD,
            lines: expectedLines,
          })
        } else {
          expect(dump).toBeUndefined()
        }

        expect(scanText(path, text)).toEqual(findings)
      }),
      RUNS,
    )
  })
})
