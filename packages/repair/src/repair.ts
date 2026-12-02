/**
 * Line and page assembly (repair-loop Req 2, 3.3–3.5, 5.4, 7, 9).
 *
 * `repairLine` validates the options, splits the Raw_Line, removes the
 * high-confidence positions from the search when a `confidenceThreshold` is
 * set (Req 5.4), runs `searchLine`, and turns the Survivors into ranked
 * {@link RepairCandidate}s with a {@link ConfidenceNote}. `repairPage` does the
 * same for every line, then runs the Page_Pass (line numbers must be able to
 * strictly increase down the page) and sets every status (Req 9).
 *
 * {@link settlePage} recomputes the Page_Pass, statuses and notes of a page
 * from each line's candidates, `demoted` flags, Resolution, chosen candidate
 * and `reopened` flag. The selection and boot-failure functions (`select.ts`,
 * `boot.ts`) change those inputs on a copy of the page and call it.
 *
 * Every result is plain data (Req 2.6): no functions, and a line's `chosen`
 * is always an element of its `candidates`, so `structuredClone` keeps the
 * link. Pure: no I/O, clock or random source (Req 1.4).
 */
import type { Candidate, DialectPlugin, LineStatus } from '@revenant/core'
import {
  searchLine,
  type Change,
  type SearchCandidate,
  type SearchStats,
} from './search.ts'
import {
  codeLength,
  splitRawLine,
  type Position,
  type RawLine,
  type Reading,
  type SplitFailure,
} from './split.ts'

/** Search options (Req 2.3). */
export interface RepairOptions {
  /** Highest Edit_Count searched; an integer 0..{@link MAX_EDITS_LIMIT}. */
  readonly maxEdits?: number
  /** Search_Budget: most Evaluations per line; an integer 1..10,000,000. */
  readonly maxCandidates?: number
  /**
   * A non-forced position whose confidence is at or above this value is
   * treated as certain and left out of the search (Req 5.4). Default: none.
   */
  readonly confidenceThreshold?: number
}

export const DEFAULT_MAX_EDITS = 4
export const DEFAULT_MAX_CANDIDATES = 50_000
export const MAX_EDITS_LIMIT = 8
/** Largest accepted `maxCandidates` (Req 3.4). */
const MAX_CANDIDATES_LIMIT = 10_000_000

/** How a line's chosen candidate was set. */
export type Resolution = 'auto' | 'chosen' | 'edited' | 'excluded' | 'none'
export type CandidateOrigin = 'search' | 'manual'

/** A core Candidate plus repair bookkeeping. */
export interface RepairCandidate extends Candidate {
  readonly origin: CandidateOrigin
  /** The substituted positions; empty for a 0-edit candidate. */
  readonly changes: readonly Change[]
  /** Σ (1 − confidence) over the changed positions, 0.5 without confidence (Req 7.2). */
  readonly likelihood: number
  /** Set by the Page_Pass (Req 9.2, 9.3). */
  orderOk: boolean
  /** Set when a boot failure reopened the line while this was chosen (Req 11.6). */
  demoted: boolean
}

/** Data for the UI's confidence note (Req 7.3, 7.4). */
export interface ConfidenceNote {
  /** Live_Candidates: not demoted and `orderOk`. */
  readonly liveCount: number
  /** Live_Candidates at the lowest live Edit_Count. */
  readonly bestLiveCount: number
  /** The lowest live Edit_Count, or `null` without a Live_Candidate. */
  readonly bestLiveEdits: number | null
  /** Checksum matches rejected by `lintOk`. */
  readonly lintRejected: number
  /** Non-demoted candidates the Page_Pass marked not `orderOk`. */
  readonly orderRejected: number
  readonly evaluations: number
  readonly capped: boolean
  /** Code_Alphabet length ** Code_Length (256 for compute-c64-proofreader-2). */
  readonly codeSpace: number
  /** Evaluations / Code_Space: wrong readings expected to match by chance. */
  readonly expectedChanceMatches: number
}

export type UnresolvedReason =
  | 'split'
  | 'charset'
  | 'no-match'
  | 'capped'
  | 'ordered-out'
  | 'reopened'

