/**
 * Page performance test (tasks.md 10.2; Req 13.1, 13.2).
 *
 * Repairs the whole 32-line corpus page, made noisy by `injectNoise` with the
 * default profile and a fixed seed, with `repairPage` at default options and
 * asserts it returns within 3,000 ms. One untimed warm-up run on a different
 * seed first lets the JIT compile the search, so the timed run measures the
 * steady state. The measured time is logged for the Decisions_Log (Req 13.3).
 *
 * Run: `pnpm --filter @revenant/repair exec vitest run --project perf --silent=false`
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import { DEFAULT_NOISE_PROFILE, injectNoise, repairPage } from '../../src/index.ts'
import type { NoiseTruth } from '../../src/index.ts'

/** Seed of the timed run. */
const SEED = 1986
/** Seed of the untimed warm-up run; differs from {@link SEED}. */
const WARM_UP_SEED = 2026
const LIMIT_MS = 3000

const truthUrl = new URL('../../../../corpus/truth.json', import.meta.url)
const truth = (JSON.parse(readFileSync(truthUrl, 'utf8')) as { lines: NoiseTruth[] }).lines

function noisyPage(seed: number) {
  return injectNoise(truth, seed, DEFAULT_NOISE_PROFILE, dialect).map(line => line.raw)
}

describe('repairPage performance (Req 13.1)', () => {
  it(`repairs the noisy 32-line corpus page within ${LIMIT_MS} ms`, () => {
    expect(truth).toHaveLength(32)
    repairPage(noisyPage(WARM_UP_SEED), dialect)

    const lines = noisyPage(SEED)
    const start = performance.now()
    const page = repairPage(lines, dialect)
    const elapsed = performance.now() - start

    console.info(
      `[perf] repairPage: ${lines.length} lines, seed ${SEED}, default options: ${elapsed.toFixed(1)} ms`,
    )
    expect(page.lines).toHaveLength(32)
    expect(elapsed).toBeLessThan(LIMIT_MS)
  })
})
