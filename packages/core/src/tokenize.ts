/**
 * The BASIC V2 tokenizer: a ROM-faithful "crunch" of one source line into
 * token bytes, excluding the line-number and link-pointer framing.
 *
 * Input is restricted to MVP_Charset (code points `$20`–`$5F`, Req 5.1). Every
 * call first runs a charset gate over the whole line; only if the whole line
 * passes does crunching start, so a rejected line produces no bytes (Req 5.3).
 *
 * @packageDocumentation
 */

import { KEYWORDS_BY_FIRST_CHAR, type TokenEntry } from './tokens.ts'

/** Lowest code point in MVP_Charset: space, `$20` (Req 5.1). */
export const MVP_CHARSET_MIN = 0x20

/** Highest code point in MVP_Charset: underscore, `$5F` (Req 5.1). */
export const MVP_CHARSET_MAX = 0x5f

/**
 * The result of an {@link EscapeHandler} that recognised an escape sequence.
 */
export interface EscapeResult {
  /** Bytes to emit in place of the escape sequence, each an integer 0–255. */
  readonly bytes: readonly number[]
  /**
   * UTF-16 index in `text` just past the escape sequence, where scanning
   * resumes. Must be greater than the `index` passed to the handler and at
   * most `text.length`.
   */
  readonly next: number
}

/**
 * Extension-point hook for a future PETSCII control-character notation such
 * as `{CLR}` (Req 5.6).
 *
 * The tokenizer calls the handler only at a character outside MVP_Charset
 * (for example `{`), never at an MVP_Charset character. Output for any input
 * made only of MVP_Charset characters is therefore byte-identical whether or
 * not a handler is supplied.
 *
 * @param text - The full source line being tokenized.
 * @param index - UTF-16 index in `text` of the character outside MVP_Charset.
 * @returns An {@link EscapeResult} if an escape sequence starts at `index`,
 *   or `null` to decline, in which case the tokenizer throws
 *   {@link CharsetError} for that character.
 */
export type EscapeHandler = (text: string, index: number) => EscapeResult | null

/** Options for {@link crunch}. */
export interface TokenizeOptions {
  /**
   * Extension point reserved for a future `{CLR}`-style PETSCII notation
   * (Req 5.6). See {@link EscapeHandler}. The MVP supplies no handler, so
   * every character outside MVP_Charset, including `{`, is rejected. The brace
   * notation `{...}` is reserved for this extension and for
   * Placeholder_Notation.
   */
  readonly escapeHandler?: EscapeHandler
}

/**
 * Thrown by {@link crunch} when the input contains a character outside
 * MVP_Charset (`$20`–`$5F`) that no {@link TokenizeOptions.escapeHandler}
 * accepted (Req 5.3). Rejected characters include lowercase `a`–`z`, `{`,
 * `}`, backtick, `|`, `~`, DEL (`$7F`), tab, CR, LF and every other control
 * character `$00`–`$1F`, and every code point above `$7F` (including `π`).
 *
 * Only the first offending character is reported, and no token bytes are
 * produced.
 */
export class CharsetError extends Error {
  /**
   * 0-based UTF-16 string index of the first offending character, as used by
   * `String.prototype.charAt` and `slice`. For a character outside the Basic
   * Multilingual Plane (such as an emoji) this is the index of its high
   * surrogate.
   */
  readonly offset: number

  /**
   * Full Unicode code point of the offending character, as returned by
   * `String.prototype.codePointAt` (so an emoji reports its full code point,
   * not a surrogate). A lone surrogate reports the surrogate's own value.
   */
  readonly codePoint: number

  constructor(offset: number, codePoint: number) {
    super(
      `Character U+${codePoint.toString(16).toUpperCase().padStart(4, '0')} at offset ${offset} is outside MVP_Charset ($20-$5F)`,
    )
    this.name = 'CharsetError'
    this.offset = offset
    this.codePoint = codePoint
  }
}

/**
 * Escape sequences accepted by the charset gate, keyed by the UTF-16 index of
 * their first character. Empty for every MVP_Charset-only input.
 */
type EscapeSpans = ReadonlyMap<number, EscapeResult>

const NO_ESCAPES: EscapeSpans = new Map()

function isMvpChar(codePoint: number): boolean {
  return codePoint >= MVP_CHARSET_MIN && codePoint <= MVP_CHARSET_MAX
}

/**
 * Charset gate (Req 5.2, 5.3, 5.6). Scans `text` by code point and returns the
 * escape spans accepted by `escapeHandler`. Throws {@link CharsetError} for the
 * first character outside MVP_Charset that is not the start of an accepted
 * escape sequence. Characters inside an accepted escape span are not checked.
 */
