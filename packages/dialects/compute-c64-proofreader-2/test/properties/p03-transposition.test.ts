// Feature: checksum-engine, Property 3: for generated lines, swapping two adjacent different characters, neither of them a quotation mark and neither a space outside quotation marks, changes checksum(lineNo, text) except in a measured fraction of swaps, and that collision rate is at or below a threshold calibrated from observed data
// **Validates: Requirements 9.4**
//
// What is swapped. For a generated line `(lineNo, text)` every index `i` with
// `text[i] !== text[i + 1]` is a candidate swap of `text[i]` and `text[i + 1]`.
// Only the statement text is swapped; the line-number digits are not. Each
// candidate falls into exactly one category:
//
// - `eligible`: neither character is `"`, neither is a space outside
//   quotation marks, and the swap does not move a space to the end of the
//   text. Both characters are then counted at consecutive positions p and
//   p + 1, so the 16-bit total changes by exactly (a - b) mod 65536, where a
//   is the first character's value and b the second's (docs/algorithm.md,
//   "Consequences worth knowing"). That is never 0, so a collision can only
//   come from the XOR fold. Only these swaps enter the asserted rate.
// - `quote`: one character is `"`. Moving a quotation mark changes which
//   characters are inside quotes, a different kind of edit. Counted, not
//   asserted.
// - `outside-space`: one character is a space outside quotation marks. Such
//   a space is skipped and does not advance the position, so the swap is only
//   a spacing change and never changes the code (Property 2 covers spacing).
//   Counted, not asserted.
// - `trailing-space`: a space inside an unclosed quotation moves to the end
//   of the text. The C64 screen editor drops trailing spaces, so the swapped
//   line loses a character: a deletion, not a transposition. Counted, not
//   asserted.
//
// Generated text never ends in a space (the screen editor would drop it), so
// the typed line is exactly `<lineNo> <text>`.
//
// The test computes the collision rate (eligible swaps whose two codes are
// equal, divided by eligible swaps) over all of its own runs, logs every
// collision with console.info (lineNo, text, swapped index, both codes), and
// asserts the rate is at or below MAX_COLLISION_RATE.
//
// Why collisions are rare. An eligible swap changes the total by d = a - b,
// with 1 <= |d| <= 63. The fold `low XOR high` keeps its value only when the
// addition carries into (or borrows from) the high byte in a specific way.
// Checking every total 0-65535 for every d in -63..63 (the node one-liner in
// the decisions entry) gives exactly 2 colliding totals for each odd d and 0
// for each even d. With evenly spread totals, an eligible swap therefore
// collides with chance at most 2 / 65536 (about 0.003%), far below the
// 1 / 256 (about 0.39%) of a random change between 256 codes.
//
// Calibration of MAX_COLLISION_RATE (docs/decisions.md, "2026-11-30:
// transposition collision threshold"), with this file's own generator, run
// from packages/dialects with
//   P03_RUNS=<lines> P03_SEED=<seed> pnpm exec vitest run \
//     compute-c64-proofreader-2/test/properties/p03 --silent=false
// - Large sample, P03_RUNS=100000, P03_SEED=20261130: 2150052 eligible
//   swaps, 33 collisions, rate 0.0015% (33 / 2150052 = 0.00153%).
// - Default-size runs, P03_RUNS=1000, P03_SEED=1 to 100: 19771-22152
//   eligible swaps per run; 75 runs had 0 collisions, 22 had 1 and 3 had 2;
//   the highest rate was 0.0099% (seed 88, 2 / 20118); pooled 28 / 2070551
//   = 0.00135%.
// - Threshold: 0.05%, which is 5 times the highest 1000-line rate (0.0099%)
//   rounded up. The normal run uses a random seed and about 20000 swaps, so
//   one collision is about 0.005%; 0.05% leaves room for about 10 collisions
//   in a run where 2 was the most seen, so random seeds do not make the test
//   flaky. It is still about 1/8 of the 1 / 256 chance level, so a checksum
//   that lost its position weighting (every swap a collision) or degraded to
//   chance-level behaviour fails.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { checksum } from '../../checksum'

/**
 * Optional positive-integer override from the environment, used only for the
 * calibration command in the header; unset in normal runs.
 */
function envInt(name: string): number | undefined {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return undefined
  const value = Number(raw)
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(
      `${name} must be a non-negative integer, got ${JSON.stringify(raw)}`,
    )
  }
  return value
}

/** Generated lines per run of the property (each contributes all its swaps). */
const NUM_RUNS = envInt('P03_RUNS') ?? 1000

/** fast-check seed; random unless set for calibration. */
const SEED = envInt('P03_SEED')

/**
 * Asserted upper bound on the eligible-swap collision rate: 0.05%, calibrated
 * from observed data (see header). Not a claimed rate; the measured rate is
 * computed and logged on every run.
 */
const MAX_COLLISION_RATE = 0.0005

type SwapCategory = 'eligible' | 'quote' | 'outside-space' | 'trailing-space'

interface Collision {
  readonly lineNo: number
  readonly text: string
  readonly index: number
  readonly swapped: string
  /** Code of the original line. */
  readonly code: string
  /** Code of the swapped line (equal to `code`, which is what a collision is). */
  readonly swappedCode: string
}

const QUOTE = '"'
const SPACE = ' '

