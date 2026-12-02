/**
 * Example tests for `select.ts` (tasks.md 7.4, selection part; Req 2.5,
 * 10.1–10.7).
 */
import { describe, expect, it } from 'vitest'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import { repairPage, settlePage, type PageRepair } from '../src/repair.ts'
import {
  RepairSelectionError,
  chooseCandidate,
  editLine,
  excludeLine,
  exportable,
  levenshtein,
} from '../src/select.ts'

/** `<lineNo> <text> <checksum>`: a line that reads back as printed. */
const truthful = (lineNo: number, text: string): string =>
  `${lineNo} ${text} ${dialect.checksum(lineNo, text)}`

/** Neither reading checks; `GOTO 10Q` and `GOTO 700` both match `PX`. */
const AMBIGUOUS = '30 GOTO 100 PX'

const pageOf = (...texts: string[]): PageRepair =>
  repairPage(texts.map(text => ({ text })), dialect)

/** Runs `fn` and checks that it left the page deep-equal to before. */
function untouched<T>(page: PageRepair, fn: (page: PageRepair) => T): T {
  const before = structuredClone(page)
  const result = fn(page)
  expect(page).toEqual(before)
  return result
}

describe('chooseCandidate (Req 10.1)', () => {
  it('pins the candidate and recomputes the status', () => {
    const page = pageOf(AMBIGUOUS)
    expect(page.lines[0]?.status).toBe('AMBIGUOUS')
    const next = untouched(page, p => chooseCandidate(p, 0, 1))
    const line = next.lines[0]
    expect(line).toMatchObject({ status: 'VERIFIED', resolution: 'chosen', reopened: false })
    expect(line?.chosen).toMatchObject({ text: 'GOTO 700', demoted: false })
    expect(line?.candidates).toContain(line?.chosen)
    expect(next).not.toBe(page)
    expect(structuredClone(next)).toEqual(next)
  })

  it('clears the reopened flag and the demoted mark', () => {
    const page = pageOf(AMBIGUOUS)
    const line = page.lines[0]
    if (line === undefined) throw new Error('no line')
    const reopened = settlePage({
      ...page,
      lines: [
        {
          ...line,
          reopened: true,
          candidates: line.candidates.map((c, i) => ({ ...c, demoted: i === 0 })),
        },
      ],
    })
    expect(reopened.lines[0]?.unresolvedReason).toBeUndefined()
    const next = chooseCandidate(reopened, 0, 0)
    expect(next.lines[0]).toMatchObject({ resolution: 'chosen', reopened: false, status: 'VERIFIED' })
    expect(next.lines[0]?.chosen?.demoted).toBe(false)
    expect(next.lines[0]?.candidates[0]?.demoted).toBe(false)
  })
})

describe('RepairSelectionError (Req 10.2)', () => {
  const page = pageOf(AMBIGUOUS)
  const kindOf = (fn: () => unknown): string | undefined => {
    try {
      fn()
    } catch (error) {
      expect(error).toBeInstanceOf(RepairSelectionError)
      return (error as RepairSelectionError).kind
    }
    return undefined
  }

  it.each([-1, 1, 0.5, Number.NaN])('rejects line index %s', i => {
    expect(kindOf(() => chooseCandidate(page, i, 0))).toBe('line-index')
    expect(kindOf(() => editLine(page, i, { lineNo: 30, text: 'GOTO 700' }, dialect))).toBe(
      'line-index',
    )
    expect(kindOf(() => excludeLine(page, i))).toBe('line-index')
  })

  it('rejects a candidate index out of range', () => {
    const count = page.lines[0]?.candidates.length ?? 0
    for (const i of [-1, count, 1.5]) {
      expect(kindOf(() => chooseCandidate(page, 0, i))).toBe('candidate-index')
    }
    // A line that could not be split has no candidates at all.
    expect(kindOf(() => chooseCandidate(pageOf('JF'), 0, 0))).toBe('candidate-index')
  })
})

