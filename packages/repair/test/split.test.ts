/**
 * Example and edge tests for `split.ts` (tasks.md 3.3; Req 3.1, 3.2, 4.3–4.7).
 */
import { describe, expect, it } from 'vitest'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import {
  RepairInputError,
  codeLength,
  formatRawLine,
  splitRawLine,
  type Position,
  type Reading,
  type SplitResult,
} from '../src/split.ts'

function readingOf(result: SplitResult): Reading {
  if (!result.ok) throw new Error(`split failed: ${JSON.stringify(result.failure)}`)
  return result.reading
}

const read = (ps: readonly Position[]): string => ps.map(p => p.read).join('')
const brief = (p: Position | undefined) =>
  p && { read: p.read, forced: p.forced, alternatives: p.alternatives }

describe('codeLength', () => {
  it('is 2 for compute-c64-proofreader-2', () => {
    expect(codeLength(dialect)).toBe(2)
  })
})

describe('splitRawLine: line-number positions (Req 4.3)', () => {
  it('reads l0 as a forced L offering 1, then a plain 0', () => {
    const r = readingOf(splitRawLine({ text: 'l0 PRINT "HI" JF' }, dialect))
    expect(r.lineNoPositions.map(brief)).toEqual([
      { read: 'L', forced: true, alternatives: ['1'] },
      { read: '0', forced: false, alternatives: [] },
    ])
    expect(r.textSpacing).toBe('PRINT "HI"')
    expect(read(r.codePositions)).toBe('JF')
  })

  it('reads IO and S0 through the confusion sets', () => {
    const io = readingOf(splitRawLine({ text: 'IO X=1 JF' }, dialect))
    expect(io.lineNoPositions.map(brief)).toEqual([
      { read: 'I', forced: true, alternatives: ['1'] },
      { read: 'O', forced: true, alternatives: ['0'] },
    ])
    const s0 = readingOf(splitRawLine({ text: 'S0 X=1 JF' }, dialect))
    expect(brief(s0.lineNoPositions[0])).toEqual({
      read: 'S',
      forced: true,
      alternatives: ['5'],
    })
  })
})

describe('splitRawLine: code positions (Req 4.4)', () => {
  it('reads 8F as a forced 8 offering B, then F', () => {
    const r = readingOf(splitRawLine({ text: '10 X=1 8F' }, dialect))
    expect(r.codePositions.map(brief)).toEqual([
      { read: '8', forced: true, alternatives: ['B'] },
      { read: 'F', forced: false, alternatives: [] },
    ])
  })

  it('limits code alternatives to the code alphabet, sorted', () => {
    const r = readingOf(splitRawLine({ text: '10 X=1 BO' }, dialect))
    expect(brief(r.codePositions[1])).toEqual({
      read: 'O',
      forced: true,
      alternatives: ['D', 'Q'],
    })
  })
})

