/**
 * Split and normalise one OCR line (repair-loop Req 3.1, 3.2, 4, 5).
 *
 * `splitRawLine` reads a {@link RawLine} into a {@link Reading}: the
 * line-number, text and code positions, each carrying its raw index, its
 * normalised character, the characters it may hold and the alternatives the
 * dialect's confusion map offers for it. The search (`search.ts`) works only
 * from these positions, so every alternative comes from the dialect's
 * `confusionSets` and from no other source (Req 5.1).
 *
 * Pure: no I/O, clock or random source (Req 1.4).
 */
import {
  MVP_CHARSET_MAX,
  MVP_CHARSET_MIN,
  type DialectPlugin,
} from '@revenant/core'

/** One OCR line: the line number, the program text and the printed code. */
export interface RawLine {
  readonly text: string
  /** One confidence in 0..1 per UTF-16 code unit of `text`, when known. */
  readonly confidence?: readonly number[]
}

/** Which field of the line a position belongs to. */
export type PositionKind = 'lineNo' | 'text' | 'code'

/** One source position carried through the search. */
export interface Position {
  readonly kind: PositionKind
  /** Index of the character in the Raw_Line `text`. */
  readonly rawIndex: number
  /** Normalised character: whitespace folded to a space, `a`–`z` uppercased. */
  readonly read: string
  /** The Raw_Line confidence at `rawIndex`, or `null` when none was given. */
  readonly confidence: number | null
  /** Characters a candidate may hold here (Allowed_Set). */
  readonly allowed: ReadonlySet<string>
  /** Confusion-map members in `allowed` other than `read`, sorted by code unit. */
  readonly alternatives: readonly string[]
  /** `read` is not in `allowed`, so every candidate changes this position. */
  readonly forced: boolean
}

/** A split Raw_Line. */
export interface Reading {
  readonly lineNoPositions: readonly Position[]
  /** One position per character of the Text_Field, spaces included. */
  readonly textPositions: readonly Position[]
  readonly codePositions: readonly Position[]
  /** The exact normalised Text_Field, spaces preserved (Req 4.2). */
  readonly textSpacing: string
}

/** Why a Raw_Line could not be read (Req 4.5, 4.6). */
export type SplitFailure =
  | { kind: 'split'; reason: 'too-few-tokens' | 'code-length' | 'dead-token' }
  | { kind: 'charset'; rawIndex: number; codePoint: number }

export type SplitResult =
  | { ok: true; reading: Reading }
  | { ok: false; failure: SplitFailure }

/** A malformed `confidence` array on a Raw_Line (Req 3.1, 3.2). */
export class RepairInputError extends Error {
  readonly kind: 'confidence-length' | 'confidence-range'
  /** Index of the offending Raw_Line in the page (0 for a single line). */
  readonly lineIndex: number
  /** Index of the offending confidence value, for `confidence-range`. */
  readonly charIndex?: number

  constructor(
    kind: 'confidence-length' | 'confidence-range',
    lineIndex: number,
    charIndex?: number,
  ) {
    super(
      kind === 'confidence-length'
        ? `Line ${lineIndex}: confidence length differs from text length`
        : `Line ${lineIndex}: confidence at index ${charIndex} is not a finite number from 0 to 1`,
    )
    this.name = 'RepairInputError'
    this.kind = kind
    this.lineIndex = lineIndex
    if (charIndex !== undefined) this.charIndex = charIndex
  }
}

const DIGITS: ReadonlySet<string> = new Set('0123456789')

const MVP_SET: ReadonlySet<string> = new Set(
  Array.from({ length: MVP_CHARSET_MAX - MVP_CHARSET_MIN + 1 }, (_, i) =>
    String.fromCharCode(MVP_CHARSET_MIN + i),
  ),
)

/** Code length a dialect uses, derived from an empty-line checksum (R2). */
export function codeLength(dialect: DialectPlugin): number {
  return dialect.checksum(0, '').length
}

/** Throws a {@link RepairInputError} for a malformed confidence array. */
function checkConfidence(raw: RawLine, lineIndex: number): void {
  const { confidence } = raw
  if (confidence === undefined) return
  if (confidence.length !== raw.text.length) {
    throw new RepairInputError('confidence-length', lineIndex)
  }
  confidence.forEach((value, charIndex) => {
    if (!Number.isFinite(value) || value < 0 || value > 1) {
      throw new RepairInputError('confidence-range', lineIndex, charIndex)
    }
  })
}

const WHITESPACE = /\s/

/** Normalised character for one raw UTF-16 code unit (assumption R4). */
function normalise(ch: string): string {
  if (WHITESPACE.test(ch)) return ' '
  return ch >= 'a' && ch <= 'z' ? ch.toUpperCase() : ch
}

