// Boot smoke test for the corpus program (typesetter-corpus Req 14).
//
// Builds the PRG from corpus/game.bas with core's crunch/assemblePrg,
// installs it in a headless x64sc, types RUN and checks the screen. Time is
// measured on the C64 jiffy clock (TI, $A0-$A2, high byte first, 60 Hz), so
// a slow host cannot cause a flake; the wall-clock limits below are only
// hang guards (Req 14.4). Skips with a reason when x64sc is not on PATH.
import { readFileSync } from 'node:fs'
import { assemblePrg, crunch } from '@revenant/core'
import { X64scSession, findX64sc } from '@revenant/oracle'
import { parseProgram } from '@revenant/typesetter'
import { describe, expect, it } from 'vitest'

const CORPUS = new URL('../../../corpus/game.bas', import.meta.url)

const TITLE = 'SEANCE - FIND THE GHOST'
const CANDLE_PROMPT = 'WHICH CANDLE (1-8)?'
const AGAIN_PROMPT = 'ANOTHER SEANCE (Y/N)?'
/** Lines the program prints in answer to one candle guess. */
const RESPONSES = [
  'THE SPIRITS COUNT 1 TO 8.',
  'THE AIR THERE IS',
  'YOU WIN! THE GHOST WAS AT CANDLE',
]
/** Inputs typed at the candle prompt: not a number, out of range, valid. */
const INPUTS = ['BANANA', '9', '3']

/** Emulated-time bound for the title to appear after RUN (Req 14.2). */
const TITLE_JIFFIES = 600
/** Emulated-time bound for each later step (prompt, answer to an input). */
const STEP_JIFFIES = 1200
/** Hard wall-clock limit for the whole emulator session (hang guard). */
const SESSION_MS = 120_000
/** Wall-clock limit for any single wait (hang guard). */
const WAIT_MS = 30_000

const JIFFY_ADDRESS = 0xa0
const JIFFY_WRAP = 0x1000000

const x64sc = findX64sc()
const skipReason = x64sc === null ? ' (skipped: x64sc not found on PATH)' : ''

function corpusPrg(): Uint8Array {
  const lines = parseProgram(readFileSync(CORPUS, 'latin1'))
  return assemblePrg(
    lines.map(l => ({ lineNo: l.lineNo, body: crunch(l.text) })),
  )
}

async function readJiffies(session: X64scSession): Promise<number> {
  const [hi = 0, mid = 0, lo = 0] = await session.readMemory(JIFFY_ADDRESS, 3)
  return (hi << 16) | (mid << 8) | lo
}

interface Poll {
  readonly rows: readonly string[]
  /** Jiffies elapsed since `start` when `rows` were read. */
  readonly elapsed: number
  /** True when `done` held; false when the jiffy limit or an ERROR ended it. */
  readonly done: boolean
}

/**
 * Let the program run and poll the screen until `done` holds, a row
 * contains `ERROR`, or `limit` jiffies have passed since `start`. Every
 * polled screen is checked for `ERROR`, so an error row that scrolls away
 * between checks is still caught.
 */
async function pollScreen(
  session: X64scSession,
  start: number,
  limit: number,
  done: (rows: readonly string[]) => boolean,
): Promise<Poll> {
  return session.waitFor(async s => {
    const elapsed = ((await readJiffies(s)) - start + JIFFY_WRAP) % JIFFY_WRAP
    const rows = await s.readScreen()
    const ok = done(rows)
    if (ok || rows.some(r => r.includes('ERROR')) || elapsed >= limit)
      return { rows, elapsed, done: ok }
    return null
  }, WAIT_MS)
}

const errorRows = (rows: readonly string[]) =>
  rows.filter(r => r.includes('ERROR'))

/** The last row that is not blank. */
const lastRow = (rows: readonly string[]) =>
  [...rows].reverse().find(r => r.trim() !== '') ?? ''

/**
 * True when the program has answered `input`: the echoed prompt row is on
 * screen, a response line follows it, and the last row is a fresh, empty
 * prompt. Searches every row, so it holds wherever the screen has scrolled.
 */
function answered(rows: readonly string[], input: string): boolean {
  const echoed = rows.lastIndexOf(`${CANDLE_PROMPT} ${input}`)
  if (echoed < 0) return false
  const after = rows.slice(echoed + 1)
  const last = lastRow(after)
  return (
    after.some(r => RESPONSES.some(p => r.startsWith(p))) &&
    (last === CANDLE_PROMPT || last === AGAIN_PROMPT)
  )
}

describe.skipIf(x64sc === null)(`corpus boot smoke test${skipReason}`, () => {
  it(
    'boots corpus/game.bas, shows the title within 600 jiffies and takes three inputs without ERROR',
    async () => {
      const image = corpusPrg()
      const session = await X64scSession.start({ timeoutMs: SESSION_MS })
      try {
        await session.installBasicProgram(image)
        await session.typeText('RUN\n')
        const start = await readJiffies(session)

        // Req 14.2: title within 600 jiffies of RUN, and no ERROR row.
        const title = await pollScreen(session, start, TITLE_JIFFIES, rows =>
          rows.some(r => r.includes(TITLE)),
        )
        expect(errorRows(title.rows)).toEqual([])
        expect(title.done, `title not shown: ${title.rows.join('\n')}`).toBe(
          true,
        )
        expect(title.elapsed).toBeLessThan(TITLE_JIFFIES)

        // The ghost animation runs, then the first candle prompt appears.
        const prompt = await pollScreen(
          session,
          start,
          title.elapsed + STEP_JIFFIES,
          rows => lastRow(rows) === CANDLE_PROMPT,
        )
        expect(errorRows(prompt.rows)).toEqual([])
        expect(prompt.done, `no prompt: ${prompt.rows.join('\n')}`).toBe(true)

        // Req 14.3: three inputs, each answered, with no ERROR row.
        const timings = [`title ${title.elapsed}`, `prompt ${prompt.elapsed}`]
        for (const input of INPUTS) {
          await session.typeText(`${input}\n`)
          const typedAt = await readJiffies(session)
          const reply = await pollScreen(session, typedAt, STEP_JIFFIES, rows =>
            answered(rows, input),
          )
          expect(errorRows(reply.rows)).toEqual([])
          expect(
            reply.done,
            `no answer to ${input}: ${reply.rows.join('\n')}`,
          ).toBe(true)
          timings.push(`${input} ${reply.elapsed}`)
        }
        console.info(`boot smoke jiffies: ${timings.join(', ')}`)
      } finally {
        await session.close()
      }
    },
    SESSION_MS + 30_000,
  )
})
