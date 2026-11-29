import { describe, expect, it } from 'vitest'
import {
  CATEGORY_ORDER,
  lint,
  lintOk,
  SEVERITY_BY_CATEGORY,
  type LintCategory,
  type LintIssue,
  type LintSeverity,
} from '../src/lint'
import { MVP_CHARSET_MAX, MVP_CHARSET_MIN } from '../src/tokenize'

/** An issue without its message, for exact comparison of full issue lists. */
type Shape = [LintSeverity, LintCategory, number]

/**
 * The full issue list as `[severity, category, offset]` triples, after
 * checking that every message is non-empty (Req 8.1).
 */
function shapes(text: string): Shape[] {
  const issues = lint(text)
  for (const issue of issues) {
    expect(issue.message.length).toBeGreaterThan(0)
  }
  return issues.map(issue => [issue.severity, issue.category, issue.offset])
}

function isSorted(issues: readonly LintIssue[]): boolean {
  return issues.every((issue, k) => {
    const prev = issues[k - 1]
    if (prev === undefined) {
      return true
    }
    if (prev.offset !== issue.offset) {
      return prev.offset < issue.offset
    }
    return (
      CATEGORY_ORDER.indexOf(prev.category) <=
      CATEGORY_ORDER.indexOf(issue.category)
    )
  })
}

describe('lint examples (Req 8.2, 8.4, 8.7, 8.8, 8.10)', () => {
  it('reports SCORE=1 at offset 2, where the OR token follows SC (Req 8.10)', () => {
    expect(shapes('SCORE=1')).toEqual([['error', 'invalid-variable-name', 2]])
    expect(lintOk('SCORE=1')).toBe(false)
  })

  it('returns [] for the empty string and a leading or trailing colon (Req 8.2)', () => {
    expect(lint('')).toEqual([])
    expect(lint(':PRINT')).toEqual([])
    expect(lint('PRINT:')).toEqual([])
    expect(lintOk('')).toBe(true)
  })

  it('returns [] for parentheses inside Quoted_Text (Req 8.2)', () => {
    expect(lint('PRINT"(("')).toEqual([])
    expect(lint('PRINT "HELLO"')).toEqual([])
  })

  it('warns once at the opening quote of an unterminated string (Req 8.4)', () => {
    expect(shapes('PRINT"HI')).toEqual([['warning', 'unterminated-quote', 5]])
    expect(lintOk('PRINT"HI')).toBe(true)
  })

  it('warns once at the second colon of an empty statement (Req 8.7)', () => {
    expect(shapes('A=1::B=2')).toEqual([['warning', 'empty-statement', 4]])
    expect(lintOk('A=1::B=2')).toBe(true)
  })

  it('reports a misplaced type suffix once, at its offset (Req 8.8)', () => {
    expect(shapes('A$%')).toEqual([['error', 'invalid-variable-name', 2]])
    expect(shapes('12$')).toEqual([['error', 'invalid-variable-name', 2]])
    expect(shapes('PRINT$')).toEqual([['error', 'invalid-variable-name', 5]])
  })
})

describe('lint issue model and ordering (Req 8.1, 8.11)', () => {
  it('documents a fixed category order and fixed severities', () => {
    expect(CATEGORY_ORDER).toEqual([
      'illegal-character',
      'tokenize-failure',
      'unbalanced-paren',
      'invalid-variable-name',
      'unterminated-quote',
      'empty-statement',
    ])
    expect(SEVERITY_BY_CATEGORY).toEqual({
      'tokenize-failure': 'error',
      'illegal-character': 'error',
      'unbalanced-paren': 'error',
      'invalid-variable-name': 'error',
      'unterminated-quote': 'warning',
      'empty-statement': 'warning',
    })
  })

  // Equal offsets across categories occur only for a character that both
  // ends a statement-leading variable name (Req 8.10) and is itself a `)` or
  // `"`. Other pairs cannot share an offset: illegal-character suppresses the
  // acceptance-conditioned invalid-variable-name checks, empty-statement sits
  // on a colon that follows another colon (so no variable name precedes it),
  // and the remaining categories sit on different characters.
  it('orders unbalanced-paren before invalid-variable-name at equal offsets', () => {
    expect(shapes('A)')).toEqual([
      ['error', 'unbalanced-paren', 1],
      ['error', 'invalid-variable-name', 1],
    ])
    expect(shapes('PRINT"(":A)')).toEqual([
      ['error', 'unbalanced-paren', 10],
      ['error', 'invalid-variable-name', 10],
    ])
  })

  it('orders invalid-variable-name before unterminated-quote at equal offsets', () => {
    // The quote scanner runs first, so this order comes from the sort.
    expect(shapes('A"')).toEqual([
      ['error', 'invalid-variable-name', 1],
      ['warning', 'unterminated-quote', 1],
    ])
  })

  it('sorts multi-issue lines by offset, then CATEGORY_ORDER', () => {
    expect(shapes('X$)"')).toEqual([
      ['error', 'unbalanced-paren', 2],
      ['error', 'invalid-variable-name', 2],
      ['warning', 'unterminated-quote', 3],
    ])
    expect(shapes('\u00E9"A')).toEqual([
      ['error', 'illegal-character', 0],
      ['warning', 'unterminated-quote', 1],
    ])
    for (const text of [
      'A)::B"',
      'A(:B)::C$%"',
      'PRINT ((:X")',
      '\tX~Y{',
      'A\u00E9::(',
    ]) {
      const issues = lint(text)
      expect(issues.length).toBeGreaterThan(1)
      expect(isSorted(issues)).toBe(true)
    }
  })
})

describe('lint charset handling (Req 8.3, 8.6)', () => {
  it('reports one illegal-character error per character, anywhere', () => {
    const text = 'a"b"REMc'
    expect(shapes(text)).toEqual([
      ['error', 'illegal-character', 0],
      ['error', 'illegal-character', 2],
      ['error', 'illegal-character', 7],
    ])
    expect(lintOk(text)).toBe(false)
  })

  it('treats a surrogate pair as one character at its high surrogate', () => {
    const issues = lint('A\u{1F600}B\uD800')
    expect(issues.map(issue => issue.offset)).toEqual([1, 4])
    expect(issues[0]?.message).toContain('U+1F600')
  })

  // The current Tokenizer throws only CharsetError (for characters outside
  // MVP_Charset) and RangeError (for a bad escape handler, which lint does
  // not pass), so the tokenize-failure issue cannot occur for MVP text.
  it('never reports tokenize-failure for all-MVP lines', () => {
    let everyChar = ''
    for (let c = MVP_CHARSET_MIN; c <= MVP_CHARSET_MAX; c += 1) {
      everyChar += String.fromCharCode(c)
    }
    for (const text of [
      everyChar,
      everyChar.split('').reverse().join(''),
      '?#1:PRINT#1',
      'DATA "A:B",C:REM "((',
      'IF A THEN LET B=CHR$(65)::',
      '"""',
      '((((',
      '$%$%',
    ]) {
      const categories = lint(text).map(issue => issue.category)
      expect(categories).not.toContain('tokenize-failure')
    }
  })
})

describe('lint purity (Req 8.9)', () => {
  it('is deterministic, returns fresh arrays and does not throw', () => {
    const text = 'A\u00E9:B'
    const first = lint(text)
    const second = lint(text)
    expect(second).toEqual(first)
    expect(second).not.toBe(first)
    expect(text).toBe('A\u00E9:B')
    expect(() => lint('\u0000\uFFFF\uDFFF')).not.toThrow()
  })
})
