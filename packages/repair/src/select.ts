/**
 * Selection, manual edit, exclusion and export (repair-loop Req 2.5, 10).
 *
 * `chooseCandidate` pins one of a line's candidates, `editLine` checks a
 * person's typed correction and pins it as a `manual` candidate,
 * `excludeLine` drops a line that is not part of the listing, and
 * `exportable` says whether the page can be tokenized and run.
 *
 * Each function changes a copy of the line and passes the page to
 * `settlePage`, which recomputes the Page_Pass, every status and every
 * Confidence_Note and returns a fresh page; the argument is never modified
 * (Req 2.5). Index errors are programming errors and throw a
 * {@link RepairSelectionError}; a rejected edit is data, returned as an
 * {@link EditOutcome} with the page unchanged (Req 10.2, 10.5).
 *
 * Pure: no I/O, clock or random source (Req 1.4).
 */
import { lintOk, type DialectPlugin } from '@revenant/core'
import {
  settlePage,
  type LineRepair,
  type PageRepair,
  type RepairCandidate,
} from './repair.ts'
import type { Reading } from './split.ts'

type SelectionErrorKind = 'line-index' | 'candidate-index'

/** An out-of-range line or candidate index (Req 10.2). */
export class RepairSelectionError extends Error {
  readonly kind: SelectionErrorKind
  /** The rejected index. */
  readonly index: number

  constructor(kind: SelectionErrorKind, index: number, length: number) {
    const what = kind === 'line-index' ? 'line' : 'candidate'
    super(
      `${what} index must be an integer from 0 to ${length - 1}; got ${String(index)}`,
    )
    this.name = 'RepairSelectionError'
    this.kind = kind
    this.index = index
  }
}

/** Why `editLine` rejected an edit (Req 10.5). */
export type EditRejection =
  | 'invalid-line-number'
  | 'leading-digit'
  | 'dialect-rejected'
  | 'code-required'
  | 'checksum-mismatch'

/** The result of {@link editLine}. */
export type EditOutcome =
  | { ok: true; page: PageRepair }
  | { ok: false; page: PageRepair; reason: EditRejection }

/** A person's typed correction of one line (Req 10.3). */
export interface LineEdit {
  readonly lineNo: number
  readonly text: string
  /** The printed code; when absent, the Reading's Code_Token decides. */
  readonly code?: string
}

const MAX_LINE_NO = 63999

const isIndex = (i: number, length: number): boolean =>
  Number.isInteger(i) && i >= 0 && i < length

function lineAt(page: PageRepair, lineIndex: number): LineRepair {
  const line = isIndex(lineIndex, page.lines.length)
    ? page.lines[lineIndex]
    : undefined
  if (line === undefined) {
    throw new RepairSelectionError('line-index', lineIndex, page.lines.length)
  }
  return line
}

/** The page with line `lineIndex` replaced, settled afresh. */
function withLine(
  page: PageRepair,
  lineIndex: number,
  line: LineRepair,
): PageRepair {
  return settlePage({
    ...page,
    lines: page.lines.map((l, i) => (i === lineIndex ? line : l)),
  })
}

/** Copies every candidate, so the new line shares no mutable object. */
const copyCandidates = (line: LineRepair): RepairCandidate[] =>
  line.candidates.map(c => ({ ...c }))

/** The line without a chosen candidate (`chosen` is optional, not `undefined`). */
function withoutChoice(line: LineRepair): Omit<LineRepair, 'chosen'> {
  const { chosen: _dropped, ...rest } = line
  return rest
}

/**
 * Pins candidate `candidateIndex` of line `lineIndex` (Req 10.1): it becomes
 * the chosen candidate, is no longer demoted, the Resolution is `chosen` and
 * the reopened flag is cleared. An excluded line is included again (Req
 * 10.6). The Page_Pass and every status are recomputed.
 *
 * @throws RepairSelectionError `line-index` or `candidate-index` for an index
 *   that is not an integer in range.
 */
export function chooseCandidate(
  page: PageRepair,
  lineIndex: number,
  candidateIndex: number,
): PageRepair {
  const line = lineAt(page, lineIndex)
  if (!isIndex(candidateIndex, line.candidates.length)) {
    throw new RepairSelectionError(
      'candidate-index',
      candidateIndex,
      line.candidates.length,
    )
  }
  const candidates = copyCandidates(line)
  const picked = candidates[candidateIndex]
  if (picked === undefined) throw new Error('unreachable: index checked')
  picked.demoted = false
  return withLine(page, lineIndex, {
    ...line,
    candidates,
    chosen: picked,
    resolution: 'chosen',
    reopened: false,
  })
}

/**
 * Edit distance between two strings: the fewest single-character
 * insertions, deletions and substitutions turning `a` into `b`, computed over
 * UTF-16 code units with two rows of the usual dynamic-programming table.
 */
export function levenshtein(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const row = [i]
    for (let j = 1; j <= b.length; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1
      row.push(
        Math.min(
          (prev[j] ?? 0) + 1,
          (row[j - 1] ?? 0) + 1,
          (prev[j - 1] ?? 0) + cost,
        ),
      )
    }
    prev = row
  }
  return prev[b.length] ?? 0
}