function checkCharset(
  text: string,
  escapeHandler: EscapeHandler | undefined,
): EscapeSpans {
  let spans: Map<number, EscapeResult> | undefined
  let i = 0
  while (i < text.length) {
    // codePointAt is defined because i < text.length.
    const codePoint = text.codePointAt(i) as number
    if (isMvpChar(codePoint)) {
      i += 1
      continue
    }
    const escape = escapeHandler?.(text, i) ?? null
    if (escape === null) {
      throw new CharsetError(i, codePoint)
    }
    validateEscape(escape, i, text.length)
    spans ??= new Map()
    spans.set(i, escape)
    i = escape.next
  }
  return spans ?? NO_ESCAPES
}

function validateEscape(
  escape: EscapeResult,
  index: number,
  length: number,
): void {
  if (
    !Number.isInteger(escape.next) ||
    escape.next <= index ||
    escape.next > length
  ) {
    throw new RangeError(
      `escapeHandler returned next=${escape.next} at index ${index}; expected an integer in ${index + 1}..${length}`,
    )
  }
  for (const byte of escape.bytes) {
    if (!Number.isInteger(byte) || byte < 0 || byte > 0xff) {
      throw new RangeError(
        `escapeHandler returned byte ${byte} at index ${index}; expected an integer 0-255`,
      )
    }
  }
}

/**
 * Tokenizer state, recorded for every emitted byte.
 *
 * Each byte is tagged with the region it belongs to:
 * - `Normal`: keyword tokens (including the `DATA` and `REM` tokens
 *   themselves), plain characters, and the colon that ends a DATA_Tail.
 * - `Quote`: Quoted_Text, including both the opening and closing `"`.
 * - `DataTail`: the verbatim text after `DATA`, including any quotes nested in
 *   it, up to but not including the terminating colon.
 * - `RemTail`: the verbatim text after `REM`, to end of line.
 *
 * Escape-handler bytes take the state of the region they occur in.
 *
 * @internal Used by the linter; not part of the `@revenant/core` barrel.
 */
export const CrunchState = {
  Normal: 0,
  Quote: 1,
  DataTail: 2,
  RemTail: 3,
} as const

/** @internal */
export type CrunchState = (typeof CrunchState)[keyof typeof CrunchState]

/**
 * Bytes produced by the crunch loop, with per-byte provenance. All three
 * arrays have the same length.
 *
 * @internal Used by the linter; not part of the `@revenant/core` barrel.
 */
export interface CrunchTrace {
  /** The token bytes. */
  readonly bytes: Uint8Array
  /** For each byte, the UTF-16 index in the source text that produced it. */
  readonly offsets: Uint32Array
  /** For each byte, the {@link CrunchState} of the region it belongs to. */
  readonly states: Uint8Array
}

const QUOTE = 0x22 // "
const COLON = 0x3a // :
const QUESTION = 0x3f // ?
const TOKEN_DATA = 0x83
const TOKEN_REM = 0x8f
const TOKEN_PRINT = 0x99

/**
 * The crunch loop (Req 3.1–3.8, 5.4, 5.5), run after the charset gate has
 * accepted `text`. A single left-to-right pass over four states:
 *
 * - normal: `?` becomes `$99` (PRINT, the only abbreviation). Otherwise the
 *   keywords starting with the current character are tested in ascending
 *   byte order and the first whose full spelling matches is emitted as its
 *   token byte. Otherwise the character is emitted as its ASCII byte. No
 *   keyword contains a space, so no match spans one and spaces emit `$20`.
 *   `"` enters in-quote, `DATA` enters data-tail, `REM` enters rem-tail.
 * - in-quote: characters are copied verbatim; the closing `"` returns to
 *   normal. Without a closing quote, the quote runs to end of line.
 * - data-tail: characters are copied verbatim; a `"` toggles a nested quote,
 *   and a colon outside a nested quote is emitted as `$3A` and returns to
 *   normal.
 * - rem-tail: every remaining character is copied verbatim.
 *
 * Characters outside MVP_Charset can only appear here as the first character
 * of an escape span accepted by the gate; its bytes are spliced in and the
 * state is unchanged.
 */
