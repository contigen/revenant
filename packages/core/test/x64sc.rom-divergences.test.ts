// ROM confirmation of the three petcat exclusions (basic-core Req 12.8; Req
// 3.3, 3.6, 3.8). Each case is typed as program lines into a fresh C64 in
// VICE's `x64sc` (see `helpers/x64sc.ts`), then `LIST`ed. The test compares
// the bytes the ROM stored from $0801 with `assemblePrg` of the Tokenizer
// output, each line body with `crunch`, and the LIST rows on screen with the
// line number and `detokenize` of the body.
//
// Skipped when `x64sc` is not on PATH; CI does not need VICE.
// Run only this file and print the raw evidence:
//   REVENANT_X64SC_EVIDENCE=1 pnpm --filter @revenant/core exec vitest run \
//     test/x64sc.rom-divergences.test.ts --silent=false --reporter=verbose
// Each case boots its own C64 (under 1 s in warp mode on the dev machine).
//
// Framing: on the C64 the screen editor hands BASIC the whole line, and the
// ROM reads the line number with CHRGET, which skips spaces, before it
// crunches the rest. So the text the ROM crunches starts at the first
// non-space character after the digits. That is also the `text` field
// `parseListingLine` returns (Req 9.1), which is what the Tokenizer receives
// in the pipeline. `romText` below applies that framing; `crunchTyped` keeps
// every typed character and is reported so the Req 3.6 difference is visible:
// on VICE 3.10, `10  PRINT` is stored as body `99`, while `crunch('  PRINT')`
// gives `20 20 99`.
import { describe, expect, it } from 'vitest'
import { detokenize } from '../src/detokenize'
import { assemblePrg, parsePrg } from '../src/prg'
import { crunch } from '../src/tokenize'
import {
  X64SC_TIMEOUT_MS,
  findX64sc,
  runX64scSession,
  type TypedLine,
} from './helpers/x64sc'

const x64scPath = findX64sc()
const printEvidence = process.env.REVENANT_X64SC_EVIDENCE === '1'

const hex = (bytes: Uint8Array): string =>
  Array.from(bytes, b => b.toString(16).padStart(2, '0')).join(' ')

/** Text after the line number as the ROM crunches it (leading spaces skipped). */
const romText = (typed: string): string => typed.replace(/^ +/, '')

interface RomCase {
  readonly id: string
  readonly reason: string
  readonly lines: readonly TypedLine[]
}

const CASES: readonly RomCase[] = [
  {
    id: 'control',
    reason: 'harness check: 10 PRINT"HI" is 0b 08 0a 00 99 22 48 49 22 00',
    lines: [{ lineNo: 10, text: ' PRINT"HI"' }],
  },
  {
    id: 'leading-spaces',
    reason: 'Req 3.6: spaces between the line number and the text',
    lines: [
      { lineNo: 10, text: '  PRINT' },
      { lineNo: 20, text: '   A=1' },
    ],
  },
  {
    id: 'print-question-mark',
    reason: 'Req 3.8: ? outside quotes, DATA and REM is the PRINT token',
    lines: [
      { lineNo: 10, text: ' ?"HI"' },
      { lineNo: 20, text: ' A?B' },
      { lineNo: 30, text: ' DATA ?:?' },
    ],
  },
  {
    id: 'quoted-colon-in-data',
    reason: 'Req 3.3: a quoted colon does not end the DATA tail',
    lines: [
      { lineNo: 10, text: ' DATA":"END"' },
      { lineNo: 20, text: ' DATA"X:Y"END' },
    ],
  },
]

describe.skipIf(x64scPath === null)(
  x64scPath === null
    ? 'ROM confirmation in x64sc (skipped: x64sc not found on PATH)'
    : 'ROM confirmation in x64sc',
  () => {
    for (const romCase of CASES) {
      it(
        `${romCase.id}: ${romCase.reason}`,
        async () => {
          const session = await runX64scSession(romCase.lines, x64scPath)
          const expectedLines = romCase.lines.map(l => ({
            lineNo: l.lineNo,
            body: crunch(romText(l.text)),
          }))
          const expectedImage = assemblePrg(expectedLines)
          const romLines = parsePrg(session.image).lines

          if (printEvidence) {
            const report = [
              `=== ${romCase.id} (${romCase.reason})`,
              `VICE ${session.viceVersion}; ROMs: ${session.roms.join(', ')}`,
              `-keybuf: ${session.keybuf}`,
              `TXTTAB $${session.txttab.toString(16)} VARTAB $${session.vartab.toString(16)}`,
              `emulator image:  ${hex(session.image)}`,
              `tokenizer image: ${hex(expectedImage)}`,
              ...romCase.lines.flatMap((l, i) => [
                `typed ${JSON.stringify(`${l.lineNo}${l.text}`)}`,
                `  emulator body:        ${hex(romLines[i]?.body ?? new Uint8Array())}`,
                `  crunch(${JSON.stringify(romText(l.text))}): ${hex(expectedLines[i]?.body ?? new Uint8Array())}`,
                `  crunch(${JSON.stringify(l.text)}) as typed: ${hex(crunch(l.text))}`,
              ]),
              'LIST output:',
              ...session.listOutput.map(row => `  |${row}`),
            ]
            console.log(report.join('\n'))
          }

          expect(hex(session.image)).toBe(hex(expectedImage))
          expect(romLines.map(l => l.lineNo)).toEqual(
            expectedLines.map(l => l.lineNo),
          )
          romLines.forEach((line, i) =>
            expect(hex(line.body)).toBe(
              hex(expectedLines[i]?.body ?? new Uint8Array()),
            ),
          )
          // LIST prints a RETURN before each line, so the row under `LIST`
          // (where the cursor was after typing it) stays blank.
          expect(session.listOutput).toEqual([
            '',
            ...expectedLines.map(l => `${l.lineNo} ${detokenize(l.body)}`),
          ])
        },
        X64SC_TIMEOUT_MS + 5_000,
      )
    }
  },
)
