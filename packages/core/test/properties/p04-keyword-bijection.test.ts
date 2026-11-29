// Feature: basic-core, Property 4: Keyword table bijection
//
// For all Token_Table entries, the keyword spelling alone crunches to exactly
// its single byte, and that byte detokenizes back to the identical spelling.
//
// **Validates: Requirements 2.5, 4.1**
// - 2.5: TOKEN_TABLE is the one mapping shared by Tokenizer and Detokenizer;
//        each of the 76 spellings alone tokenizes to its single byte and that
//        byte detokenizes back to the identical spelling.
// - 4.1: outside quoted text, a byte $80–$CB detokenizes to exactly its
//        Token_Table keyword text.
//
// `DATA` and `REM` alone crunch to one byte: their verbatim tails are empty.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { detokenize } from '../../src/detokenize'
import { crunch } from '../../src/tokenize'
import { TOKEN_TABLE, type TokenEntry } from '../../src/tokens'

function checkEntry({ byte, text }: TokenEntry): void {
  expect(Array.from(crunch(text))).toEqual([byte])
  expect(detokenize(Uint8Array.of(byte))).toBe(text)
}

describe('Property 4: Keyword table bijection', () => {
  it('holds for TOKEN_TABLE entries drawn at random', () => {
    fc.assert(
      fc.property(fc.constantFrom(...TOKEN_TABLE), entry => {
        checkEntry(entry)
      }),
      { numRuns: 200 },
    )
  })

  it('holds for every one of the 76 TOKEN_TABLE entries', () => {
    expect(TOKEN_TABLE).toHaveLength(76)
    for (const entry of TOKEN_TABLE) checkEntry(entry)
  })
})
