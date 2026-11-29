// Feature: basic-core, Property 21: Listing-parser final-token rule
//
// For all raw lines whose text portion ends in a token (and possibly several)
// that is itself all code-alphabet characters of the code length,
// parseListingLine assigns only the final token to `code` and every earlier
// token after the line number to `text` (e.g. `10 GOTO AB CD` → text
// `GOTO AB`, code `CD`). Conversely, when the final token is not a valid code
// token the result is null, even if an earlier token is a valid code token
// (e.g. `10 PRINT AB X1` → null).
//
// **Validates: Requirements 9.4**
// - 9.4: only the final token is the code; every earlier token after the
//   line number goes to `text`, even when the text's last token also consists
//   only of code-alphabet characters; `10 PRINT AB X1` yields null.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { parseListingLine } from '../../src/listing'

const RUNS = { numRuns: 200 }

/** Printable ASCII other than space: the pool for alphabets and text tokens. */
const POOL = Array.from({ length: 0x7e - 0x21 + 1 }, (_, i) =>
  String.fromCharCode(0x21 + i),
)

/** A code configuration: a non-empty alphabet of distinct characters and a length 1–8. */
interface CodeConfig {
  alphabet: string
  codeLength: number
}

const codeConfig: fc.Arbitrary<CodeConfig> = fc.record({
  alphabet: fc
    .uniqueArray(fc.constantFrom(...POOL), { minLength: 1, maxLength: 16 })
    .map(cs => cs.join('')),
  codeLength: fc.integer({ min: 1, max: 8 }),
})

/** A token of `length` characters drawn from `alphabet`. */
function alphabetToken(alphabet: string, length: number): fc.Arbitrary<string> {
  return fc
    .array(fc.constantFrom(...alphabet), {
      minLength: length,
      maxLength: length,
    })
    .map(cs => cs.join(''))
}

/** A valid code token for the configuration. */
function codeToken(cfg: CodeConfig): fc.Arbitrary<string> {
  return alphabetToken(cfg.alphabet, cfg.codeLength)
}

/** An arbitrary non-whitespace token (may or may not look like a code). */
const plainToken: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...POOL), { minLength: 1, maxLength: 8 })
  .map(cs => cs.join(''))

/** A run of 1–3 spaces or tabs separating two tokens. */
const separator: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(' ', '\t'), { minLength: 1, maxLength: 3 })
  .map(cs => cs.join(''))

/** Optional leading or trailing whitespace removed by the parser's trim. */
const edge: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(' ', '\t', '\r', '\n'), { maxLength: 3 })
  .map(cs => cs.join(''))

/** A line number value 0–63999 and its token, possibly zero-padded to 5 digits. */
const lineNumber: fc.Arbitrary<{ value: number; token: string }> = fc
  .tuple(fc.integer({ min: 0, max: 63999 }), fc.boolean())
  .map(([value, pad]) => ({
    value,
    token: pad ? String(value).padStart(5, '0') : String(value),
  }))

/**
 * Text tokens that end in 1–3 valid code tokens, preceded by 0–3 tokens that
 * are a mix of plain tokens and further code tokens.
 */
function textTokensEndingInCodes(cfg: CodeConfig): fc.Arbitrary<string[]> {
  return fc
    .tuple(
      fc.array(fc.oneof(plainToken, codeToken(cfg)), { maxLength: 3 }),
      fc.array(codeToken(cfg), { minLength: 1, maxLength: 3 }),
    )
    .map(([head, codes]) => [...head, ...codes])
}

/** Text tokens containing at least one valid code token somewhere. */
function textTokensWithACode(cfg: CodeConfig): fc.Arbitrary<string[]> {
  return fc
    .tuple(
      fc.array(fc.oneof(plainToken, codeToken(cfg)), { maxLength: 2 }),
      codeToken(cfg),
      fc.array(fc.oneof(plainToken, codeToken(cfg)), { maxLength: 2 }),
    )
    .map(([before, code, after]) => [...before, code, ...after])
}

/**
 * A final token that is not a valid code token: either alphabet characters of
 * the wrong length (1–9, not `codeLength`), or the right length with at least
 * one character outside the alphabet.
 */
function invalidFinalToken(cfg: CodeConfig): fc.Arbitrary<string> {
  const outside = POOL.filter(c => !cfg.alphabet.includes(c))
  const wrongLength = fc
    .integer({ min: 1, max: 9 })
    .filter(n => n !== cfg.codeLength)
    .chain(n => alphabetToken(cfg.alphabet, n))
  const foreignChar = fc
    .tuple(
      fc.array(fc.constantFrom(...POOL), {
        minLength: cfg.codeLength - 1,
        maxLength: cfg.codeLength - 1,
      }),
      fc.constantFrom(...outside),
      fc.nat(),
    )
    .map(([rest, bad, pos]) => {
      const at = pos % cfg.codeLength
      return [...rest.slice(0, at), bad, ...rest.slice(at)].join('')
    })
  return fc.oneof(wrongLength, foreignChar)
}

/** Joins tokens with the given separators (`seps.length >= tokens.length - 1`). */
function joinTokens(tokens: string[], seps: string[]): string {
  return tokens.map((t, i) => (i === 0 ? t : seps[i - 1] + t)).join('')
}

/** A generated raw line and the `text` the parser should extract from it. */
interface Built {
  raw: string
  text: string
}

/** Builds a raw line from its parts, returning the raw line and the expected text. */
function build(
  lead: string,
  lineNo: string,
  textTokens: string[],
  finalToken: string,
  seps: string[],
  trail: string,
): Built {
  const all = [lineNo, ...textTokens, finalToken]
  const raw = lead + joinTokens(all, seps) + trail
  // Text = tokens 1..n-2 joined with the same separators they had in `raw`.
  const text = joinTokens(textTokens, seps.slice(1))
  return { raw, text }
}

const separators = fc.array(separator, { minLength: 8, maxLength: 8 })

describe('Property 21: Listing-parser final-token rule', () => {
  it('only the final token is the code when the text also ends in code-like tokens', () => {
    const scenario = codeConfig.chain(cfg =>
      fc.record({
        cfg: fc.constant(cfg),
        lead: edge,
        lineNo: lineNumber,
        textTokens: textTokensEndingInCodes(cfg),
        code: codeToken(cfg),
        seps: separators,
        trail: edge,
      }),
    )
    fc.assert(
      fc.property(
        scenario,
        ({ cfg, lead, lineNo, textTokens, code, seps, trail }) => {
          const { raw, text } = build(
            lead,
            lineNo.token,
            textTokens,
            code,
            seps,
            trail,
          )
          const result = parseListingLine(raw, cfg.alphabet, cfg.codeLength)
          expect(result).toEqual({ lineNo: lineNo.value, text, code })
          expect(result).not.toHaveProperty('confidence')
        },
      ),
      RUNS,
    )
  })

  it('returns null when the final token is not a valid code, even if an earlier token is', () => {
    const scenario = codeConfig.chain(cfg =>
      fc.record({
        cfg: fc.constant(cfg),
        lead: edge,
        lineNo: lineNumber,
        textTokens: textTokensWithACode(cfg),
        last: invalidFinalToken(cfg),
        seps: separators,
        trail: edge,
      }),
    )
    fc.assert(
      fc.property(
        scenario,
        ({ cfg, lead, lineNo, textTokens, last, seps, trail }) => {
          const { raw } = build(
            lead,
            lineNo.token,
            textTokens,
            last,
            seps,
            trail,
          )
          expect(parseListingLine(raw, cfg.alphabet, cfg.codeLength)).toBeNull()
        },
      ),
      RUNS,
    )
  })
})
