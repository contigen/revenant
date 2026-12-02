// Feature: typesetter-corpus, Property 3: For all Valid_Programs, layout produces ceil(rows / 40) pages; every page but the last holds exactly 40 Rows, the last holds the remainder (1–40), and concatenating the pages' Rows in order yields one Row per Program_Line in program order
//
// The property also checks each page's footer, `PAGE <i> OF <n>`, since the
// page count it reports is the one under test. The run counts how many
// programs span two and three pages and fails if either never occurred, so
// a change to the generator cannot silently drop the multi-page cases.
//
// **Validates: Requirements 6.2**
// - 6.2: at most 40 Rows a page, every page except the last filled with 40
//   Rows, and ceil(rows / 40) pages.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { layout, ROWS_PER_PAGE } from '../../src/layout.ts'
import { plugin, programLines, title } from '../arbitraries.ts'

const CODE_LENGTH = plugin.checksum(0, '').length
const NUM_RUNS = 200
// Programs run to 120 lines and layout self-checks every Row, so allow more
// than Vitest's default 5 s.
const TIMEOUT_MS = 60_000

describe('Property 3: pagination invariant', () => {
  it(
    'pages = ceil(n / 40), full pages but the last, rows in program order',
    () => {
      let overOnePage = 0
      let overTwoPages = 0
      fc.assert(
        fc.property(programLines, title, (lines, name) => {
          const n = lines.length
          if (n > ROWS_PER_PAGE) overOnePage++
          if (n > 2 * ROWS_PER_PAGE) overTwoPages++

          const { pages } = layout(lines, plugin, CODE_LENGTH, name)
          const pageCount = Math.ceil(n / ROWS_PER_PAGE)
          expect(pages).toHaveLength(pageCount)

          pages.forEach((page, i) => {
            if (i < pageCount - 1) {
              expect(page.rows).toHaveLength(ROWS_PER_PAGE)
            } else {
              expect(page.rows.length).toBeGreaterThanOrEqual(1)
              expect(page.rows.length).toBeLessThanOrEqual(ROWS_PER_PAGE)
            }
            expect(page.footer).toBe(`PAGE ${i + 1} OF ${pageCount}`)
          })

          const rows = pages.flatMap(page =>
            page.rows.map(({ lineNo, text }) => ({ lineNo, text })),
          )
          expect(rows).toEqual(lines)
        }),
        { numRuns: NUM_RUNS },
      )
      // Uniform lengths 1–120 put about two thirds of programs over 40 lines
      // and one third over 80; zero of either means the generator changed.
      expect(overOnePage).toBeGreaterThan(0)
      expect(overTwoPages).toBeGreaterThan(0)
    },
    TIMEOUT_MS,
  )
})
