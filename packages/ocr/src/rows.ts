/**
 * Row selection (ocr-adapters Req 3, assumption O9).
 *
 * {@link selectRows} keeps the Ocr_Lines that look like listing rows and
 * drops the page header, the footer and stray marks before repair. A row's
 * first token is its line number: 1 to 5 characters, each an ASCII digit or
 * a Digit_Like character, so a line number misread as `l0`, `IO` or `S0` is
 * still kept. Digit_Like comes only from the Dialect's Confusion_Sets
 * (Req 3.3), which keeps one source of truth for OCR confusions. A stray line
 * that passes the rule reaches the repair engine, which marks it
 * `UNRESOLVED`, so the rule may err towards keeping a line.
 *
 * Browser-safe: this module imports types only (Req 1.4).
 *
 * @packageDocumentation
 */
import type { DialectPlugin } from '@revenant/core'
import type { OcrLine, OcrPage } from './types.ts'

/** Why {@link selectRows} dropped a line (Req 3.2). */
export type DropReason = 'blank' | 'one-token' | 'no-line-number'

/** The kept rows and the dropped lines of one page (Req 3.2). */
export interface RowSelection {
  /** The kept lines: the page's own objects, in page order. */
  readonly rows: readonly OcrLine[]
  /** The index in `page.lines` of each dropped line, and why it was dropped. */
  readonly dropped: readonly { index: number; reason: DropReason }[]
}

/** The longest line-number token, in characters. */
const MAX_LINE_NUMBER_LENGTH = 5

const DIGIT = /^[0-9]$/
const UPPERCASE_LETTER = /^[A-Z]$/

/**
 * The Digit_Like characters of a Dialect (Req 3.3): every one-code-unit key
 * of `dialect.confusionSets` whose members include an ASCII digit, plus the
 * key's lowercase form when the key is an uppercase letter (Digit_Like folds
 * case).
 */
export function digitLikeSet(dialect: DialectPlugin): ReadonlySet<string> {
  const set = new Set<string>()
  for (const [key, members] of Object.entries(dialect.confusionSets)) {
    if (key.length !== 1 || !members.some(m => DIGIT.test(m))) continue
    set.add(key)
    if (UPPERCASE_LETTER.test(key)) set.add(key.toLowerCase())
  }
  return set
}

/** True when `token` is 1 to 5 characters, each a digit or Digit_Like. */
function isLineNumber(token: string, digitLike: ReadonlySet<string>): boolean {
  if (token.length < 1 || token.length > MAX_LINE_NUMBER_LENGTH) return false
  for (const c of token) {
    if (!DIGIT.test(c) && !digitLike.has(c)) return false
  }
  return true
}

/** The reason to drop a line, or `null` to keep it (Req 3.1). */
function dropReason(
  text: string,
  digitLike: ReadonlySet<string>,
): DropReason | null {
  const trimmed = text.trim()
  if (trimmed === '') return 'blank'
  const tokens = trimmed.split(/\s+/)
  if (tokens.length < 2) return 'one-token'
  if (!isLineNumber(tokens[0]!, digitLike)) return 'no-line-number'
  return null
}

/**
 * Keeps exactly the lines whose text, trimmed and split on whitespace, has
 * at least two tokens and a first token of 1 to 5 characters, each an ASCII
 * digit or Digit_Like (Req 3.1). Kept lines are returned unchanged (the same
 * objects) in page order; each dropped line is reported by index with the
 * reason `blank`, `one-token` or `no-line-number` (Req 3.2).
 */
export function selectRows(
  page: OcrPage,
  dialect: DialectPlugin,
): RowSelection {
  const digitLike = digitLikeSet(dialect)
  const rows: OcrLine[] = []
  const dropped: { index: number; reason: DropReason }[] = []
  page.lines.forEach((line, index) => {
    const reason = dropReason(line.text, digitLike)
    if (reason === null) rows.push(line)
    else dropped.push({ index, reason })
  })
  return { rows, dropped }
}
