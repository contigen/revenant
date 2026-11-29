import { describe, expect, it } from 'vitest'
import { lint, lintOk } from '../src/lint'

function parenOffsets(text: string): number[] {
  return lint(text)
    .filter((issue) => issue.category === 'unbalanced-paren')
    .map((issue) => issue.offset)
}

describe('unbalanced-paren scanner (Req 8.5, 8.2)', () => {
  it('reports an unmatched ( at its offset as an error', () => {
    expect(lint('A=(1')).toEqual([
      {
        severity: 'error',
        category: 'unbalanced-paren',
        message: expect.any(String),
        offset: 2,
      },
    ])
    expect(lintOk('A=(1')).toBe(false)
    expect(parenOffsets('A=((1)')).toEqual([2])
  })

  it('reports an unmatched ) at its offset', () => {
    expect(parenOffsets('A=1)')).toEqual([3])
  })

  it('balances each statement separately', () => {
    expect(parenOffsets('A=(1):B=2)')).toEqual([9])
    expect(parenOffsets('A=(1:B=2)')).toEqual([2, 8])
  })

  it('ignores parentheses in quoted text, DATA tails and REM tails', () => {
    expect(lint('PRINT"(("')).toEqual([])
    expect(lint('DATA (,(')).toEqual([])
    expect(lint('REM ((')).toEqual([])
  })

  it('counts the ( inside the TAB( and SPC( tokens', () => {
    expect(lint('PRINT TAB(5)')).toEqual([])
    expect(parenOffsets('PRINT SPC(')).toEqual([9])
    expect(parenOffsets('PRINT TAB(5))')).toEqual([12])
  })

  it('accepts function calls whose keyword has no parenthesis', () => {
    expect(lint('X=CHR$(65)')).toEqual([])
  })
})
