/**
 * Generic `DialectPlugin` conformance suite (checksum-engine Req 9.5).
 *
 * Every dialect plugin must pass these properties for its own declared
 * checksum. Each property has its own registration function so that each
 * property test file (`test/properties/p04`-`p07`) registers exactly one of
 * them; {@link runConformanceSuite} registers all four for a dialect that
 * wants them in one file.
 *
 * - {@link conformanceCodeShape}: Property 4, code shape (Req 2.2, 2.5).
 * - {@link conformanceListingRoundTrip}: Property 5, listing round trip
 *   (Req 2.3, 2.7, 5.2).
 * - {@link conformanceTokenizeCrunch}: Property 6, tokenize equals crunch
 *   (Req 2.4).
 * - {@link conformanceDeterminism}: Property 7, determinism and purity
 *   (Req 2.6).
 *
 * The generators below are the design's shared generators. They produce only
 * Revenant's own random BASIC-shaped text, never listing text.
 *
 * @packageDocumentation
 */
import fc from 'fast-check'
import {
  crunch,
  MVP_CHARSET_MAX,
  MVP_CHARSET_MIN,
  type DialectPlugin,
} from '@revenant/core'
import { describe, expect, it } from 'vitest'

/** Runs per conformance property; the design requires at least 100. */
export const CONFORMANCE_NUM_RUNS = 200

/** Highest BASIC line number a listing line may carry. */
const MAX_LINE_NO = 63999

/** Longest generated program text, in characters. */
const MAX_TEXT_LENGTH = 80

// ---------------------------------------------------------------------------
// Shared generators
// ---------------------------------------------------------------------------

/** A character in MVP_Charset, `$20`-`$5F`. */
export const mvpChar: fc.Arbitrary<string> = fc
  .integer({ min: MVP_CHARSET_MIN, max: MVP_CHARSET_MAX })
  .map(c => String.fromCharCode(c))

/** An MVP_Charset character other than the quotation mark. */
const mvpCharNoQuote: fc.Arbitrary<string> = mvpChar.filter(c => c !== '"')

/** Typed program text: 0-80 MVP_Charset characters. */
export const mvpText: fc.Arbitrary<string> = fc
  .array(mvpChar, { maxLength: MAX_TEXT_LENGTH })
  .map(chars => chars.join(''))

/**
 * Program text biased to contain balanced `"..."` segments, so behaviour
 * inside and outside quotation marks is both exercised. At most 4 segments of
 * at most 18 characters plus 2 quotes keeps the text within 80 characters.
 */
export const quotedMvpText: fc.Arbitrary<string> = fc
  .array(
    fc.tuple(
      fc.boolean(),
      fc.array(mvpCharNoQuote, { maxLength: 18 }).map(chars => chars.join('')),
    ),
    { maxLength: 4 },
  )
  .map(segments =>
    segments.map(([quoted, body]) => (quoted ? `"${body}"` : body)).join(''),
  )

/**
 * Program text valid for any dialect: plain or quote-biased MVP_Charset
 * text with leading and trailing spaces removed. MVP_Charset has no tab, CR
 * or LF, so the result has no leading or trailing whitespace and no line
 * break. Typed text never starts with a space a dialect would have to
 * interpret, and never ends with one the C64 screen editor would drop.
 */
export const programText: fc.Arbitrary<string> = fc
  .oneof(mvpText, quotedMvpText)
  .map(text => text.trim())

/** A BASIC line number, 0-63999. */
export const lineNo: fc.Arbitrary<number> = fc.integer({
  min: 0,
  max: MAX_LINE_NO,
})

/** A generated line: a line number and its program text. */
export const line: fc.Arbitrary<{ lineNo: number; text: string }> = fc.record({
  lineNo,
  text: programText,
})

/**
 * Program text that fits the Listing_Layout's text column: no leading,
 * trailing or doubled spaces (design, Property 5). Built from
 * {@link programText} by collapsing each run of spaces to one.
 */
export const listingText: fc.Arbitrary<string> = programText.map(text =>
  text.replace(/ {2,}/g, ' '),
)

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

/**
 * Property 4: for all generated lines, `plugin.checksum(lineNo, text)` is
 * exactly `codeLength` characters, each a member of `plugin.codeAlphabet`.
 * Length is counted in code points, as core's `parseListingLine` does.
 */