/** The result for one Raw_Line. */
export interface LineRepair {
  /** A copy of the input Raw_Line. */
  readonly source: RawLine
  /**
   * The Reading as split, before the confidence threshold is applied, or
   * `null` when the line could not be split (Req 4.5, 4.6).
   */
  readonly reading: Reading | null
  /** Why the line could not be split; names the raw index for `charset`. */
  readonly failure?: SplitFailure
  status: LineStatus
  /** Ranked per Req 7.1; a manual edit appends its candidate. */
  readonly candidates: RepairCandidate[]
  /** When present, an element of `candidates`. */
  chosen?: RepairCandidate
  resolution: Resolution
  reopened: boolean
  /** Set exactly when `status` is `UNRESOLVED`. */
  unresolvedReason?: UnresolvedReason
  readonly note: ConfidenceNote
  /** Search statistics; `completeLevel` is -1 when no search ran. */
  readonly stats: SearchStats
}

export type PageOrdering =
  | { kind: 'ok' }
  | { kind: 'conflict'; firstBlockingIndex: number }

/** The result for one page. */
export interface PageRepair {
  /** The Dialect id. */
  readonly dialect: string
  readonly options: Required<
    Pick<RepairOptions, 'maxEdits' | 'maxCandidates'>
  > & {
    readonly confidenceThreshold: number | null
  }
  /** One Line_Repair per input Raw_Line, in input order (Req 2.7). */
  readonly lines: LineRepair[]
  ordering: PageOrdering
}

type OptionsErrorKind = 'max-edits' | 'max-candidates' | 'confidence-threshold'

/** An out-of-range option (Req 3.3–3.5). */
export class RepairOptionsError extends Error {
  readonly kind: OptionsErrorKind

  constructor(kind: OptionsErrorKind, value: unknown) {
    const rule =
      kind === 'max-edits'
        ? `maxEdits must be an integer from 0 to ${MAX_EDITS_LIMIT}`
        : kind === 'max-candidates'
          ? `maxCandidates must be an integer from 1 to ${MAX_CANDIDATES_LIMIT}`
          : 'confidenceThreshold must be a finite number from 0 to 1'
    super(`${rule}; got ${String(value)}`)
    this.name = 'RepairOptionsError'
    this.kind = kind
  }
}

type ResolvedOptions = PageRepair['options']

/** Applies the defaults and throws a {@link RepairOptionsError} for a bad value. */
function resolveOptions(options: RepairOptions = {}): ResolvedOptions {
  const {
    maxEdits = DEFAULT_MAX_EDITS,
    maxCandidates = DEFAULT_MAX_CANDIDATES,
  } = options
  const threshold = options.confidenceThreshold
  if (
    !Number.isInteger(maxEdits) ||
    maxEdits < 0 ||
    maxEdits > MAX_EDITS_LIMIT
  ) {
    throw new RepairOptionsError('max-edits', maxEdits)
  }
  if (
    !Number.isInteger(maxCandidates) ||
    maxCandidates < 1 ||
    maxCandidates > MAX_CANDIDATES_LIMIT
  ) {
    throw new RepairOptionsError('max-candidates', maxCandidates)
  }
  if (
    threshold !== undefined &&
    (!Number.isFinite(threshold) || threshold < 0 || threshold > 1)
  ) {
    throw new RepairOptionsError('confidence-threshold', threshold)
  }
  return { maxEdits, maxCandidates, confidenceThreshold: threshold ?? null }
}

/**
 * Req 5.4: a non-forced position whose confidence is at or above the
 * threshold gets no alternatives, so `searchLine` treats it as certain. A
 * forced position always keeps its alternatives (it must change), and a line
 * without confidence is searched in full.
 */
function applyThreshold(reading: Reading, threshold: number | null): Reading {
  if (threshold === null) return reading
  const certain = (p: Position): Position =>
    !p.forced && p.confidence !== null && p.confidence >= threshold
      ? { ...p, alternatives: [] }
      : p
  return {
    lineNoPositions: reading.lineNoPositions.map(certain),
    textPositions: reading.textPositions.map(certain),
    codePositions: reading.codePositions.map(certain),
    textSpacing: reading.textSpacing,
  }
}

