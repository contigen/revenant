// Feature: ocr-adapters, Property 8: Tesseract conversion follows the reference mapping
//
// For any generated Tesseract block data (blocks of paragraphs of lines, each
// with text, a line confidence, a bbox and words of symbols with confidences,
// plus `choices` filled with arbitrary data), `fromTesseractPage` returns one
// line per Tesseract line with non-empty text, in block, paragraph and line
// order, with the text minus its trailing line break and the same bbox; its
// confidences equal a reference implementation of Requirement 5.6 when the
// symbol count equals the non-space count and of Requirement 5.7 otherwise;
// and changing every `choices` entry does not change the result.
//
// **Validates: Requirements 5.4, 5.5, 5.6, 5.7, 5.8, 15.8**
// - 5.4: lines are taken in block, paragraph and line order.
// - 5.5: text without its trailing line break, the same bbox, and
//   `rotationRadians` from the applied rotation (0 when none).
// - 5.6: matching counts map symbol confidences / 100, clamped to 0–1, onto
//   the non-whitespace characters; whitespace takes the lower of its nearest
//   non-whitespace neighbours.
// - 5.7: mismatched counts give every character the line confidence.
// - 5.8: empty lines are dropped and `choices` is never read.
// - 15.8: the property itself.
//
// The reference below is written from the requirements, independently of
// `src/tesseract.ts`: it scans outwards from each whitespace character for
// its neighbours instead of sweeping the line twice. All text is generated;
// none is a magazine listing.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { fromTesseractPage } from '../../src/tesseract.ts'
import { checkOcrPage, type OcrLine, type OcrPage } from '../../src/types.ts'
import {
  junkChoices,
  tesseractLines,
  tesseractPage,
  withChoices,
  type TesseractLikeLine,
  type TesseractLikePage,
} from '../arbitraries.ts'

const NUM_RUNS = 300

/** Req 5.6/5.7: a 0–100 confidence as 0–1, clamped; NaN reads as 0. */
function refScale(c: number): number {
  if (Number.isNaN(c)) return 0
  if (c <= 0) return 0
  if (c >= 100) return 1
  return c / 100
}

function isWhitespace(ch: string): boolean {
  return ch.trim() === ''
}

/** Req 5.6 and 5.7 for one line whose trailing break is already removed. */
function refConfidences(text: string, line: TesseractLikeLine): number[] {
  const lineConf = refScale(line.confidence)
  const symbolConfs: number[] = []
  for (const word of line.words) {
    for (const symbol of word.symbols) symbolConfs.push(symbol.confidence)
  }
  const units = text.split('')
  const nonWhitespace = units.filter(ch => !isWhitespace(ch)).length
  if (symbolConfs.length !== nonWhitespace) return units.map(() => lineConf)

  // Non-whitespace characters take their symbol's confidence, in order.
  const own: (number | undefined)[] = []
  let k = 0
  for (const ch of units) {
    own.push(isWhitespace(ch) ? undefined : refScale(symbolConfs[k++]!))
  }
  // Whitespace takes the lower of the nearest non-whitespace on each side.
  return own.map((value, i) => {
    if (value !== undefined) return value
    let left: number | undefined
    for (let j = i - 1; j >= 0 && left === undefined; j--) left = own[j]
    let right: number | undefined
    for (let j = i + 1; j < own.length && right === undefined; j++) {
      right = own[j]
    }
    const sides = [left, right].filter((v): v is number => v !== undefined)
    // A whitespace-only line has no neighbours; the generators never make
    // one, so this only keeps the reference total.
    return sides.length === 0 ? lineConf : Math.min(...sides)
  })
}

/** The page Req 5.4–5.8 call for. */
function refPage(page: TesseractLikePage): OcrPage {
  const lines: OcrLine[] = []
  for (const line of tesseractLines(page)) {
    const text = line.text.replace(/\n$/, '')
    if (text.length === 0) continue
    lines.push({
      text,
      confidence: refConfidences(text, line),
      bbox: {
        x0: line.bbox.x0,
        y0: line.bbox.y0,
        x1: line.bbox.x1,
        y1: line.bbox.y1,
      },
    })
  }
  const rotation = page.rotateRadians
  return {
    adapter: 'tesseract',
    lines,
    rotationRadians:
      rotation === undefined || rotation === null ? 0 : rotation,
  }
}

/** A copy of `page` whose every word's `choices` throws when read. */
function withTrappedChoices(page: TesseractLikePage): TesseractLikePage {
  const copy = structuredClone(page)
  for (const line of tesseractLines(copy)) {
    for (const word of line.words) {
      Object.defineProperty(word, 'choices', {
        get() {
          throw new Error('fromTesseractPage read `choices`')
        },
        enumerable: true,
        configurable: true,
      })
    }
  }
  return copy
}

describe('Property 8: Tesseract conversion follows the reference mapping', () => {
  it('equals the reference mapping, passes the page contract and ignores choices', () => {
    fc.assert(
      fc.property(tesseractPage, junkChoices, (page, junk) => {
        const before = structuredClone(page)
        const actual = fromTesseractPage(page)

        expect(actual).toEqual(refPage(page))
        expect(checkOcrPage(actual)).toEqual([])
        // Different `choices` give the identical page.
        expect(fromTesseractPage(withChoices(page, junk))).toEqual(actual)
        // `choices` is never read: reading it would throw.
        expect(fromTesseractPage(withTrappedChoices(page))).toEqual(actual)
        // The input is left as it was.
        expect(page).toEqual(before)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('generates both count cases and dropped lines', () => {
    // Guards the property against generators that stop covering Req 5.6,
    // 5.7 or the empty-line drop of 5.8.
    let matched = 0
    let mismatched = 0
    let dropped = 0
    fc.assert(
      fc.property(tesseractPage, page => {
        for (const line of tesseractLines(page)) {
          const text = line.text.replace(/\n$/, '')
          if (text === '') {
            dropped++
            continue
          }
          const symbols = line.words.reduce((n, w) => n + w.symbols.length, 0)
          const nonWhitespace = text.split('').filter(c => !isWhitespace(c))
          if (symbols === nonWhitespace.length) matched++
          else mismatched++
        }
      }),
      { numRuns: NUM_RUNS },
    )
    expect(matched).toBeGreaterThan(0)
    expect(mismatched).toBeGreaterThan(0)
    expect(dropped).toBeGreaterThan(0)
  })
})
