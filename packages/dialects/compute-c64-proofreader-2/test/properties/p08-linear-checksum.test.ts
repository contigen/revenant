// Feature: repair-loop, Property 11: Linear checksum agrees with the checksum.
// For all line numbers 0-63999 and MVP_Charset texts,
// `codeOf(analyse(lineNo, text).total)` equals `checksum(lineNo, text)`, and
// for any single non-structural substitution the delta-updated total maps to
// the same code as a full recompute.
//
// **Validates: Requirements 8.2, 8.3, 8.4**
// - 8.2: the plugin's `linearChecksum` has modulus 65536, structural
//   characters space and `"`, one weight per UTF-16 code unit, and `codeOf`
//   agrees with `checksum`.
// - 8.3: `codeOf(analyse(lineNo, text).total) === checksum(lineNo, text)`.
// - 8.4: substituting a character that is neither a space nor `"` (old and
//   new) at index i changes the total by (new - old) x weights[i] mod 65536.
//
// Texts are generated over MVP_Charset with spaces and quotation marks
// weighted up, so quoted segments, unclosed quotes and trailing spaces all
// occur. All text is generated; none is a magazine listing.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { checksum } from '../../checksum'
import { computeC64Proofreader2 } from '../../index'

const NUM_RUNS = 300

const SPACE = 0x20
const QUOTE = 0x22

/** MVP_Charset ($20-$5F) characters, filtered by `keep`. */
function charsWhere(keep: (code: number) => boolean): string[] {
  const out: string[] = []
  for (let c = 0x20; c <= 0x5f; c++) if (keep(c)) out.push(String.fromCharCode(c))
  return out
}

/** Characters that are not Structural_Characters (not a space, not `"`). */
const PLAIN_CHARS = charsWhere((c) => c !== SPACE && c !== QUOTE)

const lineNoArb = fc.oneof(
  fc.integer({ min: 0, max: 63999 }),
  fc.constantFrom(0, 9, 10, 255, 256, 9999, 10000, 63999),
)

const unitArb = fc.oneof(
  { arbitrary: fc.constant(' '), weight: 2 },
  { arbitrary: fc.constant('"'), weight: 1 },
  { arbitrary: fc.constantFrom(...PLAIN_CHARS), weight: 6 },
)
// Up to 100 characters so long lines wrap the 16-bit total.
const textArb = fc.string({ unit: unitArb, maxLength: 100 })

const linear = computeC64Proofreader2.linearChecksum

describe('Property 11: Linear checksum agrees with the checksum', () => {
  it('is provided by the plugin with modulus 65536 and space and quote as structural', () => {
    expect(linear).toBeDefined()
    expect(linear?.modulus).toBe(65536)
    expect([...(linear?.structural ?? '')].sort()).toEqual([' ', '"'])
  })

  it('codeOf(analyse) equals checksum, and a non-structural delta equals a full recompute', () => {
    if (linear === undefined) throw new Error('linearChecksum is missing')
    const { modulus, analyse, codeOf } = linear
    fc.assert(
      fc.property(
        lineNoArb,
        textArb,
        fc.nat(),
        fc.constantFrom(...PLAIN_CHARS),
        (lineNo, text, pick, replacement) => {
          const base = analyse(lineNo, text)
          expect(base.weights).toHaveLength(text.length)
          expect(Number.isInteger(base.total)).toBe(true)
          expect(base.total).toBeGreaterThanOrEqual(0)
          expect(base.total).toBeLessThan(modulus)
          expect(codeOf(base.total)).toBe(checksum(lineNo, text))

          // A single substitution at an index whose old character is not
          // structural, by a character that is not structural either.
          const plainIndices: number[] = []
          for (let i = 0; i < text.length; i++) {
            const c = text.charCodeAt(i)
            if (c !== SPACE && c !== QUOTE) plainIndices.push(i)
          }
          if (plainIndices.length === 0) return
          const i = plainIndices[pick % plainIndices.length] ?? 0
          const oldValue = text.charCodeAt(i)
          const newValue = replacement.charCodeAt(0)
          const substituted = text.slice(0, i) + replacement + text.slice(i + 1)

          const weight = base.weights[i] ?? 0
          const delta = (((newValue - oldValue) * weight) % modulus + modulus) % modulus
          const updated = (base.total + delta) % modulus

          expect(updated).toBe(analyse(lineNo, substituted).total)
          expect(codeOf(updated)).toBe(checksum(lineNo, substituted))
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})
