/**
 * The heuristic linter (Req 8): a fast, pure check of one line of BASIC
 * source text (the text after the line number) that returns structured
 * {@link LintIssue} records, so candidate OCR readings can be filtered before
 * more expensive checks.
 *
 * `lint` runs in two phases:
 *
 * 1. Text phase, over the raw string:
 *    - the illegal-character scanner reports every character outside
 *      MVP_Charset (Req 8.6);
 *    - if there are none, the line is crunched once with `crunchWithMap`, and
 *      a throw becomes a single tokenize-failure issue (Req 8.3).
 * 2. Trace phase: the {@link TRACE_SCANNERS} run over a `crunchWithMap`
 *    trace, which tags every token byte with its source offset and its
 *    tokenizer region (normal, Quoted_Text, DATA_Tail, REM_Tail), so scanners
 *    classify positions exactly as the tokenizer does.
 *
 * Which trace the scanners see:
 * - All-MVP text that crunches: the real trace, with `accepted` true.
 * - Text with illegal characters: Req 8.4, 8.5 and 8.7 apply to any text, not
 *   only text the Tokenizer accepts, so scanners still run. They see the trace
 *   of a stand-in string of equal length in which every UTF-16 unit outside
 *   MVP_Charset is replaced by {@link ILLEGAL_STAND_IN} (`@`). `@` starts no
 *   keyword, is not `"`, `:`, `?`, a space, a parenthesis, `$` or `%`, so it
 *   does not change tokenizer regions, statement boundaries or keyword
 *   matches (no keyword contains an illegal character either), and offsets
 *   stay aligned with the original text. `accepted` is false, so scanners
 *   for criteria that require Tokenizer acceptance (Req 8.8, 8.10) must skip.
 * - All-MVP text whose crunch throws: there is no trace, and only the
 *   tokenize-failure issue is reported.
 *
 * @packageDocumentation
 */

import {
  CrunchState,
  crunchWithMap,
  MVP_CHARSET_MAX,
  MVP_CHARSET_MIN,
  type CrunchTrace,
} from './tokenize.ts'

/** Severity of a {@link LintIssue}. Only `error` issues fail lint (Req 8.11). */
export type LintSeverity = 'error' | 'warning'

/** Category code of a {@link LintIssue}. Severity is fixed per category. */
export type LintCategory =
  | 'tokenize-failure' // error, Req 8.3
  | 'illegal-character' // error, Req 8.6
  | 'unbalanced-paren' // error, Req 8.5
  | 'invalid-variable-name' // error, Req 8.8 / 8.10
  | 'unterminated-quote' // warning, Req 8.4
  | 'empty-statement' // warning, Req 8.7

/** One finding reported by {@link lint} (Req 8.1). */
export interface LintIssue {
  /** Fixed by {@link LintIssue.category}; see {@link SEVERITY_BY_CATEGORY}. */
  readonly severity: LintSeverity
  readonly category: LintCategory
  /** Human-readable description; never empty. */
  readonly message: string
  /**
   * 0-based UTF-16 index into the linted text, in `0..text.length`. It equals
   * `text.length` only for findings at end of line.
   */
  readonly offset: number
}

/**
 * Tie-break order for issues at the same offset (Req 8.1): `lint` sorts by
 * ascending `offset`, then by a category's index in this list. Issues with
 * equal offset and category keep the order their scanner emitted them in.
 */
export const CATEGORY_ORDER: readonly LintCategory[] = Object.freeze([
  'illegal-character',
  'tokenize-failure',
  'unbalanced-paren',
  'invalid-variable-name',
  'unterminated-quote',
  'empty-statement',
])

/**
 * Severity of each category (Req 8.11): errors for criteria 3, 5, 6, 8 and
 * 10, warnings for criteria 4 and 7.
 */
export const SEVERITY_BY_CATEGORY: Readonly<
  Record<LintCategory, LintSeverity>
> = Object.freeze({
  'tokenize-failure': 'error',
  'illegal-character': 'error',
  'unbalanced-paren': 'error',
  'invalid-variable-name': 'error',
  'unterminated-quote': 'warning',
  'empty-statement': 'warning',
})

const CATEGORY_RANK: Readonly<Record<LintCategory, number>> = Object.freeze(
  Object.fromEntries(CATEGORY_ORDER.map((category, rank) => [category, rank])),
) as Readonly<Record<LintCategory, number>>

