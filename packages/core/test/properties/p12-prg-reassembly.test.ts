// Feature: basic-core, Property 12: Byte-level re-assembly identity
//
// For all well-formed PRG images (built by assembling prgLines),
// assemblePrg(parsePrg(image).lines) reproduces the original image byte for
// byte. The parser also reports Load_Address $0801, no warnings, and no
// trailing bytes for these images.
//
// **Validates: Requirements 11.5**
// - 11.5: parsing a well-formed image (Load_Address $0801, every Link_Pointer
//   as in 11.3, strictly increasing line numbers in 0–63999, no $00 inside a
//   body, ending in the $0000 link) and re-assembling the returned lines
//   produces bytes identical to the original image.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { assemblePrg, parsePrg } from '../../src/prg'
import { type GeneratedPrgLine, prgLines } from '../arbitraries'

describe('Property 12: byte-level re-assembly identity', () => {
  it('assemblePrg(parsePrg(image).lines) equals the well-formed image byte for byte', () => {
    // The explicit `[]` example guarantees the 4-byte empty image is covered.
    const emptyCollection: [GeneratedPrgLine[]] = [[]]
    fc.assert(
      fc.property(prgLines, lines => {
        const image = assemblePrg(lines)
        const parsed = parsePrg(image)

        expect(parsed.loadAddress).toBe(0x0801)
        expect(parsed.warnings).toEqual([])
        expect(parsed.trailingBytes).toBe(0)

        const reassembled = assemblePrg(parsed.lines)
        expect(reassembled.length).toBe(image.length)
        expect(Array.from(reassembled)).toEqual(Array.from(image))
      }),
      { numRuns: 200, examples: [emptyCollection] },
    )
  })
})
