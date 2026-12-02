/**
 * The Oracle_Harness (checksum-engine Requirement 8): ask the genuine
 * Proofreader, running in headless `x64sc`, for the code it shows for a
 * BASIC line.
 *
 * The Proofreader loader is read only from the git-ignored
 * `local/proofreader.bas` at the repository root. Nothing from it is copied
 * into this file or anywhere else in the repository (legal rules 3 and 4).
 *
 * Protocol (verified on VICE 3.10; see the "oracle harness protocol" entry
 * in `docs/decisions.md`):
 * 1. Start `x64sc` and wait for `READY.`.
 * 2. Tokenize the loader with core's `crunch` and `assemblePrg`, write it at
 *    `$0801` with `installBasicProgram`, type `RUN`, and wait until the
 *    screen shows `PROOFREADER ACTIVE` and then `READY.`.
 * 3. For each line, press CLR (`$93`, clears the screen and homes the
 *    cursor), type `<lineNo> <text>` and RETURN, then poll screen RAM
 *    `$0400`-`$0401` (row 0, columns 0-1) until both cells hold
 *    reverse-video characters. CLR blanks those cells first and the typed
 *    line starts with a digit, so reverse cells there can only be the
 *    Proofreader's fresh code. Bit 7 is masked off and the cells are
 *    decoded with `screenCodeToText`.
 * 4. Every `NEW_EVERY` lines, type `NEW` so the stored program never fills
 *    BASIC memory. The Proofreader stays active after `NEW`.
 *
 * Many lines share one session (Req 8.4). Each session has a hard
 * wall-clock timeout and each line its own wait limit; on any failure the
 * emulator is killed, a fresh session resumes at the failed line, and after
 * `maxRestarts` consecutive failures `runOracle` throws (Req 8.5).
 */
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { assemblePrg, crunch, type PrgLine } from '@revenant/core'
import {
  SCREEN_START,
  X64scSession,
  findX64sc,
  screenCodeToText,
  toPetscii,
} from './x64sc.ts'

/** One line to check: a line number and the program text after it. */
export interface OracleLine {
  readonly lineNo: number
  readonly text: string
}

/** The Proofreader's code for one {@link OracleLine}. */
export interface OracleResult {
  readonly lineNo: number
  readonly text: string
  readonly code: string
}

/** Options for {@link runOracle}; every field has a default. */
export interface OracleOptions {
  /** Loader listing; default `local/proofreader.bas` at the repository root. */
  readonly proofreaderPath?: string
  /** Path to `x64sc`; default {@link findX64sc}. */
  readonly x64scPath?: string | null
  /** Lines typed per emulator session before a fresh one starts; default 250. */
  readonly linesPerSession?: number
  /** Longest wait for one line's code to appear; default 5000 ms. */
  readonly lineTimeoutMs?: number
  /** Fresh sessions tried after a failure before giving up; default 2. */
  readonly maxRestarts?: number
}

/** Repository root, found from this file's location (`tools/oracle/src`). */
export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))

/** Default private loader path; never committed (legal rule 4). */
export const PROOFREADER_PATH = fileURLToPath(
  new URL('../../../local/proofreader.bas', import.meta.url),
)

/**
 * Longest typed line, `<lineNo> <text>` included. The C64 screen editor
 * joins at most two 40-column rows into one logical line. Typing the 80th
 * character moves the cursor onto a third row, which starts a new logical
 * line, so RETURN then reads an empty line: in x64sc a 79-character line
 * was stored intact and got a code, an 80-character line was not stored
 * and got none.
 */
export const MAX_TYPED_LENGTH = 79

/** Type `NEW` after this many lines in one session. */
export const NEW_EVERY = 100

/** CLR/HOME with SHIFT: clears the screen and homes the cursor. */
const CLR = 0x93
/** Reverse-video space: the blinking cursor, never a code cell. */
const REVERSE_SPACE = 0xa0
/** Hard session limit: startup and install, plus a budget per line. */
const SESSION_BASE_MS = 20_000
const SESSION_PER_LINE_MS = 500

/** Why a line cannot be sent to the oracle. */
export type OracleInputErrorKind =
  | 'line-number-range'
  | 'charset'
  | 'leading-digit'
  | 'trailing-space'
  | 'too-long'

