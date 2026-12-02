/**
 * The BASIC V2 detokenizer: converts a token-byte line body back to text.
 *
 * The body excludes the line-number and link-pointer framing and the
 * terminating `$00`. Conversion is total: it never throws for any input
 * (Req 4.6, 4.7).
 *
 * @packageDocumentation
 */
import { KEYWORD_BY_BYTE, PI_TEXT, placeholder } from './tokens.ts'

/** The double-quote byte `$22`, which toggles quoted state (Req 4.5). */
const QUOTE = 0x22

/** The pi token byte, rendered as {@link PI_TEXT} (Req 4.2). */
const PI_BYTE = 0xff

/**
 * Converts a token-byte line body to its text form in a single pass.
 *
 * The body starts outside quoted text, and each `$22` byte toggles quoted
 * state; an odd number of `$22` bytes leaves the rest of the body quoted
 * (Req 4.5). Each byte maps to text as follows:
 *
 * - `$00` stops conversion; only the bytes before the first `$00` are
 *   rendered (Req 4.7).
 * - `$01`–`$7F` becomes the single character with that code, inside or
 *   outside quotes, e.g. `$41` → `A`, `$22` → `"` (Req 4.3).
 * - `$FF` becomes {@link PI_TEXT} (`π`), inside or outside quotes (Req 4.2).
 * - Outside quotes, `$80`–`$CB` becomes that byte's keyword text from the
 *   token table, e.g. `$99` → `PRINT` (Req 4.1).
 * - Outside quotes `$CC`–`$FE`, and inside quotes `$80`–`$FE`, become
 *   Placeholder_Notation `{$XX}` (Req 4.6).
 *
 * The per-byte texts are concatenated in byte order with nothing inserted or
 * removed; an empty body returns `''` (Req 4.4). There is no DATA or REM
 * state: only quoted state affects the output.
 *
 * @example
 * ```ts
 * detokenize(new Uint8Array([0x99, 0x22, 0x48, 0x49, 0x22])) // 'PRINT"HI"'
 * detokenize(new Uint8Array([0x22, 0x99, 0x22]))             // '"{$99}"'
 * ```
 *
 * @param body - Token bytes of one line body. Any length and any byte values
 *   are accepted.
 * @returns The text form of the body up to the first `$00`.
 */
export function detokenize(body: Uint8Array): string {
  let text = ''
  let inQuote = false
  for (const byte of body) {
    if (byte === 0x00) {
      break
    }
    if (byte === PI_BYTE) {
      text += PI_TEXT
    } else if (byte < 0x80) {
      if (byte === QUOTE) {
        inQuote = !inQuote
      }
      text += String.fromCharCode(byte)
    } else if (inQuote) {
      text += placeholder(byte)
    } else {
      text += KEYWORD_BY_BYTE.get(byte) ?? placeholder(byte)
    }
  }
  return text
}
