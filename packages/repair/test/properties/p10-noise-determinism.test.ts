// Feature: repair-loop, Property 10: Noise injector determinism.
// For all truths, seeds and profiles, `injectNoise` returns deep-equal
// results on repeated calls, and every injected change replaces a character
// only with a member of its Confusion_Sets entry.
//
// **Validates: Requirements 12.2, 12.4**
// - 12.2: substitutions come only from the Confusion_Sets, at most
//   `maxSubstitutions` per line, and the formatting noise (extra spaces at
//   token boundaries, lowercase letters) leaves the Typesetter row
//   recoverable.
// - 12.4: the same truth, seed, profile and dialect give deep-equal results.
//
// Each run draws a page of 1-6 truthful lines, a seed, an optional profile
// (any rates, a substitution limit of 0-5, confidence on or off, and
// non-overlapping confidence ranges) and the shipped dialect or none. The
// page is injected twice, the second time from structurally equal copies of
// the inputs. The structural checks then undo the noise: put each change's
// `from` back, uppercase, and match the row against the Typesetter row of
// the truth with 0-3 extra spaces allowed at each token boundary. All text
// is generated; none is a magazine listing.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { DialectPlugin } from '@revenant/core'
import { computeC64Proofreader2 } from '@revenant/dialects'
import {
  DEFAULT_NOISE_PROFILE,
  injectNoise,
  type InjectedLine,
  type NoiseProfile,
} from '../../src/noise.ts'
import { truthfulLine, type TruthLine } from '../arbitraries.ts'

const NUM_RUNS = 150

/** Width of the Typesetter Program_Column and the gap before the code. */
const PROGRAM_COLUMN = 79
const CODE_GAP = 6
/** Most extra spaces the injector may add at one token boundary. */
const MAX_EXTRA_SPACES = 3

const page = fc.array(truthfulLine(), { minLength: 1, maxLength: 6 })

const seed = fc.oneof(
  fc.integer({ min: -(2 ** 31), max: 2 ** 31 - 1 }),
  fc.integer({ min: 0, max: 2 ** 32 - 1 }),
)

/** A rate from 0 to 1 in steps of 0.05, so 0 and 1 are drawn often. */
const rate = fc.integer({ min: 0, max: 20 }).map(n => n / 20)

/** Sorted pair of hundredths from `min` to `max`. */
function range(min: number, max: number): fc.Arbitrary<readonly [number, number]> {
  return fc
    .tuple(fc.integer({ min, max }), fc.integer({ min, max }))
    .map(([a, b]): readonly [number, number] =>
      a <= b ? [a / 100, b / 100] : [b / 100, a / 100],
    )
}

/** A valid full profile: changed range strictly below the kept range. */
const fullProfile: fc.Arbitrary<NoiseProfile> = fc
  .integer({ min: 0, max: 99 })
  .chain(split =>
    fc.record({
      maxSubstitutions: fc.integer({ min: 0, max: 5 }),
      extraSpaceRate: rate,
      lowercaseRate: rate,
      withConfidence: fc.boolean(),
      keptConfidence: range(split + 1, 100),
      changedConfidence: range(0, split),
    }),
  )

/** No profile (defaults), or a full one. */
const profile = fc.option(fullProfile, { nil: undefined })

const dialect = fc.option(fc.constant(computeC64Proofreader2), {
  nil: undefined,
})

function escape(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** The Typesetter row of a truth line (Req 12.1). */
function typesetterRow(truth: TruthLine): string {
  const typed = truth.text === '' ? `${truth.lineNo}` : `${truth.lineNo} ${truth.text}`
  return `${typed.padEnd(PROGRAM_COLUMN, ' ')}${' '.repeat(CODE_GAP)}${truth.code}`
}

/**
 * Undoes the noise on one line: restores each change's `from`, uppercases,
 * and removes up to {@link MAX_EXTRA_SPACES} extra spaces at each token
 * boundary. Returns `null` when the row does not have the expected shape.
 */
function denoise(line: InjectedLine): string | null {
  const chars = line.raw.text.split('')
  for (const change of line.changes) chars[change.rawIndex] = change.from
  const restored = chars.join('').toUpperCase()

  const { lineNo, text, code } = line.truth
  const typedLength = text === '' ? `${lineNo}`.length : `${lineNo} ${text}`.length
  const pad = Math.max(0, PROGRAM_COLUMN - typedLength) + CODE_GAP
  const gap = (min: number): string => ` {${min},${min + MAX_EXTRA_SPACES}}`
  const pattern =
    text === ''
      ? `^${lineNo}${gap(pad)}${escape(code)}$`
      : `^${lineNo}${gap(1)}${escape(text)}${gap(pad)}${escape(code)}$`
  if (!new RegExp(pattern).test(restored)) return null
  return text === ''
    ? `${lineNo}${' '.repeat(pad)}${code}`
    : `${lineNo} ${text}${' '.repeat(pad)}${code}`
}

function within(value: number | undefined, [low, high]: readonly [number, number]): boolean {
  return value !== undefined && value >= low && value <= high
}

describe('Property 10: noise injector determinism', () => {
  it('gives deep-equal results for equal truth, seed, profile and dialect', () => {
    fc.assert(
      fc.property(page, seed, profile, dialect, (truth, s, p, d) => {
        const first = injectNoise(truth, s, p, d)
        const again = injectNoise(
          structuredClone(truth),
          s,
          p === undefined ? undefined : structuredClone(p),
          d,
        )
        expect(again).toEqual(first)
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('substitutes only confusion-set members and keeps the Typesetter row recoverable', () => {
    fc.assert(
      fc.property(page, seed, profile, dialect, (truth, s, p, d) => {
        const resolved: NoiseProfile = { ...DEFAULT_NOISE_PROFILE, ...p }
        const lines = injectNoise(truth, s, p, d)
        expect(lines).toHaveLength(truth.length)

        lines.forEach((line, i) => {
          expect(line.label).toBe('synthetic')
          expect(line.truth).toEqual(truth[i])
          expect(line.changes.length).toBeLessThanOrEqual(resolved.maxSubstitutions)
          if (d === undefined) expect(line.changes).toEqual([])

          const indices = line.changes.map(c => c.rawIndex)
          expect(indices).toEqual([...indices].sort((a, b) => a - b))
          expect(new Set(indices).size).toBe(indices.length)
          for (const change of line.changes) {
            const members = (d as DialectPlugin).confusionSets[change.from] ?? []
            expect(members).toContain(change.to)
            expect(change.to).not.toBe(change.from)
            expect(line.raw.text[change.rawIndex]).toBe(change.to)
          }

          expect(denoise(line)).toBe(typesetterRow(line.truth))

          if (resolved.withConfidence) {
            const confidence = line.raw.confidence ?? []
            expect(confidence).toHaveLength(line.raw.text.length)
            const changed = new Set(indices)
            confidence.forEach((value, j) => {
              const expected = changed.has(j)
                ? resolved.changedConfidence
                : resolved.keptConfidence
              expect(within(value, expected)).toBe(true)
            })
          } else {
            expect(line.raw.confidence).toBeUndefined()
          }
        })
      }),
      { numRuns: NUM_RUNS },
    )
  })
})
