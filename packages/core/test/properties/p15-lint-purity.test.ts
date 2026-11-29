// Feature: basic-core, Property 15: Lint purity and determinism
//
// For all input strings (mvpString, safeLine, and arbitrary Unicode including
// characters outside MVP_Charset and lone surrogates), lint never throws, two
// successive lint(text) calls return deeply-equal but distinct arrays, the
// input string is unchanged, and no state leaks between calls.
//
// **Validates: Requirements 8.9, 8.1**
// - 8.9: the Linter performs no I/O, does not mutate its argument or any state
//        shared between calls, and returns deeply equal results for repeated
//        calls with the same text.
// - 8.1: the Linter accepts any string and returns a list without throwing.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { lint, type LintIssue } from '../../src/lint'
import { MAX_LINE_LENGTH, mvpChar, mvpString, safeLine } from '../arbitraries'

const RUNS = { numRuns: 300 }

/** A lone UTF-16 surrogate (high or low), never part of a valid pair. */
const loneSurrogate = fc
  .integer({ min: 0xd800, max: 0xdfff })
  .map(u => String.fromCharCode(u))

/** One UTF-16 unit outside MVP_Charset ($20-$5F), surrogates excluded. */
const nonMvpUnit = fc
  .oneof(
    fc.integer({ min: 0x00, max: 0x1f }),
    fc.integer({ min: 0x60, max: 0xd7ff }),
    fc.integer({ min: 0xe000, max: 0xffff }),
  )
  .map(u => String.fromCharCode(u))

/** MVP_Charset text with non-MVP characters and lone surrogates mixed in. */
const mixedString = fc.string({
  unit: fc.oneof(
    { weight: 6, arbitrary: mvpChar },
    { weight: 2, arbitrary: nonMvpUnit },
    { weight: 1, arbitrary: loneSurrogate },
    { weight: 1, arbitrary: fc.constantFrom('😀', '\u{1F4A9}', 'é', 'π') },
  ),
  maxLength: MAX_LINE_LENGTH,
})

/** Any lint input: MVP text, well-formed lines, and arbitrary Unicode. */
const anyText = fc.oneof(
  mvpString,
  safeLine,
  mixedString,
  fc.string({ unit: 'binary', maxLength: MAX_LINE_LENGTH }),
  fc.string({ unit: 'grapheme', maxLength: MAX_LINE_LENGTH }),
)

/** Deep, independent copy of a lint result (plain data only). */
function snapshot(issues: readonly LintIssue[]): LintIssue[] {
  return issues.map(issue => ({ ...issue }))
}

/** Mutate a lint result in every way available to a caller. */
function vandalize(issues: LintIssue[]): void {
  for (const issue of issues) {
    if (Object.isFrozen(issue)) continue
    const mutable = issue as { -readonly [K in keyof LintIssue]: unknown }
    mutable.offset = -1
    mutable.message = ''
    mutable.category = 'bogus'
    mutable.severity = 'bogus'
  }
  if (Object.isFrozen(issues)) return
  issues.reverse()
  issues.push({
    severity: 'error',
    category: 'tokenize-failure',
    message: 'injected',
    offset: 0,
  })
}

describe('Property 15: Lint purity and determinism', () => {
  it('never throws and repeated calls return deeply-equal, distinct arrays', () => {
    fc.assert(
      fc.property(anyText, text => {
        const copy = text.slice()
        let first: LintIssue[] = []
        let second: LintIssue[] = []
        expect(() => {
          first = lint(text)
          second = lint(text)
        }).not.toThrow()
        expect(Array.isArray(first)).toBe(true)
        expect(second).toEqual(first)
        expect(second).not.toBe(first)
        expect(text).toBe(copy)
      }),
      RUNS,
    )
  })

  it('interleaved calls do not leak state: lint(a), lint(b), lint(a)', () => {
    fc.assert(
      fc.property(anyText, anyText, (a, b) => {
        const fresh = snapshot(lint(a))
        const forB = snapshot(lint(b))
        expect(lint(a)).toEqual(fresh)
        expect(lint(b)).toEqual(forB)
        expect(lint(a)).toEqual(fresh)
      }),
      RUNS,
    )
  })

  it('mutating a returned result does not affect later results', () => {
    fc.assert(
      fc.property(anyText, anyText, (a, b) => {
        const fresh = snapshot(lint(a))
        vandalize(lint(a))
        vandalize(lint(b))
        expect(lint(a)).toEqual(fresh)
      }),
      RUNS,
    )
  })
})