/** Likelihood per Req 7.2: Σ (1 − confidence) over the changed positions. */
function likelihoodOf(changes: readonly Change[], raw: RawLine): number {
  let sum = 0
  for (const change of changes) {
    const confidence = raw.confidence?.[change.rawIndex]
    sum += confidence === undefined ? 0.5 : 1 - confidence
  }
  return sum
}

const compareUnits = (a: string, b: string): number =>
  a < b ? -1 : a > b ? 1 : 0

/**
 * Ranking per Req 7.1: `edits` ascending, likelihood descending, then line
 * number, text and code ascending (strings by UTF-16 code unit).
 */
export function compareCandidates(
  a: RepairCandidate,
  b: RepairCandidate,
): number {
  return (
    a.edits - b.edits ||
    b.likelihood - a.likelihood ||
    a.lineNo - b.lineNo ||
    compareUnits(a.text, b.text) ||
    compareUnits(a.code, b.code)
  )
}

function toCandidate(c: SearchCandidate, raw: RawLine): RepairCandidate {
  return {
    lineNo: c.lineNo,
    text: c.text,
    code: c.code,
    edits: c.edits,
    lintOk: true,
    origin: 'search',
    changes: c.changes,
    likelihood: likelihoodOf(c.changes, raw),
    orderOk: true,
    demoted: false,
  }
}

const NO_SEARCH: SearchStats = {
  evaluations: 0,
  completeLevel: -1,
  bestLevel: null,
  capped: false,
  lintRejected: 0,
}

/** Code_Space: Code_Alphabet length ** Code_Length (Req 7.4). */
function codeSpaceOf(dialect: DialectPlugin): number {
  return dialect.codeAlphabet.length ** codeLength(dialect)
}

function copyRawLine(raw: RawLine): RawLine {
  return raw.confidence === undefined
    ? { text: raw.text }
    : { text: raw.text, confidence: [...raw.confidence] }
}

/** Repairs one line before any page context; `settlePage` sets the status. */
function repairOne(
  raw: RawLine,
  dialect: DialectPlugin,
  options: ResolvedOptions,
  lineIndex: number,
  codeSpace: number,
): LineRepair {
  const split = splitRawLine(raw, dialect, lineIndex)
  const source = copyRawLine(raw)
  if (!split.ok) {
    return {
      source,
      reading: null,
      failure: split.failure,
      status: 'UNRESOLVED',
      candidates: [],
      resolution: 'none',
      reopened: false,
      unresolvedReason: split.failure.kind,
      note: noteOf([], NO_SEARCH, codeSpace),
      stats: NO_SEARCH,
    }
  }
  const searched = applyThreshold(split.reading, options.confidenceThreshold)
  const result = searchLine(
    searched,
    dialect,
    options.maxEdits,
    options.maxCandidates,
  )
  const candidates = result.candidates
    .map(c => toCandidate(c, source))
    .sort(compareCandidates)
  return {
    source,
    reading: split.reading,
    status: 'UNRESOLVED',
    candidates,
    resolution: 'none',
    reopened: false,
    note: noteOf(candidates, result.stats, codeSpace),
    stats: result.stats,
  }
}

const isLive = (c: RepairCandidate): boolean => !c.demoted && c.orderOk

function noteOf(
  candidates: readonly RepairCandidate[],
  stats: SearchStats,
  codeSpace: number,
): ConfidenceNote {
  const live = candidates.filter(isLive)
  const bestLiveEdits =
    live.length === 0 ? null : Math.min(...live.map(c => c.edits))
  return {
    liveCount: live.length,
    bestLiveCount: live.filter(c => c.edits === bestLiveEdits).length,
    bestLiveEdits,
    lintRejected: stats.lintRejected,
    orderRejected: candidates.filter(c => !c.demoted && !c.orderOk).length,
    evaluations: stats.evaluations,
    capped: stats.capped,
    codeSpace,
    expectedChanceMatches: stats.evaluations / codeSpace,
  }
}

/**
 * Bounds from the greedy strictly-increasing scans over the option sets.
 *
 * `below[i]` is the smallest possible last pick among the non-empty sets
 * before `i` (`-Infinity` when there are none, `null` when they admit no
 * strictly increasing choice); `above[i]` is the largest possible first pick
 * among the non-empty sets after `i` (`Infinity` when none, `null` when
 * infeasible). Picking the smallest option above the previous pick
 * left-to-right succeeds exactly when a strictly increasing choice exists,
 * and leaves the smallest possible last value; the right-to-left scan with
 * the largest option below the next pick is its mirror.
 */
