/**
 * Program_File parser, printer and validator (typesetter-corpus Req 4, 5).
 *
 * A Program_File holds one BASIC line per text line, `<lineNo> <text>`,
 * separated by LF or CRLF with an optional final terminator. The parser
 * checks each line in the fixed order of Req 4.11 and throws a
 * {@link TypesetInputError} at the first offender. Lines are never wrapped,
 * truncated or repaired.
 *
 * The module is pure: it takes a string and performs no I/O. Decoding the
 * file's bytes (one Latin-1 character per byte, Req 11.12) is the caller's job.
 *
 * @packageDocumentation
 */
import {
  CharsetError,
  MVP_CHARSET_MAX,
  MVP_CHARSET_MIN,
  crunch,
  detokenize,
} from '@revenant/core'

/** One parsed line of a Program_File (Req 4.1). */
export interface ProgramLine {
  /** The BASIC line number, 0–63999. */
  readonly lineNo: number
  /** Every character after the single space that follows the line number. */
  readonly text: string
}

/** Why a Program_File was rejected (Req 4.3–4.10). */
export type TypesetInputErrorKind =
  | 'empty-program'
  | 'charset'
  | 'syntax'
  | 'empty-text'
  | 'line-number-range'
  | 'line-order'
  | 'leading-space'
  | 'leading-digit'
  | 'trailing-space'
  | 'too-long'
  | 'not-canonical'

/** Optional location details of a {@link TypesetInputError}. */
export interface TypesetInputErrorDetails {
  /** The BASIC line number, when the line number was read. */
  readonly lineNo?: number
  /** 1-based column of the offending character (`charset`). */
  readonly column?: number
  /** Code point of the offending character (`charset`). */
  readonly codePoint?: number
}

/**
 * Thrown by {@link parseProgram} for a Program_File that is not a
 * Valid_Program. The message holds the 1-based source line, the kind and a
 * description (Req 4.12); `description` holds the description alone, so a
 * caller can print `<path>:<sourceLine>: <kind>: <description>` without
 * repeating the line and kind.
 */
export class TypesetInputError extends Error {
  /** Which check failed. */
  readonly kind: TypesetInputErrorKind
  /** 1-based line in the Program_File. */
  readonly sourceLine: number
  /** The problem in words, without the source line or kind. */
  readonly description: string
  /** BASIC line number, when known. */
  readonly lineNo?: number
  /** 1-based column (`charset`). */
  readonly column?: number
  /** Offending code point (`charset`). */
  readonly codePoint?: number

  constructor(
    kind: TypesetInputErrorKind,
    sourceLine: number,
    description: string,
    details: TypesetInputErrorDetails = {},
  ) {
    super(`source line ${sourceLine}: ${kind}: ${description}`)
    this.name = 'TypesetInputError'
    this.kind = kind
    this.sourceLine = sourceLine
    this.description = description
    if (details.lineNo !== undefined) this.lineNo = details.lineNo
    if (details.column !== undefined) this.column = details.column
    if (details.codePoint !== undefined) this.codePoint = details.codePoint
  }
}

/** The longest Typed_Line the C64 screen editor accepts. */
export const TYPED_LIMIT = 79

/** Highest BASIC V2 line number (Req 4.5). */
const MAX_LINE_NUMBER = 63999

/**
 * A line number of 1–5 digits without leading zeros (except `0` itself),
 * optionally followed by one space and the rest of the line (Req 4.4).
 */
const LINE_SHAPE = /^(0|[1-9][0-9]{0,4})(?: (.*))?$/s

/** `U+XXXX` with at least four uppercase hex digits. */
function formatCodePoint(codePoint: number): string {
  return `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`
}

/** Index of the first character outside MVP_Charset, or -1. */
function firstNonMvpIndex(line: string): number {
  for (let i = 0; i < line.length; i++) {
    const code = line.charCodeAt(i)
    if (code < MVP_CHARSET_MIN || code > MVP_CHARSET_MAX) return i
  }
  return -1
}

function isDigit(c: string | undefined): boolean {
  return c !== undefined && c >= '0' && c <= '9'
}

/**
 * True when `text` is Listing_Canonical: `detokenize(crunch(text))` equals
 * `text`, so the C64 `LIST` command shows it exactly as typed (Req 4.9).
 * A text with a character outside MVP_Charset cannot be crunched and is not
 * Listing_Canonical.
 */
export function isListingCanonical(text: string): boolean {
  try {
    return detokenize(crunch(text)) === text
  } catch (error) {
    if (error instanceof CharsetError) return false
    throw error
  }
}

