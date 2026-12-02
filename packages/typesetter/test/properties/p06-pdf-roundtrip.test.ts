// Feature: typesetter-corpus, Property 6: For all Valid_Programs and titles, the per-page text runs reconstructed from renderPdf(layout) with pdfjs-dist (grouped by baseline from top to bottom, ordered by x) give, for each Row, a left run equal to the Row's Typed_Line (compared after trimming its right edge) and a right run equal to the Row's code, in program order
//
// **Validates: Requirements 8.3, 8.4**
// - 8.3: each Row is a run at the Program_Column's left edge and a separate
//   run at the Code_Column's left edge.
// - 8.4: the Page_Text rebuilt from the PDF's text content equals the
//   layout's Page_Text, and each rebuilt Row line parses back to its Row.
//
// How the text is rebuilt. pdfjs splits a drawn run wherever it holds two or
// more spaces and reports the gap as a single " " item with the gap's width
// (verified on pdfjs-dist 6.5.438), so concatenating item strings would lose
// spaces. Courier is monospaced (6 pt per cell at 10 pt), so each non-space
// item is placed at the cell its x position names, and whitespace-only items
// are dropped. Items whose x is left of the Code_Column form the left run;
// items at or right of it form the right run.
//
// The standard-font warning ("Ensure that the `standardFontDataUrl` API
// parameter is provided") is harmless for text extraction; `verbosity:
// VerbosityLevel.ERRORS` silences it.
import fc from 'fast-check'
import { PageSizes } from 'pdf-lib'
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { describe, expect, it } from 'vitest'
import type { ListingLine } from '@revenant/core'
import {
  CODE_GAP,
  layout,
  pageText,
  PROGRAM_COLUMN,
  ROWS_PER_PAGE,
} from '../../src/layout.ts'
import { renderPdf } from '../../src/pdf.ts'
import { typedLine } from '../../src/program.ts'
import { plugin, programLines, title } from '../arbitraries.ts'

/** The Dialect's code length, read the way the design reads it. */
const CODE_LENGTH = plugin.checksum(0, '').length

/** Page geometry from the design ("Page geometry and OCR"). */
const [PAGE_WIDTH, PAGE_HEIGHT] = PageSizes.A4 as [number, number]
const CELL = 6
const PITCH = 16
const LEFT = (PAGE_WIDTH - (PROGRAM_COLUMN + CODE_GAP + CODE_LENGTH) * CELL) / 2
const CODE_LEFT = LEFT + (PROGRAM_COLUMN + CODE_GAP) * CELL
const HEADER_Y = PAGE_HEIGHT - 72

/** Positions match to within this many points (pdf.ts rounds to 0.01 pt). */
const EPS = 0.02

// Each run renders and parses a PDF of up to three pages, which is far
// slower than the layout properties, so the run count stays at the floor.
const NUM_RUNS = 100
const TIMEOUT_MS = 300_000

/** One positioned text item from pdfjs. */
interface Item {
  readonly str: string
  readonly x: number
  readonly y: number
}

/** One baseline of a page: its y and its items in x order. */
interface Baseline {
  readonly y: number
  readonly items: readonly Item[]
}

/** Read every page's non-space text items, grouped by baseline, top first. */
async function extract(bytes: Uint8Array): Promise<Baseline[][]> {
  const task = getDocument({
    data: bytes,
    verbosity: VerbosityLevel.ERRORS,
    disableFontFace: true,
  })
  try {
    const doc = await task.promise
    const pages: Baseline[][] = []
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n)
      const content = await page.getTextContent()
      const byY = new Map<number, Item[]>()
      for (const raw of content.items) {
        if (!('str' in raw) || raw.str.trim() === '') continue
        const x = raw.transform[4] as number
        const y = raw.transform[5] as number
        const key = Math.round(y * 100)
        const group = byY.get(key) ?? []
        group.push({ str: raw.str, x, y })
        byY.set(key, group)
      }
      pages.push(
        [...byY.entries()]
          .sort(([a], [b]) => b - a)
          .map(([key, items]) => ({
            y: key / 100,
            items: [...items].sort((a, b) => a.x - b.x),
          })),
      )
    }
    return pages
  } finally {
    await task.destroy()
  }
}

