/**
 * Comparison of recognised rows with the truth file (ocr-adapters Req 14).
 *
 * {@link compareWithTruth} aligns the Listing_Rows of a page with the
 * Truth_Lines of `corpus/truth.json` in order, by a minimum-cost alignment
 * over Row_Strings, and reports the exact lines and the character error rate
 * before repair and, when a `PageRepair` is given, the status categories and
 * the character error rate after repair. It is pure and deterministic, so a
 * later evaluation (`pnpm eval`, G1) can build on it.
 *
 * Browser-safe: this module imports only `@revenant/repair` (Req 1.4).
 *
 * @packageDocumentation
 */
import { formatRawLine } from '@revenant/repair'
import type { LineRepair, PageRepair } from '@revenant/repair'

/** One line of `corpus/truth.json`; extra fields such as `page` are ignored. */
export interface TruthLine {
  readonly lineNo: number
  readonly text: string
  readonly code: string
}

/** Whether `line` carries a line number and a code, as a truth line or candidate does. */
function isTruthLine(line: { readonly text: string }): line is TruthLine {
  return (
    'lineNo' in line &&
    typeof line.lineNo === 'number' &&
    'code' in line &&
    typeof line.code === 'string'
  )
}

/**
 * The Row_String of a line (glossary). For a truth line or a repair
 * candidate (anything with `lineNo` and `code`) it is `formatRawLine` of it.
 * For an OCR line it is the `text` trimmed at both ends, with the last run of
 * whitespace (the gap before the code) replaced by one space.
 */
export function rowString(line: { readonly text: string } | TruthLine): string {
  if (isTruthLine(line)) return formatRawLine(line)
  const trimmed = line.text.trim()
  const isSpace = (i: number): boolean => /\s/.test(trimmed[i]!)
  let end = trimmed.length
  while (end > 0 && !isSpace(end - 1)) end--
  if (end === 0) return trimmed
  let start = end
  while (start > 0 && isSpace(start - 1)) start--
  return `${trimmed.slice(0, start)} ${trimmed.slice(end)}`
}

/**
 * Edit distance between two strings: the fewest single-character
 * insertions, deletions and substitutions, each costing 1, that turn `a`
 * into `b`. Computed over UTF-16 code units with two rows of the table.
 */
export function levenshtein(a: string, b: string): number {
  let prev = new Uint32Array(b.length + 1)
  let row = new Uint32Array(b.length + 1)
  for (let j = 0; j <= b.length; j++) prev[j] = j
  for (let i = 1; i <= a.length; i++) {
    row[0] = i
    const ca = a.charCodeAt(i - 1)
    for (let j = 1; j <= b.length; j++) {
      const sub = prev[j - 1]! + (ca === b.charCodeAt(j - 1) ? 0 : 1)
      row[j] = Math.min(prev[j]! + 1, row[j - 1]! + 1, sub)
    }
    const done = prev
    prev = row
    row = done
  }
  return prev[b.length]!
}

/** The result of {@link compareWithTruth} (Req 14.3, 14.4). */
export interface AccuracyReport {
  /** `synthetic` when the caller says the image is synthetic (Req 14.5). */
  readonly label: 'synthetic' | 'photo' | 'unlabelled'
  readonly truthLines: number
  /** Truth lines paired with an OCR line. */
  readonly paired: number
  readonly unpairedTruth: number
  readonly unpairedOcr: number
  /** The OCR Row_Strings as read. */
  readonly before: {
    /** Paired lines whose Row_Strings are equal. */
    readonly exact: number
    /** Pair distances plus the Row_String lengths of unpaired lines. */
    readonly charErrors: number
    /** The summed Row_String lengths of the truth lines. */
    readonly truthChars: number
    /** `charErrors / truthChars`; see {@link compareWithTruth} for empty truth. */
    readonly cer: number
  }
  /** Present exactly when a `PageRepair` is given; one count per truth line. */
  readonly after?: {
    readonly verifiedTruth: number
    readonly verifiedOther: number
    readonly ambiguousTruth: number
    readonly ambiguousNoTruth: number
    readonly unresolved: number
    readonly unpaired: number
    /** As `before.charErrors`, with each paired line's repaired Row_String. */
    readonly charErrors: number
    readonly cer: number
  }
  /**
   * The alignment in order: an OCR index with a truth index for a pair, or
   * one of them with `null` for an unpaired line.
   */
  readonly pairs: readonly {
    readonly ocr: number | null
    readonly truth: number | null
  }[]
}

/** The alignment moves, in the tie order of Req 14.2. */
const PAIR = 0
const SKIP_OCR = 1
const SKIP_TRUTH = 2

type Pair = AccuracyReport['pairs'][number]

/**
 * The minimum-cost in-order alignment of Req 14.2: pairing costs the
 * Levenshtein distance, leaving a line unpaired costs its length, and ties
 * prefer a pair, then an unpaired OCR line, then an unpaired truth line.
 */
