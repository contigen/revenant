// Feature: basic-core, Property 3: Crunch idempotence
//
// For all safeLine inputs, crunch(detokenize(crunch(line))) equals
// crunch(line) byte for byte.
//
// **Validates: Requirements 10.3, 10.5**
// - 10.3: a line whose every `?` lies inside Quoted_Text, a DATA_Tail or a
//   REM_Tail, tokenized, detokenized and tokenized again, gives the same
//   bytes as the first tokenization.
// - 10.5: fast-check, at least 1000 generated lines of 0–80 MVP_Charset
//   characters built from keyword texts (no Pi_Text), single characters
//   other than `"`, and Quoted_Text segments (unterminated only as the final
//   segment), with `?` only inside Quoted_Text (the shared `safeLine`).
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { detokenize } from '../../src/detokenize'
import { crunch } from '../../src/tokenize'
import { safeLine } from '../arbitraries'

describe('Property 3: crunch idempotence', () => {
  it('crunch(detokenize(crunch(line))) equals crunch(line) byte for byte', () => {
    fc.assert(
      fc.property(safeLine, line => {
        const first = crunch(line)
        const second = crunch(detokenize(first))
        expect(Array.from(second)).toEqual(Array.from(first))
      }),
      { numRuns: 1000 },
    )
  })
})