/** Thrown by {@link typedLine} and {@link runOracle} for a line it cannot type. */
export class OracleInputError extends Error {
  readonly kind: OracleInputErrorKind
  readonly lineNo: number
  readonly text: string

  constructor(
    kind: OracleInputErrorKind,
    lineNo: number,
    text: string,
    message: string,
  ) {
    super(message)
    this.kind = kind
    this.lineNo = lineNo
    this.text = text
    this.name = 'OracleInputError'
  }
}

/**
 * The exact characters typed for `line`: the line number in decimal, one
 * space, and the text, as a reader types a listing line (just the line
 * number when `text` is empty; a bare line number also gets a code). Throws
 * {@link OracleInputError} when the C64 would not receive those characters
 * as one numbered line:
 * - `line-number-range`: `lineNo` is not an integer in 0-63999;
 * - `charset`: `text` has a character outside MVP_Charset (`$20`-`$5F`);
 * - `leading-digit`: the first non-space character of `text` is a digit,
 *   which BASIC would read as more of the line number;
 * - `trailing-space`: `text` ends in a space, which the screen editor drops
 *   when it reads the line;
 * - `too-long`: the typed line is longer than {@link MAX_TYPED_LENGTH}.
 */
export function typedLine(line: OracleLine): string {
  const { lineNo, text } = line
  const fail = (kind: OracleInputErrorKind, why: string) =>
    new OracleInputError(kind, lineNo, text, `line ${lineNo}: ${why}`)
  if (!Number.isInteger(lineNo) || lineNo < 0 || lineNo > 63_999)
    throw fail('line-number-range', 'line number must be an integer 0-63999')
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code < 0x20 || code > 0x5f)
      throw fail(
        'charset',
        `character U+${code.toString(16).padStart(4, '0')} at offset ${i} is outside MVP_Charset`,
      )
  }
  if (/^ *[0-9]/.test(text))
    throw fail('leading-digit', 'text must not start with a digit')
  if (text.endsWith(' '))
    throw fail('trailing-space', 'the C64 screen editor drops trailing spaces')
  const typed = text === '' ? `${lineNo}` : `${lineNo} ${text}`
  if (typed.length > MAX_TYPED_LENGTH)
    throw fail(
      'too-long',
      `typed line is ${typed.length} characters; the limit is ${MAX_TYPED_LENGTH}`,
    )
  return typed
}

/**
 * True only when `x64sc` is on PATH and the private loader exists
 * (Req 8.6). Callers use it in `describe.skipIf(!oracleAvailable())`.
 */
export function oracleAvailable(
  proofreaderPath: string = PROOFREADER_PATH,
): boolean {
  return findX64sc() !== null && existsSync(proofreaderPath)
}

/** Why {@link oracleAvailable} is false, for a skip message; null if available. */
export function oracleUnavailableReason(
  proofreaderPath: string = PROOFREADER_PATH,
): string | null {
  if (findX64sc() === null) return 'x64sc not found on PATH'
  if (!existsSync(proofreaderPath))
    return `${proofreaderPath} is absent (private, git-ignored)`
  return null
}

/**
 * Tokenize a loader listing (one `<lineNo> <text>` line per row) into a PRG
 * image with core's `crunch` and `assemblePrg`.
 */
export function loaderImage(listing: string): Uint8Array {
  const lines: PrgLine[] = []
  for (const raw of listing.split(/\r?\n/)) {
    if (raw.trim() === '') continue
    const m = /^(\d+) *(.*)$/.exec(raw)
    if (m === null) throw new Error('loader has a line without a line number')
    lines.push({ lineNo: Number(m[1]), body: crunch(m[2] ?? '') })
  }
  return assemblePrg(lines)
}

/**
 * One emulator with the Proofreader installed. Use {@link runOracle} unless
 * you need to type something other than numbered lines.
 */
export class OracleSession {
  private linesSinceNew = 0

  private readonly session: X64scSession
  private readonly lineTimeoutMs: number

  private constructor(session: X64scSession, lineTimeoutMs: number) {
    this.session = session
    this.lineTimeoutMs = lineTimeoutMs
  }

