// Feature: basic-core, Property 11: Image-length formula
//
// For all prgLines (n = 0–100), assemblePrg produces an image exactly
// 2 + Σ(5 + Lj) + 2 bytes long, starting with the Load_Address $01 $08 and
// ending in the $00 $00 terminating link.
//
// **Validates: Requirements 11.4, 6.4, 6.8**
// - 11.4: a valid collection of n lines (0–100) with body lengths L1…Ln
//   assembles to an image of exactly 2 + Σ(j=1..n)(5 + Lj) + 2 bytes ending
//   in the $0000 link.
// - 6.4: after the last Line_Record the assembler writes $00 $00 as the final
//   two bytes and nothing after.
// - 6.8: zero lines assemble to the 4-byte image $01 $08 $00 $00 without
//   error (checked as an explicit example and forced into the property run
//   via fast-check `examples`).
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { assemblePrg } from '../../src/prg'
import { type GeneratedPrgLine, prgLines } from '../arbitraries'

describe('Property 11: image-length formula', () => {
  it('assembles the empty collection to exactly $01 $08 $00 $00', () => {
    expect(Array.from(assemblePrg([]))).toEqual([0x01, 0x08, 0x00, 0x00])
  })

  it('image length is 2 + Σ(5 + Lj) + 2, starting $01 $08 and ending $00 $00', () => {
    // The explicit `[]` example guarantees the n = 0 case is part of every run.
    const emptyCollection: [GeneratedPrgLine[]] = [[]]
    fc.assert(
      fc.property(prgLines, lines => {
        const image = assemblePrg(lines)
        const expectedLength =
          2 + lines.reduce((sum, l) => sum + 5 + l.body.length, 0) + 2

        expect(image.length).toBe(expectedLength)
        expect(image[0]).toBe(0x01)
        expect(image[1]).toBe(0x08)
        expect(image[image.length - 2]).toBe(0x00)
        expect(image[image.length - 1]).toBe(0x00)
        if (lines.length === 0) {
          expect(Array.from(image)).toEqual([0x01, 0x08, 0x00, 0x00])
        }
      }),
      { numRuns: 200, examples: [emptyCollection] },
    )
  })
})