function crunchChecked(text: string, escapes: EscapeSpans): CrunchTrace {
  // Each MVP_Charset character emits at most one byte, so this bound is exact
  // capacity for MVP input plus the bytes of any escapes.
  let capacity = text.length
  for (const escape of escapes.values()) {
    capacity += escape.bytes.length
  }
  const bytes = new Uint8Array(capacity)
  const offsets = new Uint32Array(capacity)
  const states = new Uint8Array(capacity)
  let n = 0

  let state: CrunchState = CrunchState.Normal
  let dataInQuote = false
  const length = text.length
  let i = 0

  while (i < length) {
    const code = text.charCodeAt(i)

    if (code < MVP_CHARSET_MIN || code > MVP_CHARSET_MAX) {
      // The gate only lets a non-MVP character through as an escape start.
      const escape = escapes.get(i) as EscapeResult
      for (const byte of escape.bytes) {
        bytes[n] = byte
        offsets[n] = i
        states[n] = state
        n += 1
      }
      i = escape.next
      continue
    }

    if (state === CrunchState.Normal) {
      if (code === QUESTION) {
        bytes[n] = TOKEN_PRINT
        offsets[n] = i
        states[n] = CrunchState.Normal
        n += 1
        i += 1
        continue
      }

      const bucket = KEYWORDS_BY_FIRST_CHAR.get(code)
      let matched: TokenEntry | undefined
      if (bucket !== undefined) {
        for (const entry of bucket) {
          if (text.startsWith(entry.text, i)) {
            matched = entry
            break
          }
        }
      }

      if (matched !== undefined) {
        bytes[n] = matched.byte
        offsets[n] = i
        states[n] = CrunchState.Normal
        n += 1
        i += matched.text.length
        if (matched.byte === TOKEN_DATA) {
          state = CrunchState.DataTail
          dataInQuote = false
        } else if (matched.byte === TOKEN_REM) {
          state = CrunchState.RemTail
        }
        continue
      }

      if (code === QUOTE) {
        state = CrunchState.Quote
      }
      bytes[n] = code
      offsets[n] = i
      states[n] = state
      n += 1
      i += 1
      continue
    }

    if (state === CrunchState.Quote) {
      bytes[n] = code
      offsets[n] = i
      states[n] = CrunchState.Quote
      n += 1
      i += 1
      if (code === QUOTE) {
        state = CrunchState.Normal
      }
      continue
    }

    if (state === CrunchState.DataTail) {
      if (code === COLON && !dataInQuote) {
        state = CrunchState.Normal
      } else if (code === QUOTE) {
        dataInQuote = !dataInQuote
      }
      bytes[n] = code
      offsets[n] = i
      states[n] = state
      n += 1
      i += 1
      continue
    }

    // RemTail: copy verbatim to end of line.
    bytes[n] = code
    offsets[n] = i
    states[n] = CrunchState.RemTail
    n += 1
    i += 1
  }

  // slice (not subarray) so callers get exactly-sized buffers.
  return {
    bytes: bytes.slice(0, n),
    offsets: offsets.slice(0, n),
    states: states.slice(0, n),
  }
}

/**
 * Crunch one source line exactly as {@link crunch} does, and also return, for
 * each emitted byte, the UTF-16 source index that produced it and the
 * {@link CrunchState} of the region it belongs to (Req 8.1, 8.12). A keyword
 * token's offset is the index of the keyword's first character; an escape
 * sequence's bytes all carry the index of the sequence's first character.
 * Offsets are therefore non-decreasing.
 *
 * {@link crunch} is implemented on top of this function, so the two always
 * agree: `crunchWithMap(t, o).bytes` equals `crunch(t, o)`.
 *
 * @internal Used by `lint.ts`; not part of the `@revenant/core` barrel.
 *
 * @param text - One line of BASIC source text.
 * @param options - Optional settings; see {@link TokenizeOptions}.
 * @returns The token bytes with per-byte source offsets and states.
 * @throws {@link CharsetError} under the same conditions as {@link crunch}.
 * @throws RangeError under the same conditions as {@link crunch}.
 */
export function crunchWithMap(
  text: string,
  options?: TokenizeOptions,
): CrunchTrace {
  const escapes = checkCharset(text, options?.escapeHandler)
  return crunchChecked(text, escapes)
}

/**
 * Crunch one source line (the text after the line number) into BASIC V2 token
 * bytes, without line-number or link-pointer framing.
 *
 * @param text - One line of BASIC source text.
 * @param options - Optional settings; see {@link TokenizeOptions}.
 * @returns The token bytes.
 * @throws {@link CharsetError} if `text` contains a character outside
 *   MVP_Charset (`$20`–`$5F`) that no escape handler accepted. No bytes are
 *   produced in that case.
 * @throws RangeError if `options.escapeHandler` returns an out-of-range
 *   `next` index or byte value.
 */
export function crunch(text: string, options?: TokenizeOptions): Uint8Array {
  return crunchWithMap(text, options).bytes
}