  /**
   * Start `x64sc`, install and run the loader, and wait for
   * `PROOFREADER ACTIVE` and `READY.` (Req 8.2). The emulator is killed
   * if anything fails.
   */
  static async start(
    options: OracleOptions & { readonly timeoutMs: number },
  ): Promise<OracleSession> {
    const path = options.proofreaderPath ?? PROOFREADER_PATH
    const image = loaderImage(readFileSync(path, 'latin1'))
    const session = await X64scSession.start({
      x64scPath: options.x64scPath,
      timeoutMs: options.timeoutMs,
    })
    try {
      await session.installBasicProgram(image)
      await session.typeText('RUN\n')
      // READY. below the banner means the loader has ended; the boot
      // screen's own READY. sits above it.
      const rows = await session.waitForScreen(
        r =>
          r.some(x => x.includes('ERROR')) ||
          (r.findIndex(x => x.includes('PROOFREADER ACTIVE')) >= 0 &&
            r.lastIndexOf('READY.') >
              r.findIndex(x => x.includes('PROOFREADER ACTIVE'))),
        15_000,
      )
      const error = rows.find(x => x.includes('ERROR'))
      if (error !== undefined)
        throw new Error(`the Proofreader loader failed: ${error}`)
      return new OracleSession(session, options.lineTimeoutMs ?? 5_000)
    } catch (error) {
      await session.close()
      throw error
    }
  }

  /** The underlying emulator session, for experiments. */
  get emulator(): X64scSession {
    return this.session
  }

  /** Type one numbered line and return the Proofreader's code for it. */
  async code(line: OracleLine): Promise<string> {
    const typed = typedLine(line)
    if (this.linesSinceNew >= NEW_EVERY) {
      await this.session.typeText('NEW\n')
      this.linesSinceNew = 0
    }
    this.linesSinceNew++
    return this.typeAndRead(typed)
  }

  /**
   * Clear the screen, type `typed` and RETURN, and wait for two fresh
   * reverse-video cells at `$0400`-`$0401`. Returns their decoded text.
   */
  async typeAndRead(typed: string): Promise<string> {
    const keys = toPetscii(`${typed}\n`)
    await this.session.typeBytes(Uint8Array.of(CLR, ...keys))
    return this.session.waitFor(async s => {
      const cells = await s.readMemory(SCREEN_START, 2)
      const fresh = Array.from(cells).every(
        c => (c & 0x80) !== 0 && c !== REVERSE_SPACE,
      )
      return fresh ? Array.from(cells, screenCodeToText).join('') : null
    }, this.lineTimeoutMs)
  }

  /** Quit the emulator; always resolves. */
  close(): Promise<void> {
    return this.session.close()
  }
}

/**
 * Return the Proofreader's own code for each line, in order (Req 8.3).
 * Lines are validated with {@link typedLine} before any emulator starts.
 * Up to `linesPerSession` lines share one emulator (Req 8.4); each session
 * has a hard timeout of 20 s plus 0.5 s per line. On a failure the emulator
 * is killed and a fresh session resumes at the failed line; after
 * `maxRestarts` failures in a row the error is thrown (Req 8.5). Callers
 * skip when {@link oracleAvailable} is false (Req 8.6).
 */
export async function runOracle(
  lines: readonly OracleLine[],
  options: OracleOptions = {},
): Promise<OracleResult[]> {
  for (const line of lines) typedLine(line)
  const perSession = options.linesPerSession ?? 250
  const maxRestarts = options.maxRestarts ?? 2
  if (!Number.isInteger(perSession) || perSession < 1)
    throw new RangeError('linesPerSession must be a positive integer')
  const results: OracleResult[] = []
  let failures = 0
  while (results.length < lines.length) {
    const batch = lines.slice(results.length, results.length + perSession)
    let oracle: OracleSession | null = null
    try {
      oracle = await OracleSession.start({
        ...options,
        timeoutMs: SESSION_BASE_MS + SESSION_PER_LINE_MS * batch.length,
      })
      for (const line of batch) {
        const code = await oracle.code(line)
        results.push({ lineNo: line.lineNo, text: line.text, code })
        failures = 0
      }
    } catch (error) {
      failures++
      if (failures > maxRestarts) {
        const at = lines[results.length]
        throw new Error(
          `oracle failed ${failures} times in a row at line ${results.length}` +
            (at === undefined ? '' : ` (${at.lineNo} ${at.text})`) +
            `: ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        )
      }
    } finally {
      await oracle?.close()
    }
  }
  return results
}
