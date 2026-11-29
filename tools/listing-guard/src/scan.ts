/**
 * Pure detection for the listing guard (Requirement 10).
 *
 * Decides whether a file's text looks like a printed type-in listing (lines
 * with a line number and a trailing checksum code) or a machine-code byte
 * dump, so that copyrighted magazine content is not committed by accident.
 * This module has no imports and performs no I/O; it uses only erasable
 * TypeScript syntax so Node's type stripping can run it directly.
 *
 * @packageDocumentation
 */
/** A file with at least this many Listing_Line lines is flagged. A real
 *  type-in listing has dozens of checksummed lines; docs may quote a few. */
export const LISTING_THRESHOLD = 10
/** A file with at least this many Byte_Dump_Line lines is flagged. A few
 *  hundred machine-code bytes at 8 per line is 40+ lines; the most in a
 *  tracked file today is 5 (packages/core/test/prg.test.ts). */
export const DUMP_THRESHOLD = 16
/** Minimum byte literals in one comma run or hex-dump line. */
export const MIN_BYTES_PER_LINE = 8
/** First path segments that are always exempt: our own corpus, private files. */
export const EXEMPT_ROOTS: readonly string[] = ['corpus', 'local']
/** Extra exempt paths. Empty: guard tests build fixtures in memory. */
export const EXCLUSIONS: readonly {
  readonly path: string
  readonly reason: string
}[] = []
/** The shape a finding reports: a type-in listing or a byte dump. */
export type FindingKind = 'listing' | 'byte-dump'
/** One shape found in a file at or above its threshold. */
export interface Finding {
  /** Which shape was found. */
  readonly kind: FindingKind
  /** How many lines of that shape the file contains. */
  readonly count: number
  /** The threshold the count reached ({@link LISTING_THRESHOLD} or {@link DUMP_THRESHOLD}). */
  readonly threshold: number
  /** 1-based line numbers of every matching line, ascending. */
  readonly lines: readonly number[]
}
/** Line number, a space, program text, a space, then a 2–3 character checksum code. */
const LISTING_LINE = /^[ \t]*\d{1,5} .+ [A-Z0-9]{2,3}$/
/**
 * One integer literal: `0x` hexadecimal, `$` hexadecimal or decimal, not
 * preceded by a letter, digit, `_` or `$` and not followed by a letter, digit
 * or `_` (so identifiers such as `x1` and hex words such as `$A9Z` do not count).
 */
const LITERAL = String.raw`(?<![A-Za-z0-9_$])(?:0x[0-9A-Fa-f]+|\$[0-9A-Fa-f]+|\d+)(?![A-Za-z0-9_])`
/** A maximal run of integer literals joined by commas with optional whitespace. */
const COMMA_RUN = new RegExp(String.raw`${LITERAL}(?:\s*,\s*${LITERAL})*`, 'g')
/** The comma (with surrounding whitespace) between literals inside a run. */
const RUN_SEPARATOR = /\s*,\s*/
/**
 * A hex dump: optional address (4 hex digits, optional `>` or `.` and `C:`
 * prefix, optional `:` suffix), then at least 8 two-digit hex tokens, then
 * whitespace or the end of the line (an ASCII column may follow).
 */
const HEX_DUMP_LINE =
  /^\s*(?:(?:[>.]?(?:C:)?)[0-9A-Fa-f]{4}:?\s+)?(?:[0-9A-Fa-f]{2}\s+){7,}[0-9A-Fa-f]{2}(?:\s|$)/
/** Largest value a byte literal may have. */
const MAX_BYTE = 255
/**
 * Removes trailing space, tab and CR characters. A loop rather than a
 * `/[ \t\r]+$/` replace, which is quadratic on long inner runs of spaces.
 */
