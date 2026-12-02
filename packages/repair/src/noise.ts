/**
 * Synthetic noise injector (repair-loop Req 12.1–12.4).
 *
 * `injectNoise` turns truth lines (for example the `lines` of
 * `corpus/truth.json`) into the Raw_Lines an OCR engine might return for the
 * printed Typesetter page, so the repair loop can be exercised end to end
 * before real photos exist. Every result is labelled `synthetic`: counts
 * measured on it are not a G1 (real-photo) result.
 *
 * Each line goes through four steps, all driven by one seeded generator:
 *
 * 1. Format the Typesetter row: the typed line (`<lineNo> <text>`, or
 *    `<lineNo>` when the text is empty) padded with spaces to 79 characters,
 *    then 6 spaces, then the code (Req 12.1).
 * 2. Substitute: draw a count from 0 to `maxSubstitutions`, pick that many
 *    distinct non-space positions whose character has a Confusion_Sets entry,
 *    and replace each with a member of that entry (Req 12.2). The confusion
 *    sets are read only from the dialect (Req 15.3), so without a dialect no
 *    substitution is made.
 * 3. Lowercase: each unsubstituted letter `A`–`Z` becomes lowercase with
 *    probability `lowercaseRate`.
 * 4. Extra spaces: at each boundary between tokens (after the
 *    Line_Number_Token when the text is not empty, and before the
 *    Code_Token), with probability `extraSpaceRate`, insert 1 to 3 more
 *    spaces. These are the token boundaries of Req 4.8, so the spacing inside
 *    the Text_Field (and inside quotes) never changes and the line still
 *    splits to the truth.
 *
 * With `withConfidence`, every UTF-16 code unit of the result gets a
 * confidence: substituted characters from `changedConfidence`, all others
 * (lowercased letters and spaces included) from `keptConfidence`. The ranges
 * must not overlap, so a substituted character always scores lower than an
 * unchanged one (Req 12.3).
 *
 * The generator is mulberry32, a 32-bit integer PRNG defined below and
 * seeded with `seed >>> 0`, so the output is a deterministic function of
 * `(truth, seed, profile, dialect)` (Req 12.4). Pure: no I/O, clock or
 * platform random source (Req 1.4).
 */
import type { DialectPlugin } from '@revenant/core'
import type { Change } from './search.ts'
import type { PositionKind, RawLine } from './split.ts'

/** Settings for {@link injectNoise}. Rates are probabilities from 0 to 1. */
export interface NoiseProfile {
  /** Most confusion-set substitutions per line (a non-negative integer). */
  readonly maxSubstitutions: number
  /** Chance that a token boundary gets 1 to 3 extra spaces. */
  readonly extraSpaceRate: number
  /** Chance that an unsubstituted letter is lowercased. */
  readonly lowercaseRate: number
  /** Attach a synthetic `confidence` array to each Raw_Line. */
  readonly withConfidence: boolean
  /** Range `[low, high]` for unchanged characters. */
  readonly keptConfidence: readonly [number, number]
  /** Range `[low, high]` for substituted characters; `high` below kept `low`. */
  readonly changedConfidence: readonly [number, number]
}

/** The profile used for any field {@link injectNoise} is not given. */
export const DEFAULT_NOISE_PROFILE: NoiseProfile = Object.freeze({
  maxSubstitutions: 3,
  extraSpaceRate: 0.1,
  lowercaseRate: 0.02,
  withConfidence: false,
  keptConfidence: Object.freeze([0.85, 1] as const),
  changedConfidence: Object.freeze([0.2, 0.7] as const),
})

/** A truth line: line number, program text and printed code. */
export interface NoiseTruth {
  readonly lineNo: number
  readonly text: string
  readonly code: string
}

/** One synthetic Raw_Line with the truth it was made from. */
export interface InjectedLine {
  readonly raw: RawLine
  readonly truth: NoiseTruth
  /**
   * The substitutions made, by ascending raw index: `rawIndex` is the index
   * in `raw.text`, `from` the truth character and `to` the character written.
   * Lowercasing and extra spaces are formatting noise and are not listed.
   */
  readonly changes: readonly Change[]
  readonly label: 'synthetic'
}

/** Width of the Typesetter Program_Column (its Typed_Limit). */
const PROGRAM_COLUMN = 79
/** Spaces between the Program_Column and the code on a Typesetter row. */
const CODE_GAP = 6
/** Most extra spaces inserted at one token boundary. */
const MAX_EXTRA_SPACES = 3

/**
 * mulberry32: a small 32-bit PRNG. Returns a function yielding floats in
 * [0, 1) from the 32-bit state.
 */
function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** An integer from 0 to `n - 1` (`n` at least 1). */
function below(rng: () => number, n: number): number {
  return Math.floor(rng() * n)
}

/** A value in `[low, high)`, or `low` when the range is a single point. */
function within(rng: () => number, [low, high]: readonly [number, number]): number {
  return low + rng() * (high - low)
}

function isRate(value: number): boolean {
  return Number.isFinite(value) && value >= 0 && value <= 1
}

function isRange(range: readonly [number, number]): boolean {
  const [low, high] = range
  return isRate(low) && isRate(high) && low <= high
}

