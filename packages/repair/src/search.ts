/**
 * Level-by-level candidate search over one Reading (repair-loop Req 6, 8).
 *
 * `searchLine` enumerates Assignments by Edit_Count: level 0 (the Reading as
 * read), then every single substitution, then every pair, and so on up to
 * `maxEdits`. Forced positions change in every Assignment, so a level below
 * the number of forced positions is empty. Each Assignment gives a candidate
 * line number, text and code. One whose line number has a leading zero or is
 * above 63999, or whose text starts with a digit, is rejected without an
 * Evaluation. Every other Assignment costs one Evaluation: its checksum is
 * computed and compared with its code, and a match whose text passes
 * `lintOk` is a Survivor.
 *
 * The search completes the Best_Level, then the level above it when that is
 * at most `maxEdits`, then stops (assumption R6). When the next Evaluation
 * would exceed `maxCandidates`, the search stops at once, marks the result
 * capped and keeps only Survivors at or below the Complete_Level (Req 6.5).
 *
 * Positions are visited by raw index and alternatives in their sorted order,
 * so the result never depends on the order of the Confusion_Sets (Req 5.5,
 * 6.8). The confidence threshold (Req 5.4) is not applied here: the caller
 * passes a Reading whose certain positions already have no alternatives.
 *
 * Pure: no I/O, clock or random source (Req 1.4).
 */
import { lintOk, type DialectPlugin, type LinearChecksum } from '@revenant/core'
import type { Position, PositionKind, Reading } from './split.ts'

/** One substituted position of a candidate. */
export interface Change {
  /** Index of the character in the Raw_Line `text`. */
  readonly rawIndex: number
  /** Normalised character read. */
  readonly from: string
  /** Character chosen. */
  readonly to: string
  readonly kind: PositionKind
}

/** A Survivor: its checksum equals its code and its text passes lint. */
export interface SearchCandidate {
  readonly lineNo: number
  readonly text: string
  readonly code: string
  /** Edit_Count: the number of changed positions. */
  readonly edits: number
  /** The changed positions, by raw index. */
  readonly changes: readonly Change[]
}

export interface SearchStats {
  /** Checksum computations performed; never above `maxCandidates`. */
  readonly evaluations: number
  /**
   * Highest Edit_Count `L` such that every Assignment with an Edit_Count of
   * `L` or less was evaluated (-1 only when `maxCandidates` is below 1).
   */
  readonly completeLevel: number
  /** Lowest completed level holding a Survivor, or `null`. */
  readonly bestLevel: number | null
  /** The search stopped because it used the whole budget. */
  readonly capped: boolean
  /**
   * Checksum matches whose text failed `lintOk`, at Edit_Counts up to
   * `completeLevel` (the same levels as the candidates).
   */
  readonly lintRejected: number
}

export interface SearchResult {
  /** Survivors with `edits` at most `completeLevel`, in search order. */
  readonly candidates: readonly SearchCandidate[]
  readonly stats: SearchStats
}

/** Highest line number C64 BASIC V2 accepts. */
const MAX_LINE_NO = 63999

/** An Uncertain_Position, with its index inside its own field. */
interface Slot {
  readonly position: Position
  readonly fieldIndex: number
}

/** What one level found. */
interface LevelTally {
  readonly survivors: SearchCandidate[]
  lintRejected: number
}

const isDigit = (ch: string | undefined): boolean =>
  ch !== undefined && ch >= '0' && ch <= '9'

/**
 * Searches a Reading for the fewest confusion-map substitutions whose
 * checksum matches the code and whose text passes lint (Req 6.1–6.6).
 *
 * With `dialect.linearChecksum`, an Assignment that changes only
 * non-structural text characters is evaluated from the base total and
 * weights by `Σ (new − old) × weight` (Req 8.4); the base is analysed once
 * per candidate line number, because a line number change alters the seed
 * and the scanned digits. An Assignment that places or removes a
 * Structural_Character is evaluated by a full `analyse` of its text
 * (Req 8.5). Without a Linear_Checksum every Evaluation calls
 * `dialect.checksum` (Req 8.6); both paths give deep-equal results.
 *
 * @param maxEdits - Highest Edit_Count to search.
 * @param maxCandidates - Search_Budget: the most Evaluations allowed.
 */