function align(
  ocr: readonly string[],
  truth: readonly string[],
): { pairs: Pair[]; distances: Map<number, number> } {
  const n = ocr.length
  const m = truth.length
  const width = m + 1
  const cost = new Float64Array((n + 1) * width)
  const move = new Uint8Array((n + 1) * width)
  const dist = new Uint32Array(Math.max(1, n * m))
  for (let i = 1; i <= n; i++) {
    cost[i * width] = cost[(i - 1) * width]! + ocr[i - 1]!.length
    move[i * width] = SKIP_OCR
  }
  for (let j = 1; j <= m; j++) {
    cost[j] = cost[j - 1]! + truth[j - 1]!.length
    move[j] = SKIP_TRUTH
  }
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      const d = levenshtein(ocr[i - 1]!, truth[j - 1]!)
      dist[(i - 1) * m + (j - 1)] = d
      let best = cost[(i - 1) * width + (j - 1)]! + d
      let chosen = PAIR
      const skipOcr = cost[(i - 1) * width + j]! + ocr[i - 1]!.length
      if (skipOcr < best) {
        best = skipOcr
        chosen = SKIP_OCR
      }
      const skipTruth = cost[i * width + (j - 1)]! + truth[j - 1]!.length
      if (skipTruth < best) {
        best = skipTruth
        chosen = SKIP_TRUTH
      }
      cost[i * width + j] = best
      move[i * width + j] = chosen
    }
  }
  // Trace back along the moves chosen while filling, so the same tie order holds.
  const pairs: Pair[] = []
  const distances = new Map<number, number>()
  let i = n
  let j = m
  while (i > 0 || j > 0) {
    const step = move[i * width + j]
    if (step === PAIR) {
      distances.set(i - 1, dist[(i - 1) * m + (j - 1)]!)
      pairs.push({ ocr: i - 1, truth: j - 1 })
      i--
      j--
    } else if (step === SKIP_OCR) {
      pairs.push({ ocr: i - 1, truth: null })
      i--
    } else {
      pairs.push({ ocr: null, truth: j - 1 })
      j--
    }
  }
  pairs.reverse()
  return { pairs, distances }
}

/**
 * The error rate: `charErrors / truthChars`, or with empty truth (no
 * characters to divide by) 0 when nothing was read and `charErrors` otherwise.
 */
function errorRate(charErrors: number, truthChars: number): number {
  return truthChars === 0 ? charErrors : charErrors / truthChars
}

/** The after-repair category of a paired truth line (Req 14.4). */
function category(
  repaired: LineRepair,
  truthRow: string,
  repairedRow: string,
):
  | 'verifiedTruth'
  | 'verifiedOther'
  | 'ambiguousTruth'
  | 'ambiguousNoTruth'
  | 'unresolved' {
  switch (repaired.status) {
    case 'VERIFIED':
      return repairedRow === truthRow ? 'verifiedTruth' : 'verifiedOther'
    case 'AMBIGUOUS':
      return repaired.candidates.some(c => rowString(c) === truthRow)
        ? 'ambiguousTruth'
        : 'ambiguousNoTruth'
    case 'UNRESOLVED':
      return 'unresolved'
  }
}

/**
 * Compares the Listing_Rows of a page with the Truth_Lines (Req 14).
 *
 * `lines` and `truth` are aligned in order by Row_String (Req 14.2). The
 * `before` figures use the OCR Row_Strings as read (Req 14.3). When `repair`
 * is given (the `PageRepair` of `lines`, one Line_Repair per row in the same
 * order) the `after` figures count each truth line by its status and use each
 * paired line's chosen candidate Row_String, or its OCR Row_String without a
 * chosen candidate (Req 14.4); the alignment is the one from before repair.
 *
 * With empty truth, `cer` is 0 when no OCR characters were read and the
 * plain `charErrors` count otherwise, because there is nothing to divide by.
 *
 * @throws RangeError when `repair` does not hold one line per OCR row.
 */
export function compareWithTruth(
  lines: readonly { readonly text: string }[],
  truth: readonly TruthLine[],
  repair?: PageRepair,
  label: AccuracyReport['label'] = 'unlabelled',
): AccuracyReport {
  if (repair !== undefined && repair.lines.length !== lines.length) {
    throw new RangeError(
      `compareWithTruth: repair has ${repair.lines.length} lines for ${lines.length} OCR rows`,
    )
  }
  const ocrRows = lines.map(line => rowString(line))
  const truthRows = truth.map(line => rowString(line))
  const { pairs, distances } = align(ocrRows, truthRows)

  const truthChars = truthRows.reduce((sum, row) => sum + row.length, 0)
  let paired = 0
  let exact = 0
  let unpairedTruth = 0
  let unpairedOcr = 0
  let charErrors = 0
  for (const pair of pairs) {
    if (pair.ocr !== null && pair.truth !== null) {
      paired++
      const d = distances.get(pair.ocr)!
      if (d === 0) exact++
      charErrors += d
    } else if (pair.ocr !== null) {
      unpairedOcr++
      charErrors += ocrRows[pair.ocr]!.length
    } else if (pair.truth !== null) {
      unpairedTruth++
      charErrors += truthRows[pair.truth]!.length
    }
  }

  const report: AccuracyReport = {
    label,
    truthLines: truth.length,
    paired,
    unpairedTruth,
    unpairedOcr,
    before: {
      exact,
      charErrors,
      truthChars,
      cer: errorRate(charErrors, truthChars),
    },
    pairs,
  }
  if (repair === undefined) return report

  const after = {
    verifiedTruth: 0,
    verifiedOther: 0,
    ambiguousTruth: 0,
    ambiguousNoTruth: 0,
    unresolved: 0,
    unpaired: 0,
    charErrors: 0,
  }
  for (const pair of pairs) {
    if (pair.ocr !== null && pair.truth !== null) {
      const repaired = repair.lines[pair.ocr]!
      const truthRow = truthRows[pair.truth]!
      const repairedRow =
        repaired.chosen === undefined
          ? ocrRows[pair.ocr]!
          : rowString(repaired.chosen)
      after[category(repaired, truthRow, repairedRow)]++
      after.charErrors += levenshtein(repairedRow, truthRow)
    } else if (pair.ocr !== null) {
      after.charErrors += ocrRows[pair.ocr]!.length
    } else if (pair.truth !== null) {
      after.unpaired++
      after.charErrors += truthRows[pair.truth]!.length
    }
  }
  return {
    ...report,
    after: { ...after, cer: errorRate(after.charErrors, truthChars) },
  }
}
