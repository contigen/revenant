/**
 * Checksum for the `compute-c64-proofreader-2` dialect: the two-letter code
 * "The New Automatic Proofreader for Commodore" (COMPUTE! issue 70, March
 * 1986) shows for each C64 BASIC line (Req 2, Req 3).
 *
 * The algorithm is implemented from Revenant's own description in
 * `docs/algorithm.md` (clean room, `.kiro/steering/legal.md` rule 5). Every
 * resolved detail below (line-number digits are scanned, 1-based positions
 * that skip outside-quote spaces, 16-bit wraparound, low nibble first, the
 * 16-letter alphabet) is taken from that document, which records how each one
 * was checked against the genuine routine.
 *
 * @packageDocumentation
 */

/**
 * Characters a code may contain, indexed by nibble value 0-15
 * (`docs/algorithm.md`, step 5 "Letters").
 */
export const CODE_ALPHABET = 'ABCDEFGHJKMPQRSX'

/** A code is this many characters: one letter per nibble of the folded byte. */
export const CODE_LENGTH = 2

/** Highest line number C64 BASIC V2 accepts. */
const MAX_LINE_NO = 63999

/** MVP_Charset bounds: ASCII `$20`-`$5F` (space through underscore). */
const CHARSET_MIN = 0x20
const CHARSET_MAX = 0x5f

const SPACE = 0x20
const QUOTE = 0x22
const DIGIT_ZERO = 0x30

/** Kinds of invalid input `checksum` rejects (Req 2.8). */
export type ChecksumInputErrorKind = 'line-number-range' | 'charset'

/**
 * Thrown by {@link checksum} for input it cannot compute a code for; no code
 * is returned (Req 2.8). The `charset` fields mirror `@revenant/core`'s
 * `CharsetError`, so callers can handle both the same way.
 */
export class ChecksumInputError extends Error {
  readonly kind: ChecksumInputErrorKind
  /** The rejected line number (`line-number-range` only). */
  readonly lineNo?: number
  /**
   * 0-based UTF-16 index into `text` of the first offending character
   * (`charset` only). For a character outside the Basic Multilingual Plane
   * this is the index of its high surrogate.
   */
  readonly offset?: number
  /**
   * Full Unicode code point of the first offending character, as returned by
   * `String.prototype.codePointAt` (`charset` only).
   */
  readonly codePoint?: number

  private constructor(
    kind: ChecksumInputErrorKind,
    message: string,
    fields: { lineNo?: number; offset?: number; codePoint?: number },
  ) {
    super(message)
    this.name = 'ChecksumInputError'
    this.kind = kind
    if (fields.lineNo !== undefined) this.lineNo = fields.lineNo
    if (fields.offset !== undefined) this.offset = fields.offset
    if (fields.codePoint !== undefined) this.codePoint = fields.codePoint
  }

  /** A line number that is not an integer in 0-63999. */
  static lineNumberRange(lineNo: number): ChecksumInputError {
    return new ChecksumInputError(
      'line-number-range',
      `Line number ${String(lineNo)} is not an integer in 0-${String(MAX_LINE_NO)}`,
      { lineNo },
    )
  }

  /** A character outside MVP_Charset at `offset` in the statement text. */
  static charset(offset: number, codePoint: number): ChecksumInputError {
    return new ChecksumInputError(
      'charset',
      `Character U+${codePoint.toString(16).toUpperCase().padStart(4, '0')} at offset ${String(offset)} is outside MVP_Charset ($20-$5F)`,
      { offset, codePoint },
    )
  }
}

/**
 * Returns the Proofreader code for a line typed as `<lineNo> <text>` (just
 * `<lineNo>` when `text` is empty), following `docs/algorithm.md`:
 *
 * 1. Seed a 16-bit total with `lineNo`.
 * 2. Scan the typed line, starting at the first digit of the line number and
 *    ending at its last non-space character (the C64 screen editor drops
 *    trailing spaces). A `"` flips the in-quotes flag and is then counted. A
 *    space outside quotes is skipped and does not advance the position. Every
 *    other character advances the 1-based position and adds
 *    `value * position` to the total, where `value` is its ASCII code.
 * 3. Keep the total modulo 65536.
 * 4. Fold: `x = low byte XOR high byte`.
 * 5. First letter `CODE_ALPHABET[x & 15]`, second letter `CODE_ALPHABET[x >> 4]`.
 *
 * The text is scanned as typed, before tokenization, so `?` and `PRINT` give
 * different codes (Req 3.7).
 *
 * Pure and deterministic (Req 2.6). It allocates nothing but the returned
 * string, because the repair loop calls it for every candidate repair.
 *
 * @param lineNo - Line number, an integer 0-63999.
 * @param text - Statement text after the line number, in MVP_Charset.
 * @returns `CODE_LENGTH` characters from `CODE_ALPHABET`.
 * @throws {@link ChecksumInputError} `line-number-range` for a line number
 *   that is not an integer in 0-63999; `charset` with the 0-based offset and
 *   code point of the first character of `text` outside `$20`-`$5F` (Req 2.8).
 */
export function checksum(lineNo: number, text: string): string {
  if (!Number.isInteger(lineNo) || lineNo < 0 || lineNo > MAX_LINE_NO) {
    throw ChecksumInputError.lineNumberRange(lineNo)
  }

  // Validate the whole text first and find its last non-space character.
  const length = text.length
  let end = 0
  for (let i = 0; i < length; i++) {
    const c = text.charCodeAt(i)
    if (c < CHARSET_MIN || c > CHARSET_MAX) {
      throw ChecksumInputError.charset(i, text.codePointAt(i) ?? c)
    }
    if (c !== SPACE) end = i + 1
  }

  // Step 1: seed.
  let total = lineNo
  let position = 0

  // Step 2, line-number digits: decimal with no leading zeros, most
  // significant first. A digit is never a space or a quote, so each one is
  // counted. The separating space after the number is outside quotes, so it
  // is skipped and needs no handling.
  let divisor = 1
  while (divisor * 10 <= lineNo) divisor *= 10
  for (; divisor >= 1; divisor /= 10) {
    const digit = Math.floor(lineNo / divisor) % 10
    position++
    total = (total + (DIGIT_ZERO + digit) * position) & 0xffff
  }

  // Step 2, statement text, up to its last non-space character.
  let inQuotes = false
  for (let i = 0; i < end; i++) {
    const c = text.charCodeAt(i)
    if (c === QUOTE) {
      inQuotes = !inQuotes
    } else if (c === SPACE && !inQuotes) {
      continue
    }
    position++
    // Step 3: 16-bit wraparound.
    total = (total + c * position) & 0xffff
  }

  // Steps 4 and 5: fold and map nibbles to letters, low nibble first.
  const x = (total & 0xff) ^ (total >>> 8)
  return CODE_ALPHABET.charAt(x & 0x0f) + CODE_ALPHABET.charAt(x >>> 4)
}
