// Feature: typesetter-corpus, Property 4: For all Valid_Programs and titles, parsing each Row line of the layout's Page_Text with the Dialect's parseListingLine yields, across pages in order, a ListingLine whose lineNo and text equal the program's and whose code equals plugin.checksum(lineNo, text); and every header and footer line of the Page_Text parses to null
//
// **Validates: Requirements 6.1, 6.3, 6.4, 6.9, 15.1**
// - 6.1: one Row per Program_Line, in program order, with the Dialect's code.
// - 6.3: every page has a header and a footer line (Page_Furniture).
// - 6.4: a Row line is the Typed_Line, the Code_Gap, then the code, so the
//   code is not part of the typed text.
// - 6.9: every Row line parses back to its own Row.
// - 15.1: the typeset round trip over generated programs and titles.
//
// How Row lines are identified: by position, as the Page_Text glossary
// defines a page (header line, one line per Row, footer line). On each page
// the first line is the header, the last is the footer, and every line in
// between is a Row line. Nothing about a line's content is used to classify
// it, so a furniture line that parsed as a listing line would fail the test.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { ListingLine } from '@revenant/core'
import { layout, pageText } from '../../src/layout.ts'
import { plugin, programLines, title } from '../arbitraries.ts'

/** The Dialect's code length, read the way the design reads it. */
const CODE_LENGTH = plugin.checksum(0, '').length

// Programs run to 120 lines (three pages), so allow more than Vitest's
// default 5 s per test.
const TIMEOUT_MS = 60_000

describe('Property 4: typeset round trip (layout Page_Text)', () => {
  it(
    'Row lines parse back to the program in order; furniture parses to null',
    () => {
      fc.assert(
        fc.property(programLines, title, (lines, name) => {
          const pages = pageText(layout(lines, plugin, CODE_LENGTH, name))

          const parsedRows: (ListingLine | null)[] = []
          for (const page of pages) {
            // A page holds a header, at least one Row and a footer.
            expect(page.length).toBeGreaterThanOrEqual(3)
            const header = page[0] as string
            const footer = page[page.length - 1] as string
            expect(plugin.parseListingLine(header)).toBeNull()
            expect(plugin.parseListingLine(footer)).toBeNull()
            for (const rowLine of page.slice(1, -1)) {
              parsedRows.push(plugin.parseListingLine(rowLine))
            }
          }

          expect(parsedRows).toEqual(
            lines.map(({ lineNo, text }) => ({
              lineNo,
              text,
              code: plugin.checksum(lineNo, text),
            })),
          )
        }),
        { numRuns: 200 },
      )
    },
    TIMEOUT_MS,
  )
})
