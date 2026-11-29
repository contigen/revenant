import { describe, expect, it } from 'vitest'
import { lint } from '../../src/lint'
import { MVP_CHARSET_MAX, MVP_CHARSET_MIN } from '../../src/tokenize'

/**
 * Req 8.12: lint 10,000 distinct lines of 80 MVP_Charset characters each
 * within 1,000 ms, single-threaded.
 *
 * All inputs are generated before the clock starts, from a seeded PRNG, so
 * every run times the same lines. A short warm-up pass over a separate set
 * of lines runs first so the timed loop measures steady-state `lint`, not
 * JIT compilation of a cold function. The warm-up lines are disjoint from
 * the timed lines, so no result can be served from a warmed cache.
 */

const LINE_COUNT = 10_000
const LINE_LENGTH = 80
const WARM_UP_COUNT = 1_000
const BUDGET_MS = 1_000

/** mulberry32: a small, fast, seeded 32-bit PRNG returning floats in [0, 1). */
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

/** Source-like fragments: keyword spellings, quotes, colons, digits, operators, spaces. */
const FRAGMENTS: readonly string[] = [
  'PRINT', '?', 'GOTO', 'GOSUB', 'RETURN', 'IF', 'THEN', 'FOR', 'TO', 'STEP',
  'NEXT', 'LET', 'REM', 'DATA', 'READ', 'POKE', 'PEEK(', 'CHR$(', 'LEFT$(',
  'MID$(', 'ASC(', 'LEN(', 'INT(', 'RND(', 'AND', 'OR', 'NOT', 'INPUT', 'GET',
  'END', 'DIM', 'ON', 'SYS', '"HELLO"', '"', '"A:B"', ':', ': ', 'A$=', 'B=',
  'X%=', 'SC=', 'I', 'J', 'N$', '1234', '0', '53280', '.5', 'E3', '+', '-',
  '*', '/', '^', '=', '<', '>', '<>', '(', ')', ',', ';', ' ', ' ', '  ',
  '#', '@', '[', ']', '\\', '_', '!', '&', "'",
]

function mvpChar(rand: () => number): string {
  const span = MVP_CHARSET_MAX - MVP_CHARSET_MIN + 1
  return String.fromCharCode(MVP_CHARSET_MIN + Math.floor(rand() * span))
}

/** Uniformly random MVP_Charset characters. */
function uniformLine(rand: () => number): string {
  let line = ''
  while (line.length < LINE_LENGTH) line += mvpChar(rand)
  return line
}

/** Concatenated source-like fragments, with an occasional random character, cut to 80. */
function realisticLine(rand: () => number): string {
  let line = ''
  while (line.length < LINE_LENGTH) {
    line +=
      rand() < 0.1
        ? mvpChar(rand)
        : (FRAGMENTS[Math.floor(rand() * FRAGMENTS.length)] as string)
  }
  return line.slice(0, LINE_LENGTH)
}

/**
 * `count` distinct 80-character lines, about three quarters source-like and
 * one quarter uniform, deterministic for a given seed. Lines in `exclude`
 * are skipped.
 */
function generateLines(
  seed: number,
  count: number,
  exclude: ReadonlySet<string> = new Set(),
): string[] {
  const rand = mulberry32(seed)
  const seen = new Set<string>()
  const lines: string[] = []
  while (lines.length < count) {
    const line = rand() < 0.75 ? realisticLine(rand) : uniformLine(rand)
    if (seen.has(line) || exclude.has(line)) continue
    seen.add(line)
    lines.push(line)
  }
  return lines
}

function isMvpLine(line: string): boolean {
  if (line.length !== LINE_LENGTH) return false
  for (let i = 0; i < line.length; i++) {
    const code = line.charCodeAt(i)
    if (code < MVP_CHARSET_MIN || code > MVP_CHARSET_MAX) return false
  }
  return true
}

describe('lint performance (Req 8.12)', () => {
  it('lints 10,000 distinct 80-character MVP_Charset lines in under 1000 ms', () => {
    const lines = generateLines(0xc0ffee, LINE_COUNT)
    expect(new Set(lines).size).toBe(LINE_COUNT)
    expect(lines.every(isMvpLine)).toBe(true)

    const warmUp = generateLines(0x5eed, WARM_UP_COUNT, new Set(lines))
    let warmUpIssues = 0
    for (const line of warmUp) warmUpIssues += lint(line).length

    // Summing issue counts keeps each result live so the loop cannot be elided.
    let issueCount = 0
    const start = performance.now()
    for (const line of lines) issueCount += lint(line).length
    const elapsed = performance.now() - start

    console.info(
      `lint perf: ${LINE_COUNT} lines in ${elapsed.toFixed(1)} ms ` +
        `(${issueCount} issues; warm-up ${WARM_UP_COUNT} lines, ${warmUpIssues} issues)`,
    )
    expect(issueCount).toBeGreaterThan(0)
    expect(elapsed).toBeLessThan(BUDGET_MS)
  })
})
