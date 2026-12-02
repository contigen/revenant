// Feature: typesetter-corpus, Property 5: For all Valid_Programs and titles, the Page_Text reconstructed from renderHtml(layout) with the parse5 HTML parser (collecting each line's cells in document order and decoding entities) equals the layout's Page_Text exactly, spaces included
//
// **Validates: Requirements 7.2, 7.3, 7.5**
// - 7.2: each Row has a separate `prog` and `code` cell, and every space of
//   the Typed_Line survives (the joined lines equal the Page_Text exactly,
//   and the `prog` cell trimmed on the right is the Typed_Line).
// - 7.3: `& < > "` are escaped. The generators put these characters, and
//   strings such as `&LT;` that HTML would decode if left unescaped, into
//   program texts and titles; any missed escape breaks the round trip.
// - 7.5: the Page_Text extracted with an HTML parser equals the layout's.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { renderHtml } from '../../src/html.ts'
import {
  CODE_GAP,
  PROGRAM_COLUMN,
  layout,
  pageText,
} from '../../src/layout.ts'
import {
  TYPED_LIMIT,
  typedLine,
  type ProgramLine,
} from '../../src/program.ts'
import {
  MAX_LINE_NUMBER,
  MAX_PROGRAM_LINES,
  plugin,
  progText,
  title,
} from '../arbitraries.ts'
import { documentTitle, extractCells } from '../helpers/html-cells.ts'

/** The Dialect's code length, read the way the design reads it. */
const CODE_LENGTH = plugin.checksum(0, '').length

// Programs run to 120 lines (three pages), so allow more than Vitest's
// default 5 s per test.
const TIMEOUT_MS = 60_000

/**
 * Segments rich in HTML-special characters. Each is MVP_Charset, holds a `"`
 * only as part of a closed quote, has `?` only inside quotes, and starts and
 * ends with a non-space, non-digit character, so any concatenation of them
 * (with spaces between) is a valid Program_Line text.
 */
const HTML_SEGMENTS = [
  '&',
  '<',
  '>',
  '<>',
  '&LT;',
  '&GT;',
  '&AMP;',
  '&QUOT;',
  '&LT',
  '"&<>"',
  '"A&B<C>D"',
  '"<?>"',
  '"&QUOT;"',
  '""',
  'A',
  'PRINT',
]

/** A valid text built mostly from {@link HTML_SEGMENTS}, within `maxLength`. */
function htmlText(maxLength: number): fc.Arbitrary<string> {
  const segment = fc.constantFrom(...HTML_SEGMENTS)
  const body = fc
    .tuple(fc.constantFrom('', '', ' ', '  '), segment)
    .map(([spaces, s]) => spaces + s)
  return fc
    .tuple(segment, fc.array(body, { maxLength: 30 }))
    .map(([head, rest]) => {
      let out = head
      for (const s of rest) {
        if (out.length + s.length > maxLength) break
        out += s
      }
      return out
    })
}

/**
 * A Valid_Program as `programLines` builds it, except that each text is
 * drawn from {@link htmlText} two times in three and from `progText`
 * otherwise.
 */
const htmlProgram: fc.Arbitrary<ProgramLine[]> = fc
  .integer({ min: 1, max: MAX_PROGRAM_LINES })
  .chain(n =>
    fc.uniqueArray(fc.integer({ min: 0, max: MAX_LINE_NUMBER }), {
      minLength: n,
      maxLength: n,
    }),
  )
  .map(nos => [...nos].sort((a, b) => a - b))
  .chain(nos =>
    fc.tuple(
      ...nos.map(lineNo => {
        const budget = TYPED_LIMIT - `${lineNo}`.length - 1
        return fc
          .oneof(
            { arbitrary: htmlText(budget), weight: 2 },
            { arbitrary: progText(budget), weight: 1 },
          )
          .map((text): ProgramLine => ({ lineNo, text }))
      }),
    ),
  )

/** Characters for titles that stress escaping. */
const TITLE_CHARS = ['&', '<', '>', '"', ';', 'A', 'L', 'T', 'Q', ' ']

/**
 * A valid title (Req 6.7) of 1–40 characters drawn mostly from
 * {@link TITLE_CHARS}: no leading digit or space, no trailing space.
 */
const htmlTitle: fc.Arbitrary<string> = fc
  .tuple(
    fc.constantFrom(...TITLE_CHARS.filter(c => c !== ' ')),
    fc.string({ unit: fc.constantFrom(...TITLE_CHARS), maxLength: 38 }),
    fc.constantFrom('', ...TITLE_CHARS.filter(c => c !== ' ')),
  )
  .map(([first, middle, last]) => (first + middle + last).trimEnd())

describe('Property 5: HTML round trip', () => {
  it(
    'the parsed HTML gives back the Page_Text, each Row and the title',
    () => {
      fc.assert(
        fc.property(
          htmlProgram,
          fc.oneof(htmlTitle, title),
          (lines, name) => {
            const page = layout(lines, plugin, CODE_LENGTH, name)
            const html = renderHtml(page)
            const pages = extractCells(html)

            // (a) The joined cells of each line equal the Page_Text exactly.
            expect(
              pages.map(p => p.map(cells => cells.map(c => c.text).join(''))),
            ).toEqual(pageText(page))

            // The <title> element decodes to the title.
            expect(documentTitle(html)).toBe(name)

            // (b) Per Row: a prog cell then a code cell, the prog cell is the
            // Typed_Line, padding and Code_Gap, and the joined line parses
            // back to the Row with the Dialect.
            const rows: { prog: string; code: string }[] = []
            for (const p of pages) {
              expect(p.length).toBeGreaterThanOrEqual(3)
              expect(p[0]?.map(c => c.cell)).toEqual(['header'])
              expect(p[p.length - 1]?.map(c => c.cell)).toEqual(['footer'])
              for (const cells of p.slice(1, -1)) {
                expect(cells.map(c => c.cell)).toEqual(['prog', 'code'])
                rows.push({
                  prog: cells[0]?.text ?? '',
                  code: cells[1]?.text ?? '',
                })
              }
            }
            expect(rows).toHaveLength(lines.length)
            rows.forEach(({ prog, code }, i) => {
              const line = lines[i] as ProgramLine
              const expectedCode = plugin.checksum(line.lineNo, line.text)
              expect(prog).toHaveLength(PROGRAM_COLUMN + CODE_GAP)
              expect(prog.trimEnd()).toBe(typedLine(line))
              expect(code).toBe(expectedCode)
              expect(plugin.parseListingLine(prog + code)).toEqual({
                lineNo: line.lineNo,
                text: line.text,
                code: expectedCode,
              })
            })
          },
        ),
        { numRuns: 200 },
      )
    },
    TIMEOUT_MS,
  )
})