export function searchLine(
  reading: Reading,
  dialect: DialectPlugin,
  maxEdits: number,
  maxCandidates: number,
): SearchResult {
  const linear: LinearChecksum | undefined = dialect.linearChecksum

  // Mutable candidate fields, starting as read.
  const lineChars = reading.lineNoPositions.map(p => p.read)
  const textChars = reading.textPositions.map(p => p.read)
  const codeChars = reading.codePositions.map(p => p.read)

  // Uncertain_Positions by raw index (the fields are already in raw order).
  const slots: Slot[] = []
  const collect = (positions: readonly Position[]): void => {
    positions.forEach((position, fieldIndex) => {
      if (position.forced || position.alternatives.length > 0) {
        slots.push({ position, fieldIndex })
      }
    })
  }
  collect(reading.lineNoPositions)
  collect(reading.textPositions)
  collect(reading.codePositions)
  slots.sort((a, b) => a.position.rawIndex - b.position.rawIndex)

  const forcedCount = slots.filter(s => s.position.forced).length
  // freeAfter[i]: non-forced slots at index i or later.
  const freeAfter = new Array<number>(slots.length + 1).fill(0)
  for (let i = slots.length - 1; i >= 0; i--) {
    freeAfter[i] = (freeAfter[i + 1] ?? 0) + (slots[i]?.position.forced ? 0 : 1)
  }
  // The line number and the first text character are fixed once the first
  // `prefixEnd` slots are decided; the reject checks run there.
  const prefixEnd = slots.filter(
    s => s.position.kind === 'lineNo' || (s.position.kind === 'text' && s.fieldIndex === 0),
  ).length

  // Linear base: the text as read with each forced position holding its
  // first alternative, so the base is always valid checksum input. Deltas
  // are taken against this base, analysed once per line number.
  const baseText = reading.textPositions.map(p =>
    p.forced ? (p.alternatives[0] ?? p.read) : p.read,
  )
  const baseCodes = baseText.map(ch => ch.charCodeAt(0))
  const baseJoined = baseText.join('')
  const bases = new Map<number, { total: number; weights: readonly number[] }>()
  const baseFor = (lineNo: number, lc: LinearChecksum) => {
    let base = bases.get(lineNo)
    if (base === undefined) {
      base = lc.analyse(lineNo, baseJoined)
      bases.set(lineNo, base)
    }
    return base
  }

  const textOffset = reading.textPositions[0]?.rawIndex ?? 0
  const changes: Change[] = []
  let structuralChanges = 0
  let evaluations = 0
  let lineNo = 0

  /** Evaluates the current Assignment; false when the budget is spent. */
  function evaluate(level: LevelTally): boolean {
    if (evaluations >= maxCandidates) return false
    evaluations++
    let code: string
    if (linear === undefined) {
      code = dialect.checksum(lineNo, textChars.join(''))
    } else if (structuralChanges > 0) {
      code = linear.codeOf(linear.analyse(lineNo, textChars.join('')).total)
    } else {
      const base = baseFor(lineNo, linear)
      let total = base.total
      for (const change of changes) {
        if (change.kind !== 'text') continue
        const i = change.rawIndex - textOffset
        total += (change.to.charCodeAt(0) - (baseCodes[i] ?? 0)) * (base.weights[i] ?? 0)
      }
      const m = linear.modulus
      code = linear.codeOf(((total % m) + m) % m)
    }
    if (code !== codeChars.join('')) return true
    const text = textChars.join('')
    if (!lintOk(text)) {
      level.lintRejected++
      return true
    }
    level.survivors.push({
      lineNo,
      text,
      code,
      edits: changes.length,
      changes: changes.slice(),
    })
    return true
  }

  /** True when the decided line number and first text character are valid. */
  function prefixValid(): boolean {
    if (lineChars.length > 1 && lineChars[0] === '0') return false
    let n = 0
    for (const ch of lineChars) n = n * 10 + (ch.charCodeAt(0) - 48)
    if (n > MAX_LINE_NO) return false
    if (isDigit(textChars[0])) return false
    lineNo = n
    return true
  }

  function setChar(slot: Slot, ch: string): void {
    const { kind } = slot.position
    const field = kind === 'lineNo' ? lineChars : kind === 'text' ? textChars : codeChars
    field[slot.fieldIndex] = ch
  }

  function isStructuralChange(slot: Slot, to: string): boolean {
    if (linear === undefined || slot.position.kind !== 'text') return false
    const from = baseText[slot.fieldIndex] ?? ''
    return to !== from && (linear.structural.includes(to) || linear.structural.includes(from))
  }

  /**
   * Visits every Assignment of the remaining slots that spends exactly
   * `remaining` free edits. Returns false when the budget runs out.
   */
  function visit(i: number, remaining: number, level: LevelTally): boolean {
    if (remaining > (freeAfter[i] ?? 0)) return true
    if (i === prefixEnd && !prefixValid()) return true
    const slot = slots[i]
    if (slot === undefined) return evaluate(level)
    const { position } = slot
    if (position.forced || remaining > 0) {
      const spend = position.forced ? 0 : 1
      for (const to of position.alternatives) {
        setChar(slot, to)
        const structural = isStructuralChange(slot, to)
        if (structural) structuralChanges++
        changes.push({ rawIndex: position.rawIndex, from: position.read, to, kind: position.kind })
        const ok = visit(i + 1, remaining - spend, level)
        changes.pop()
        if (structural) structuralChanges--
        if (!ok) return false
      }
      setChar(slot, position.read)
    }
    if (position.forced) return true
    return visit(i + 1, remaining, level)
  }

  const candidates: SearchCandidate[] = []
  let completeLevel = -1
  let bestLevel: number | null = null
  let capped = false
  let lintRejected = 0

  for (let k = 0; k <= maxEdits; k++) {
    if (bestLevel !== null && k > bestLevel + 1) break
    const level: LevelTally = { survivors: [], lintRejected: 0 }
    const free = k - forcedCount
    if (free >= 0 && free <= slots.length - forcedCount) {
      if (!visit(0, free, level)) {
        capped = true
        break
      }
    }
    completeLevel = k
    lintRejected += level.lintRejected
    candidates.push(...level.survivors)
    if (bestLevel === null && level.survivors.length > 0) bestLevel = k
  }

  return {
    candidates,
    stats: { evaluations, completeLevel, bestLevel, capped, lintRejected },
  }
}