/**
 * MVP_Charset character substituted for each illegal UTF-16 unit when building
 * the stand-in trace for text with illegal characters. See the module notes.
 */
const ILLEGAL_STAND_IN = '@'

/**
 * Input to a trace scanner. Scanners must not mutate it.
 *
 * @internal
 */
export interface LintContext {
  /** The original text being linted. */
  readonly text: string
  /**
   * The crunch trace. Its offsets index `text`. For text with illegal
   * characters this is the trace of the stand-in string.
   */
  readonly trace: CrunchTrace
  /**
   * True when the Tokenizer accepts `text` itself (every character is in
   * MVP_Charset and crunch succeeded). Scanners for criteria conditioned on
   * acceptance (Req 8.8, 8.10) must emit nothing when this is false.
   */
  readonly accepted: boolean
}

/**
 * A single-pass scanner over a crunch trace; it appends issues to `out`.
 *
 * @internal
 */
export type TraceScanner = (context: LintContext, out: LintIssue[]) => void

const QUOTE_BYTE = 0x22 // "
const COLON_BYTE = 0x3a // :
const SPACE_BYTE = 0x20

// Notes shared by the trace scanners: `lint` crunches without an escape
// handler, so every trace byte below $80 is one literal source character at
// its own offset, and keyword tokens are $80 and above. A byte equal to `"`
// or `:` is therefore always that literal character.

/**
 * Unterminated-quote scanner (Req 8.4). Counts every `"` before the REM_Tail
 * (bytes not tagged `RemTail`). Per the literal criterion this includes
 * quotes nested in a DATA_Tail. A REM spelled inside Quoted_Text or a
 * DATA_Tail is not a REM token, and the trace never tags it `RemTail`, so the
 * REM_Tail starts exactly where the tokenizer says it does.
 *
 * Normal state is only entered with an even count (line start, a closing
 * quote, or a DATA-ending colon outside a nested quote), and REM can only
 * start in Normal state. An odd count therefore means the line ends inside
 * Quoted_Text or a nested DATA quote, so this matches "the final Quoted_Text
 * runs to end of line". One warning at the last counted `"`.
 */
const scanUnterminatedQuote: TraceScanner = ({ trace }, out) => {
  const { bytes, offsets, states } = trace
  let count = 0
  let last = 0
  for (let k = 0; k < bytes.length; k += 1) {
    if (states[k] === CrunchState.RemTail) {
      break
    }
    if (bytes[k] === QUOTE_BYTE) {
      count += 1
      last = offsets[k] as number
    }
  }
  if (count % 2 === 1) {
    out.push(
      makeIssue(
        'unterminated-quote',
        'Quoted text is not closed before end of line',
        last,
      ),
    )
  }
}

/**
 * Empty-statement scanner (Req 8.7). Only `Normal`-tagged bytes are outside
 * Quoted_Text and REM_Tail as statement syntax: colons in Quoted_Text, in
 * quotes nested in a DATA_Tail (tagged `DataTail`) and in the REM_Tail are
 * ignored, while the colon that ends a DATA_Tail is `Normal` and counts. A
 * colon preceded, ignoring `Normal` spaces, by another such colon is reported
 * at its offset; so `A::::B` yields warnings at colons 2, 3 and 4. Any other
 * byte, including Quoted_Text and DATA_Tail bytes, breaks the run. A single
 * leading or trailing colon is never reported (Req 8.2).
 */
const scanEmptyStatement: TraceScanner = ({ trace }, out) => {
  const { bytes, offsets, states } = trace
  let afterColon = false
  for (let k = 0; k < bytes.length; k += 1) {
    const byte = bytes[k]
    if (states[k] !== CrunchState.Normal) {
      afterColon = false
      continue
    }
    if (byte === COLON_BYTE) {
      if (afterColon) {
        out.push(
          makeIssue(
            'empty-statement',
            'Empty statement between two colons',
            offsets[k] as number,
          ),
        )
      }
      afterColon = true
    } else if (byte !== SPACE_BYTE) {
      afterColon = false
    }
  }
}

const OPEN_PAREN_BYTE = 0x28 // (
const CLOSE_PAREN_BYTE = 0x29 // )
const TOKEN_TAB = 0xa3 // TAB(
const TOKEN_SPC = 0xa6 // SPC(
/** Index of the `(` within the `TAB(` and `SPC(` keyword texts. */
const PAREN_IN_KEYWORD = 3