function trimTrailingBlanks(line: string): string {
  let end = line.length
  while (end > 0) {
    const c = line.charCodeAt(end - 1)
    if (c !== 0x20 && c !== 0x09 && c !== 0x0d) break
    end--
  }
  return line.slice(0, end)
}
/** Numeric value of one literal matched by {@link LITERAL}. */
function literalValue(literal: string): number {
  if (literal.startsWith('0x')) return Number.parseInt(literal.slice(2), 16)
  if (literal.startsWith('$')) return Number.parseInt(literal.slice(1), 16)
  return Number.parseInt(literal, 10)
}
/** True when a comma run holds {@link MIN_BYTES_PER_LINE} consecutive literals that are all 0–255. */
function runHasBytes(run: string): boolean {
  let consecutive = 0
  for (const literal of run.split(RUN_SEPARATOR)) {
    consecutive = literalValue(literal) <= MAX_BYTE ? consecutive + 1 : 0
    if (consecutive >= MIN_BYTES_PER_LINE) return true
  }
  return false
}
/**
 * Whether `line` is a Listing_Line: after removing trailing space, tab and CR
 * characters, it matches `^[ \t]*\d{1,5} .+ [A-Z0-9]{2,3}$` (a line number,
 * program text and a 2–3 character checksum code).
 *
 * @example isListingLine('10 PRINT "HI" AB') // true
 * @example isListingLine('10 apples') // false
 */
export function isListingLine(line: string): boolean {
  return LISTING_LINE.test(trimTrailingBlanks(line))
}
/**
 * Whether `line` is a Byte_Dump_Line, in either of two forms:
 *
 * - comma form: a run of integer literals (decimal, `0x` hex or `$` hex)
 *   joined by commas contains at least {@link MIN_BYTES_PER_LINE} consecutive
 *   literals whose values are all 0–255. A literal above 255 breaks the run,
 *   so a list such as `1000, 2000, …` never qualifies (Req 10.5).
 * - hex-dump form: optional address, then at least
 *   {@link MIN_BYTES_PER_LINE} whitespace-separated two-digit hex tokens.
 *
 * @example isByteDumpLine('DATA 169,0,141,32,208,169,1,141') // true
 * @example isByteDumpLine('0801  a9 00 8d 20 d0 a9 01 8d') // true
 * @example isByteDumpLine('1000, 2000, 3000, 4000, 5000, 6000, 7000, 8000') // false
 */
export function isByteDumpLine(line: string): boolean {
  if (HEX_DUMP_LINE.test(line)) return true
  for (const match of line.matchAll(COMMA_RUN)) {
    if (runHasBytes(match[0])) return true
  }
  return false
}
/** Converts `\` separators to `/` and removes any leading `./`. */
function normalisePath(path: string): string {
  let p = path.replaceAll('\\', '/')
  while (p.startsWith('./')) p = p.slice(2)
  return p
}
/**
 * Whether a repository-relative path is an Exempt_Path: its first segment is
 * one of {@link EXEMPT_ROOTS}, or it equals a path in {@link EXCLUSIONS}.
 * Normalises `\` to `/` and a leading `./` first, so `local\x` and
 * `./corpus/a.bas` are exempt while `corpusx/a` and `src/corpus/a` are not.
 */
export function isExemptPath(repoRelativePath: string): boolean {
  const path = normalisePath(repoRelativePath)
  const firstSegment = path.split('/', 1)[0] ?? ''
  if (EXEMPT_ROOTS.includes(firstSegment)) return true
  return EXCLUSIONS.some((exclusion) => normalisePath(exclusion.path) === path)
}
/**
 * Scans one file's text. Splits on `\n` (dropping a trailing `\r` from each
 * line), counts Listing_Line and Byte_Dump_Line lines, and returns 0–2
 * findings ordered `listing` then `byte-dump`: one for each shape whose count
 * reaches its threshold. Returns `[]` for an exempt path. Never throws, and
 * equal arguments give deeply equal results.
 *
 * @param repoRelativePath - The file's path relative to the repository root.
 * @param text - The file's full text.
 */
export function scanText(repoRelativePath: string, text: string): Finding[] {
  if (isExemptPath(repoRelativePath)) return []
  const listingLines: number[] = []
  const dumpLines: number[] = []
  const lines = text.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i] ?? ''
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw
    if (isListingLine(line)) listingLines.push(i + 1)
    if (isByteDumpLine(line)) dumpLines.push(i + 1)
  }
  const findings: Finding[] = []
  if (listingLines.length >= LISTING_THRESHOLD) {
    findings.push({
      kind: 'listing',
      count: listingLines.length,
      threshold: LISTING_THRESHOLD,
      lines: listingLines,
    })
  }
  if (dumpLines.length >= DUMP_THRESHOLD) {
    findings.push({
      kind: 'byte-dump',
      count: dumpLines.length,
      threshold: DUMP_THRESHOLD,
      lines: dumpLines,
    })
  }
  return findings
}
