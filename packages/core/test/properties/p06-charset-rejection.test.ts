// Feature: basic-core, Property 6: For all strings containing at least one non-MVP_Charset character, crunch throws CharsetError whose offset/codePoint identify the first offending character, and emits no bytes. For all all-MVP_Charset strings, crunch does not throw a CharsetError.
// **Validates: Requirements 5.2, 5.3**
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { CharsetError, crunch } from '../../src/tokenize'
import { mvpString } from '../arbitraries'

const RUNS = { numRuns: 200 }

/**
 * One character outside MVP_Charset (`$20`–`$5F`), covering every class
 * named in Req 5.3. Code points above `$7F` exclude surrogates, so the
 * offender is always one whole code point and an arbitrary tail cannot pair
 * with it.
 */
const offender: fc.Arbitrary<string> = fc.oneof(
  fc.integer({ min: 0x61, max: 0x7a }).map(cp => String.fromCharCode(cp)),
  fc.constantFrom('{', '}', '`', '|', '~', '\x7f', '\t', '\r', '\n', 'π'),
  fc.integer({ min: 0x00, max: 0x1f }).map(cp => String.fromCharCode(cp)),
  fc
    .integer({ min: 0x80, max: 0x10ffff })
    .filter(cp => cp < 0xd800 || cp > 0xdfff)
    .map(cp => String.fromCodePoint(cp)),
)

/** Arbitrary tail: MVP text, any Unicode text, or a mix (may hold more offenders). */
const tail: fc.Arbitrary<string> = fc.oneof(
  mvpString,
  fc.string({ unit: 'binary', maxLength: 40 }),
  fc
    .array(fc.oneof(mvpString, offender), { maxLength: 6 })
    .map(parts => parts.join('')),
)

describe('Property 6: charset rejection is precise (Req 5.2, 5.3)', () => {
  it('reports offset and code point of the first offender and returns no bytes (Req 5.3)', () => {
    fc.assert(
      fc.property(mvpString, offender, tail, (prefix, bad, rest) => {
        const text = prefix + bad + rest
        let result: Uint8Array | undefined
        let thrown: unknown
        try {
          result = crunch(text)
        } catch (error) {
          thrown = error
        }
        expect(result).toBeUndefined()
        expect(thrown).toBeInstanceOf(CharsetError)
        const err = thrown as CharsetError
        expect(err.offset).toBe(prefix.length)
        expect(err.codePoint).toBe(bad.codePointAt(0))
      }),
      RUNS,
    )
  })

  it('never throws CharsetError for all-MVP_Charset input (Req 5.2)', () => {
    fc.assert(
      fc.property(mvpString, text => {
        expect(crunch(text)).toBeInstanceOf(Uint8Array)
      }),
      RUNS,
    )
  })
})
