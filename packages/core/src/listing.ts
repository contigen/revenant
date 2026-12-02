import type { ListingLine } from './types.ts'

/** Highest BASIC line number accepted as a listing line's first token. */
const MAX_LINE_NUMBER = 63999

/** Smallest and largest code length accepted by {@link parseListingLine}. */
const MIN_CODE_LENGTH = 1
const MAX_CODE_LENGTH = 8

/** Leading or trailing space, tab, CR and LF characters removed before parsing. */
const EDGE_WHITESPACE = /^[ \t\r\n]+|[ \t\r\n]+$/g

/** A maximal run of characters other than space and tab. */
const TOKEN = /[^ \t]+/g

/** 1 to 5 ASCII digits, nothing else. */
const LINE_NUMBER_TOKEN = /^[0-9]{1,5}$/

/**
 * Thrown by {@link parseListingLine} when its configuration is invalid
 * (Req 9.5). This signals a programming error in the caller (for example a
 * dialect plugin with a bad `codeAlphabet`), not a malformed listing line;
 * malformed lines return `null` instead.
 *
 * - `empty-alphabet`: the code alphabet is the empty string.
 * - `bad-code-length`: the code length is not an integer from 1 to 8.
 */
export class ListingParserConfigError extends Error {
  /** Which configuration check failed. */
  readonly kind: 'empty-alphabet' | 'bad-code-length'

  constructor(kind: 'empty-alphabet' | 'bad-code-length', message: string) {
    super(message)
    this.name = 'ListingParserConfigError'
    this.kind = kind
  }
}

/**
 * Splits a raw listing line into line number, statement text and checksum
 * code (Req 9). Generic over the code alphabet and code length so that each
 * dialect plugin's `parseListingLine` can delegate to it (Req 9.3).
 *
 * The configuration is checked first; an empty `codeAlphabet` or a
 * `codeLength` that is not an integer from 1 to 8 throws
 * {@link ListingParserConfigError} (Req 9.5).
 *
 * The line is then trimmed of leading and trailing space, tab, CR and LF
 * characters and split into tokens on runs of spaces or tabs. The result is
 * `null` (never an exception) when any of these holds (Req 9.2):
 * - the trimmed line is empty or still contains a CR or LF;
 * - there are fewer than two tokens;
 * - the first token is not 1–5 ASCII digits, or its value exceeds 63999;
 * - the final token's length differs from `codeLength`, or it contains a
 *   character not in `codeAlphabet` (case-sensitive).
 *
 * Otherwise the result is a {@link ListingLine} with (Req 9.1, 9.4):
 * - `lineNo`: the first token's decimal value (leading zeros allowed, so
 *   `00010` yields 10);
 * - `code`: the final token. Only the final token is ever the code, even
 *   when earlier tokens also consist of code-alphabet characters;
 * - `text`: the exact substring from the start of the second token through
 *   the end of the second-to-last token, interior spacing preserved
 *   verbatim, or `''` when the line has exactly two tokens;
 * - no `confidence` field.
 *
 * Code length and alphabet membership are measured per Unicode code point.
 *
 * @example
 * parseListingLine('10 GOTO AB CD', 'ABCD', 2)
 * // => { lineNo: 10, text: 'GOTO AB', code: 'CD' }
 * parseListingLine('10 PRINT AB X1', 'ABCD', 2) // => null
 *
 * @param raw - One raw listing line as read from the source.
 * @param codeAlphabet - Characters permitted in the code token; must be non-empty.
 * @param codeLength - Exact code token length; an integer from 1 to 8.
 * @returns The parsed line, or `null` when `raw` is not a valid listing line.
 * @throws {@link ListingParserConfigError} When the configuration is invalid.
 */
export function parseListingLine(
  raw: string,
  codeAlphabet: string,
  codeLength: number,
): ListingLine | null {
  if (codeAlphabet.length === 0) {
    throw new ListingParserConfigError(
      'empty-alphabet',
      'Code alphabet must not be empty',
    )
  }
  if (
    !Number.isInteger(codeLength) ||
    codeLength < MIN_CODE_LENGTH ||
    codeLength > MAX_CODE_LENGTH
  ) {
    throw new ListingParserConfigError(
      'bad-code-length',
      `Code length must be an integer from ${MIN_CODE_LENGTH} to ${MAX_CODE_LENGTH}, got ${String(codeLength)}`,
    )
  }

  const line = raw.replace(EDGE_WHITESPACE, '')
  if (line.length === 0 || line.includes('\r') || line.includes('\n'))
    return null

  const tokens = Array.from(line.matchAll(TOKEN), m => ({
    value: m[0],
    start: m.index,
    end: m.index + m[0].length,
  }))
  if (tokens.length < 2) return null

  const first = tokens[0]!
  if (!LINE_NUMBER_TOKEN.test(first.value)) return null
  const lineNo = Number.parseInt(first.value, 10)
  if (lineNo > MAX_LINE_NUMBER) return null

  const last = tokens[tokens.length - 1]!
  const codeChars = Array.from(last.value)
  if (codeChars.length !== codeLength) return null
  const alphabet = new Set(codeAlphabet)
  if (!codeChars.every(c => alphabet.has(c))) return null

  const text =
    tokens.length === 2
      ? ''
      : line.slice(tokens[1]!.start, tokens[tokens.length - 2]!.end)

  return { lineNo, text, code: last.value }
}
