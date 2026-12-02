/**
 * Example tests for `repair.ts` (tasks.md 5.7; Req 2.6, 2.7, 3.3–3.5, 5.4,
 * 7.1–7.4, 9.3, 9.6).
 */
import { describe, expect, it } from 'vitest'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import {
  DEFAULT_MAX_CANDIDATES,
  DEFAULT_MAX_EDITS,
  RepairOptionsError,
  pagePass,
  repairLine,
  repairPage,
  type RepairOptions,
} from '../src/repair.ts'
import { RepairInputError } from '../src/split.ts'

/** `<lineNo> <text> <checksum>`: a line that reads back as printed. */
const truthful = (lineNo: number, text: string): string =>
  `${lineNo} ${text} ${dialect.checksum(lineNo, text)}`

/** Confidence 0.99 everywhere except `low` at the given raw indices. */
function confidence(text: string, lowAt: readonly number[], low: number): number[] {
  return Array.from(text, (_, i) => (lowAt.includes(i) ? low : 0.99))
}

describe('repairLine: status from the lowest live edit count (Req 9.6)', () => {
  it('auto-chooses the only 0-edit candidate', () => {
    const r = repairLine({ text: truthful(10, 'PRINT "HI"') }, dialect)
    expect(r.status).toBe('VERIFIED')
    expect(r.resolution).toBe('auto')
    expect(r.chosen).toMatchObject({ lineNo: 10, text: 'PRINT "HI"', edits: 0, origin: 'search' })
    expect(r.candidates[0]).toBe(r.chosen)
  })

  it('is AMBIGUOUS with two 1-edit candidates and no choice', () => {
    // Neither reading checks; GOTO 10Q and GOTO 700 both match PX.
    const r = repairLine({ text: '30 GOTO 100 PX' }, dialect)
    expect(r.status).toBe('AMBIGUOUS')
    expect(r.resolution).toBe('none')
    expect(r.chosen).toBeUndefined()
    expect(r.unresolvedReason).toBeUndefined()
    expect(r.candidates.slice(0, 2).map(c => [c.text, c.edits, c.likelihood])).toEqual([
      ['GOTO 10Q', 1, 0.5],
      ['GOTO 700', 1, 0.5],
    ])
    expect(r.note).toMatchObject({ bestLiveEdits: 1, bestLiveCount: 2, orderRejected: 0 })
  })

  it('reports no-match, capped, split and charset as UNRESOLVED reasons', () => {
    const noMatch = repairLine({ text: '10 PRINT "HI" AA' }, dialect, { maxEdits: 0 })
    expect([noMatch.status, noMatch.unresolvedReason]).toEqual(['UNRESOLVED', 'no-match'])
    const capped = repairLine({ text: '10 PRINT "H1" JF' }, dialect, { maxCandidates: 1 })
    expect([capped.status, capped.unresolvedReason, capped.note.capped]).toEqual([
      'UNRESOLVED',
      'capped',
      true,
    ])
    const split = repairLine({ text: 'JF' }, dialect)
    expect(split).toMatchObject({ reading: null, status: 'UNRESOLVED', unresolvedReason: 'split' })
    const charset = repairLine({ text: '10 X={ JF' }, dialect)
    expect(charset).toMatchObject({
      reading: null,
      unresolvedReason: 'charset',
      failure: { kind: 'charset', rawIndex: 5 },
    })
  })
})

describe('ranking and the confidence note (Req 7)', () => {
  const text = '30 GOTO 100 PX'
  const one = text.indexOf('100')

  it('ranks equal-edit candidates by likelihood from confidence', () => {
    const r = repairLine({ text, confidence: confidence(text, [one], 0.1) }, dialect)
    const [first, second] = r.candidates
    expect(first?.text).toBe('GOTO 700')
    expect(first?.likelihood).toBeCloseTo(0.9)
    expect(second?.text).toBe('GOTO 10Q')
    expect(second?.likelihood).toBeCloseTo(0.01)
  })

  it('states the code space and the expected chance matches', () => {
    const r = repairLine({ text }, dialect)
    expect(r.note.codeSpace).toBe(256)
    expect(r.note.evaluations).toBe(r.stats.evaluations)
    expect(r.note.expectedChanceMatches).toBe(r.stats.evaluations / 256)
  })
})

describe('confidence threshold (Req 5.4)', () => {
  const text = '10 PRINT "H1" JF'
  const misread = text.indexOf('1"')

  it('searches only the low-confidence position', () => {
    const raw = { text, confidence: confidence(text, [misread], 0.3) }
    const full = repairLine(raw, dialect)
    const r = repairLine(raw, dialect, { confidenceThreshold: 0.9 })
    // Level 0 as read, then `1` → `7` and `1` → `I`; nothing else is uncertain.
    expect(r.stats.evaluations).toBe(3)
    expect(full.stats.evaluations).toBeGreaterThan(3)
    expect(r.status).toBe('VERIFIED')
    expect(r.chosen).toMatchObject({ text: 'PRINT "HI"', edits: 1 })
    expect(r.chosen?.likelihood).toBeCloseTo(0.7)
    // The stored Reading is the split as read, before the threshold.
    expect(r.reading).toEqual(full.reading)
  })

  it('leaves a confident misread unrepaired', () => {
    const raw = { text, confidence: confidence(text, [], 0) }
    const r = repairLine(raw, dialect, { confidenceThreshold: 0.9 })
    expect(r.stats.evaluations).toBe(1)
    expect([r.status, r.unresolvedReason]).toEqual(['UNRESOLVED', 'no-match'])
  })

  it('still searches a forced position above the threshold', () => {
    const raw = { text: 'l0 PRINT "HI" JF', confidence: confidence('l0 PRINT "HI" JF', [], 0) }
    const r = repairLine(raw, dialect, { confidenceThreshold: 0.5 })
    expect(r.chosen).toMatchObject({ lineNo: 10, text: 'PRINT "HI"', edits: 1 })
  })
})

