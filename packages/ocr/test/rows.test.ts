/**
 * Row-selection examples (ocr-adapters Req 3.3, 3.4).
 *
 * The corpus page is rebuilt in memory from `corpus/truth.json` with
 * `@revenant/typesetter`'s `layout` and `pageText`, so no listing text is
 * repeated here. Each line becomes an Ocr_Line with confidence 1 per
 * character and no bbox.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { DialectPlugin } from '@revenant/core'
import { computeC64Proofreader2 } from '@revenant/dialects'
import { layout, pageText, type ProgramLine } from '@revenant/typesetter'
import { digitLikeSet, selectRows } from '../src/rows.ts'
import type { OcrLine, OcrPage } from '../src/types.ts'

interface Truth {
  readonly program: string
  readonly lines: readonly (ProgramLine & { readonly code: string })[]
}

const TRUTH = new URL('../../../corpus/truth.json', import.meta.url)
const truth = JSON.parse(readFileSync(TRUTH, 'utf8')) as Truth

const dialect = computeC64Proofreader2

/** A dialect with no confusion sets, so nothing is Digit_Like. */
const noConfusions: DialectPlugin = { ...dialect, confusionSets: {} }

function ocrLine(text: string): OcrLine {
  return { text, confidence: Array.from(text, () => 1), bbox: null }
}

function ocrPage(texts: readonly string[]): OcrPage {
  return { adapter: 'test', lines: texts.map(ocrLine), rotationRadians: 0 }
}

describe('selectRows on the corpus page (Req 3.4)', () => {
  const codeLength = truth.lines[0]!.code.length
  const pages = pageText(layout(truth.lines, dialect, codeLength, truth.program))

  it('is one page of a header, 32 rows and a footer', () => {
    expect(pages).toHaveLength(1)
    expect(truth.lines).toHaveLength(32)
    expect(pages[0]).toHaveLength(34)
  })

  it('keeps exactly the 32 rows, in order, and drops the header and footer', () => {
    const text = pages[0]!
    const page = ocrPage(text)
    const { rows, dropped } = selectRows(page, dialect)
    expect(rows).toHaveLength(32)
    rows.forEach((row, i) => expect(row).toBe(page.lines[i + 1]))
    expect(rows.map(r => r.text)).toEqual(text.slice(1, -1))
    expect(dropped).toEqual([
      { index: 0, reason: 'no-line-number' },
      { index: 33, reason: 'no-line-number' },
    ])
  })
})

describe('selectRows line numbers and drop reasons (Req 3.1, 3.2, 3.3)', () => {
  it('keeps line numbers misread as l0, IO and S0', () => {
    const page = ocrPage(['l0 PRINT X', 'IO GOTO 30', 'S0 END'])
    expect(selectRows(page, dialect)).toEqual({
      rows: page.lines,
      dropped: [],
    })
  })

  it('drops l0 when the dialect has no confusion sets', () => {
    const page = ocrPage(['l0 PRINT X', '10 PRINT X'])
    const { rows, dropped } = selectRows(page, noConfusions)
    expect(rows).toEqual([page.lines[1]])
    expect(dropped).toEqual([{ index: 0, reason: 'no-line-number' }])
    expect(digitLikeSet(noConfusions).size).toBe(0)
  })

  it('reports blank, one-token and no-line-number lines by index', () => {
    const page = ocrPage(['  ', 'PRINT', '123456 X', 'P1 X', '7 Y'])
    const { rows, dropped } = selectRows(page, dialect)
    expect(rows).toEqual([page.lines[4]])
    expect(dropped).toEqual([
      { index: 0, reason: 'blank' },
      { index: 1, reason: 'one-token' },
      { index: 2, reason: 'no-line-number' },
      { index: 3, reason: 'no-line-number' },
    ])
  })

  it('takes Digit_Like from the confusion sets and folds uppercase keys', () => {
    const set = digitLikeSet(dialect)
    for (const c of ['O', 'o', 'I', 'i', 'l', 'S', 's', '|']) {
      expect(set.has(c), c).toBe(true)
    }
    for (const c of [',', ':', '"', 'P', 'L']) {
      expect(set.has(c), c).toBe(false)
    }
  })
})
