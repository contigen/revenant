/**
 * Example tests for `search.ts` (tasks.md 4.4; Req 6.5, 6.7, 8.4–8.6).
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { lintOk, type DialectPlugin } from '@revenant/core'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import { searchLine, type SearchResult } from '../src/search.ts'
import { formatRawLine, splitRawLine, type Reading } from '../src/split.ts'

function readingOf(text: string, d: DialectPlugin = dialect): Reading {
  const result = splitRawLine({ text }, d)
  if (!result.ok) throw new Error(`split failed: ${JSON.stringify(result.failure)}`)
  return result.reading
}

const search = (text: string, maxEdits = 4, maxCandidates = 50_000): SearchResult =>
  searchLine(readingOf(text), dialect, maxEdits, maxCandidates)

const HI = 'PRINT "HI"'

describe('searchLine', () => {
  it('keeps the reading itself as a 0-edit survivor and completes one level more', () => {
    const r = search(formatRawLine({ lineNo: 10, text: HI, code: 'JF' }))
    expect(r.candidates[0]).toEqual({ lineNo: 10, text: HI, code: 'JF', edits: 0, changes: [] })
    expect(r.candidates.slice(1).every(c => c.edits === 1)).toBe(true)
    expect(r.stats).toMatchObject({ bestLevel: 0, completeLevel: 1, capped: false })
  })

  it('repairs a single misread text character', () => {
    const raw = formatRawLine({ lineNo: 10, text: 'PRINT "H1"', code: 'JF' })
    expect(dialect.checksum(10, 'PRINT "H1"')).not.toBe('JF')
    const r = search(raw)
    expect(r.stats.bestLevel).toBe(1)
    expect(r.candidates.every(c => c.edits >= 1 && c.edits <= 2)).toBe(true)
    expect(r.candidates).toContainEqual({
      lineNo: 10,
      text: HI,
      code: 'JF',
      edits: 1,
      changes: [{ rawIndex: raw.indexOf('1"'), from: '1', to: 'I', kind: 'text' }],
    })
  })

  it('always changes a forced line-number position', () => {
    const r = search(`l0 ${HI} JF`)
    expect(r.stats.bestLevel).toBe(1)
    expect(r.candidates.every(c => c.changes[0]?.rawIndex === 0)).toBe(true)
    expect(r.candidates[0]).toEqual({
      lineNo: 10,
      text: HI,
      code: 'JF',
      edits: 1,
      changes: [{ rawIndex: 0, from: 'L', to: '1', kind: 'lineNo' }],
    })
  })

  it('rejects a line number with a leading zero without an evaluation', () => {
    const r = search('O5 X=1 AA')
    expect(r.candidates).toEqual([])
    expect(r.stats).toEqual({
      evaluations: 0,
      completeLevel: 4,
      bestLevel: null,
      capped: false,
      lintRejected: 0,
    })
  })

  it('finds no match when the code fits no reading within maxEdits', () => {
    expect(dialect.checksum(10, HI)).not.toBe('AA')
    const r = search(formatRawLine({ lineNo: 10, text: HI, code: 'AA' }), 0)
    expect(r.candidates).toEqual([])
    expect(r.stats).toEqual({
      evaluations: 1,
      completeLevel: 0,
      bestLevel: null,
      capped: false,
      lintRejected: 0,
    })
  })

  it('stops at the budget and keeps only completed levels', () => {
    const r = search(formatRawLine({ lineNo: 10, text: 'PRINT "H1"', code: 'JF' }), 4, 1)
    expect(r.candidates).toEqual([])
    expect(r.stats).toEqual({
      evaluations: 1,
      completeLevel: 0,
      bestLevel: null,
      capped: true,
      lintRejected: 0,
    })
  })

  it('counts a checksum match that fails lint', () => {
    const text = 'X=(1'
    expect(lintOk(text)).toBe(false)
    const r = search(formatRawLine({ lineNo: 10, text, code: dialect.checksum(10, text) }), 0)
    expect(r.candidates).toEqual([])
    expect(r.stats.lintRejected).toBe(1)
    expect(r.stats.evaluations).toBe(1)
  })
})

describe('searchLine: incremental and full checksum paths agree (Req 8.6)', () => {
  const truth = JSON.parse(
    readFileSync(new URL('../../../corpus/truth.json', import.meta.url), 'utf8'),
  ) as { lines: { lineNo: number; text: string; code: string }[] }
  const { linearChecksum, ...plain } = dialect

  it('gives deep-equal results on a noisy corpus line with a quote change', () => {
    expect(linearChecksum).toBeDefined()
    const line = truth.lines.find(l => l.text.includes('"') && /[O0I1]/.test(l.text))
    if (line === undefined) throw new Error('no corpus line with a quote')
    // A quote read as an apostrophe (structural), one O/0 or I/1 swap
    // (non-structural), and a line-number digit read as a letter.
    const swapped = line.text
      .replace('"', "'")
      .replace(/[O0I1]/, ch => ({ O: '0', '0': 'O', I: '1', '1': 'I' })[ch] ?? ch)
    const raw = formatRawLine({ ...line, text: swapped }).replace('0', 'O')
    const fast = searchLine(readingOf(raw), dialect, 4, 50_000)
    const full = searchLine(readingOf(raw, plain), plain, 4, 50_000)
    expect(fast).toEqual(full)
    expect(fast.candidates.map(c => [c.lineNo, c.text])).toContainEqual([line.lineNo, line.text])
  })
})
