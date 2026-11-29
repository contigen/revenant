// Feature: basic-core, Property 13: Assembler rejection properties
//
// For all line collections with (a) a non-integer or out-of-range line
// number, (b) a line number ≤ its predecessor, or (c) a body containing $00,
// assemblePrg throws PrgAssemblyError of the matching kind with the correct
// index/lineNo/bodyOffset, and returns no image.
//
// **Validates: Requirements 6.5, 6.6, 6.7**
// - 6.5: a line number that is not an integer in 0–63999 is reported with the
//        line number and its 0-based input index; no image is returned.
// - 6.6: a line number ≤ the previous line's number is reported with the
//        0-based index and line number of the first offending line; no image
//        is returned.
// - 6.7: a body containing $00 is reported with the 0-based line index and
//        the offset of the first $00 in that body; no image is returned.
//
// Each case corrupts one line of a valid prgLines value at a random index.
// Lines before that index stay valid, so the corrupted line is the first
// offending one. Lines after it may also be invalid (for example a line
// following a huge line number), which must not change the reported error.
// The generated value is copied before corruption so fast-check's shrinker
// never sees a mutated input, and the call is checked not to mutate the copy.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { assemblePrg, PrgAssemblyError } from '../../src/prg'
import { type GeneratedPrgLine, prgLines } from '../arbitraries'

const RUNS = { numRuns: 200 }

/** Highest valid line number, written independently of the implementation. */
const MAX_LINE_NO = 63999

/** Fresh copy of every line so corruption never touches generated values. */
function copyLines(lines: readonly GeneratedPrgLine[]): GeneratedPrgLine[] {
  return lines.map(({ lineNo, body }) => ({ lineNo, body: body.slice() }))
}

/** Plain-data snapshot used to detect mutation of the input. */
function snapshot(lines: readonly GeneratedPrgLine[]) {
  return lines.map(({ lineNo, body }) => ({ lineNo, body: Array.from(body) }))
}

/**
 * Calls assemblePrg and returns the thrown error, asserting that the call
 * threw a PrgAssemblyError, returned no image and left its input unchanged.
 */
function rejectAndCheck(lines: GeneratedPrgLine[]): PrgAssemblyError {
  const before = snapshot(lines)
  const bodies = lines.map(l => l.body)
  let image: Uint8Array | undefined
  let thrown: unknown
  try {
    image = assemblePrg(lines)
  } catch (error) {
    thrown = error
  }
  expect(image).toBeUndefined()
  expect(thrown).toBeInstanceOf(PrgAssemblyError)
  // Same array length, same body objects, same values: nothing was mutated.
  expect(snapshot(lines)).toEqual(before)
  lines.forEach((l, i) => expect(l.body).toBe(bodies[i]))
  return thrown as PrgAssemblyError
}

/** Line numbers that fail the 0–63999 integer check (Req 6.5). */
const badLineNo: fc.Arbitrary<number> = fc.oneof(
  // Non-integers, including fractions inside 0–63999, NaN and ±Infinity.
  fc
    .double({ min: -1e6, max: 1e6, noNaN: true })
    .filter(x => !Number.isInteger(x)),
  fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY),
  // Negative integers.
  fc.integer({ min: Number.MIN_SAFE_INTEGER, max: -1 }),
  fc.constant(-1),
  // Integers above 63999.
  fc.integer({ min: MAX_LINE_NO + 1, max: Number.MAX_SAFE_INTEGER }),
  fc.constantFrom(MAX_LINE_NO + 1, 65535, 65536),
)

/** A valid collection with at least `min` lines plus an index into it. */
function linesWithIndex(min: number, firstIndex: number) {
  return prgLines
    .filter(lines => lines.length >= min)
    .chain(lines =>
      fc.tuple(
        fc.constant(lines),
        fc.integer({ min: firstIndex, max: lines.length - 1 }),
      ),
    )
}

describe('Property 13: assembler rejection', () => {
  it('(a) rejects a non-integer or out-of-range line number with kind range', () => {
    fc.assert(
      fc.property(linesWithIndex(1, 0), badLineNo, ([valid, index], lineNo) => {
        const lines = copyLines(valid)
        lines[index] = { ...lines[index]!, lineNo }

        const error = rejectAndCheck(lines)
        expect(error.kind).toBe('range')
        expect(error.index).toBe(index)
        // Object.is semantics, so NaN matches NaN.
        expect(error.lineNo).toBe(lineNo)
        expect(error.bodyOffset).toBeUndefined()
      }),
      RUNS,
    )
  })

  it('(b) rejects a line number ≤ its predecessor with kind nonincreasing', () => {
    fc.assert(
      fc.property(
        linesWithIndex(2, 1).chain(([valid, index]) =>
          fc.tuple(
            fc.constant(valid),
            fc.constant(index),
            // In range, and ≤ the previous line's number (equal included).
            fc.integer({ min: 0, max: valid[index - 1]!.lineNo }),
          ),
        ),
        ([valid, index, lineNo]) => {
          const lines = copyLines(valid)
          lines[index] = { ...lines[index]!, lineNo }

          const error = rejectAndCheck(lines)
          expect(error.kind).toBe('nonincreasing')
          expect(error.index).toBe(index)
          expect(error.lineNo).toBe(lineNo)
          expect(error.bodyOffset).toBeUndefined()
        },
      ),
      RUNS,
    )
  })

  it('(c) rejects a body containing $00 with kind nul-in-body at the first $00', () => {
    fc.assert(
      fc.property(
        linesWithIndex(1, 0).chain(([valid, index]) =>
          fc.tuple(
            fc.constant(valid),
            fc.constant(index),
            // Insertion position: 0 (before the first byte) to body length (after the last).
            fc.integer({ min: 0, max: valid[index]!.body.length }),
            // Extra $00 bytes placed after the inserted one; they must not be reported.
            fc.array(fc.nat(), { maxLength: 3 }),
          ),
        ),
        ([valid, index, position, extras]) => {
          const lines = copyLines(valid)
          const original = lines[index]!.body
          const body = new Uint8Array(original.length + 1)
          body.set(original.subarray(0, position), 0)
          body[position] = 0x00
          body.set(original.subarray(position), position + 1)
          const after = body.length - position - 1
          if (after > 0) {
            for (const k of extras) body[position + 1 + (k % after)] = 0x00
          }
          lines[index] = { lineNo: lines[index]!.lineNo, body }

          const error = rejectAndCheck(lines)
          expect(error.kind).toBe('nul-in-body')
          expect(error.index).toBe(index)
          expect(error.lineNo).toBe(valid[index]!.lineNo)
          expect(error.bodyOffset).toBe(position)
        },
      ),
      RUNS,
    )
  })
})