/** Merges `profile` over the defaults and checks it; throws a `RangeError`. */
function resolveProfile(profile: Partial<NoiseProfile> | undefined): NoiseProfile {
  const p: NoiseProfile = { ...DEFAULT_NOISE_PROFILE, ...profile }
  if (!Number.isInteger(p.maxSubstitutions) || p.maxSubstitutions < 0) {
    throw new RangeError('maxSubstitutions must be a non-negative integer')
  }
  if (!isRate(p.extraSpaceRate) || !isRate(p.lowercaseRate)) {
    throw new RangeError('extraSpaceRate and lowercaseRate must be from 0 to 1')
  }
  if (!isRange(p.keptConfidence) || !isRange(p.changedConfidence)) {
    throw new RangeError('confidence ranges must be [low, high] within 0 to 1')
  }
  if (p.changedConfidence[1] >= p.keptConfidence[0]) {
    throw new RangeError('changedConfidence must lie below keptConfidence')
  }
  return p
}

/** Single-code-unit members of the confusion-set entry for `ch`. */
function membersOf(dialect: DialectPlugin | undefined, ch: string): readonly string[] {
  if (dialect === undefined || !Object.hasOwn(dialect.confusionSets, ch)) return []
  return (dialect.confusionSets[ch] ?? []).filter(m => m.length === 1 && m !== ch)
}

/** One character of a row being built, with its field and noise flags. */
interface Cell {
  ch: string
  readonly kind: PositionKind | 'gap'
  /** The truth character when this cell was substituted. */
  from?: string
}

/** The Typesetter row as cells, plus the indices of its token boundaries. */
function rowCells(truth: NoiseTruth): { cells: Cell[]; boundaries: number[] } {
  const lineNo = String(truth.lineNo)
  const cells: Cell[] = []
  const push = (s: string, kind: Cell['kind']): void => {
    for (const ch of s) cells.push({ ch, kind })
  }
  push(lineNo, 'lineNo')
  const boundaries: number[] = []
  if (truth.text !== '') {
    boundaries.push(cells.length)
    push(' ', 'gap')
    push(truth.text, 'text')
  }
  const padding = Math.max(0, PROGRAM_COLUMN - cells.length) + CODE_GAP
  boundaries.push(cells.length)
  push(' '.repeat(padding), 'gap')
  push(truth.code, 'code')
  return { cells, boundaries }
}

/** Makes one synthetic line; advances `rng` in a fixed order. */
function injectLine(
  truth: NoiseTruth,
  rng: () => number,
  profile: NoiseProfile,
  dialect: DialectPlugin | undefined,
): InjectedLine {
  const { cells, boundaries } = rowCells(truth)

  // 2. Substitutions at distinct eligible positions (partial Fisher–Yates).
  const eligible = cells.flatMap((cell, i) =>
    cell.ch !== ' ' && membersOf(dialect, cell.ch).length > 0 ? [i] : [],
  )
  const count = Math.min(below(rng, profile.maxSubstitutions + 1), eligible.length)
  for (let k = 0; k < count; k++) {
    const j = k + below(rng, eligible.length - k)
    const picked = eligible[j] ?? 0
    eligible[j] = eligible[k] ?? 0
    eligible[k] = picked
    const cell = cells[picked]
    if (cell === undefined) continue
    const members = membersOf(dialect, cell.ch)
    cell.from = cell.ch
    cell.ch = members[below(rng, members.length)] ?? cell.ch
  }

  // 3. Lowercase unsubstituted letters.
  for (const cell of cells) {
    if (cell.from === undefined && cell.ch >= 'A' && cell.ch <= 'Z') {
      if (rng() < profile.lowercaseRate) cell.ch = cell.ch.toLowerCase()
    }
  }

  // 4. Extra spaces at token boundaries, last boundary first so the earlier
  // indices stay valid.
  const extras = boundaries.map(() =>
    rng() < profile.extraSpaceRate ? 1 + below(rng, MAX_EXTRA_SPACES) : 0,
  )
  for (let b = boundaries.length - 1; b >= 0; b--) {
    const at = boundaries[b] ?? 0
    const spaces = Array.from({ length: extras[b] ?? 0 }, (): Cell => ({
      ch: ' ',
      kind: 'gap',
    }))
    cells.splice(at, 0, ...spaces)
  }

  const text = cells.map(cell => cell.ch).join('')
  const changes: Change[] = []
  cells.forEach((cell, rawIndex) => {
    if (cell.from !== undefined && cell.kind !== 'gap') {
      changes.push({ rawIndex, from: cell.from, to: cell.ch, kind: cell.kind })
    }
  })
  const raw: RawLine = profile.withConfidence
    ? {
        text,
        confidence: cells.map(cell =>
          within(
            rng,
            cell.from === undefined ? profile.keptConfidence : profile.changedConfidence,
          ),
        ),
      }
    : { text }
  return {
    raw,
    truth: { lineNo: truth.lineNo, text: truth.text, code: truth.code },
    changes,
    label: 'synthetic',
  }
}

/**
 * Makes one synthetic Raw_Line per truth line, in order, from `seed`.
 *
 * `profile` fields override {@link DEFAULT_NOISE_PROFILE}; an invalid
 * profile throws a `RangeError`. Substitutions use `dialect.confusionSets`;
 * without a dialect only formatting noise is applied. The same truth, seed,
 * profile and dialect always give deep-equal results (Req 12.4).
 */
export function injectNoise(
  truth: readonly NoiseTruth[],
  seed: number,
  profile?: Partial<NoiseProfile>,
  dialect?: DialectPlugin,
): readonly InjectedLine[] {
  const resolved = resolveProfile(profile)
  const rng = mulberry32(seed)
  return truth.map(line => injectLine(line, rng, resolved, dialect))
}