describe('splitRawLine: text positions and normalisation', () => {
  it('uppercases letters, folds whitespace and keeps raw indices', () => {
    const r = readingOf(splitRawLine({ text: ' 10\tprint\t"a  b"   jf\t' }, dialect))
    expect(read(r.lineNoPositions)).toBe('10')
    expect(r.textSpacing).toBe('PRINT "A  B"')
    expect(read(r.textPositions)).toBe(r.textSpacing)
    expect(r.textPositions[0]?.rawIndex).toBe(4)
    expect(read(r.codePositions)).toBe('JF')
    expect(r.codePositions.map(p => p.rawIndex)).toEqual([19, 20])
  })

  it('gives a lowercase l the confusions of l and of L', () => {
    const r = readingOf(splitRawLine({ text: '10 X=l JF' }, dialect))
    expect(brief(r.textPositions[2])).toEqual({
      read: 'L',
      forced: false,
      alternatives: ['1'],
    })
  })

  it('offers all MVP members of a text confusion set, sorted', () => {
    const r = readingOf(splitRawLine({ text: '10 X=O JF' }, dialect))
    expect(r.textPositions[2]?.alternatives).toEqual(['0', 'D', 'Q'])
  })

  it('marks a non-MVP character with an alternative as forced', () => {
    const r = readingOf(splitRawLine({ text: '10 X=| JF' }, dialect))
    expect(brief(r.textPositions[2])).toEqual({
      read: '|',
      forced: true,
      alternatives: ['1'],
    })
  })

  it('returns an empty text field for a two-token line', () => {
    const r = readingOf(splitRawLine({ text: '10 JF' }, dialect))
    expect(r.textPositions).toEqual([])
    expect(r.textSpacing).toBe('')
  })

  it('carries confidence per raw index', () => {
    const text = '1 A JF'
    const confidence = [0.9, 0, 0.4, 0, 1, 0.5]
    const r = readingOf(splitRawLine({ text, confidence }, dialect))
    expect(r.lineNoPositions[0]?.confidence).toBe(0.9)
    expect(r.textPositions[0]?.confidence).toBe(0.4)
    expect(r.codePositions.map(p => p.confidence)).toEqual([1, 0.5])
    const none = readingOf(splitRawLine({ text }, dialect))
    expect(none.textPositions[0]?.confidence).toBeNull()
  })
})

describe('splitRawLine: failures (Req 4.5, 4.6)', () => {
  it.each(['', '   ', '10', '\t10\t'])('%j has too few tokens', text => {
    expect(splitRawLine({ text }, dialect)).toEqual({
      ok: false,
      failure: { kind: 'split', reason: 'too-few-tokens' },
    })
  })

  it.each(['10 PRINT ABC', '10 PRINT A'])('%j has the wrong code length', text => {
    expect(splitRawLine({ text }, dialect)).toEqual({
      ok: false,
      failure: { kind: 'split', reason: 'code-length' },
    })
  })

  it.each(['X0 PRINT JF', '10 PRINT ZZ', '10 PRINT J~'])(
    '%j has a dead line-number or code token',
    text => {
      expect(splitRawLine({ text }, dialect)).toEqual({
        ok: false,
        failure: { kind: 'split', reason: 'dead-token' },
      })
    },
  )

  it('reports a forced text position with no alternative as charset', () => {
    expect(splitRawLine({ text: '10 PRINT "~" JF' }, dialect)).toEqual({
      ok: false,
      failure: { kind: 'charset', rawIndex: 10, codePoint: 0x7e },
    })
  })
})

describe('splitRawLine: confidence validation (Req 3.1, 3.2)', () => {
  it('throws confidence-length with the line index', () => {
    const call = () => splitRawLine({ text: '10 JF', confidence: [1] }, dialect, 3)
    expect(call).toThrow(RepairInputError)
    expect(call).toThrow(expect.objectContaining({ kind: 'confidence-length', lineIndex: 3 }))
  })

  it.each([Number.NaN, 1.5, -0.1, Number.POSITIVE_INFINITY])(
    'throws confidence-range for %s with line and char index',
    bad => {
      const confidence = [1, 1, 1, bad, 1]
      expect(() => splitRawLine({ text: '10 JF', confidence }, dialect, 2)).toThrow(
        expect.objectContaining({ kind: 'confidence-range', lineIndex: 2, charIndex: 3 }),
      )
    },
  )

  it('validates confidence before splitting', () => {
    expect(() => splitRawLine({ text: '', confidence: [0.5] }, dialect)).toThrow(
      expect.objectContaining({ kind: 'confidence-length', lineIndex: 0 }),
    )
  })
})

describe('formatRawLine (Req 4.7)', () => {
  it('joins line number, text and code with single spaces', () => {
    expect(formatRawLine({ lineNo: 10, text: 'PRINT "HI"', code: 'JF' })).toBe(
      '10 PRINT "HI" JF',
    )
  })

  it('omits the text when it is empty', () => {
    expect(formatRawLine({ lineNo: 7, text: '', code: 'AB' })).toBe('7 AB')
  })
})