/** Lay items out on a monospaced grid whose column 0 is at `origin`. */
function cells(items: readonly Item[], origin: number): string {
  let out = ''
  for (const { str, x } of items) {
    const column = Math.round((x - origin) / CELL)
    expect(Math.abs(origin + column * CELL - x)).toBeLessThan(EPS)
    expect(column).toBeGreaterThanOrEqual(out.length)
    out = out.padEnd(column, ' ') + str
  }
  return out
}

describe('Property 6: PDF round trip (pdfjs-dist text runs)', () => {
  it(
    'each Row reads back as a Typed_Line run and a code run; Page_Text matches',
    async () => {
      await fc.assert(
        fc.asyncProperty(programLines, title, async (lines, name) => {
          const page = layout(lines, plugin, CODE_LENGTH, name)
          const extracted = await extract(await renderPdf(page))

          // One PDF page per layout page (Req 8.1, needed to pair pages).
          expect(extracted.length).toBe(page.pages.length)

          const rebuiltText: string[][] = []
          const parsed: (ListingLine | null)[] = []
          extracted.forEach((baselines, p) => {
            const expected = page.pages[p]!
            // Header, one baseline per Row, footer; no other text.
            expect(baselines.length).toBe(expected.rows.length + 2)
            const header = baselines[0]!
            const footer = baselines[baselines.length - 1]!
            const rows = baselines.slice(1, -1)

            expect(header.y).toBeCloseTo(HEADER_Y, 1)
            expect(header.items[0]!.x).toBeCloseTo(LEFT, 1)
            const headerText = cells(header.items, LEFT)
            expect(headerText).toBe(expected.header)

            expect(footer.y).toBeCloseTo(
              HEADER_Y - (3 + ROWS_PER_PAGE) * PITCH,
              1,
            )
            const footerText = cells(footer.items, LEFT)
            expect(footerText).toBe(expected.footer)

            const pageLines = [headerText]
            rows.forEach((baseline, i) => {
              const row = expected.rows[i]!
              expect(baseline.y).toBeCloseTo(HEADER_Y - (2 + i) * PITCH, 1)
              const leftItems = baseline.items.filter(
                it => it.x < CODE_LEFT - EPS,
              )
              const rightItems = baseline.items.filter(
                it => it.x >= CODE_LEFT - EPS,
              )

              // Req 8.3: the runs start at the two column edges.
              expect(leftItems[0]!.x).toBeCloseTo(LEFT, 1)
              expect(rightItems[0]!.x).toBeCloseTo(CODE_LEFT, 1)

              const left = cells(leftItems, LEFT).trimEnd()
              const right = cells(rightItems, CODE_LEFT)
              expect(left).toBe(typedLine(row))
              expect(right).toBe(row.code)
              expect(right).toBe(plugin.checksum(row.lineNo, row.text))

              const rowLine =
                left.padEnd(PROGRAM_COLUMN, ' ') + ' '.repeat(CODE_GAP) + right
              pageLines.push(rowLine)
              parsed.push(plugin.parseListingLine(rowLine))
            })
            pageLines.push(footerText)
            rebuiltText.push(pageLines)
          })

          // Req 8.4: the rebuilt Page_Text equals the layout's.
          expect(rebuiltText).toEqual(pageText(page))
          // The rebuilt Row lines parse back to the program, in order.
          expect(parsed).toEqual(
            lines.map(({ lineNo, text }) => ({
              lineNo,
              text,
              code: plugin.checksum(lineNo, text),
            })),
          )
        }),
        { numRuns: NUM_RUNS },
      )
    },
    TIMEOUT_MS,
  )
})
