/**
 * Synthetic accuracy (ocr-adapters Req 14.6): the Accuracy_Report of the
 * committed Cache_Entry for the SYNTHETIC render named by
 * `corpus/ocr/sample.json`, compared with `corpus/truth.json`.
 *
 * The page comes from the cache, so no Tesseract runs. The numbers are
 * printed labelled `SYNTHETIC: not a G1 result` and recorded in
 * `docs/decisions.md` (Req 14.7); the test asserts only that the counts add
 * up and the rates are within their bounds, never an accuracy level. Every
 * row that is not `VERIFIED` with the truth is printed with its truth, OCR
 * and chosen Row_Strings so the errors can be classified.
 *
 * It lives in the OCR_Project because it reports on a real Tesseract page.
 * All listing-like text comes from the corpus files (Req 15.12).
 */
import { readFileSync } from 'node:fs'
import { computeC64Proofreader2 } from '@revenant/dialects'
import { repairPage } from '@revenant/repair'
import { describe, expect, it } from 'vitest'
import {
  compareWithTruth,
  rowString,
  type TruthLine,
} from '../../src/accuracy.ts'
import { parseCacheEntry } from '../../src/cache.ts'
import { selectRows } from '../../src/rows.ts'

const REPO_ROOT = new URL('../../../../', import.meta.url)
const read = (path: string): string =>
  readFileSync(new URL(path, REPO_ROOT), 'utf8')

const manifest = JSON.parse(read('corpus/ocr/sample.json')) as {
  image: string
  key: string
  label: string
}
const truth = (JSON.parse(read('corpus/truth.json')) as { lines: TruthLine[] })
  .lines

describe(`synthetic accuracy of ${manifest.image} (cache key ${manifest.key})`, () => {
  it('prints the Accuracy_Report; the counts add up and the rates are in bounds', () => {
    const entry = parseCacheEntry(read(`corpus/ocr/${manifest.key}.json`))
    expect(entry.key).toBe(manifest.key)
    const { rows, dropped } = selectRows(entry.page, computeC64Proofreader2)
    const repair = repairPage(rows, computeC64Proofreader2)
    const report = compareWithTruth(rows, truth, repair, 'synthetic')
    const after = report.after
    if (after === undefined) throw new Error('compareWithTruth gave no after figures')

    const percent = (rate: number): string => `${(rate * 100).toFixed(2)} %`
    const out = [
      `SYNTHETIC: not a G1 result (${manifest.image}, label ${manifest.label}, key ${manifest.key})`,
      `  OCR lines ${entry.page.lines.length}; selectRows kept ${rows.length}, dropped ${dropped.length}`,
      `  truth lines ${report.truthLines}; paired ${report.paired}; unpaired truth ${report.unpairedTruth}; unpaired OCR ${report.unpairedOcr}`,
      `  before: exact ${report.before.exact}/${report.truthLines}; char errors ${report.before.charErrors}/${report.before.truthChars}; CER ${percent(report.before.cer)}`,
      `  after: VERIFIED=truth ${after.verifiedTruth}; VERIFIED other ${after.verifiedOther}; ` +
        `AMBIGUOUS with truth ${after.ambiguousTruth}; AMBIGUOUS without truth ${after.ambiguousNoTruth}; ` +
        `UNRESOLVED ${after.unresolved}; unpaired ${after.unpaired}`,
      `  after: char errors ${after.charErrors}/${report.before.truthChars}; CER ${percent(after.cer)}`,
    ]
    for (const pair of report.pairs) {
      const truthRow = pair.truth === null ? null : rowString(truth[pair.truth]!)
      if (pair.ocr === null) {
        out.push(`  unpaired truth: ${truthRow}`)
        continue
      }
      const line = repair.lines[pair.ocr]!
      const ocrRow = rowString(rows[pair.ocr]!)
      const chosen = line.chosen === undefined ? null : rowString(line.chosen)
      if (line.status === 'VERIFIED' && chosen === truthRow) continue
      const reason =
        line.unresolvedReason === undefined ? '' : ` (${line.unresolvedReason})`
      out.push(
        `  row ${pair.ocr}: ${line.status}${reason}, ${line.candidates.length} candidate(s)`,
        `    truth:  ${truthRow ?? '(unpaired OCR line)'}`,
        `    OCR:    ${ocrRow}`,
        `    chosen: ${chosen ?? '(none)'}${line.chosen === undefined ? '' : `, lintOk ${line.chosen.lintOk}`}`,
      )
    }
    console.log(out.join('\n'))

    // The counts add up.
    expect(report.label).toBe('synthetic')
    expect(report.truthLines).toBe(truth.length)
    expect(report.paired + report.unpairedTruth).toBe(report.truthLines)
    expect(report.paired + report.unpairedOcr).toBe(rows.length)
    expect(report.before.exact).toBeLessThanOrEqual(report.paired)
    expect(
      after.verifiedTruth +
        after.verifiedOther +
        after.ambiguousTruth +
        after.ambiguousNoTruth +
        after.unresolved +
        after.unpaired,
    ).toBe(report.truthLines)
    expect(after.unpaired).toBe(report.unpairedTruth)

    // The rates are within their bounds: at least 0, and at most the cost of
    // leaving every OCR and truth line unpaired.
    const ocrChars = rows.reduce((sum, row) => sum + rowString(row).length, 0)
    const truthChars = report.before.truthChars
    expect(truthChars).toBeGreaterThan(0)
    for (const { charErrors, cer } of [report.before, after]) {
      expect(charErrors).toBeGreaterThanOrEqual(0)
      expect(charErrors).toBeLessThanOrEqual(ocrChars + truthChars)
      expect(cer).toBeCloseTo(charErrors / truthChars, 12)
      expect(cer).toBeGreaterThanOrEqual(0)
      expect(cer).toBeLessThanOrEqual((ocrChars + truthChars) / truthChars)
    }
  })
})