function orderBounds(sets: readonly (readonly number[])[]): {
  below: (number | null)[]
  above: (number | null)[]
  firstBlockingIndex: number | null
} {
  const n = sets.length
  const below = new Array<number | null>(n).fill(null)
  const above = new Array<number | null>(n).fill(null)
  let firstBlockingIndex: number | null = null

  let prev: number | null = -Infinity
  for (let i = 0; i < n; i++) {
    below[i] = prev
    const set = sets[i] ?? []
    if (prev === null || set.length === 0) continue
    let pick = Infinity
    for (const v of set) if (v > prev && v < pick) pick = v
    if (pick === Infinity) {
      firstBlockingIndex = i
      prev = null
    } else {
      prev = pick
    }
  }

  let next: number | null = Infinity
  for (let i = n - 1; i >= 0; i--) {
    above[i] = next
    const set = sets[i] ?? []
    if (next === null || set.length === 0) continue
    let pick = -Infinity
    for (const v of set) if (v < next && v > pick) pick = v
    next = pick === -Infinity ? null : pick
  }

  return { below, above, firstBlockingIndex }
}

const fitsBetween = (
  v: number,
  lo: number | null,
  hi: number | null,
): boolean => lo !== null && hi !== null && lo < v && v < hi

/**
 * The Page_Pass over per-line option sets of line numbers (Req 9.2, 9.3).
 *
 * `orderOk[i][j]` is true exactly when some choice of one option from every
 * other non-empty set, together with `sets[i][j]`, strictly increases in page
 * order. When no choice from all the non-empty sets strictly increases, the
 * ordering is `conflict` at the first line where the left-to-right scan
 * cannot continue, and every `orderOk` is true. An empty set (a line with no
 * option, or an excluded line) takes no part.
 */
export function pagePass(sets: readonly (readonly number[])[]): {
  ordering: PageOrdering
  orderOk: boolean[][]
} {
  const { below, above, firstBlockingIndex } = orderBounds(sets)
  if (firstBlockingIndex !== null) {
    return {
      ordering: { kind: 'conflict', firstBlockingIndex },
      orderOk: sets.map(set => set.map(() => true)),
    }
  }
  return {
    ordering: { kind: 'ok' },
    orderOk: sets.map((set, i) =>
      set.map(v => fitsBetween(v, below[i] ?? null, above[i] ?? null)),
    ),
  }
}

const isPinned = (line: LineRepair): boolean =>
  line.resolution === 'chosen' || line.resolution === 'edited'

/** The pinned line's chosen candidate, as an element of `candidates`. */
function pinnedIndex(line: LineRepair): number {
  const { chosen } = line
  if (chosen === undefined) return -1
  const same = line.candidates.indexOf(chosen)
  if (same >= 0) return same
  return line.candidates.findIndex(
    c =>
      c.origin === chosen.origin &&
      c.lineNo === chosen.lineNo &&
      c.text === chosen.text &&
      c.code === chosen.code,
  )
}

/** Status, chosen candidate, Resolution and reason for one line (Req 9.4–9.7). */
function settleLine(
  line: LineRepair,
  candidates: RepairCandidate[],
  pinned: number,
  codeSpace: number,
): LineRepair {
  const base = {
    source: line.source,
    reading: line.reading,
    ...(line.failure === undefined ? {} : { failure: line.failure }),
    candidates,
    reopened: line.reopened,
    note: noteOf(candidates, line.stats, codeSpace),
    stats: line.stats,
  }
  const chosen = candidates[pinned]
  if (isPinned(line) && chosen !== undefined) {
    return { ...base, status: 'VERIFIED', chosen, resolution: line.resolution }
  }

  const live = candidates.filter(isLive)
  const unresolved = (): UnresolvedReason => {
    if (line.failure !== undefined) return line.failure.kind
    if (line.reopened) return 'reopened'
    if (candidates.some(c => !c.demoted)) return 'ordered-out'
    return line.stats.capped ? 'capped' : 'no-match'
  }

  if (line.resolution === 'excluded') {
    // Excluded lines take no part in the page; they hold no choice.
    return live.length > 0
      ? { ...base, status: 'AMBIGUOUS', resolution: 'excluded' }
      : {
          ...base,
          status: 'UNRESOLVED',
          resolution: 'excluded',
          unresolvedReason: unresolved(),
        }
  }
  if (live.length === 0) {
    return {
      ...base,
      status: 'UNRESOLVED',
      resolution: 'none',
      unresolvedReason: unresolved(),
    }
  }
  if (line.reopened) {
    return { ...base, status: 'AMBIGUOUS', resolution: 'none' }
  }
  const best = Math.min(...live.map(c => c.edits))
  const atBest = live.filter(c => c.edits === best)
  const only = atBest[0]
  if (atBest.length === 1 && only !== undefined) {
    return { ...base, status: 'VERIFIED', chosen: only, resolution: 'auto' }
  }
  return { ...base, status: 'AMBIGUOUS', resolution: 'none' }
}

