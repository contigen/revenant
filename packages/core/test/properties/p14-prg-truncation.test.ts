// Feature: basic-core, Property 14: Parser truncation errors
//
// For all well-formed images truncated at an arbitrary length before their
// $0000 link, parsePrg throws PrgParseError naming the truncation kind and
// the offset where reading stopped, and returns no lines.
//
// **Validates: Requirements 7.4**
// - 7.4: an image that ends before a $0000 link is read makes the parser
//   throw a PrgParseError identifying the truncation (kind) and the offset
//   at which reading stopped, returning no lines.
//
// Every prefix length 0 … full−1 of each assembled image is checked. The
// expected kind and offset come from the record layout computed from the
// input lines (record start r, body length b), never from parsePrg itself:
// - length < 2                    → short-image at 0
// - r ≤ length < r + 2            → link-cutoff at r
// - r + 2 ≤ length < r + 4        → lineno-cutoff at r + 2
// - r + 4 ≤ length < r + 5 + b    → unterminated-body at r + 4
// - R ≤ length < R + 2 (R = start of the terminating link) → link-cutoff at R
// A length that ends right after a record's $00 is the next record's (or the
// terminating link's) start, so it reports link-cutoff there.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { assemblePrg, parsePrg, PrgParseError, type PrgParseErrorKind } from '../../src/prg'
import { type GeneratedPrgLine, prgLines } from '../arbitraries'

interface Expected {
  kind: PrgParseErrorKind
  offset: number
}

/** Record start offsets and body lengths, plus the terminating link's offset. */
function layout(lines: readonly GeneratedPrgLine[]): {
  records: { start: number; bodyLength: number }[]
  terminator: number
} {
  const records: { start: number; bodyLength: number }[] = []
  let start = 2
  for (const { body } of lines) {
    records.push({ start, bodyLength: body.length })
    start += 5 + body.length
  }
  return { records, terminator: start }
}

/** Expected error for an image cut to `length` bytes (length < full length). */
function expectedError(
  { records, terminator }: ReturnType<typeof layout>,
  length: number,
): Expected {
  if (length < 2) return { kind: 'short-image', offset: 0 }
  for (const { start: r, bodyLength: b } of records) {
    if (length < r + 2) return { kind: 'link-cutoff', offset: r }
    if (length < r + 4) return { kind: 'lineno-cutoff', offset: r + 2 }
    if (length < r + 5 + b) return { kind: 'unterminated-body', offset: r + 4 }
  }
  if (length < terminator + 2) return { kind: 'link-cutoff', offset: terminator }
  throw new Error(`length ${length} is not a truncation`)
}

/** Actual outcome of parsing a truncated image, as a comparable value. */
function outcome(image: Uint8Array): Expected | { returned: number } | { other: string } {
  try {
    return { returned: parsePrg(image).lines.length }
  } catch (error) {
    if (error instanceof PrgParseError) return { kind: error.kind, offset: error.offset }
    return { other: String(error) }
  }
}

describe('Property 14: parser truncation errors', () => {
  it('reports the documented edge cases', () => {
    // One line, body [$99]: $01 $08 | $07 $08 $0A $00 $99 $00 | $00 $00 (10 bytes).
    const image = assemblePrg([{ lineNo: 10, body: Uint8Array.of(0x99) }])
    expect(image.length).toBe(10)
    const cases: [number, Expected][] = [
      [0, { kind: 'short-image', offset: 0 }],
      [1, { kind: 'short-image', offset: 0 }],
      [2, { kind: 'link-cutoff', offset: 2 }],
      [3, { kind: 'link-cutoff', offset: 2 }], // link low byte present, high byte cut
      [4, { kind: 'lineno-cutoff', offset: 4 }],
      [5, { kind: 'lineno-cutoff', offset: 4 }],
      [6, { kind: 'unterminated-body', offset: 6 }],
      [7, { kind: 'unterminated-body', offset: 6 }],
      [8, { kind: 'link-cutoff', offset: 8 }], // ends right after the record's $00
      [9, { kind: 'link-cutoff', offset: 8 }], // inside the terminating $00 $00
    ]
    for (const [length, expected] of cases) {
      expect(outcome(image.subarray(0, length)), `length ${length}`).toEqual(expected)
    }
  })

  it('every truncation throws PrgParseError with the layout-derived kind and offset', () => {
    fc.assert(
      fc.property(prgLines, lines => {
        const image = assemblePrg(lines)
        const shape = layout(lines)
        expect(image.length).toBe(shape.terminator + 2)
        // Compare without per-length expect calls to keep large images fast;
        // report the first mismatch with full context.
        for (let length = 0; length < image.length; length++) {
          const expected = expectedError(shape, length)
          const actual = outcome(image.subarray(0, length))
          if (
            !('kind' in actual) ||
            actual.kind !== expected.kind ||
            actual.offset !== expected.offset
          ) {
            expect(actual, `truncated to ${length} of ${image.length} bytes`).toEqual(
              expected,
            )
          }
        }
      }),
      { numRuns: 100 },
    )
  })
})
