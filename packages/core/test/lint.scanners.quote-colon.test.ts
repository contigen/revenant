import { describe, expect, it } from 'vitest'
import { lint, lintOk, type LintCategory } from '../src/lint'

function offsetsOf(text: string, category: LintCategory): number[] {
  return lint(text)
    .filter((issue) => issue.category === category)
    .map((issue) => issue.offset)
}

describe('unterminated-quote scanner (Req 8.4, 8.2)', () => {
  it('warns once at the last quote when the count is odd', () => {
    expect(lint('PRINT"HI')).toEqual([
      {
        severity: 'warning',
        category: 'unterminated-quote',
        message: expect.any(String),
        offset: 5,
      },
    ])
    expect(offsetsOf('PRINT"A"B"', 'unterminated-quote')).toEqual([9])
    // A warning does not fail lint.
    expect(lintOk('PRINT"HI')).toBe(true)
  })

  it('ignores quotes in the REM tail and balanced quotes', () => {
    expect(lint('REM "')).toEqual([])
    expect(lint('PRINT"A":REM "')).toEqual([])
    expect(lint('PRINT "A" "B"')).toEqual([])
  })

  it('counts quotes nested in a DATA tail', () => {
    expect(offsetsOf('DATA "A:B', 'unterminated-quote')).toEqual([5])
    expect(lint('DATA "A:B":PRINT 1')).toEqual([])
  })

  it('treats REM inside quoted text as text, not a REM tail', () => {
    expect(offsetsOf('PRINT"REM"X"', 'unterminated-quote')).toEqual([11])
  })

  it('still runs when the text has illegal characters', () => {
    expect(offsetsOf('PRINT"h', 'unterminated-quote')).toEqual([5])
  })
})

describe('empty-statement scanner (Req 8.7, 8.2)', () => {
  it('warns at the second colon of a pair separated only by spaces', () => {
    expect(lint('A=1::B=2')).toEqual([
      {
        severity: 'warning',
        category: 'empty-statement',
        message: expect.any(String),
        offset: 4,
      },
    ])
    expect(offsetsOf('A=1: :B=2', 'empty-statement')).toEqual([5])
    expect(offsetsOf('A::::B', 'empty-statement')).toEqual([2, 3, 4])
  })

  it('ignores colons in quoted text, REM tails and nested DATA quotes', () => {
    expect(lint('PRINT":::"')).toEqual([])
    expect(lint('REM ::')).toEqual([])
    expect(lint('DATA ":",":"')).toEqual([])
  })

  it('counts the colon that ends a DATA tail', () => {
    expect(offsetsOf('DATA 1::2', 'empty-statement')).toEqual([7])
  })

  it('accepts a single leading or trailing colon', () => {
    expect(lint(':A=1')).toEqual([])
    expect(lint('A=1:')).toEqual([])
    expect(lint(':')).toEqual([])
  })

  it('does not join colons across an illegal character', () => {
    expect(offsetsOf(':h:', 'empty-statement')).toEqual([])
    expect(offsetsOf('h::', 'empty-statement')).toEqual([2])
  })
})
