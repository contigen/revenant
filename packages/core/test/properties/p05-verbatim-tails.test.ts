// Feature: basic-core, Property 5: Quote / REM / DATA tails are copied verbatim
//
// For all mvpString payloads with no embedded closing delimiter:
// (a) crunch('"' + payload + '"') holds the payload's ASCII bytes unchanged
//     between the two $22 bytes;
// (b) crunch('REM ' + payload) emits $8F $20 then the payload's bytes verbatim
//     (quotes, colons and `?` literal);
// (c) crunch('DATA ' + payloadNoColon) emits $83 $20 then the payload's bytes
//     verbatim, with no keyword matching inside.
//
// **Validates: Requirements 3.2, 3.3, 3.4, 3.8**
// - 3.2: Quoted_Text is copied verbatim, including both `"`.
// - 3.3: DATA emits $83 and copies the DATA_Tail verbatim.
// - 3.4: REM emits $8F and copies every remaining character verbatim.
// - 3.8: `?` inside Quoted_Text, a DATA_Tail or a REM_Tail stays $3F.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { crunch } from '../../src/tokenize'
import { keywordText, mvpString } from '../arbitraries'

const RUNS = { numRuns: 200 }

const QUOTE = 0x22
const SPACE = 0x20
const TOKEN_DATA = 0x83
const TOKEN_REM = 0x8f

/** ASCII bytes of an MVP_Charset string (each character is one byte). */
function ascii(s: string): number[] {
  return Array.from(s, c => c.charCodeAt(0))
}

/**
 * Payload source: plain `mvpString`s, plus `mvpString`s interleaved with
 * keyword spellings and `?` so that the "no keyword matching" and literal `?`
 * parts of the property are exercised often, not only by chance.
 */
const payload: fc.Arbitrary<string> = fc.oneof(
  mvpString,
  fc
    .array(fc.oneof(mvpString, keywordText, fc.constant('?')), {
      maxLength: 8,
    })
    .map(parts => parts.join('').slice(0, 80)),
)

/** Quote payload: no closing `"`. */
const quotePayload = payload.map(s => s.replaceAll('"', ''))

/** DATA payload: no `:`, so no colon can end the DATA_Tail. */
const dataPayload = payload.map(s => s.replaceAll(':', ''))

describe('Property 5: Quote / REM / DATA tails are copied verbatim', () => {
  it('(a) quoted text is copied verbatim between the two $22 bytes', () => {
    fc.assert(
      fc.property(quotePayload, p => {
        expect(Array.from(crunch(`"${p}"`))).toEqual([
          QUOTE,
          ...ascii(p),
          QUOTE,
        ])
      }),
      RUNS,
    )
  })

  it('(b) REM tail is copied verbatim to end of line', () => {
    fc.assert(
      fc.property(payload, p => {
        expect(Array.from(crunch(`REM ${p}`))).toEqual([
          TOKEN_REM,
          SPACE,
          ...ascii(p),
        ])
      }),
      RUNS,
    )
  })

  it('(c) DATA tail without a colon is copied verbatim', () => {
    fc.assert(
      fc.property(dataPayload, p => {
        expect(Array.from(crunch(`DATA ${p}`))).toEqual([
          TOKEN_DATA,
          SPACE,
          ...ascii(p),
        ])
      }),
      RUNS,
    )
  })
})
