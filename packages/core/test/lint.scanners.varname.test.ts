import { describe, expect, it } from 'vitest'
import { lint, lintOk } from '../src/lint'

function varnameOffsets(text: string): number[] {
  return lint(text)
    .filter(issue => issue.category === 'invalid-variable-name')
    .map(issue => issue.offset)
}

describe('type-suffix scanner (Req 8.8)', () => {
  it('reports a $ or % that does not follow a letter-led run', () => {
    expect(varnameOffsets('PRINT A$%')).toEqual([8])
    expect(varnameOffsets('PRINT 12$')).toEqual([8])
    expect(varnameOffsets('PRINT$')).toEqual([5])
    expect(varnameOffsets('PRINT A 1$')).toEqual([9])
    expect(lintOk('PRINT 12$')).toBe(false)
  })

  it('reports the bare examples from the requirement', () => {
    expect(varnameOffsets('A$%')).toEqual([2])
    expect(varnameOffsets('12$')).toEqual([2])
    expect(varnameOffsets('PRINT$')).toEqual([5])
  })

  it('accepts suffixes on variable names, with or without a space', () => {
    expect(lint('PRINT A1$')).toEqual([])
    expect(lint('PRINT A $')).toEqual([])
    expect(lint('PRINT A%')).toEqual([])
  })

  it('ignores suffixes in quoted text, DATA tails, REM tails and keywords', () => {
    expect(lint('PRINT"A$%"')).toEqual([])
    expect(lint('DATA A$%')).toEqual([])
    expect(lint('REM 12$')).toEqual([])
    expect(lint('X=CHR$(65)')).toEqual([])
  })
})

describe('statement-leading-variable scanner (Req 8.10)', () => {
  it('reports SCORE=1 once, at the OR token', () => {
    expect(lint('SCORE=1')).toEqual([
      {
        severity: 'error',
        category: 'invalid-variable-name',
        message: expect.any(String),
        offset: 2,
      },
    ])
  })

  it('reports at the text length when the line ends after the name', () => {
    expect(varnameOffsets('A')).toEqual([1])
    expect(varnameOffsets('  AB$  ')).toEqual([7])
    expect(varnameOffsets('IF A THEN B')).toEqual([11])
  })

  it('reports at a colon that ends the statement after the name', () => {
    expect(varnameOffsets('A:B=1')).toEqual([1])
  })

  it('checks statements after a colon, THEN and LET', () => {
    expect(varnameOffsets('A=1:B C')).toEqual([6])
    expect(varnameOffsets('IF X THEN B 1')).toEqual([12])
    expect(varnameOffsets('LET A+1')).toEqual([5])
    expect(varnameOffsets('DATA 1:B')).toEqual([8])
  })

  it('does not check colons inside quotes, DATA quotes or REM tails', () => {
    expect(lint('PRINT":A"')).toEqual([])
    expect(lint('DATA ":A"')).toEqual([])
    expect(lint('REM :A')).toEqual([])
  })

  it('reports one issue when both criteria flag the same suffix', () => {
    expect(varnameOffsets('A$%=1')).toEqual([2])
    expect(varnameOffsets('A%$=1')).toEqual([2])
  })
})

describe('spaces before the type suffix (Req 8.10, 8.8)', () => {
  function issueSummary(text: string) {
    return lint(text).map(({ category, severity, offset }) => ({
      category,
      severity,
      offset,
    }))
  }

  function varnameErrorAt(offset: number) {
    return { category: 'invalid-variable-name', severity: 'error', offset }
  }

  it.each([
    'A $=1',
    'A %=1',
    'A $ =1',
    'LET A $=1',
    'IF X THEN A $=1',
    'A $(1)=2',
  ])('%s → no issues', text => {
    expect(lint(text)).toEqual([])
  })

  it.each([
    ['A$%=1', 2],
    ['A%$=1', 2],
    ['A $%=1', 3],
    ['A$ $=1', 3],
    ['A $', 3],
  ] as const)(
    '%s → exactly one invalid-variable-name issue at %i',
    (text, offset) => {
      expect(issueSummary(text)).toEqual([varnameErrorAt(offset)])
    },
  )

  it('accepts spaces only before the suffix: AB 1=2 stays flagged at the 1', () => {
    expect(issueSummary('AB 1=2')).toEqual([varnameErrorAt(3)])
  })
})

describe('invalid-variable-name scanners on well-formed lines (Req 8.2)', () => {
  it.each([
    'FOR I=1 TO 10',
    'PRINT A$',
    'A$="X"',
    'DIM A(10)',
    'X=CHR$(65)',
    'A%=1',
    'A(3)=2',
    'B$(1)="Y"',
    'INPUT A$',
    'GET A$',
    'READ A,B$',
    'NEXT I',
    'DATA A$%',
    'REM 12$',
    'PRINT"A$%"',
    'ON X GOTO 10,20',
    'IFA=1THEN B=2',
    'IF A THEN 100',
    'IF X THEN PRINT',
    'IF A THEN B=1',
    'DEF FNA(X)=X*2',
    'LET A=1',
    'A1 = 2:B2=A1',
    'DATA 1,2:A=1',
    'PRINT A$;B%',
    ':A=1:',
  ])('%s → no issues', text => {
    expect(lint(text)).toEqual([])
  })
})

describe('invalid-variable-name scanners on unaccepted text', () => {
  it('report nothing when the text has illegal characters', () => {
    expect(
      lint('SCORE=1 12$ é').filter(
        issue => issue.category === 'invalid-variable-name',
      ),
    ).toEqual([])
  })
})