/** One MVP_Charset character, `$20`-`$5F`. */
const mvpChar = fc
  .integer({ min: 0x20, max: 0x5f })
  .map(cp => String.fromCharCode(cp))

/**
 * Characters for generated text: uniform MVP_Charset, plus extra letters,
 * digits, spaces and quotation marks so that quoted strings and spacing are
 * common, as in BASIC listings.
 */
const textChar = fc.oneof(
  { weight: 4, arbitrary: mvpChar },
  { weight: 3, arbitrary: fc.constantFrom(...'ABCDEFGHIJKLMNOPQRSTUVWXYZ') },
  { weight: 1, arbitrary: fc.constantFrom(...'0123456789') },
  { weight: 2, arbitrary: fc.constant(SPACE) },
  { weight: 1, arbitrary: fc.constant(QUOTE) },
)

/** Line numbers across 0-63999, with extra weight on byte and digit edges. */
const lineNoArb = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: 0, max: 63999 }) },
  {
    weight: 1,
    arbitrary: fc.constantFrom(0, 1, 9, 10, 255, 256, 9999, 10000, 63999),
  },
)

/** A line whose text has at least 2 characters and no trailing space. */
const lineArb = fc.record({
  lineNo: lineNoArb,
  text: fc
    // `size: 'max'` spreads lengths over the whole 2-72 range; fast-check's
    // default size keeps arrays to about 10 elements.
    .array(textChar, { minLength: 2, maxLength: 72, size: 'max' })
    .map(chars => chars.join('').trimEnd())
    .filter(text => text.length >= 2),
})

/**
 * Category of the swap of `text[index]` and `text[index + 1]` (see header).
 * The two characters must differ.
 */
function classifySwap(
  text: string,
  index: number,
  inQuotes: boolean,
): SwapCategory {
  const a = text.charAt(index)
  const b = text.charAt(index + 1)
  if (a === QUOTE || b === QUOTE) return 'quote'
  if (!inQuotes && (a === SPACE || b === SPACE)) return 'outside-space'
  if (index + 2 === text.length && a === SPACE) return 'trailing-space'
  return 'eligible'
}

/** `text` with the characters at `index` and `index + 1` exchanged. */
function swapAt(text: string, index: number): string {
  return (
    text.slice(0, index) +
    text.charAt(index + 1) +
    text.charAt(index) +
    text.slice(index + 2)
  )
}

describe('Property 3: transposition sensitivity', () => {
  it(
    'adjacent swaps change the code except at a calibrated collision rate',
    () => {
      const counts: Record<SwapCategory, number> = {
        eligible: 0,
        quote: 0,
        'outside-space': 0,
        'trailing-space': 0,
      }
      const collisions: Collision[] = []
      let lines = 0

      fc.assert(
        fc.property(lineArb, ({ lineNo, text }) => {
          lines++
          const code = checksum(lineNo, text)
          let inQuotes = false
          for (let i = 0; i + 1 < text.length; i++) {
            // In-quotes state before text[i]; it applies to both characters of
            // an eligible pair because neither of them is a quotation mark.
            if (i > 0 && text.charAt(i - 1) === QUOTE) inQuotes = !inQuotes
            if (text.charAt(i) === text.charAt(i + 1)) continue
            const category = classifySwap(text, i, inQuotes)
            counts[category]++
            if (category !== 'eligible') continue
            const swapped = swapAt(text, i)
            // A real transposition: same length, different text, still no
            // trailing space. (Plain check: `expect` per swap is slow.)
            if (
              swapped.length !== text.length ||
              swapped === text ||
              swapped.endsWith(SPACE)
            ) {
              throw new Error(
                `not a transposition: ${JSON.stringify(text)} at ${String(i)}`,
              )
            }
            const swappedCode = checksum(lineNo, swapped)
            if (swappedCode === code) {
              collisions.push({
                lineNo,
                text,
                index: i,
                swapped,
                code,
                swappedCode,
              })
            }
          }
        }),
        SEED === undefined
          ? { numRuns: NUM_RUNS }
          : { numRuns: NUM_RUNS, seed: SEED },
      )

      const rate = collisions.length / counts.eligible
      console.info(
        `Property 3: ${String(lines)} lines, ${String(counts.eligible)} eligible swaps, ` +
          `${String(collisions.length)} collisions, rate ${(rate * 100).toFixed(4)}% ` +
          `(threshold ${(MAX_COLLISION_RATE * 100).toFixed(4)}%); not asserted: ` +
          `${String(counts.quote)} quote, ${String(counts['outside-space'])} outside-space, ` +
          `${String(counts['trailing-space'])} trailing-space swaps`,
      )
      for (const c of collisions) {
        console.info(
          `Property 3 collision: lineNo ${String(c.lineNo)}, text ${JSON.stringify(c.text)}, ` +
            `swapped index ${String(c.index)}, swapped ${JSON.stringify(c.swapped)}, ` +
            `codes ${c.code} (original) and ${c.swappedCode} (swapped)`,
        )
      }

      expect(lines).toBe(NUM_RUNS)
      expect(counts.eligible).toBeGreaterThan(0)
      expect(rate).toBeLessThanOrEqual(MAX_COLLISION_RATE)
      // Calibration runs (P03_RUNS) can be far larger than the default.
    },
    Math.max(10_000, NUM_RUNS * 5),
  )
})