export function conformanceCodeShape(
  plugin: DialectPlugin,
  codeLength: number,
): void {
  describe(`${plugin.id} conformance, Property 4: code shape`, () => {
    it(`checksum returns ${String(codeLength)} characters from codeAlphabet`, () => {
      const alphabet = new Set(plugin.codeAlphabet)
      fc.assert(
        fc.property(line, ({ lineNo, text }) => {
          const chars = Array.from(plugin.checksum(lineNo, text))
          expect(chars).toHaveLength(codeLength)
          for (const c of chars) expect(alphabet.has(c)).toBe(true)
        }),
        { numRuns: CONFORMANCE_NUM_RUNS },
      )
    })
  })
}

/**
 * Property 5: for all generated `lineNo` and Listing_Layout text, formatting
 * `${lineNo} ${text} ${code}` with the plugin's own code for that line and
 * parsing it with `plugin.parseListingLine` yields equal `lineNo`, `text` and
 * `code`. `codeLength` is unused here; it is accepted so every registration
 * function has the same signature.
 */
export function conformanceListingRoundTrip(
  plugin: DialectPlugin,
  codeLength: number,
): void {
  void codeLength
  describe(`${plugin.id} conformance, Property 5: listing round trip`, () => {
    it('parseListingLine round-trips a formatted `${lineNo} ${text} ${code}` line', () => {
      fc.assert(
        fc.property(lineNo, listingText, (n, text) => {
          const code = plugin.checksum(n, text)
          const parsed = plugin.parseListingLine(`${String(n)} ${text} ${code}`)
          expect(parsed).not.toBeNull()
          expect({
            lineNo: parsed?.lineNo,
            text: parsed?.text,
            code: parsed?.code,
          }).toStrictEqual({
            lineNo: n,
            text,
            code,
          })
        }),
        { numRuns: CONFORMANCE_NUM_RUNS },
      )
    })
  })
}

/**
 * Property 6: for all MVP_Charset program text, `plugin.tokenize(text)` is
 * byte-for-byte equal to `@revenant/core`'s `crunch(text)`. `codeLength` is
 * unused; see {@link conformanceListingRoundTrip}.
 */
export function conformanceTokenizeCrunch(
  plugin: DialectPlugin,
  codeLength: number,
): void {
  void codeLength
  describe(`${plugin.id} conformance, Property 6: tokenize equals crunch`, () => {
    it('tokenize(text) equals crunch(text) for MVP_Charset text', () => {
      fc.assert(
        fc.property(programText, text => {
          expect(Array.from(plugin.tokenize(text))).toStrictEqual(
            Array.from(crunch(text)),
          )
        }),
        { numRuns: CONFORMANCE_NUM_RUNS },
      )
    })
  })
}

/**
 * Property 7: for all generated lines, two calls to
 * `plugin.checksum(lineNo, text)` return equal strings and leave the
 * arguments unchanged. A checksum of a second, unrelated line is computed
 * between the two calls, so state carried from one call to the next would
 * show up as a mismatch. `codeLength` is unused; see
 * {@link conformanceListingRoundTrip}.
 */
export function conformanceDeterminism(
  plugin: DialectPlugin,
  codeLength: number,
): void {
  void codeLength
  describe(`${plugin.id} conformance, Property 7: determinism and purity`, () => {
    it('checksum returns equal codes on repeated calls and leaves its arguments unchanged', () => {
      fc.assert(
        fc.property(line, line, (a, b) => {
          const before = { lineNo: a.lineNo, text: a.text }
          const first = plugin.checksum(a.lineNo, a.text)
          plugin.checksum(b.lineNo, b.text)
          const second = plugin.checksum(a.lineNo, a.text)
          expect(second).toBe(first)
          expect({ lineNo: a.lineNo, text: a.text }).toStrictEqual(before)
        }),
        { numRuns: CONFORMANCE_NUM_RUNS },
      )
    })
  })
}

/**
 * Registers the whole conformance suite (Properties 4-7) against `plugin`,
 * whose codes are `codeLength` characters long (Req 9.5).
 */
export function runConformanceSuite(
  plugin: DialectPlugin,
  codeLength: number,
): void {
  conformanceCodeShape(plugin, codeLength)
  conformanceListingRoundTrip(plugin, codeLength)
  conformanceTokenizeCrunch(plugin, codeLength)
  conformanceDeterminism(plugin, codeLength)
}
