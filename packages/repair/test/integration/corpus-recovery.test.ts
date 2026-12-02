// Synthetic corpus recovery (repair-loop Req 12.5, 12.6).
//
// SYNTHETIC — not a G1 result. The pages here are made by `injectNoise` from
// `corpus/truth.json`, the project's own program, not from photos of a
// printed page, so the counts this test prints say nothing about real OCR
// recovery (G1).
//
// For 20 fixed seeds and two configurations, the test injects noise with the
// default profile, repairs the page with `repairPage` and sorts every line
// into one of the five recovery counts of Req 12.5:
//
// - `VERIFIED` with the truth (the chosen candidate equals the truth line);
// - `VERIFIED` with another text;
// - `AMBIGUOUS` with the truth among the candidates;
// - `AMBIGUOUS` without it;
// - `UNRESOLVED`.
//
// Configurations:
//
// - `confidence off`: no confidence array, default repair options.
// - `confidence on`: synthetic confidence (kept characters 0.85–1, substituted
//   characters 0.2–0.7) and `confidenceThreshold` 0.8, so the confidence also
//   narrows the search (Req 5.4). Without a threshold, confidence only breaks
//   ranking ties and cannot change a status.
//
// Asserted (Req 12.6): the five counts add up to the number of lines, and
// every search candidate meets the Survivor conditions with `edits` at most
// `maxEdits`. No recovery rate is asserted.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { lintOk } from '@revenant/core'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import {
  DEFAULT_MAX_EDITS,
  DEFAULT_NOISE_PROFILE,
  injectNoise,
  repairPage,
  type LineRepair,
  type NoiseProfile,
  type NoiseTruth,
  type RepairCandidate,
  type RepairOptions,
} from '../../src/index.ts'

/** The 20 fixed seeds. */
const SEEDS = Array.from({ length: 20 }, (_, i) => i + 1)

const MAX_LINE_NO = 63999

/** Sits between the changed (≤ 0.7) and kept (≥ 0.85) confidence ranges. */
const CONFIDENCE_THRESHOLD = 0.8

interface Configuration {
  readonly name: string
  readonly profile: NoiseProfile
  readonly options: RepairOptions
}

const CONFIGURATIONS: readonly Configuration[] = [
  {
    name: 'confidence off',
    profile: { ...DEFAULT_NOISE_PROFILE, withConfidence: false },
    options: {},
  },
  {
    name: 'confidence on',
    profile: { ...DEFAULT_NOISE_PROFILE, withConfidence: true },
    options: { confidenceThreshold: CONFIDENCE_THRESHOLD },
  },
]

const truth = (
  JSON.parse(
    readFileSync(
      new URL('../../../../corpus/truth.json', import.meta.url),
      'utf8',
    ),
  ) as { lines: NoiseTruth[] }
).lines.map(({ lineNo, text, code }): NoiseTruth => ({ lineNo, text, code }))

interface Counts {
  verifiedTruth: number
  verifiedOther: number
  ambiguousWithTruth: number
  ambiguousWithout: number
  unresolved: number
}

const zero = (): Counts => ({
  verifiedTruth: 0,
  verifiedOther: 0,
  ambiguousWithTruth: 0,
  ambiguousWithout: 0,
  unresolved: 0,
})

const sum = (c: Counts): number =>
  c.verifiedTruth +
  c.verifiedOther +
  c.ambiguousWithTruth +
  c.ambiguousWithout +
  c.unresolved

function add(into: Counts, from: Counts): void {
  into.verifiedTruth += from.verifiedTruth
  into.verifiedOther += from.verifiedOther
  into.ambiguousWithTruth += from.ambiguousWithTruth
  into.ambiguousWithout += from.ambiguousWithout
  into.unresolved += from.unresolved
}

const isTruth = (c: RepairCandidate, t: NoiseTruth): boolean =>
  c.lineNo === t.lineNo && c.text === t.text && c.code === t.code