/**
 * Recomputes the Page_Pass, every status and every Confidence_Note of a page
 * (Req 9). Reads each line's candidates and `demoted` flags, its Resolution
 * (`chosen`/`edited` pin `chosen`; `excluded` drops the line from the pass;
 * `auto`/`none` are recomputed) and its `reopened` flag. Returns a fresh page
 * and leaves the argument unmodified.
 *
 * Option sets (Req 9.1): a pinned line offers only its chosen line number,
 * an excluded line offers nothing, and every other line offers its
 * non-demoted candidates. Every candidate's `orderOk` is then whether its
 * line number fits between the other lines' sets.
 */
export function settlePage(page: PageRepair): PageRepair {
  const pins = page.lines.map(line => (isPinned(line) ? pinnedIndex(line) : -1))
  const sets = page.lines.map((line, i) => {
    if (line.resolution === 'excluded') return []
    const pinned = line.candidates[pins[i] ?? -1]
    if (isPinned(line) && pinned !== undefined) return [pinned.lineNo]
    return line.candidates.filter(c => !c.demoted).map(c => c.lineNo)
  })
  const { below, above, firstBlockingIndex } = orderBounds(sets)
  const lines = page.lines.map((line, i) => {
    const candidates = line.candidates.map(c => ({
      ...c,
      orderOk:
        firstBlockingIndex !== null ||
        fitsBetween(c.lineNo, below[i] ?? null, above[i] ?? null),
    }))
    return settleLine(line, candidates, pins[i] ?? -1, line.note.codeSpace)
  })
  const ordering: PageOrdering =
    firstBlockingIndex === null
      ? { kind: 'ok' }
      : { kind: 'conflict', firstBlockingIndex }
  return {
    dialect: page.dialect,
    options: { ...page.options },
    lines,
    ordering,
  }
}

/**
 * Repairs one Raw_Line with no page context (Req 2.1). Its status comes from
 * the search alone: one lowest-edit candidate → `VERIFIED` (`auto`); several
 * → `AMBIGUOUS`; none → `UNRESOLVED` (`no-match`, `capped`, `split` or
 * `charset`).
 *
 * @throws RepairOptionsError for an out-of-range option (Req 3.3–3.5).
 * @throws RepairInputError for a malformed `confidence` (line index 0).
 */
export function repairLine(
  raw: RawLine,
  dialect: DialectPlugin,
  options?: RepairOptions,
): LineRepair {
  const page = repairPage([raw], dialect, options)
  const line = page.lines[0]
  if (line === undefined)
    throw new Error('unreachable: one line in, one line out')
  return line
}

/**
 * Repairs every Raw_Line of a page, runs the Page_Pass and sets every status
 * (Req 2.1, 2.7, 9). Options are validated once, before any line; each
 * line's confidence is validated as it is read, so a `RepairInputError`
 * carries the first bad line's index.
 */
export function repairPage(
  lines: readonly RawLine[],
  dialect: DialectPlugin,
  options?: RepairOptions,
): PageRepair {
  const resolved = resolveOptions(options)
  const codeSpace = codeSpaceOf(dialect)
  const repaired = lines.map((raw, i) =>
    repairOne(raw, dialect, resolved, i, codeSpace),
  )
  return settlePage({
    dialect: dialect.id,
    options: resolved,
    lines: repaired,
    ordering: { kind: 'ok' },
  })
}
