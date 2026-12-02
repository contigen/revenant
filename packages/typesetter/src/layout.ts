/**
 * Page layout of a typeset listing (typesetter-corpus Req 6).
 *
 * {@link layout} turns a Valid_Program into a {@link PageLayout}: one
 * {@link Row} per Program_Line with the Dialect's checksum code, at most
 * {@link ROWS_PER_PAGE} Rows a page, and a header and footer per page.
 * {@link pageText} gives the plain-text form every renderer and round-trip
 * test agrees on (the Page_Text).
 *
 * Row line geometry, in character cells: the Typed_Line left-aligned in a
 * {@link PROGRAM_COLUMN}-cell Program_Column, a blank Code_Gap of
 * {@link CODE_GAP} cells, then the code. The header holds the title on the
 * left and `CODES: <dialect id>` ending at the right edge of the code; the
 * footer is `PAGE <i> OF <n>`.
 *
 * The module is pure and performs no I/O.
 *
 * @packageDocumentation
 */
import type { DialectPlugin } from '@revenant/core'
import { typedLine, type ProgramLine } from './program.ts'

/** Width of the Program_Column in character cells (the Typed_Limit). */
export const PROGRAM_COLUMN = 79

/** Blank character cells between the Program_Column and the Code_Column. */
export const CODE_GAP = 6

/** The most Rows on one page. */
export const ROWS_PER_PAGE = 40

/** Longest title (Req 6.7). */
const MAX_TITLE_LENGTH = 40

/** Spaces that must separate the title from the header label (Req 6.8). */
const HEADER_MIN_GAP = 2

/** One listing row (Req 6.1). */
export interface Row {
  readonly lineNo: number
  readonly text: string
  /** The Dialect's `checksum(lineNo, text)`. */
  readonly code: string
}

/** One page: its Rows, header line and footer line (Req 6.2, 6.3). */
export interface Page {
  readonly rows: readonly Row[]
  readonly header: string
  readonly footer: string
}

/** The in-memory model of a typeset listing (Page_Layout). */
export interface PageLayout {
  readonly title: string
  readonly dialectId: string
  /** Length of every code, in characters. */
  readonly codeLength: number
  readonly pages: readonly Page[]
}

/** Why `layout` rejected its options (Req 6.7, 6.8). */
export type TypesetOptionsErrorKind = 'title' | 'dialect-id'

/** Thrown by {@link layout} for a bad title or an over-wide header. */
export class TypesetOptionsError extends Error {
  readonly kind: TypesetOptionsErrorKind

  constructor(kind: TypesetOptionsErrorKind, message: string) {
    super(message)
    this.name = 'TypesetOptionsError'
    this.kind = kind
  }
}

/**
 * Thrown by {@link layout} when a Row line of the Page_Text does not parse
 * back to its own Row with the Dialect's `parseListingLine` (Req 6.9). It
 * signals a layout or dialect bug, not bad user input.
 */
export class LayoutSelfCheckError extends Error {
  /** BASIC line number of the Row that failed the check. */
  readonly lineNo: number

  constructor(lineNo: number, message: string) {
    super(message)
    this.name = 'LayoutSelfCheckError'
    this.lineNo = lineNo
  }
}

/** Total width of a Row line and of the header, in character cells. */
function lineWidth(codeLength: number): number {
  return PROGRAM_COLUMN + CODE_GAP + codeLength
}

/** The header label naming the Dialect. */
function headerLabel(dialectId: string): string {
  return `CODES: ${dialectId}`
}

/** One Row line of the Page_Text: Typed_Line, padding, Code_Gap, code. */
function rowLine(row: Row): string {
  return (
    typedLine(row).padEnd(PROGRAM_COLUMN, ' ') + ' '.repeat(CODE_GAP) + row.code
  )
}