/** `<lineNo> <text>`, or `<lineNo>` when the text is empty. */
const typedLine = (lineNo: string, text: string): string =>
  text === '' ? lineNo : `${lineNo} ${text}`

/**
 * The line as read, for the edit distance: the Reading's line-number token
 * and Text_Field. A line with no Reading uses its whole Raw_Line text,
 * normalised the way `splitRawLine` does (whitespace to a space, `a`–`z`
 * uppercased) and trimmed.
 */
function readTypedLine(line: LineRepair): string {
  const { reading } = line
  if (reading === null) {
    return line.source.text
      .replace(/\s/g, ' ')
      .replace(/[a-z]/g, ch => ch.toUpperCase())
      .trim()
  }
  return typedLine(
    reading.lineNoPositions.map(p => p.read).join(''),
    reading.textSpacing,
  )
}

/**
 * Every code the Reading's Code_Token can stand for: at each position its
 * character as read (unless forced) or one of its Alternatives.
 */
function readableCodes(reading: Reading): ReadonlySet<string> {
  let codes = ['']
  for (const p of reading.codePositions) {
    const options = p.forced ? p.alternatives : [p.read, ...p.alternatives]
    codes = codes.flatMap(prefix => options.map(ch => prefix + ch))
  }
  return new Set(codes)
}

/** The checksum code for the edit, or why it cannot be computed. */
function checkedCode(
  edit: LineEdit,
  dialect: DialectPlugin,
): { ok: true; code: string } | { ok: false; reason: EditRejection } {
  const { lineNo, text } = edit
  if (!Number.isInteger(lineNo) || lineNo < 0 || lineNo > MAX_LINE_NO) {
    return { ok: false, reason: 'invalid-line-number' }
  }
  if (/^[0-9]/.test(text)) return { ok: false, reason: 'leading-digit' }
  try {
    return { ok: true, code: dialect.checksum(lineNo, text) }
  } catch {
    return { ok: false, reason: 'dialect-rejected' }
  }
}

/**
 * Checks a person's typed correction of line `lineIndex` against its code
 * (Req 10.3). The edit is accepted exactly when the line number is an
 * integer from 0 to 63999, the text does not start with a digit,
 * `dialect.checksum` accepts the line, and the computed code equals
 * `edit.code` when given, or otherwise one of the codes the Reading's
 * Code_Token can stand for.
 *
 * An accepted edit appends a `manual` candidate (`lintOk` from `lintOk`,
 * `edits` the {@link levenshtein} distance from the line as read, no
 * changes, likelihood 0), makes it the chosen candidate with Resolution
 * `edited`, clears the reopened flag, includes an excluded line again and
 * recomputes the page (Req 10.4, 10.6). A rejected edit returns the input
 * page itself, unchanged, with the reason (Req 10.5); the checks run in the
 * order of the reasons in {@link EditRejection}.
 *
 * @throws RepairSelectionError `line-index` for an index out of range.
 */
export function editLine(
  page: PageRepair,
  lineIndex: number,
  edit: LineEdit,
  dialect: DialectPlugin,
): EditOutcome {
  const line = lineAt(page, lineIndex)
  const checked = checkedCode(edit, dialect)
  if (!checked.ok) return { ok: false, page, reason: checked.reason }
  const { code } = checked
  if (edit.code === undefined) {
    if (line.reading === null) {
      return { ok: false, page, reason: 'code-required' }
    }
    if (!readableCodes(line.reading).has(code)) {
      return { ok: false, page, reason: 'checksum-mismatch' }
    }
  } else if (edit.code !== code) {
    return { ok: false, page, reason: 'checksum-mismatch' }
  }

  const manual: RepairCandidate = {
    lineNo: edit.lineNo,
    text: edit.text,
    code,
    edits: levenshtein(
      readTypedLine(line),
      typedLine(String(edit.lineNo), edit.text),
    ),
    lintOk: lintOk(edit.text),
    origin: 'manual',
    changes: [],
    likelihood: 0,
    orderOk: true,
    demoted: false,
  }
  const edited = withLine(page, lineIndex, {
    ...line,
    candidates: [...copyCandidates(line), manual],
    chosen: manual,
    resolution: 'edited',
    reopened: false,
  })
  return { ok: true, page: edited }
}

/**
 * Marks line `lineIndex` as not a listing line (Req 10.6): Resolution
 * `excluded`, no chosen candidate, no part in the Page_Pass. A later
 * `chooseCandidate` or accepted `editLine` includes it again.
 *
 * @throws RepairSelectionError `line-index` for an index out of range.
 */
export function excludeLine(page: PageRepair, lineIndex: number): PageRepair {
  const line = lineAt(page, lineIndex)
  return withLine(page, lineIndex, {
    ...withoutChoice(line),
    candidates: copyCandidates(line),
    resolution: 'excluded',
  })
}

/**
 * True exactly when the page has at least one line that is not excluded,
 * every such line is `VERIFIED` with a chosen candidate, and the page's
 * ordering is not `conflict` (Req 10.7).
 */
export function exportable(page: PageRepair): boolean {
  const kept = page.lines.filter(line => line.resolution !== 'excluded')
  return (
    page.ordering.kind !== 'conflict' &&
    kept.length > 0 &&
    kept.every(line => line.status === 'VERIFIED' && line.chosen !== undefined)
  )
}