describe('editLine (Req 10.3–10.5)', () => {
  it('accepts an edit matching a code as read, as a manual candidate', () => {
    const page = pageOf(AMBIGUOUS)
    const outcome = untouched(page, p => editLine(p, 0, { lineNo: 30, text: 'GOTO 700' }, dialect))
    expect(outcome.ok).toBe(true)
    const line = outcome.page.lines[0]
    expect(line).toMatchObject({ status: 'VERIFIED', resolution: 'edited', reopened: false })
    expect(line?.chosen).toEqual({
      lineNo: 30,
      text: 'GOTO 700',
      code: 'PX',
      edits: 1,
      lintOk: true,
      origin: 'manual',
      changes: [],
      likelihood: 0,
      orderOk: true,
      demoted: false,
    })
    expect(line?.candidates.at(-1)).toBe(line?.chosen)
    expect(line?.candidates.length).toBe((page.lines[0]?.candidates.length ?? 0) + 1)
  })

  it('accepts a code the Code_Token can stand for through the confusion map', () => {
    // A misread code letter that is not in the Code_Alphabet (for example 8 for B).
    const alphabet = new Set(dialect.codeAlphabet)
    const misread = (ch: string): string | undefined =>
      (dialect.confusionSets[ch] ?? []).find(m => m.length === 1 && m !== ' ' && !alphabet.has(m))
    const text = Array.from({ length: 50 }, (_, i) => `X=${i}`).find(t =>
      Array.from(dialect.checksum(10, t)).some(ch => misread(ch) !== undefined),
    )
    if (text === undefined) throw new Error('no code with a confusable letter')
    const code = dialect.checksum(10, text)
    const read = Array.from(code, ch => misread(ch) ?? ch).join('')
    expect(read).not.toBe(code)
    const outcome = editLine(pageOf(`10 ${text} ${read}`), 0, { lineNo: 10, text }, dialect)
    expect(outcome.ok).toBe(true)
    expect(outcome.page.lines[0]?.chosen).toMatchObject({ code, edits: 0, origin: 'manual' })
  })

  it('sets lintOk from lintOk(text) and counts edits against the read line', () => {
    const page = pageOf(truthful(10, 'X=1'))
    const text = 'X=(1'
    const outcome = editLine(page, 0, { lineNo: 10, text, code: dialect.checksum(10, text) }, dialect)
    expect(outcome.ok).toBe(true)
    expect(outcome.page.lines[0]?.chosen).toMatchObject({ text, lintOk: false, edits: 1 })
    expect(outcome.page.lines[0]?.status).toBe('VERIFIED')
  })

  it('accepts a line with no Reading when the code is given', () => {
    const text = 'PRINT "HI"'
    const outcome = editLine(pageOf('JF'), 0, { lineNo: 10, text, code: dialect.checksum(10, text) }, dialect)
    expect(outcome.ok).toBe(true)
    // `JF` against `10 PRINT "HI"`: 13 characters with nothing in common.
    expect(outcome.page.lines[0]?.chosen?.edits).toBe(13)
    expect(outcome.page.lines[0]).toMatchObject({ status: 'VERIFIED', resolution: 'edited' })
  })

  const rejections: [string, string, { lineNo: number; text: string; code?: string }][] = [
    ['invalid-line-number', AMBIGUOUS, { lineNo: 64000, text: 'GOTO 700' }],
    ['invalid-line-number', AMBIGUOUS, { lineNo: -1, text: 'GOTO 700' }],
    ['invalid-line-number', AMBIGUOUS, { lineNo: 30.5, text: 'GOTO 700' }],
    ['leading-digit', AMBIGUOUS, { lineNo: 30, text: '0GOTO 700' }],
    ['dialect-rejected', AMBIGUOUS, { lineNo: 30, text: 'goto 700' }],
    ['code-required', 'JF', { lineNo: 30, text: 'GOTO 700' }],
    ['checksum-mismatch', AMBIGUOUS, { lineNo: 30, text: 'GOTO 800' }],
    ['checksum-mismatch', AMBIGUOUS, { lineNo: 30, text: 'GOTO 700', code: 'AA' }],
  ]

  it.each(rejections)('rejects with %s and returns the page unchanged', (reason, raw, edit) => {
    const page = pageOf(raw)
    const outcome = untouched(page, p => editLine(p, 0, edit, dialect))
    expect(outcome).toEqual({ ok: false, page, reason })
    expect(outcome.page).toBe(page)
  })
})

describe('excludeLine and exportable (Req 10.6, 10.7)', () => {
  it('excludes a line, then includes it again by choosing or editing', () => {
    const page = pageOf(truthful(10, 'X=1'), AMBIGUOUS)
    expect(exportable(page)).toBe(false)

    const excluded = untouched(page, p => excludeLine(p, 1))
    expect(excluded.lines[1]?.resolution).toBe('excluded')
    expect(excluded.lines[1]?.chosen).toBeUndefined()
    expect(exportable(excluded)).toBe(true)

    const chosen = chooseCandidate(excluded, 1, 0)
    expect(chosen.lines[1]).toMatchObject({ resolution: 'chosen', status: 'VERIFIED' })
    expect(exportable(chosen)).toBe(true)

    const edited = editLine(excludeLine(chosen, 1), 1, { lineNo: 30, text: 'GOTO 700' }, dialect)
    expect(edited.page.lines[1]).toMatchObject({ resolution: 'edited', status: 'VERIFIED' })
    expect(exportable(edited.page)).toBe(true)
  })

  it('drops an excluded line from the page pass', () => {
    // Line 20 then line 10 cannot increase; excluding either removes the conflict.
    const page = pageOf(truthful(20, 'X=1'), truthful(10, 'X=2'))
    expect(page.ordering.kind).toBe('conflict')
    expect(page.lines.every(l => l.status === 'VERIFIED')).toBe(true)
    expect(exportable(page)).toBe(false)
    const next = excludeLine(page, 0)
    expect(next.ordering).toEqual({ kind: 'ok' })
    expect(exportable(next)).toBe(true)
  })

  it('is false with no line left and for an unresolved line', () => {
    expect(exportable(excludeLine(pageOf(truthful(10, 'X=1')), 0))).toBe(false)
    expect(exportable(pageOf())).toBe(false)
    expect(exportable(pageOf(truthful(10, 'X=1'), 'JF'))).toBe(false)
  })
})

describe('levenshtein', () => {
  it('counts insertions, deletions and substitutions', () => {
    expect(levenshtein('KITTEN', 'SITTING')).toBe(3)
    expect(levenshtein('', 'ABC')).toBe(3)
    expect(levenshtein('ABC', '')).toBe(3)
    expect(levenshtein('10 X=1', '10 X=1')).toBe(0)
  })
})
