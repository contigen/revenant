/**
 * Incremental (linear) form of the `compute-c64-proofreader-2` checksum, for
 * the repair engine's fast path (repair-loop Req 8.2, assumption R3).
 *
 * `docs/algorithm.md` makes the pre-fold total a weighted sum: the line number,
 * plus each counted character's value times its 1-based counted position,
 * modulo 65536. `analyse` reports that total and the weight of every index of
 * `text`, so a caller can update the total for a substitution without
 * rescanning the line. `codeOf` applies steps 4 and 5 (fold and letters).
 *
 * `checksum.ts` is not changed (Req 8.2). This module scans the typed line
 * with the same steps and reuses its alphabet and input errors. Property 11
 * (`test/properties/p08-linear-checksum.test.ts`) checks that
 * `codeOf(analyse(lineNo, text).total)` equals `checksum(lineNo, text)`.
 *
 * @packageDocumentation
 */
import type { LinearChecksum } from '@revenant/core'
import { CODE_ALPHABET, ChecksumInputError } from './checksum.ts'

/** The total is one 16-bit number (`docs/algorithm.md`, step 3). */
const MODULUS = 65536

/** Highest line number C64 BASIC V2 accepts. */
const MAX_LINE_NO = 63999

/** MVP_Charset bounds: ASCII `$20`-`$5F` (space through underscore). */
const CHARSET_MIN = 0x20
const CHARSET_MAX = 0x5f

const SPACE = 0x20
const QUOTE = 0x22
const DIGIT_ZERO = 0x30

/**
 * Scans the line typed as `<lineNo> <text>` and returns its pre-fold total
 * and one weight per UTF-16 code unit of `text`.
 *
 * `weights[i]` is the multiplier the character at index `i` contributes with,
 * so that
 *
 * ```text
 * total = (seed + Σ value(text[i]) × weights[i]) mod 65536
 * ```
 *
 * where `seed` is the line number plus the contribution of its digits. The
 * weight is:
 *
 * - the 1-based counted position, for every character the scan counts: any
 *   non-space character up to the last non-space character (`"` included),
 *   and a space inside quotes before the last non-space character;
 * - 0 for a space outside quotes, which the scan skips;
 * - 0 for a trailing space (at or after the last non-space character, inside
 *   or outside quotes), which the screen editor drops before the scan.
 *
 * A weight of 0 at a space means "this character contributes nothing now".
 * It is not the weight a replacement there would get: replacing a space
 * changes which characters are counted, so it is a structural change and the
 * caller must call `analyse` again. For a substitution at index `i` where
 * neither the old nor the new character is a space or `"`, the quote state,
 * the skipped spaces and the last non-space character all stay the same, so
 * the new total is `(total + (new − old) × weights[i]) mod 65536`.
 *
 * @throws {@link ChecksumInputError} for the same inputs as `checksum`:
 *   `line-number-range` for a line number that is not an integer in
 *   0-63999; `charset` for the first character of `text` outside `$20`-`$5F`.
 */
function analyse(
  lineNo: number,
  text: string,
): { total: number; weights: readonly number[] } {
  if (!Number.isInteger(lineNo) || lineNo < 0 || lineNo > MAX_LINE_NO) {
    throw ChecksumInputError.lineNumberRange(lineNo)
  }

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

  // Step 2, line-number digits: each one is counted, most significant first.
  let divisor = 1
  while (divisor * 10 <= lineNo) divisor *= 10
  for (; divisor >= 1; divisor /= 10) {
    const digit = Math.floor(lineNo / divisor) % 10
    position++
    total = (total + (DIGIT_ZERO + digit) * position) & 0xffff
  }

  // Step 2, statement text. Trailing spaces (from `end` on) keep weight 0.
  const weights = new Array<number>(length).fill(0)
  let inQuotes = false
  for (let i = 0; i < end; i++) {
    const c = text.charCodeAt(i)
    if (c === QUOTE) {
      inQuotes = !inQuotes
    } else if (c === SPACE && !inQuotes) {
      continue
    }
    position++
    weights[i] = position
    // Step 3: 16-bit wraparound.
    total = (total + c * position) & 0xffff
  }

  return { total, weights }
}

/**
 * Maps a total to its two-letter code: fold the low byte XOR the high byte,
 * then the letter for the low four bits followed by the letter for the high
 * four bits (`docs/algorithm.md`, steps 4 and 5). Any safe integer is first
 * reduced modulo 65536, so a caller may pass an unreduced or negative sum.
 *
 * @throws RangeError when `total` is not a safe integer.
 */
function codeOf(total: number): string {
  if (!Number.isSafeInteger(total)) {
    throw new RangeError(`Total ${String(total)} is not a safe integer`)
  }
  const t = ((total % MODULUS) + MODULUS) % MODULUS
  const x = (t & 0xff) ^ (t >>> 8)
  return CODE_ALPHABET.charAt(x & 0x0f) + CODE_ALPHABET.charAt(x >>> 4)
}

/**
 * The `LinearChecksum` of `compute-c64-proofreader-2`: modulus 65536, the
 * space and `"` as Structural_Characters, `analyse` and `codeOf` above
 * (Req 8.2).
 */
export const LINEAR_CHECKSUM: LinearChecksum = Object.freeze({
  modulus: MODULUS,
  structural: ' "',
  analyse,
  codeOf,
})
