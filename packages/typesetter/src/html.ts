/**
 * HTML rendering of a typeset listing (typesetter-corpus Req 7, 9.3).
 *
 * {@link renderHtml} turns a {@link PageLayout} into one complete,
 * self-contained UTF-8 HTML document: a `<section class="page">` per page
 * holding the header line, one `<div class="row">` per Row and the footer
 * line. The document has no script, no web font, no image and no external
 * URL, and it carries no timestamp, path, user or host name, so the same
 * layout always gives the same string.
 *
 * Every printed line is one block element whose text cells carry a
 * `data-cell` attribute, so a parser can rebuild the Page_Text by
 * concatenating, per line and in document order, the text of its cells:
 *
 * - header line: one `data-cell="header"` element holding the header;
 * - Row line: a `data-cell="prog"` span holding the Typed_Line right-padded
 *   to the Program_Column followed by the blank Code_Gap, then a
 *   `data-cell="code"` span holding the code;
 * - footer line: one `data-cell="footer"` element holding the footer.
 *
 * All text is set with `white-space: pre`, so every space survives. The look
 * is chosen for OCR: a monospace system font stack, black on white, a 16 pt
 * pitch for 10 pt type, and a plain blank gap before the code column.
 *
 * The module is pure and performs no I/O.
 *
 * @packageDocumentation
 */
import { typedLine } from './program.ts'
import {
  CODE_GAP,
  PROGRAM_COLUMN,
  type Page,
  type PageLayout,
  type Row,
} from './layout.ts'

/** Escape the characters that are special in HTML text (Req 7.3). */
function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/**
 * Print CSS: A4 portrait with the design's margins, a monospace system font
 * stack (no download), 10 pt type on a 16 pt pitch, black on white, and a
 * page break after every page section but the last (Req 7.4).
 */
const STYLE = [
  '@page { size: A4 portrait; margin: 72pt 36.64pt; }',
  'html, body { margin: 0; padding: 0; background: #fff; color: #000; }',
  'body { font-family: "Courier New", Courier, monospace; font-size: 10pt; line-height: 16pt; font-variant-ligatures: none; }',
  '.page { width: 87ch; }',
  '.page:not(:last-of-type) { break-after: page; page-break-after: always; }',
  '.line { display: block; margin: 0; white-space: pre; }',
  '.header { margin-bottom: 16pt; }',
  '.footer { margin-top: 16pt; }',
  '.prog, .code { white-space: pre; }',
  '@media screen { body { padding: 36pt; } .page { margin-bottom: 48pt; } }',
].join('\n')

/** The Program_Column text and the Code_Gap of a Row, up to the code. */
function progCell(row: Row): string {
  return typedLine(row).padEnd(PROGRAM_COLUMN, ' ') + ' '.repeat(CODE_GAP)
}

/** One Row; no whitespace between the spans, so none leaks into the text. */
function renderRow(row: Row): string {
  return (
    '<div class="line row">' +
    `<span class="prog" data-cell="prog">${escapeHtml(progCell(row))}</span>` +
    `<span class="code" data-cell="code">${escapeHtml(row.code)}</span>` +
    '</div>'
  )
}

/** One page section: header, Rows, footer (Req 7.1). */
function renderPage(page: Page, index: number): string {
  return [
    `<section class="page" data-page="${index + 1}">`,
    `<div class="line header" data-cell="header">${escapeHtml(page.header)}</div>`,
    ...page.rows.map(renderRow),
    `<div class="line footer" data-cell="footer">${escapeHtml(page.footer)}</div>`,
    '</section>',
  ].join('\n')
}

/**
 * Render a complete, self-contained, deterministic HTML document (Req 7, 9).
 *
 * @param page - The Page_Layout to render.
 * @returns The HTML document as a string, ending with one LF.
 */
export function renderHtml(page: PageLayout): string {
  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    `<title>${escapeHtml(page.title)}</title>`,
    `<style>\n${STYLE}\n</style>`,
    '</head>',
    '<body>',
    ...page.pages.map(renderPage),
    '</body>',
    '</html>',
    '',
  ].join('\n')
}