/**
 * Unbalanced-parenthesis scanner (Req 8.5). Only `Normal`-tagged bytes count:
 * parentheses in Quoted_Text (`Quote`), in a DATA_Tail or a quote nested in
 * it (`DataTail`) and in the REM_Tail (`RemTail`) are ignored. A `Normal`
 * colon ends a statement; colons in quotes, DATA quotes and the REM_Tail are
 * not `Normal`, and the colon that ends a DATA_Tail is.
 *
 * Within a statement, each `(` is pushed with its offset and each `)` pops
 * one; a `)` with nothing to pop is reported at its offset. At a statement's
 * end (a `Normal` colon or end of line) each `(` still open is reported at its
 * own offset, in source order.
 *
 * The keyword tokens `TAB(` ($A3) and `SPC(` ($A6) include an opening
 * parenthesis, so the crunched line has no separate `(` byte for it. Each
 * counts as a `(` at the token's offset plus 3, the position of the `(` in
 * the keyword text; otherwise `PRINT TAB(5)` would falsely report its `)`
 * (Req 8.2). No other BASIC V2 keyword text contains a parenthesis.
 */
const scanUnbalancedParen: TraceScanner = ({ trace }, out) => {
  const { bytes, offsets, states } = trace
  const open: number[] = []
  const flushOpen = (): void => {
    for (const offset of open) {
      out.push(
        makeIssue(
          'unbalanced-paren',
          'Opening parenthesis is not closed in this statement',
          offset,
        ),
      )
    }
    open.length = 0
  }
  for (let k = 0; k < bytes.length; k += 1) {
    if (states[k] !== CrunchState.Normal) {
      continue
    }
    const byte = bytes[k]
    const offset = offsets[k] as number
    if (byte === OPEN_PAREN_BYTE) {
      open.push(offset)
    } else if (byte === TOKEN_TAB || byte === TOKEN_SPC) {
      open.push(offset + PAREN_IN_KEYWORD)
    } else if (byte === CLOSE_PAREN_BYTE) {
      if (open.pop() === undefined) {
        out.push(
          makeIssue(
            'unbalanced-paren',
            'Closing parenthesis has no matching opening parenthesis',
            offset,
          ),
        )
      }
    } else if (byte === COLON_BYTE) {
      flushOpen()
    }
  }
  flushOpen()
}

const DOLLAR_BYTE = 0x24 // $
const PERCENT_BYTE = 0x25 // %
const TOKEN_LET = 0x88
const TOKEN_THEN = 0xa7
const TOKEN_EQUALS = 0xb2 // =

function isLetterByte(byte: number): boolean {
  return byte >= 0x41 && byte <= 0x5a
}

function isDigitByte(byte: number): boolean {
  return byte >= 0x30 && byte <= 0x39
}

function isSuffixByte(byte: number): boolean {
  return byte === DOLLAR_BYTE || byte === PERCENT_BYTE
}

/**
 * Type-suffix scanner (Req 8.8). Skips when the Tokenizer does not accept the
 * text. A `$` or `%` counts only when it is a `Normal`-tagged literal byte:
 * suffixes in Quoted_Text, a DATA_Tail or the REM_Tail are not `Normal`, and
 * the `$` of a keyword such as `CHR$` is inside a token byte (>= $80), not a
 * literal byte.
 *
 * Each such suffix must be preceded, after skipping `Normal` spaces, by a
 * maximal run of `Normal` literal letters and digits whose first character is
 * a letter. Keyword tokens, other bytes and non-`Normal` bytes end a run, and
 * spaces separate runs. Otherwise the suffix is reported at its offset:
 * `A$%` at 2 (the `%` follows `$`), `12$` at 2 (the run starts with a digit),
 * `PRINT$` at 5 (`PRINT` is a token, so there is no run), `A 1$` at 3 (the
 * run before the `$` is `1`). `A1$` and `A $` pass.
 *
 * One forward pass: `preceded` records whether the last non-space `Normal`
 * item is a letter-led run, and `inRun` whether the previous byte extends it.
 */
