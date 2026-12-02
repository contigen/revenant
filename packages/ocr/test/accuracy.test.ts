/**
 * Example tests for `compareWithTruth` (ocr-adapters Req 14.2, 14.3, 14.5).
 *
 * Listing-like lines come from `corpus/truth.json`, so this file holds no
 * listing-shaped line of its own (Req 15.12).
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { computeC64Proofreader2 } from '@revenant/dialects'
import { repairPage } from '@revenant/repair'
import { describe, expect, it } from 'vitest'
import {
  compareWithTruth,
  levenshtein,
  rowString,
  type TruthLine,
} from '../src/accuracy.ts'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const truth: readonly TruthLine[] = (
  JSON.parse(readFileSync(resolve(repoRoot, 'corpus/truth.json'), 'utf8')) as {
    lines: TruthLine[]
  }
).lines
const asOcr = (lines: readonly TruthLine[]): { text: string }[] =>
  lines.map(line => ({ text: rowString(line) }))

describe('rowString', () => {
  it('formats a truth line with formatRawLine', () => {
    expect(rowString({ lineNo: 5, text: 'A  B', code: 'XY' })).toBe('5 A  B XY')
    expect(rowString({ lineNo: 5, text: '', code: 'XY' })).toBe('5 XY')
  })

  it('trims an OCR line and collapses only its last whitespace run', () => {
    expect(rowString({ text: '  5 A  B \t  XY  ' })).toBe('5 A  B XY')
    expect(rowString({ text: '   ' })).toBe('')
    expect(rowString({ text: ' ONE ' })).toBe('ONE')
  })
})

describe('levenshtein', () => {
  it('counts unit-cost edits', () => {
    expect(levenshtein('', '')).toBe(0)
    expect(levenshtein('', 'abc')).toBe(3)
    expect(levenshtein('kitten', 'sitting')).toBe(3)
    expect(levenshtein('abc', 'abc')).toBe(0)
  })
})

describe('compareWithTruth', () => {
  it('reads the corpus truth file', () => {
    expect(truth.length).toBeGreaterThan(5)
  })

  it('gives CER 1/length and no exact line for one substituted character', () => {
    const one = truth.slice(0, 1)
    const row = rowString(one[0]!)
    const swapped = row.slice(0, 3) + (row[3] === 'Q' ? 'Z' : 'Q') + row.slice(4)
    const report = compareWithTruth([{ text: swapped }], one)
    expect(report.paired).toBe(1)
    expect(report.before.exact).toBe(0)
    expect(report.before.charErrors).toBe(1)
    expect(report.before.truthChars).toBe(row.length)
    expect(report.before.cer).toBe(1 / row.length)
    expect(report.after).toBeUndefined()
  })

  it('leaves one truth line unpaired when an OCR line is dropped', () => {
    const some = truth.slice(0, 5)
    const ocr = asOcr(some).filter((_, i) => i !== 2)
    const report = compareWithTruth(ocr, some)
    expect(report.paired).toBe(4)
    expect(report.unpairedTruth).toBe(1)
    expect(report.unpairedOcr).toBe(0)
    expect(report.before.exact).toBe(4)
    expect(report.before.charErrors).toBe(rowString(some[2]!).length)
    expect(report.pairs).toEqual([
      { ocr: 0, truth: 0 },
      { ocr: 1, truth: 1 },
      { ocr: null, truth: 2 },
      { ocr: 2, truth: 3 },
      { ocr: 3, truth: 4 },
    ])
  })

  it('leaves an extra OCR line unpaired', () => {
    const some = truth.slice(0, 3)
    const ocr = asOcr(some)
    ocr.splice(1, 0, { text: 'SMUDGE' })
    const report = compareWithTruth(ocr, some)
    expect(report.paired).toBe(3)
    expect(report.unpairedOcr).toBe(1)
    expect(report.unpairedTruth).toBe(0)
    expect(report.before.exact).toBe(3)
    expect(report.before.charErrors).toBe('SMUDGE'.length)
    expect(report.pairs[1]).toEqual({ ocr: 1, truth: null })
  })

  it('handles empty truth', () => {
    const none = compareWithTruth([], [])
    expect(none.truthLines).toBe(0)
    expect(none.pairs).toEqual([])
    expect(none.before).toEqual({ exact: 0, charErrors: 0, truthChars: 0, cer: 0 })

    const extra = compareWithTruth([{ text: 'GHOST' }], [])
    expect(extra.unpairedOcr).toBe(1)
    expect(extra.before.charErrors).toBe(5)
    expect(extra.before.cer).toBe(5)
  })

  it('carries the label through, unlabelled by default', () => {
    const some = truth.slice(0, 2)
    expect(compareWithTruth(asOcr(some), some).label).toBe('unlabelled')
    expect(compareWithTruth(asOcr(some), some, undefined, 'synthetic').label).toBe(
      'synthetic',
    )
  })

  it('reports the truth page as exact and VERIFIED after repair', () => {
    const ocr = asOcr(truth)
    const report = compareWithTruth(
      ocr,
      truth,
      repairPage(ocr, computeC64Proofreader2),
    )
    expect(report.paired).toBe(truth.length)
    expect(report.before.exact).toBe(truth.length)
    expect(report.before.cer).toBe(0)
    expect(report.after).toEqual({
      verifiedTruth: truth.length,
      verifiedOther: 0,
      ambiguousTruth: 0,
      ambiguousNoTruth: 0,
      unresolved: 0,
      unpaired: 0,
      charErrors: 0,
      cer: 0,
    })
  })

  it('counts an unreadable paired line as unresolved and a dropped one as unpaired', () => {
    const some = truth.slice(0, 4)
    const ocr = asOcr(some).filter((_, i) => i !== 3)
    ocr[0] = { text: 'GHOST' }
    const report = compareWithTruth(ocr, some, repairPage(ocr, computeC64Proofreader2))
    expect(report.paired).toBe(3)
    expect(report.after?.verifiedTruth).toBe(2)
    expect(report.after?.unresolved).toBe(1)
    expect(report.after?.unpaired).toBe(1)
    expect(report.after?.charErrors).toBe(report.before.charErrors)
  })

  it('rejects a repair with a different line count', () => {
    const some = truth.slice(0, 2)
    const repair = repairPage(asOcr(some), computeC64Proofreader2)
    expect(() => compareWithTruth(asOcr(some).slice(1), some, repair)).toThrow(
      RangeError,
    )
  })
})