/** Throws `TypesetOptionsError('title')` unless the title meets Req 6.7. */
function checkTitle(title: string): void {
  const problem =
    title.length === 0
      ? 'is empty'
      : title.length > MAX_TITLE_LENGTH
        ? `is ${title.length} characters; the limit is ${MAX_TITLE_LENGTH}`
        : /[^\x20-\x7e]/.test(title)
          ? 'contains a character outside printable ASCII ($20-$7E)'
          : /^[0-9 ]/.test(title)
            ? 'starts with a digit or a space'
            : title.endsWith(' ')
              ? 'ends with a space'
              : undefined
  if (problem !== undefined) {
    throw new TypesetOptionsError('title', `the title ${problem}`)
  }
}

/** Throws unless `line` parses back to `row` at the full Row geometry. */
function selfCheck(
  line: string,
  row: Row,
  dialect: DialectPlugin,
  codeLength: number,
): void {
  const fail = (why: string): never => {
    throw new LayoutSelfCheckError(
      row.lineNo,
      `layout self-check failed for line ${row.lineNo}: ${why}`,
    )
  }
  if (row.code.length !== codeLength) {
    fail(`the code "${row.code}" is not ${codeLength} characters long`)
  }
  if (line.length !== lineWidth(codeLength)) {
    fail(
      `the row line is ${line.length} cells wide, not ${lineWidth(codeLength)}`,
    )
  }
  const parsed = dialect.parseListingLine(line)
  if (parsed === null) {
    fail(`the dialect cannot parse the row line`)
  } else if (
    parsed.lineNo !== row.lineNo ||
    parsed.text !== row.text ||
    parsed.code !== row.code
  ) {
    fail(
      `the row line parses as line ${parsed.lineNo}, text "${parsed.text}", code "${parsed.code}"`,
    )
  }
}

/**
 * Build the Page_Layout (Req 6).
 *
 * Checks the title (Req 6.7) and that `CODES: <dialect id>`, two spaces and
 * the title fit the header width (Req 6.8); computes each Row's code with
 * `dialect.checksum`; puts {@link ROWS_PER_PAGE} Rows on every page but the
 * last; and self-checks every Row line against `dialect.parseListingLine`
 * (Req 6.9).
 *
 * @param lines - A Valid_Program, as returned by `parseProgram`.
 * @param dialect - The Dialect whose codes are printed.
 * @param codeLength - The length of the Dialect's codes.
 * @param title - The program name printed in each header.
 * @throws {@link TypesetOptionsError} for a bad title or over-wide header.
 * @throws {@link LayoutSelfCheckError} when a Row line does not parse back.
 */
export function layout(
  lines: readonly ProgramLine[],
  dialect: DialectPlugin,
  codeLength: number,
  title: string,
): PageLayout {
  checkTitle(title)
  const label = headerLabel(dialect.id)
  const width = lineWidth(codeLength)
  if (title.length + HEADER_MIN_GAP + label.length > width) {
    throw new TypesetOptionsError(
      'dialect-id',
      `the header "${label}" and the title do not fit in ${width} columns`,
    )
  }
  const header = title.padEnd(width - label.length, ' ') + label

  const rows: Row[] = lines.map(({ lineNo, text }) => {
    const row: Row = { lineNo, text, code: dialect.checksum(lineNo, text) }
    selfCheck(rowLine(row), row, dialect, codeLength)
    return row
  })

  const pageCount = Math.ceil(rows.length / ROWS_PER_PAGE)
  const pages: Page[] = []
  for (let i = 0; i < pageCount; i++) {
    pages.push({
      rows: rows.slice(i * ROWS_PER_PAGE, (i + 1) * ROWS_PER_PAGE),
      header,
      footer: `PAGE ${i + 1} OF ${pageCount}`,
    })
  }
  return { title, dialectId: dialect.id, codeLength, pages }
}

/**
 * The Page_Text of a layout: one list of lines per page, holding the header,
 * one line per Row, then the footer (Glossary, Req 15.1).
 */
export function pageText(page: PageLayout): string[][] {
  return page.pages.map(p => [p.header, ...p.rows.map(rowLine), p.footer])
}