const scanTypeSuffix: TraceScanner = ({ trace, accepted }, out) => {
  if (!accepted) {
    return
  }
  const { bytes, offsets, states } = trace
  let inRun = false
  let preceded = false
  for (let k = 0; k < bytes.length; k += 1) {
    const byte = bytes[k] as number
    if (states[k] !== CrunchState.Normal) {
      inRun = false
      preceded = false
      continue
    }
    if (isLetterByte(byte) || isDigitByte(byte)) {
      if (!inRun) {
        inRun = true
        preceded = isLetterByte(byte)
      }
      continue
    }
    inRun = false
    if (byte === SPACE_BYTE) {
      continue
    }
    if (isSuffixByte(byte) && !preceded) {
      out.push(
        makeIssue(
          'invalid-variable-name',
          `Type suffix "${String.fromCharCode(byte)}" does not follow a variable name`,
          offsets[k] as number,
        ),
      )
    }
    preceded = false
  }
}

/**
 * Statement-leading-variable scanner (Req 8.10). Skips when the Tokenizer
 * does not accept the text.
 *
 * A statement begins at the first non-space byte of the line, after a
 * `Normal` colon (colons in Quoted_Text, DATA quotes and the REM_Tail are not
 * `Normal`; the colon ending a DATA_Tail is), and after a `THEN` ($A7) or
 * `LET` ($88) token. Leading `Normal` spaces are skipped. If the first
 * remaining byte is a `Normal` literal letter, the statement begins with a
 * variable: its name is the contiguous run of `Normal` literal letters and
 * digits plus an optional `$` or `%` suffix, which may be separated from the
 * run by `Normal` spaces because the C64 ignores spaces outside quotes. After
 * skipping `Normal` spaces past the name, the next byte must be the `=` token
 * ($B2) or a `Normal` `(`; otherwise it is reported at that byte's offset, or
 * at `text.length` when the line ends. So `A $=1`, `A %=1` and `A $ =1` pass,
 * consistent with {@link scanTypeSuffix}. Only a suffix may follow those
 * spaces: `AB 1=2` is reported at the `1` (offset 3). A statement-ending colon
 * right after the name is an offending byte, so `A:B=1` is reported at 1 and
 * `A` at 1. `SCORE=1` is reported at 2, where the `OR` token follows the name
 * `SC`. Statements starting with a token or a digit (`PRINT`,
 * `IF A THEN 100`) are not checked.
 *
 * Duplicates: when the name already has a suffix and the offending byte is a
 * second `$` or `%` (`A$%=1`, `A $%=1`), {@link scanTypeSuffix} reports the same
 * category at the same offset, so this scanner emits nothing there. In every
 * other case the type-suffix scanner does not flag the offending byte, so
 * each condition yields exactly one issue.
 */
const scanStatementVariable: TraceScanner = (
  { text, trace, accepted },
  out,
) => {
  if (!accepted) {
    return
  }
  const { bytes, offsets, states } = trace
  const n = bytes.length
  const isNormal = (k: number): boolean => states[k] === CrunchState.Normal
  let atStart = true
  for (let k = 0; k < n; k += 1) {
    const byte = bytes[k] as number
    if (atStart) {
      if (byte === SPACE_BYTE && isNormal(k)) {
        continue
      }
      atStart = false
      if (isLetterByte(byte) && isNormal(k)) {
        let j = k + 1
        while (
          j < n &&
          isNormal(j) &&
          (isLetterByte(bytes[j] as number) || isDigitByte(bytes[j] as number))
        ) {
          j += 1
        }
        const skipSpaces = (): void => {
          while (j < n && isNormal(j) && bytes[j] === SPACE_BYTE) {
            j += 1
          }
        }
        skipSpaces()
        let hasSuffix = false
        if (j < n && isNormal(j) && isSuffixByte(bytes[j] as number)) {
          hasSuffix = true
          j += 1
          skipSpaces()
        }
        if (j === n) {
          out.push(
            makeIssue(
              'invalid-variable-name',
              'Statement ends after a variable name with no "=" or "("',
              text.length,
            ),
          )
          return
        }
        const next = bytes[j] as number
        const normal = isNormal(j)
        const ok = normal && (next === TOKEN_EQUALS || next === OPEN_PAREN_BYTE)
        const reportedAsSuffix = normal && hasSuffix && isSuffixByte(next)
        if (!ok && !reportedAsSuffix) {
          out.push(
            makeIssue(
              'invalid-variable-name',
              'Variable name at statement start is not followed by "=" or "("',
              offsets[j] as number,
            ),
          )
        }
        // Resume at the byte after the name; it may itself start a statement.
        k = j - 1
        continue
      }
    }
    if (
      isNormal(k) &&
      (byte === COLON_BYTE || byte === TOKEN_THEN || byte === TOKEN_LET)
    ) {
      atStart = true
    }
  }
}