/** Single-code-unit members of the confusion-set entry for `key`. */
function confusionsOf(
  sets: Record<string, string[]>,
  key: string,
): readonly string[] {
  if (!Object.hasOwn(sets, key)) return []
  return (sets[key] ?? []).filter(member => member.length === 1)
}

function makePosition(
  kind: PositionKind,
  rawIndex: number,
  rawChar: string,
  read: string,
  raw: RawLine,
  allowed: ReadonlySet<string>,
  sets: Record<string, string[]>,
): Position {
  const pool = new Set([
    ...confusionsOf(sets, rawChar),
    ...confusionsOf(sets, read),
  ])
  const alternatives = [...pool]
    .filter(c => c !== read && allowed.has(c))
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return {
    kind,
    rawIndex,
    read,
    confidence: raw.confidence?.[rawIndex] ?? null,
    allowed,
    alternatives,
    forced: !allowed.has(read),
  }
}

/** A position that can hold no allowed character at all. */
function isDead(p: Position): boolean {
  return p.forced && p.alternatives.length === 0
}

/**
 * Splits a Raw_Line into its line-number, text and code positions.
 *
 * The confidence array is validated first and a malformed one throws a
 * {@link RepairInputError} carrying `lineIndex` (Req 3.1, 3.2). The text is
 * then normalised (each whitespace character becomes one space, `a`–`z`
 * become uppercase, indices kept), trimmed, and split into the first run of
 * non-space characters (line number), the last run (code) and the exact span
 * between them (text). An unreadable line is returned as a
 * {@link SplitFailure}, not thrown (Req 4.5, 4.6).
 */
export function splitRawLine(
  raw: RawLine,
  dialect: DialectPlugin,
  lineIndex = 0,
): SplitResult {
  checkConfidence(raw, lineIndex)
  const source = raw.text
  const norm = Array.from({ length: source.length }, (_, i) =>
    normalise(source.charAt(i)),
  )

  // Runs of non-space characters, as [start, end) index pairs.
  const runs: [number, number][] = []
  for (let i = 0; i < norm.length; i++) {
    if (norm[i] === ' ') continue
    const start = i
    while (i < norm.length && norm[i] !== ' ') i++
    runs.push([start, i])
  }
  const first = runs[0]
  const last = runs[runs.length - 1]
  if (runs.length < 2 || first === undefined || last === undefined) {
    return { ok: false, failure: { kind: 'split', reason: 'too-few-tokens' } }
  }
  if (last[1] - last[0] !== codeLength(dialect)) {
    return { ok: false, failure: { kind: 'split', reason: 'code-length' } }
  }

  const sets = dialect.confusionSets
  const codeSet: ReadonlySet<string> = new Set(dialect.codeAlphabet)
  const positions = (
    kind: PositionKind,
    start: number,
    end: number,
    allowed: ReadonlySet<string>,
  ): Position[] => {
    const out: Position[] = []
    for (let i = start; i < end; i++) {
      out.push(
        makePosition(kind, i, source.charAt(i), norm[i] ?? '', raw, allowed, sets),
      )
    }
    return out
  }

  const lineNoPositions = positions('lineNo', first[0], first[1], DIGITS)
  const codePositions = positions('code', last[0], last[1], codeSet)
  if (lineNoPositions.some(isDead) || codePositions.some(isDead)) {
    return { ok: false, failure: { kind: 'split', reason: 'dead-token' } }
  }

  const second = runs[1]
  const beforeLast = runs[runs.length - 2]
  const textStart = runs.length > 2 && second !== undefined ? second[0] : 0
  const textEnd = runs.length > 2 && beforeLast !== undefined ? beforeLast[1] : 0
  const textPositions = positions('text', textStart, textEnd, MVP_SET)
  const dead = textPositions.find(isDead)
  if (dead !== undefined) {
    return {
      ok: false,
      failure: {
        kind: 'charset',
        rawIndex: dead.rawIndex,
        codePoint: source.codePointAt(dead.rawIndex) ?? 0,
      },
    }
  }

  return {
    ok: true,
    reading: {
      lineNoPositions,
      textPositions,
      codePositions,
      textSpacing: norm.slice(textStart, textEnd).join(''),
    },
  }
}

/**
 * Formats a line as `<lineNo> <text> <code>`, or `<lineNo> <code>` when
 * `text` is empty (Req 4.7).
 */
export function formatRawLine(line: {
  lineNo: number
  text: string
  code: string
}): string {
  return line.text === ''
    ? `${line.lineNo} ${line.code}`
    : `${line.lineNo} ${line.text} ${line.code}`
}