/** Adds one line to the count for its status (Req 12.5). */
function countLine(counts: Counts, line: LineRepair, t: NoiseTruth): void {
  switch (line.status) {
    case 'VERIFIED':
      if (line.chosen !== undefined && isTruth(line.chosen, t))
        counts.verifiedTruth++
      else counts.verifiedOther++
      return
    case 'AMBIGUOUS':
      if (line.candidates.some(c => isTruth(c, t))) counts.ambiguousWithTruth++
      else counts.ambiguousWithout++
      return
    case 'UNRESOLVED':
      counts.unresolved++
      return
  }
}

/** The Survivor conditions plus `edits` ≤ `maxEdits` (Req 12.6). */
function checkSurvivor(c: RepairCandidate, maxEdits: number): void {
  expect(c.origin).toBe('search')
  expect(Number.isInteger(c.lineNo)).toBe(true)
  expect(c.lineNo).toBeGreaterThanOrEqual(0)
  expect(c.lineNo).toBeLessThanOrEqual(MAX_LINE_NO)
  expect(/^[0-9]/.test(c.text)).toBe(false)
  expect(dialect.checksum(c.lineNo, c.text)).toBe(c.code)
  expect(lintOk(c.text)).toBe(true)
  expect(c.lintOk).toBe(true)
  expect(c.edits).toBeLessThanOrEqual(maxEdits)
  expect(c.edits).toBe(c.changes.length)
}

const HEADER = [
  'VERIFIED truth',
  'VERIFIED other',
  'AMBIGUOUS truth',
  'AMBIGUOUS no truth',
  'UNRESOLVED',
  'lines',
]

function row(label: string, c: Counts): string {
  const cells = [
    c.verifiedTruth,
    c.verifiedOther,
    c.ambiguousWithTruth,
    c.ambiguousWithout,
    c.unresolved,
    sum(c),
  ]
  return [
    label.padEnd(16),
    ...cells.map((n, i) => String(n).padStart(HEADER[i]?.length ?? 0)),
  ].join('  ')
}

describe('SYNTHETIC — not a G1 result: corpus recovery over injected noise (Req 12.5, 12.6)', () => {
  it('sorts every line into one of the five counts; every candidate is a Survivor', () => {
    expect(truth.length).toBe(32)
    const report: string[] = [
      'SYNTHETIC — not a G1 result. injectNoise over corpus/truth.json; counts are not a real-photo recovery rate.',
      `seeds: ${SEEDS.join(', ')}`,
      `profile: ${JSON.stringify(DEFAULT_NOISE_PROFILE)} (withConfidence per configuration)`,
      `dialect: ${dialect.id}; confidence on uses confidenceThreshold ${CONFIDENCE_THRESHOLD}`,
      '',
    ]
    const total = zero()
    let candidatesChecked = 0

    for (const config of CONFIGURATIONS) {
      const perConfig = zero()
      report.push(
        `${config.name}:`,
        ['  seed'.padEnd(16), ...HEADER].join('  '),
      )
      for (const seed of SEEDS) {
        const injected = injectNoise(truth, seed, config.profile, dialect)
        const page = repairPage(
          injected.map(line => line.raw),
          dialect,
          config.options,
        )
        expect(page.lines.length).toBe(truth.length)
        const maxEdits = config.options.maxEdits ?? DEFAULT_MAX_EDITS
        expect(page.options.maxEdits).toBe(maxEdits)

        const perSeed = zero()
        page.lines.forEach((line, i) => {
          const t = injected[i]?.truth
          expect(t).toBeDefined()
          if (t === undefined) return
          for (const c of line.candidates) checkSurvivor(c, maxEdits)
          candidatesChecked += line.candidates.length
          countLine(perSeed, line, t)
        })
        expect(sum(perSeed)).toBe(truth.length)
        report.push(row(`  ${seed}`, perSeed))
        add(perConfig, perSeed)
      }
      expect(sum(perConfig)).toBe(truth.length * SEEDS.length)
      report.push(row('  all seeds', perConfig), '')
      add(total, perConfig)
    }

    expect(sum(total)).toBe(truth.length * SEEDS.length * CONFIGURATIONS.length)
    report.push(row('total', total))
    console.log(report.join('\n'))
    // Guard against a run in which no line produced a candidate.
    expect(candidatesChecked).toBeGreaterThan(0)
  }, 300_000)
})
