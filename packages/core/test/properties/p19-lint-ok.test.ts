// Feature: basic-core, Property 19: For all strings, lintOk(text) is true if and only if lint(text) contains zero issues of severity `error`.
//
// Also checked for every issue lint returns: its severity is the one Req 8.11
// fixes for its category, its message is a non-empty string, its offset is an
// integer in 0..text.length, and the list is sorted by ascending offset and
// then by CATEGORY_ORDER.
//
// **Validates: Requirements 8.11, 8.1**
// - 8.11: errors only for criteria 3, 5, 6, 8, 10; warnings only for 4, 7;
//   a line passes lint iff it has zero `error` issues.
// - 8.1: any string is accepted; each issue has severity `error` or
//   `warning`, a category, a non-empty message and an offset in
//   0..text.length; issues are ordered by offset, then category order.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { CATEGORY_ORDER, lint, lintOk } from '../../src/lint'
import { mvpString, safeLine } from '../arbitraries'

const RUNS = { numRuns: 300 }

/**
 * Severity per category, written out independently of the implementation's
 * SEVERITY_BY_CATEGORY so a wrong entry there is caught (Req 8.11).
 */
const EXPECTED_SEVERITY: Readonly<Record<string, 'error' | 'warning'>> = {
  'tokenize-failure': 'error', // Req 8.3
  'illegal-character': 'error', // Req 8.6
  'unbalanced-paren': 'error', // Req 8.5
  'invalid-variable-name': 'error', // Req 8.8, 8.10
  'unterminated-quote': 'warning', // Req 8.4
  'empty-statement': 'warning', // Req 8.7
}

/** One UTF-16 unit or code point outside MVP_Charset (`$20`–`$5F`). */
const nonMvpChar: fc.Arbitrary<string> = fc.oneof(
  fc.integer({ min: 0x00, max: 0x1f }).map(cp => String.fromCharCode(cp)),
  fc.integer({ min: 0x60, max: 0x7f }).map(cp => String.fromCharCode(cp)),
  fc.constantFrom('π', '£', '←', '↑', '\t', '\r', '\n'),
  // Lone surrogate halves: each is one illegal UTF-16 unit.
  fc.integer({ min: 0xd800, max: 0xdfff }).map(cp => String.fromCharCode(cp)),
  fc
    .integer({ min: 0x80, max: 0x10ffff })
    .filter(cp => cp < 0xd800 || cp > 0xdfff)
    .map(cp => String.fromCodePoint(cp)),
)

/** MVP and well-formed lines with non-MVP characters mixed in. */
const mixedLine: fc.Arbitrary<string> = fc
  .array(fc.oneof(mvpString, safeLine, nonMvpChar), { maxLength: 6 })
  .map(parts => parts.join(''))

/** Any input lint must accept (Req 8.1). */
const anyLine: fc.Arbitrary<string> = fc.oneof(
  mvpString,
  safeLine,
  mixedLine,
  fc.string({ unit: 'binary', maxLength: 80 }),
  fc.string({ unit: 'grapheme', maxLength: 40 }),
)

function checkIssues(text: string): void {
  const issues = lint(text)
  for (const issue of issues) {
    expect(Object.keys(EXPECTED_SEVERITY)).toContain(issue.category)
    expect(issue.severity).toBe(EXPECTED_SEVERITY[issue.category])
    expect(typeof issue.message).toBe('string')
    expect(issue.message.length).toBeGreaterThan(0)
    expect(Number.isInteger(issue.offset)).toBe(true)
    expect(issue.offset).toBeGreaterThanOrEqual(0)
    expect(issue.offset).toBeLessThanOrEqual(text.length)
  }
  for (let i = 1; i < issues.length; i++) {
    const a = issues[i - 1]!
    const b = issues[i]!
    const ordered =
      a.offset < b.offset ||
      (a.offset === b.offset &&
        CATEGORY_ORDER.indexOf(a.category) <= CATEGORY_ORDER.indexOf(b.category))
    expect(ordered, `issues ${i - 1} and ${i} out of order`).toBe(true)
  }
}

describe('Property 19: lintOk iff no error issues (Req 8.11, 8.1)', () => {
  it('lintOk(text) is true exactly when lint(text) has no error issue', () => {
    let passed = 0
    let failed = 0
    fc.assert(
      fc.property(anyLine, text => {
        const hasError = lint(text).some(issue => issue.severity === 'error')
        const ok = lintOk(text)
        expect(ok).toBe(!hasError)
        if (ok) passed++
        else failed++
      }),
      RUNS,
    )
    // Guard against a vacuous run: both outcomes must have been exercised.
    expect(passed).toBeGreaterThan(0)
    expect(failed).toBeGreaterThan(0)
  })

  it('every issue has the Req 8.11 severity, a message and an in-range offset, in sorted order', () => {
    fc.assert(fc.property(anyLine, checkIssues), RUNS)
  })
})
