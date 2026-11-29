// Feature: basic-core, Property 9: PRG round trip preserves bodies
//
// For all prgLines, each parsed body equals the input body at the same
// position in length and content.
//
// **Validates: Requirements 11.2**
// - 11.2: assembling a valid line collection and parsing the result returns
//         for each line a body equal in length and content to the input body
//         at the same position.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { assemblePrg, parsePrg } from '../../src/prg'
import { prgLines } from '../arbitraries'

const RUNS = { numRuns: 200 }

describe('Property 9: PRG round trip preserves bodies', () => {
  it('returns each input body unchanged at the same position', () => {
    fc.assert(
      fc.property(prgLines, lines => {
        const parsed = parsePrg(assemblePrg(lines)).lines
        expect(parsed).toHaveLength(lines.length)
        parsed.forEach((line, i) => {
          const input = lines[i]!.body
          expect(line.body.length).toBe(input.length)
          expect(Array.from(line.body)).toEqual(Array.from(input))
        })
      }),
      RUNS,
    )
  })
})