describe('page pass (Req 9.2, 9.3)', () => {
  it('drops a candidate whose line number cannot fit the page order', () => {
    // On its own the middle line is AMBIGUOUS between line 1 and line 7.
    const middle = '1 X=10:Y=20 AQ'
    expect(repairLine({ text: middle }, dialect).status).toBe('AMBIGUOUS')
    const page = repairPage(
      [{ text: truthful(5, 'X=1') }, { text: middle }, { text: truthful(9, 'X=3') }],
      dialect,
    )
    expect(page.ordering).toEqual({ kind: 'ok' })
    const line = page.lines[1]
    expect(line?.status).toBe('VERIFIED')
    expect(line?.chosen).toMatchObject({ lineNo: 7, text: 'X=70;Y=20', edits: 3 })
    expect(line?.candidates.filter(c => c.lineNo === 1).every(c => !c.orderOk)).toBe(true)
    expect(line?.note.orderRejected).toBe(
      line?.candidates.filter(c => c.lineNo === 1).length,
    )
  })

  it('records a conflict and keeps every candidate when no order exists', () => {
    const page = repairPage(
      [{ text: truthful(20, 'X=1') }, { text: truthful(10, 'X=2') }],
      dialect,
    )
    expect(page.ordering).toEqual({ kind: 'conflict', firstBlockingIndex: 1 })
    expect(page.lines.map(l => l.status)).toEqual(['VERIFIED', 'VERIFIED'])
    expect(page.lines.flatMap(l => l.candidates).every(c => c.orderOk)).toBe(true)
  })

  it('pagePass checks each option against the other non-empty sets', () => {
    expect(pagePass([[5], [1, 7], [], [9]])).toEqual({
      ordering: { kind: 'ok' },
      orderOk: [[true], [false, true], [], [true]],
    })
    expect(pagePass([[3], [2], [4]])).toEqual({
      ordering: { kind: 'conflict', firstBlockingIndex: 1 },
      orderOk: [[true], [true], [true]],
    })
  })
})

describe('repairPage: shape and validation (Req 2.6, 2.7, 3)', () => {
  it('keeps input order, copies its input and returns plain data', () => {
    const input = [
      { text: truthful(30, 'PRINT "C"') },
      { text: 'JF' },
      { text: truthful(10, 'PRINT "A"'), confidence: confidence(truthful(10, 'PRINT "A"'), [], 0) },
    ]
    const before = structuredClone(input)
    const page = repairPage(input, dialect)
    expect(input).toEqual(before)
    expect(page.dialect).toBe(dialect.id)
    expect(page.options).toEqual({
      maxEdits: DEFAULT_MAX_EDITS,
      maxCandidates: DEFAULT_MAX_CANDIDATES,
      confidenceThreshold: null,
    })
    expect(page.lines.map(l => l.source)).toEqual(input)
    expect(page.lines[2]?.source).not.toBe(input[2])

    const clone = structuredClone(page)
    expect(clone).toEqual(page)
    const first = clone.lines[0]
    expect(first?.chosen).toBeDefined()
    expect(first?.candidates).toContain(first?.chosen)
  })

  it('reports the index of the first line with bad confidence', () => {
    const bad = [{ text: truthful(10, 'X=1') }, { text: 'AB', confidence: [1] }]
    expect(() => repairPage(bad, dialect)).toThrow(
      expect.objectContaining({ name: 'RepairInputError', kind: 'confidence-length', lineIndex: 1 }),
    )
    expect(() => repairPage(bad, dialect)).toThrow(RepairInputError)
  })

  const cases: [RepairOptions, string][] = [
    [{ maxEdits: -1 }, 'max-edits'],
    [{ maxEdits: 9 }, 'max-edits'],
    [{ maxEdits: 1.5 }, 'max-edits'],
    [{ maxCandidates: 0 }, 'max-candidates'],
    [{ maxCandidates: 10_000_001 }, 'max-candidates'],
    [{ confidenceThreshold: Number.NaN }, 'confidence-threshold'],
    [{ confidenceThreshold: 1.5 }, 'confidence-threshold'],
  ]
  it.each(cases)('rejects %o with %s', (options, kind) => {
    expect(() => repairPage([], dialect, options)).toThrow(RepairOptionsError)
    expect(() => repairPage([], dialect, options)).toThrow(expect.objectContaining({ kind }))
  })

  it('accepts the boundary values', () => {
    const page = repairPage([], dialect, {
      maxEdits: 8,
      maxCandidates: 10_000_000,
      confidenceThreshold: 0,
    })
    expect(page).toEqual({
      dialect: dialect.id,
      options: { maxEdits: 8, maxCandidates: 10_000_000, confidenceThreshold: 0 },
      lines: [],
      ordering: { kind: 'ok' },
    })
  })
})
