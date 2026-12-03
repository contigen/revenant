/**
 * Printed results and the JSON report of the `repair` command (ocr-adapters
 * Req 13.4–13.6).
 *
 * {@link formatLineResult} prints one Listing_Row: its 1-based index, its
 * status as a text label (never colour alone), its Row_String as read, and
 * the chosen candidate's Row_String as `after` when that candidate has edits.
 * {@link summarise} prints the one-line summary and {@link buildReport}
 * assembles the {@link RepairReport} written by `--json`.
 *
 * Pure: no I/O, clock or random source. The image hash is computed by the
 * caller, because `sha256Hex` is asynchronous.
 *
 * @packageDocumentation
 */
import type {
  AdapterIdentity,
  DropReason,
  OcrLine,
  OcrMediaType,
  OcrPage,
  RowSelection,
} from '@revenant/ocr'
import { rowString } from '@revenant/ocr'
import type { LineRepair, PageRepair } from '@revenant/repair'
import { exportable, formatRawLine } from '@revenant/repair'

/** Whether the adapter's result came from the cache. */
export type CacheOutcome = 'hit' | 'miss' | 'none'

/** The status labels, padded so that the Row_Strings line up. */
const LABEL_WIDTH = 12

/** The narrowest index column, as in the design's printed example. */
const MIN_INDEX_WIDTH = 2

/** The `--json` report (design, "Repair report"). */
export interface RepairReport {
  readonly schemaVersion: 1
  readonly image: {
    readonly path: string
    readonly sha256: string
    readonly byteLength: number
    readonly mediaType: OcrMediaType
  }
  readonly adapter: AdapterIdentity & { readonly cache: CacheOutcome }
  readonly dialect: string
  /** Each dropped line, by its index in the Ocr_Page's `lines`. */
  readonly dropped: readonly {
    readonly index: number
    readonly reason: DropReason
    readonly text: string
  }[]
  /** One record per Listing_Row, in row order. */
  readonly lines: readonly ReportLine[]
  readonly summary: {
    readonly verified: number
    readonly ambiguous: number
    readonly unresolved: number
    readonly dropped: number
    readonly exportable: boolean
  }
  readonly repair: PageRepair
}

/** One Listing_Row of the {@link RepairReport}. */
export interface ReportLine {
  /** The 0-based Listing_Row index; `repair.lines[index]` is its Line_Repair. */
  readonly index: number
  readonly status: LineRepair['status']
  /** The Row_String as read. */
  readonly before: string
  /** The chosen candidate's Row_String, when the line has a chosen candidate. */
  readonly after?: string
  /** Every candidate's Row_String, in rank order. */
  readonly candidates: readonly string[]
  readonly unresolvedReason?: string
}

/** The inputs of {@link buildReport}. */
export interface ReportInput {
  readonly image: RepairReport['image']
  readonly identity: AdapterIdentity
  readonly cache: CacheOutcome
  /** The Ocr_Page the rows were selected from (the dropped lines' text). */
  readonly page: OcrPage
  readonly selection: RowSelection
  readonly repair: PageRepair
}

/** The index column width for a page of `rowCount` Listing_Rows. */
export function indexWidth(rowCount: number): number {
  return Math.max(MIN_INDEX_WIDTH, String(rowCount).length)
}

const plural = (n: number, one: string, many: string): string =>
  `${n} ${n === 1 ? one : many}`

/**
 * The printed lines for one Listing_Row (Req 13.4). `index` is the 0-based
 * row index and is printed 1-based, right-aligned in `width` characters:
 *
 * ```text
 *  3 VERIFIED    <row string as read>
 *  5 VERIFIED    before: <row string as read>
 *                after:  <chosen candidate row string>
 *  9 AMBIGUOUS   <row string as read>   (2 candidates)
 * 12 UNRESOLVED  <row string as read>   (no-match)
 * ```
 */
export function formatLineResult(
  index: number,
  row: OcrLine,
  line: LineRepair,
  width: number = MIN_INDEX_WIDTH,
): string[] {
  const head = `${String(index + 1).padStart(width)} ${line.status.padEnd(LABEL_WIDTH)}`
  const read = rowString(row)
  const { chosen } = line
  if (chosen !== undefined && chosen.edits > 0) {
    return [
      `${head}before: ${read}`,
      `${' '.repeat(head.length)}after:  ${formatRawLine(chosen)}`,
    ]
  }
  if (line.status === 'AMBIGUOUS') {
    const count = plural(line.candidates.length, 'candidate', 'candidates')
    return [`${head}${read}   (${count})`]
  }
  if (line.status === 'UNRESOLVED') {
    return [`${head}${read}   (${line.unresolvedReason ?? 'unknown'})`]
  }
  return [`${head}${read}`]
}

function countStatuses(
  repair: PageRepair,
  selection: RowSelection,
): RepairReport['summary'] {
  const count = (status: LineRepair['status']): number =>
    repair.lines.filter(line => line.status === status).length
  return {
    verified: count('VERIFIED'),
    ambiguous: count('AMBIGUOUS'),
    unresolved: count('UNRESOLVED'),
    dropped: selection.dropped.length,
    exportable: exportable(repair),
  }
}

/**
 * The summary line (Req 13.5), for example
 * `32 rows: 29 VERIFIED, 2 AMBIGUOUS, 1 UNRESOLVED; 2 lines dropped; adapter tesseract (cache hit); exportable: no`.
 * The cache note is left out when no cache was used.
 */
export function summarise(
  repair: PageRepair,
  selection: RowSelection,
  adapterId: string,
  cache: CacheOutcome,
): string {
  const c = countStatuses(repair, selection)
  const cacheNote = cache === 'none' ? '' : ` (cache ${cache})`
  return [
    `${plural(repair.lines.length, 'row', 'rows')}: ${c.verified} VERIFIED, ${c.ambiguous} AMBIGUOUS, ${c.unresolved} UNRESOLVED`,
    `${plural(c.dropped, 'line', 'lines')} dropped`,
    `adapter ${adapterId}${cacheNote}`,
    `exportable: ${c.exportable ? 'yes' : 'no'}`,
  ].join('; ')
}

/**
 * The `--json` report (Req 13.6). `selection.rows[i]` must be the row that
 * `repair.lines[i]` was repaired from.
 */
export function buildReport(input: ReportInput): RepairReport {
  const { selection, repair } = input
  const lines = repair.lines.map((line, index): ReportLine => {
    const row = selection.rows[index]
    if (row === undefined) {
      throw new Error(`no Listing_Row for repaired line ${index}`)
    }
    return {
      index,
      status: line.status,
      before: rowString(row),
      ...(line.chosen === undefined
        ? {}
        : { after: formatRawLine(line.chosen) }),
      candidates: line.candidates.map(c => formatRawLine(c)),
      ...(line.unresolvedReason === undefined
        ? {}
        : { unresolvedReason: line.unresolvedReason }),
    }
  })
  return {
    schemaVersion: 1,
    image: { ...input.image },
    adapter: { ...input.identity, cache: input.cache },
    dialect: repair.dialect,
    dropped: selection.dropped.map(d => ({
      index: d.index,
      reason: d.reason,
      text: input.page.lines[d.index]?.text ?? '',
    })),
    lines,
    summary: countStatuses(repair, selection),
    repair,
  }
}
