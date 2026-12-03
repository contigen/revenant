/**
 * Example tests for the `repair` command's printed results and JSON report
 * (ocr-adapters Req 13.4–13.6).
 *
 * The page is built in memory from `corpus/truth.json`, the project's own
 * program: a header, four rows (one read correctly, one with a confusion the
 * repair fixes, one with a confusion that leaves two candidates, one with a
 * misread outside the confusion map) and a footer. Rows are read with a wide
 * gap before the code, as Tesseract reads the typeset page.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import {
  rowString,
  selectRows,
  type AdapterIdentity,
  type OcrLine,
  type OcrPage,
} from '@revenant/ocr'
import { formatRawLine, repairPage } from '@revenant/repair'
import {
  buildReport,
  formatLineResult,
  indexWidth,
  summarise,
} from '../src/cli/report.ts'

interface Truth {
  readonly lineNo: number
  readonly text: string
  readonly code: string
}

const truth = (
  JSON.parse(
    readFileSync(
      new URL('../../../corpus/truth.json', import.meta.url),
      'utf8',
    ),
  ) as { lines: Truth[] }
).lines

function truthLine(lineNo: number): Truth {
  const line = truth.find(t => t.lineNo === lineNo)
  if (line === undefined) throw new Error(`no truth line ${lineNo}`)
  return line
}

const ocrLine = (text: string): OcrLine => ({
  text,
  confidence: Array.from(text, () => 0.9),
  bbox: null,
})

/** A row of `lineNo` as OCR reads it, with `find` in its text misread as `misread`. */
function readRow(lineNo: number, find = '', misread = ''): OcrLine {
  const t = truthLine(lineNo)
  if (!t.text.includes(find)) throw new Error(`${find} not in ${lineNo}`)
  return ocrLine(`${t.lineNo} ${t.text.replace(find, misread)}     ${t.code}`)
}

const HEADER = ocrLine('SEANCE - A REVENANT TYPE-IN')
const FOOTER = ocrLine('PAGE 1 OF 1')
const ROWS = [
  readRow(10), // read correctly
  readRow(30, 'GOSUB', 'G0SUB'), // O read as 0: one repair
  readRow(60, '80', 'B0'), // 8 read as B: two candidates
  readRow(210, 'NEXT T', 'NEXT Y'), // T read as Y: not in the confusion map
]
const PAGE: OcrPage = {
  adapter: 'tesseract',
  lines: [HEADER, ...ROWS, FOOTER],
  rotationRadians: 0,
}
const IDENTITY: AdapterIdentity = { id: 'tesseract', config: { psm: 6 } }

const selection = selectRows(PAGE, dialect)
const repair = repairPage(selection.rows, dialect)

const at = <T>(items: readonly T[], i: number): T => {
  const item = items[i]
  if (item === undefined) throw new Error(`no item ${i}`)
  return item
}

describe('formatLineResult', () => {
  it('selects the four rows and repairs them to the expected statuses', () => {
    expect(selection.rows).toEqual(ROWS)
    expect(repair.lines.map(l => l.status)).toEqual([
      'VERIFIED',
      'VERIFIED',
      'AMBIGUOUS',
      'UNRESOLVED',
    ])
  })

  it('prints each row with its label, Row_String and before/after, count or reason', () => {
    const printed = selection.rows.flatMap((row, i) =>
      formatLineResult(i, row, at(repair.lines, i), indexWidth(4)),
    )
    const t10 = formatRawLine(truthLine(10))
    expect(printed).toEqual([
      ` 1 VERIFIED    ${t10}`,
      ' 2 VERIFIED    before: 30 G0SUB 280 JK',
      '               after:  30 GOSUB 280 JK',
      ' 3 AMBIGUOUS   60 FOR D=1 TO B0:NEXT D,I ED   (2 candidates)',
      ' 4 UNRESOLVED  210 NEXT Y JJ   (no-match)',
    ])
  })

  it('widens the index column for pages of 100 rows or more', () => {
    const lines = formatLineResult(99, at(ROWS, 1), at(repair.lines, 1), 3)
    expect(lines.map(l => l.slice(0, 16))).toEqual([
      '100 VERIFIED    ',
      '                ',
    ])
    expect(indexWidth(9)).toBe(2)
    expect(indexWidth(100)).toBe(3)
  })
})

describe('summarise', () => {
  it('counts statuses and dropped lines and names the adapter and cache', () => {
    expect(summarise(repair, selection, 'tesseract', 'hit')).toBe(
      '4 rows: 2 VERIFIED, 1 AMBIGUOUS, 1 UNRESOLVED; 2 lines dropped; adapter tesseract (cache hit); exportable: no',
    )
  })

  it('uses the singular, leaves out an unused cache and reports an exportable page', () => {
    const one = selectRows(
      { adapter: 'vision', lines: [HEADER, at(ROWS, 1)], rotationRadians: 0 },
      dialect,
    )
    const fixed = repairPage(one.rows, dialect)
    expect(summarise(fixed, one, 'vision', 'none')).toBe(
      '1 row: 1 VERIFIED, 0 AMBIGUOUS, 0 UNRESOLVED; 1 line dropped; adapter vision; exportable: yes',
    )
  })
})

describe('buildReport', () => {
  const image = {
    path: 'photos/page.png',
    sha256: 'ab'.repeat(32),
    byteLength: 1234,
    mediaType: 'image/png' as const,
  }
  const report = buildReport({
    image,
    identity: IDENTITY,
    cache: 'miss',
    page: PAGE,
    selection,
    repair,
  })

  it('records the image, adapter, dialect, dropped lines and summary', () => {
    expect(report.schemaVersion).toBe(1)
    expect(report.image).toEqual(image)
    expect(report.adapter).toEqual({ ...IDENTITY, cache: 'miss' })
    expect(report.dialect).toBe(dialect.id)
    expect(report.dropped).toEqual([
      { index: 0, reason: 'no-line-number', text: HEADER.text },
      { index: 5, reason: 'no-line-number', text: FOOTER.text },
    ])
    expect(report.summary).toEqual({
      verified: 2,
      ambiguous: 1,
      unresolved: 1,
      dropped: 2,
      exportable: false,
    })
    expect(report.repair).toBe(repair)
  })

  it('records one line per row with before, after, candidates and reason', () => {
    const t10 = formatRawLine(truthLine(10))
    const t30 = formatRawLine(truthLine(30))
    const t60 = formatRawLine(truthLine(60))
    expect(report.lines.map(l => l.index)).toEqual([0, 1, 2, 3])
    expect(report.lines.map(l => l.before)).toEqual(ROWS.map(rowString))
    expect(at(report.lines, 0)).toEqual({
      index: 0,
      status: 'VERIFIED',
      before: t10,
      after: t10,
      candidates: [t10],
    })
    expect(at(report.lines, 1)).toMatchObject({ after: t30, candidates: [t30] })
    const ambiguous = at(report.lines, 2)
    expect(ambiguous.after).toBeUndefined()
    expect(ambiguous.candidates).toHaveLength(2)
    expect(ambiguous.candidates).toContain(t60)
    expect(at(report.lines, 3)).toEqual({
      index: 3,
      status: 'UNRESOLVED',
      before: rowString(at(ROWS, 3)),
      candidates: [],
      unresolvedReason: 'no-match',
    })
  })

  it('survives a JSON round trip', () => {
    const parsed = JSON.parse(JSON.stringify(report)) as typeof report
    expect(parsed.lines).toEqual(report.lines)
    expect(parsed.repair.lines).toHaveLength(4)
  })
})