/** The Typed_Line for a line: `${lineNo}` or `${lineNo} ${text}` (Req 5). */
export function typedLine(line: ProgramLine): string {
  return line.text === '' ? `${line.lineNo}` : `${line.lineNo} ${line.text}`
}

/** Write each Program_Line as its Typed_Line plus one LF (Req 5.1). */
export function formatProgram(lines: readonly ProgramLine[]): string {
  return lines.map(line => `${typedLine(line)}\n`).join('')
}

/**
 * Checks one source line in the order of Req 4.11 and returns its
 * Program_Line, or throws at the first failed check.
 */
function parseLine(
  line: string,
  sourceLine: number,
  previousLineNo: number | undefined,
): ProgramLine {
  const bad = firstNonMvpIndex(line)
  if (bad !== -1) {
    // Report the full code point so a surrogate pair names its character.
    const codePoint = line.codePointAt(bad) as number
    const column = bad + 1
    throw new TypesetInputError(
      'charset',
      sourceLine,
      `character ${formatCodePoint(codePoint)} at column ${column} is outside MVP_Charset ($20-$5F)`,
      { column, codePoint },
    )
  }

  const shape = LINE_SHAPE.exec(line)
  if (shape === null) {
    throw new TypesetInputError(
      'syntax',
      sourceLine,
      line === ''
        ? 'empty line; every line must be "<line number> <text>"'
        : 'expected "<line number> <text>": a line number of 1 to 5 digits without leading zeros, one space, then the text',
    )
  }
  const lineNo = Number.parseInt(shape[1] as string, 10)
  const text = shape[2] ?? ''

  if (text === '') {
    throw new TypesetInputError(
      'empty-text',
      sourceLine,
      `line ${lineNo} has a line number but no text`,
      { lineNo },
    )
  }
  if (lineNo > MAX_LINE_NUMBER) {
    throw new TypesetInputError(
      'line-number-range',
      sourceLine,
      `line number ${lineNo} is greater than ${MAX_LINE_NUMBER}`,
      { lineNo },
    )
  }
  if (previousLineNo !== undefined && lineNo <= previousLineNo) {
    throw new TypesetInputError(
      'line-order',
      sourceLine,
      `line number ${lineNo} is not greater than the previous line number ${previousLineNo}`,
      { lineNo },
    )
  }
  if (text.startsWith(' ')) {
    throw new TypesetInputError(
      'leading-space',
      sourceLine,
      `the text of line ${lineNo} starts with a space; separate the line number from the text with exactly one space`,
      { lineNo },
    )
  }
  if (isDigit(text[0])) {
    throw new TypesetInputError(
      'leading-digit',
      sourceLine,
      `the text of line ${lineNo} starts with a digit, which would read as part of the line number`,
      { lineNo },
    )
  }
  if (text.endsWith(' ')) {
    throw new TypesetInputError(
      'trailing-space',
      sourceLine,
      `the text of line ${lineNo} ends with a space, which a reader cannot see on the page`,
      { lineNo },
    )
  }
  const typed = typedLine({ lineNo, text })
  if (typed.length > TYPED_LIMIT) {
    throw new TypesetInputError(
      'too-long',
      sourceLine,
      `line ${lineNo} is ${typed.length} characters typed; the limit is ${TYPED_LIMIT}`,
      { lineNo },
    )
  }
  if (!isListingCanonical(text)) {
    throw new TypesetInputError(
      'not-canonical',
      sourceLine,
      `the text of line ${lineNo} would LIST differently from how it is typed; the likely cause is a keyword abbreviation such as ? for PRINT outside quotes`,
      { lineNo },
    )
  }
  return { lineNo, text }
}

/**
 * Parse a Program_File (already decoded, one character per byte) into
 * Program_Lines (Req 4).
 *
 * The source is split on LF or CRLF; at most one empty element after the
 * final terminator is dropped, and any other empty line is a `syntax` error
 * (Req 4.2). A source with no lines throws `empty-program` at source line 1
 * (Req 4.10). Each line is then checked in the fixed order of Req 4.11, and
 * the first failing check of the first failing line is thrown.
 *
 * @throws {@link TypesetInputError} when the source is not a Valid_Program.
 */
export function parseProgram(source: string): ProgramLine[] {
  const rawLines = source.split(/\r?\n/)
  if (rawLines[rawLines.length - 1] === '') rawLines.pop()
  if (rawLines.length === 0) {
    throw new TypesetInputError(
      'empty-program',
      1,
      'the program file contains no lines',
    )
  }
  const lines: ProgramLine[] = []
  let previousLineNo: number | undefined
  for (let i = 0; i < rawLines.length; i++) {
    const line = parseLine(rawLines[i] as string, i + 1, previousLineNo)
    lines.push(line)
    previousLineNo = line.lineNo
  }
  return lines
}
