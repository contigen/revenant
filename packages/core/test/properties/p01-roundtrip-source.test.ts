// Feature: basic-core, Property 1: Tokenizer round trip preserves the source line
//
// For all safeLine inputs, detokenize(crunch(line)) equals line character for
// character, including every space inside and outside quotes.
//
// **Validates: Requirements 10.1, 10.5**
// - 10.1: an MVP_Charset line whose every `?` lies inside Quoted_Text, a
//   DATA_Tail or a REM_Tail survives tokenize → detokenize unchanged,
//   spaces included.
// - 10.5: checked with fast-check over at least 1000 lines from `safeLine`
//   (0–80 chars of keyword texts, single non-`"` characters and Quoted_Text
//   segments, unterminated quote only last, `?` only inside quotes).
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { detokenize } from '../../src/detokenize'
import { crunch } from '../../src/tokenize'
import { safeLine } from '../arbitraries'

describe('Property 1: tokenizer round trip preserves the source line', () => {
  it('detokenize(crunch(line)) === line for every safeLine', () => {
    fc.assert(
      fc.property(safeLine, line => {
        expect(detokenize(crunch(line))).toBe(line)
      }),
      { numRuns: 1000 },
    )
  })
})
