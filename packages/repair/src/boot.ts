/**
 * Boot-failure parse and reopen (repair-loop Req 11, assumption R7).
 *
 * When the recovered program stops with a BASIC runtime error such as
 * `?SYNTAX  ERROR IN 120`, {@link parseBootFailure} reads the error from the
 * emulator's screen text and {@link reopenFromBootFailure} reopens the line
 * it names: the chosen candidate is demoted, the choice cleared and the page
 * recomputed with `settlePage`, so a wrong repair that passed the checksum
 * can be corrected.
 *
 * A bad `DATA` item is reported at the `DATA` line's number, so a targeted
 * `DATA` line also reopens its neighbouring `DATA` lines (the misrepaired
 * values may sit in the line next to it). `?OUT OF DATA` is reported at the
 * `READ` line, so it also reopens every edited `DATA` line (a dropped or
 * added value changes how many items `READ` consumes).
 *
 * Pure: no I/O, clock or random source. The screen is a string, so the tests
 * need no emulator. Inputs are never modified.
 */
import type { DialectPlugin } from '@revenant/core'
import { settlePage, type LineRepair, type PageRepair } from './repair.ts'

/** A BASIC error with a line number, read from emulator screen text. */
export interface BootFailure {
  /** The error name with internal spaces collapsed, e.g. `OUT OF DATA`. */
  readonly message: string
  readonly lineNo: number
}

/** BASIC V2 `DATA` token byte. */
const DATA_TOKEN = 0x83

/**
 * The C64 prints `?<NAME>  ERROR IN <lineNo>` (two spaces before `ERROR`);
 * any run of spaces is accepted. A direct-mode error has no `IN <lineNo>`
 * and does not match.
 */
const ERROR_PATTERN = /\?([A-Z][A-Z' ]*?)\s+ERROR\s+IN\s+(\d{1,5})/g

/**
 * Returns the last `?<NAME> ERROR IN <lineNo>` on the screen (the most recent
 * error), with the name's internal runs of spaces collapsed to one, or
 * `null` when the screen holds no error with a line number (Req 11.1, 11.2).
 */
export function parseBootFailure(screen: string): BootFailure | null {
  let last: BootFailure | null = null
  for (const match of screen.toUpperCase().matchAll(ERROR_PATTERN)) {
    const [, name, digits] = match
    if (name === undefined || digits === undefined) continue
    last = { message: name.trim().replace(/ +/g, ' '), lineNo: Number(digits) }
  }
  return last
}

/** A DATA_Line: its chosen text tokenizes to bytes containing `DATA`. */
function isDataLine(line: LineRepair, dialect: DialectPlugin): boolean {
  if (line.chosen === undefined) return false
  try {
    return dialect.tokenize(line.chosen.text).includes(DATA_TOKEN)
  } catch {
    // Text the dialect cannot tokenize holds no DATA statement it could run.
    return false
  }
}

const isExcluded = (line: LineRepair): boolean => line.resolution === 'excluded'

/** The nearest non-excluded line index from `start` in `step` direction. */
function nearestIncluded(
  lines: readonly LineRepair[],
  start: number,
  step: 1 | -1,
): number {
  for (let i = start + step; i >= 0 && i < lines.length; i += step) {
    const line = lines[i]
    if (line !== undefined && !isExcluded(line)) return i
  }
  return -1
}

/** The sorted indices of the lines a boot failure reopens (Req 11.3–11.5). */
function targetsOf(
  page: PageRepair,
  failure: BootFailure,
  dialect: DialectPlugin,
): number[] {
  const { lines } = page
  const targets = new Set<number>()
  lines.forEach((line, i) => {
    if (!isExcluded(line) && line.chosen?.lineNo === failure.lineNo) {
      targets.add(i)
    }
  })
  if (targets.size === 0) return []

  for (const i of [...targets]) {
    const line = lines[i]
    if (line === undefined || !isDataLine(line, dialect)) continue
    for (const j of [
      nearestIncluded(lines, i, -1),
      nearestIncluded(lines, i, 1),
    ]) {
      const neighbour = lines[j]
      if (neighbour !== undefined && isDataLine(neighbour, dialect)) {
        targets.add(j)
      }
    }
  }

  if (failure.message === 'OUT OF DATA') {
    lines.forEach((line, i) => {
      if (
        !isExcluded(line) &&
        (line.chosen?.edits ?? 0) > 0 &&
        isDataLine(line, dialect)
      ) {
        targets.add(i)
      }
    })
  }
  return [...targets].sort((a, b) => a - b)
}

/** A copy of a targeted line: chosen demoted, choice cleared, reopened (Req 11.6). */
function reopenLine(line: LineRepair): LineRepair {
  const { chosen } = line
  const same = chosen === undefined ? -1 : line.candidates.indexOf(chosen)
  const demotedIndex =
    same >= 0 || chosen === undefined
      ? same
      : line.candidates.findIndex(
          c =>
            c.origin === chosen.origin &&
            c.lineNo === chosen.lineNo &&
            c.text === chosen.text &&
            c.code === chosen.code,
        )
  const candidates = line.candidates.map((c, k) =>
    k === demotedIndex ? { ...c, demoted: true } : { ...c },
  )
  // settlePage sets status, chosen and unresolvedReason afresh.
  return {
    source: line.source,
    reading: line.reading,
    ...(line.failure === undefined ? {} : { failure: line.failure }),
    status: line.status,
    candidates,
    resolution: 'none',
    reopened: true,
    note: line.note,
    stats: line.stats,
  }
}

/**
 * Reopens the line a boot failure names (Req 11.3–11.8).
 *
 * Targets the non-excluded line whose chosen candidate's line number equals
 * `failure.lineNo`; when it is a DATA_Line, also the nearest non-excluded
 * line before and after it that are DATA_Lines; and for `OUT OF DATA`, every
 * non-excluded DATA_Line whose chosen candidate has `edits` above 0. Each
 * target's chosen candidate is demoted, its choice cleared, its Resolution
 * set to `none` and its `reopened` flag set; then the Page_Pass and every
 * status are recomputed. Returns the new page and the sorted target indices;
 * when nothing matches, a deep-equal copy of the page and an empty list.
 */
export function reopenFromBootFailure(
  page: PageRepair,
  failure: BootFailure,
  dialect: DialectPlugin,
): { page: PageRepair; reopened: readonly number[] } {
  const reopened = targetsOf(page, failure, dialect)
  if (reopened.length === 0) {
    return { page: structuredClone(page), reopened }
  }
  const targets = new Set(reopened)
  const next = settlePage({
    ...page,
    lines: page.lines.map((line, i) =>
      targets.has(i) ? reopenLine(line) : line,
    ),
  })
  return { page: next, reopened }
}
