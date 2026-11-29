// Feature: basic-core, Property 8: PRG round trip preserves line count, numbers, and order
//
// For all prgLines, parsing assemblePrg(lines) succeeds and returns the same
// number of lines with the same line numbers in the same order.
//
// **Validates: Requirements 11.1**
// - 11.1: assembling a valid line collection (0-100 lines, strictly
//         increasing line numbers in 0-63999, bodies of 0-255 bytes with no
//         $00, empty collection and empty bodies included) and parsing the
//         result returns, without error, the same number of lines with the
//         same line numbers in the same order.
//
// 100 lines of at most 260 bytes each is about 26 KB, below the 38913-byte
// image limit, so assemblePrg never throws overflow for these inputs.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { assemblePrg, parsePrg } from '../../src/prg'
import { prgLines } from '../arbitraries'

const RUNS = { numRuns: 200 }

describe('Property 8: PRG round trip preserves line count, numbers, and order', () => {
  it('parsePrg(assemblePrg(lines)) returns the same line numbers in order', () => {
    fc.assert(
      fc.property(prgLines, lines => {
        const image = assemblePrg(lines)
        let parsed: ReturnType<typeof parsePrg> | undefined
        expect(() => {
          parsed = parsePrg(image)
        }).not.toThrow()
        expect(parsed!.lines).toHaveLength(lines.length)
        expect(parsed!.lines.map(l => l.lineNo)).toEqual(
          lines.map(l => l.lineNo),
        )
      }),
      RUNS,
    )
  })
})
