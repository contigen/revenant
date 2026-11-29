/**
 * Crunch timing smoke check, moved here from `tokenize.test.ts`.
 *
 * A wall-clock threshold is only meaningful when nothing else competes for
 * the CPU. In the `unit` project this check ran alongside the parallel
 * property-test workers and failed under that load, so it lives in the
 * `perf` project, which starts after `unit` and runs its files one at a time.
 */
import { describe, expect, it } from 'vitest'
import { crunch } from '../../src/tokenize'

describe('crunch performance smoke check', () => {
  it('crunches 10,000 80-character lines in well under a second', () => {
    const line =
      '10 FORI=1TO10:PRINT"HELLO WORLD";I:NEXTI:DATA1,2,3:REM DONE?:GOTO10    AB'.padEnd(
        80,
        'X',
      )
    expect(line).toHaveLength(80)
    const start = performance.now()
    for (let k = 0; k < 10_000; k++) {
      crunch(line)
    }
    expect(performance.now() - start).toBeLessThan(500)
  })
})
