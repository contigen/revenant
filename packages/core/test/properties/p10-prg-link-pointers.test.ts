// Feature: basic-core, Property 10: Link-pointer formula
//
// For all prgLines with n >= 1, the k-th link pointer written by assemblePrg
// equals $0801 + Σ(j=1..k)(5 + Lj); the n-th equals the address of the
// terminating $0000 link.
//
// **Validates: Requirements 11.3, 6.2**
// - 11.3: the k-th Link_Pointer is $0801 + Σ(j=1..k)(5 + Lj), so each equals
//         the next record's address and the n-th equals the address of the
//         terminating $0000 link.
// - 6.2:  each Line_Record's 2-byte little-endian Link_Pointer equals the
//         record's start address plus 5 plus its body length.
//
// Links are read straight from the image bytes; parsePrg is not used.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { assemblePrg } from '../../src/prg'
import { prgLines } from '../arbitraries'

const RUNS = { numRuns: 200 }

/** Load_Address written independently of the implementation's constant. */
const BASE = 0x0801

/** Image byte offset to C64 address: offset 2 is $0801. */
function addressOf(offset: number): number {
  return BASE + offset - 2
}

/** Little-endian 16-bit word at `offset`. */
function wordAt(image: Uint8Array, offset: number): number {
  return image[offset]! | (image[offset + 1]! << 8)
}

const nonEmptyPrgLines = prgLines.filter(lines => lines.length >= 1)

describe('Property 10: Link-pointer formula', () => {
  it('k-th link equals $0801 + Σ(j=1..k)(5 + Lj); n-th points at the $0000 link', () => {
    fc.assert(
      fc.property(nonEmptyPrgLines, lines => {
        const image = assemblePrg(lines)
        const n = lines.length

        let offset = 2 // byte offset of record k (1-based k below)
        let sum = 0 // Σ(j=1..k)(5 + Lj)
        for (let k = 1; k <= n; k++) {
          const L = lines[k - 1]!.body.length
          const recordStart = offset
          sum += 5 + L

          const link = wordAt(image, recordStart)
          // Req 11.3: closed-form cumulative formula.
          expect(link).toBe(BASE + sum)
          // Req 6.2: record start address + 5 + body length.
          expect(link).toBe(addressOf(recordStart) + 5 + L)

          offset = recordStart + 5 + L
          // Each link equals the address of the next thing in the image.
          expect(link).toBe(addressOf(offset))
        }

        // After n records, `offset` is the terminating link's offset, which
        // must be the last two bytes and hold $00 $00.
        const terminator = image.length - 2
        expect(offset).toBe(terminator)
        expect(image[terminator]).toBe(0x00)
        expect(image[terminator + 1]).toBe(0x00)
        // The n-th link is the terminating link's address.
        const lastRecordStart = terminator - (5 + lines[n - 1]!.body.length)
        expect(wordAt(image, lastRecordStart)).toBe(addressOf(terminator))
        expect(addressOf(terminator)).toBe(BASE + image.length - 4)
      }),
      RUNS,
    )
  })
})
