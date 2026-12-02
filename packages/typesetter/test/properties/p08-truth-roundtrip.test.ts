// Feature: typesetter-corpus, Property 8: For all Valid_Programs and titles, JSON.parse(renderTruth(buildTruth(layout, …))) deep-equals the TruthFile and has a lines array whose entries' lineNo, text and code, in order, equal the Rows of the layout
//
// **Validates: Requirements 10.4**
// - 10.4: parsing the Truth_File JSON yields `lines` whose `lineNo`, `text`
//   and `code` equal the Rows of the Page_Layout in order.
//
// The test also checks, from the same run:
// - each line's code equals `plugin.checksum(lineNo, text)`, so the Rows
//   carry the Dialect's codes;
// - line i (0-based) sits on page floor(i / ROWS_PER_PAGE) + 1 at row
//   (i mod ROWS_PER_PAGE) + 1;
// - re-rendering the parsed value gives the same string, so the serialised
//   form is a fixed point of a parse/re-render cycle.
//
// Source base names are drawn from any code points except the two path
// separators, so JSON escaping of quotes, control characters and lone
// surrogates is exercised too; digests are 64 lowercase hex digits.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { layout, ROWS_PER_PAGE } from '../../src/layout.ts'
import { buildTruth, renderTruth, type TruthFile } from '../../src/truth.ts'
import { plugin, programLines, title } from '../arbitraries.ts'

/** The Dialect's code length, read the way the design reads it. */
const CODE_LENGTH = plugin.checksum(0, '').length

/** A non-empty base name: any code points except `/` and `\`. */
const baseName: fc.Arbitrary<string> = fc
  .string({ unit: 'binary', minLength: 1, maxLength: 40 })
  .filter(s => !/[/\\]/.test(s))

/** A SHA-256 digest as 64 lowercase hex digits. */
const sha256: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(...'0123456789abcdef'),
  minLength: 64,
  maxLength: 64,
})

// Programs run to 120 lines (three pages), so allow more than Vitest's
// default 5 s per test.
const TIMEOUT_MS = 60_000

describe('Property 8: truth JSON round trip', () => {
  it(
    'the parsed truth equals the model, its lines equal the Rows, and re-rendering is stable',
    () => {
      fc.assert(
        fc.property(
          programLines,
          title,
          baseName,
          sha256,
          (lines, name, source, digest) => {
            const page = layout(lines, plugin, CODE_LENGTH, name)
            const truth = buildTruth(page, source, digest)
            const json = renderTruth(truth)
            const parsed = JSON.parse(json) as TruthFile

            // The JSON carries the whole model and nothing else.
            expect(parsed).toStrictEqual(truth)

            // Req 10.4: lineNo, text and code equal the layout's Rows in order.
            const rows = page.pages.flatMap(p => p.rows)
            expect(
              parsed.lines.map(({ lineNo, text, code }) => ({
                lineNo,
                text,
                code,
              })),
            ).toEqual(
              rows.map(({ lineNo, text, code }) => ({ lineNo, text, code })),
            )

            // The Rows are the program lines with the Dialect's codes.
            expect(
              parsed.lines.map(({ lineNo, text, code }) => ({
                lineNo,
                text,
                code,
              })),
            ).toEqual(
              lines.map(({ lineNo, text }) => ({
                lineNo,
                text,
                code: plugin.checksum(lineNo, text),
              })),
            )

            // Page and row numbering follow ROWS_PER_PAGE, both 1-based.
            expect(parsed.lines.map(({ page: p, row }) => [p, row])).toEqual(
              lines.map((_, i) => [
                Math.floor(i / ROWS_PER_PAGE) + 1,
                (i % ROWS_PER_PAGE) + 1,
              ]),
            )

            // Parse then re-render gives the same bytes.
            expect(renderTruth(parsed)).toBe(json)
          },
        ),
        { numRuns: 200 },
      )
    },
    TIMEOUT_MS,
  )
})