/** Scanners run in the trace phase, in this order. */
const TRACE_SCANNERS: readonly TraceScanner[] = [
  scanUnterminatedQuote,
  scanEmptyStatement,
  scanUnbalancedParen,
  scanTypeSuffix,
  scanStatementVariable,
]

/** Build a {@link LintIssue} with the category's fixed severity. */
export function makeIssue(
  category: LintCategory,
  message: string,
  offset: number,
): LintIssue {
  return { severity: SEVERITY_BY_CATEGORY[category], category, message, offset }
}

function hex(codePoint: number): string {
  return codePoint.toString(16).toUpperCase().padStart(4, '0')
}

/**
 * Illegal-character scanner (Req 8.6). Scans by code point and reports one
 * issue per code point outside MVP_Charset, anywhere in the line (including
 * Quoted_Text, DATA_Tail and REM_Tail), at its UTF-16 index. A surrogate pair
 * (such as an emoji) is one character and one issue, at its high surrogate;
 * a lone surrogate is one issue.
 *
 * @returns Whether any illegal character was found.
 */
function scanIllegalCharacters(text: string, out: LintIssue[]): boolean {
  let found = false
  const length = text.length
  let i = 0
  while (i < length) {
    const unit = text.charCodeAt(i)
    if (unit >= MVP_CHARSET_MIN && unit <= MVP_CHARSET_MAX) {
      i += 1
      continue
    }
    // codePointAt is defined because i < length.
    const codePoint = text.codePointAt(i) as number
    out.push(
      makeIssue(
        'illegal-character',
        `Character U+${hex(codePoint)} is outside MVP_Charset ($20-$5F)`,
        i,
      ),
    )
    found = true
    i += codePoint > 0xffff ? 2 : 1
  }
  return found
}

/** Replace every UTF-16 unit outside MVP_Charset with {@link ILLEGAL_STAND_IN}. */
function standInText(text: string): string {
  let result = ''
  for (let i = 0; i < text.length; i += 1) {
    const unit = text.charCodeAt(i)
    result +=
      unit >= MVP_CHARSET_MIN && unit <= MVP_CHARSET_MAX
        ? text[i]
        : ILLEGAL_STAND_IN
  }
  return result
}

function crunchOrNull(text: string): CrunchTrace | null {
  try {
    return crunchWithMap(text)
  } catch {
    return null
  }
}

function compareIssues(a: LintIssue, b: LintIssue): number {
  return (
    a.offset - b.offset || CATEGORY_RANK[a.category] - CATEGORY_RANK[b.category]
  )
}

/**
 * Lint one line of BASIC source text (the text after the line number).
 *
 * Never throws for any string. Pure: performs no I/O, does not mutate `text`
 * or any shared state, and returns a fresh array whose contents are deeply
 * equal for equal input (Req 8.9).
 *
 * @param text - One line of BASIC source text.
 * @returns The issues found, sorted by ascending offset and then by
 *   {@link CATEGORY_ORDER}; empty for a clean line.
 */
export function lint(text: string): LintIssue[] {
  const issues: LintIssue[] = []
  const hasIllegal = scanIllegalCharacters(text, issues)
  let trace: CrunchTrace | null
  if (hasIllegal) {
    // Illegal characters suppress the tokenize-failure issue (Req 8.6).
    trace = crunchOrNull(standInText(text))
  } else {
    trace = crunchOrNull(text)
    if (trace === null) {
      issues.push(
        makeIssue('tokenize-failure', 'The tokenizer rejected this line', 0),
      )
    }
  }
  // Scanners are total by construction (they only read the trace), so this
  // phase cannot throw; the never-throws property test guards that (Req 8.1).
  if (trace !== null) {
    const context: LintContext = { text, trace, accepted: !hasIllegal }
    for (const scan of TRACE_SCANNERS) {
      scan(context, issues)
    }
  }
  // Array.prototype.sort is stable (ES2019+), so equal keys keep scanner order.
  return issues.sort(compareIssues)
}

/**
 * Whether `text` passes lint: true if and only if {@link lint} reports no
 * `error` issue (Req 8.11). Warnings do not fail lint.
 *
 * @param text - One line of BASIC source text.
 */
export function lintOk(text: string): boolean {
  return !lint(text).some(issue => issue.severity === 'error')
}
