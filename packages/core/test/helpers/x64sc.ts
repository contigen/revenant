/**
 * Drive VICE's `x64sc` to enter BASIC program lines on the real C64 ROM and
 * read back what the ROM stored (basic-core Req 12.8; Req 3.3, 3.6, 3.8).
 *
 * Usage: `runX64scSession(lines)` types every line, then `LIST`, through
 * `-keybuf`, so the KERNAL screen editor and the BASIC ROM line-entry and
 * crunch routines handle them exactly as if typed on a C64. When `READY.`
 * follows the `LIST` output, the session reads memory through VICE's text
 * remote monitor (`-remotemonitor`): `$2B`–`$2E` (start of BASIC, start of
 * variables), the program from `$0801` up to the start of variables, and
 * screen RAM `$0400`–`$07E7`, decoded to text rows. It then sends `quit`.
 * The ROM check that uses it is `test/x64sc.rom-divergences.test.ts`; set
 * `REVENANT_X64SC_EVIDENCE=1` to print the raw evidence.
 *
 * Mechanics found on VICE 3.10 (headless build):
 * - `x64sc` crashes (SIGSEGV in `log_archdep`) when stdout is not a terminal
 *   and log colouring is on, so `+logcolorize` is always passed.
 * - `-keybuf` converts lowercase ASCII to unshifted PETSCII letters
 *   (`$41`–`$5A`, shown as uppercase), passes `$20`–`$5F` other than letters
 *   unchanged, and turns the two characters `\n` into RETURN (`$0D`) and `\\`
 *   into `\`. `toKeybuf` applies that encoding to MVP text.
 * - Every monitor command stops the emulation; `x` resumes it.
 *
 * Nothing here runs unless `x64sc` is on PATH (see `findX64sc`); CI does not
 * need VICE. Every session has a hard wall-clock timeout and the emulator is
 * killed on any failure, so a session can never hang.
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { createServer, Socket } from 'node:net'
import { delimiter, resolve } from 'node:path'

/** Hard wall-clock limit for one emulator session. */
export const X64SC_TIMEOUT_MS = 30_000

/** Start of BASIC program text on a stock C64. */
const BASIC_START = 0x0801
/** Screen RAM: 25 rows of 40 screen codes. */
const SCREEN_START = 0x0400
const SCREEN_COLUMNS = 40
const SCREEN_ROWS = 25

/** Monitor prompt, e.g. `(C:$e5cf) `, printed when a command completes. */
const PROMPT_AT_END = /\(C:\$[0-9a-f]{4}\) $/

/** One program line to type: the line number and the text typed after it. */
export interface TypedLine {
  readonly lineNo: number
  /** Exact characters typed after the digits, e.g. ` PRINT"HI"` (MVP text). */
  readonly text: string
}

/** What the ROM stored and displayed for one session. */
export interface X64scSession {
  /** Version from the emulator banner, e.g. `3.10`. */
  readonly viceVersion: string
  /** ROM image files the emulator loaded (KERNAL, BASIC, character set). */
  readonly roms: readonly string[]
  /** The exact `-keybuf` argument. */
  readonly keybuf: string
  /** Start of BASIC from `$2B/$2C` (expected `$0801`). */
  readonly txttab: number
  /** Start of variables from `$2D/$2E`, i.e. one past the program's end. */
  readonly vartab: number
  /**
   * PRG image of the program in memory: Load_Address `$0801` followed by the
   * bytes from `$0801` up to (excluding) `vartab`.
   */
  readonly image: Uint8Array
  /** Screen RAM decoded to 25 right-trimmed rows (see `screenCodeToText`). */
  readonly screen: readonly string[]
  /** Rows strictly between the last `LIST` row and the `READY.` after it. */
  readonly listOutput: readonly string[]
}

/**
 * Find an executable `x64sc` on `process.env.PATH` without spawning a shell.
 * Returns its absolute path, or null when none is found.
 */
export function findX64sc(): string | null {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (dir === '') continue
    const candidate = resolve(dir, 'x64sc')
    try {
      accessSync(candidate, constants.X_OK)
      if (statSync(candidate).isFile()) return candidate
    } catch {
      // Not present or not executable in this PATH entry.
    }
  }
  return null
}

/**
 * Encode MVP text (`$20`–`$5F`) for `-keybuf` so that each character arrives
 * in the KERNAL keyboard buffer as the PETSCII byte equal to its code point:
 * `A`–`Z` become lowercase (unshifted letters) and `\` is escaped as `\\`.
 * Throws on any character outside `$20`–`$5F`.
 */
export function toKeybuf(text: string): string {
  let out = ''
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (code < 0x20 || code > 0x5f)
      throw new Error(`cannot type U+${code.toString(16)} via -keybuf`)
    if (ch >= 'A' && ch <= 'Z') out += ch.toLowerCase()
    else if (ch === '\\') out += '\\\\'
    else out += ch
  }
  return out
}

/**
 * Text for one screen code with the reverse-video bit (cursor) masked off:
 * `$00` `@`, `$01`–`$1A` `A`–`Z`, `$1B` `[`, `$1C` `£`, `$1D` `]`, `$1E` `↑`,
 * `$1F` `←`, `$20`–`$3F` the same ASCII character; graphics codes
 * `$40`–`$7F` become `{$XX}`.
 */
export function screenCodeToText(code: number): string {
  const c = code & 0x7f
  if (c <= 0x1b || c === 0x1d) return String.fromCharCode(c + 0x40)
  if (c === 0x1c) return '£'
  if (c === 0x1e) return '↑'
  if (c === 0x1f) return '←'
  if (c <= 0x3f) return String.fromCharCode(c)
  return `{$${c.toString(16).toUpperCase().padStart(2, '0')}}`
}

/** Decode 1000 bytes of screen RAM into 25 right-trimmed rows. */
export function decodeScreen(ram: Uint8Array): string[] {
  const rows: string[] = []
  for (let r = 0; r < SCREEN_ROWS; r++) {
    let row = ''
    for (let c = 0; c < SCREEN_COLUMNS; c++)
      row += screenCodeToText(ram[r * SCREEN_COLUMNS + c] ?? 0x20)
    rows.push(row.replace(/ +$/, ''))
  }
  return rows
}

/**
 * Rows strictly between the last row reading `LIST` and the first row
 * reading `READY.` after it, or null when that `READY.` has not appeared yet.
 */
export function listOutputOf(rows: readonly string[]): string[] | null {
  const listRow = rows.lastIndexOf('LIST')
  if (listRow < 0) return null
  const readyRow = rows.indexOf('READY.', listRow + 1)
  if (readyRow < 0) return null
  return rows.slice(listRow + 1, readyRow)
}

/**
 * Parse text-monitor `m` output into the bytes for `start`–`end` inclusive,
 * or null while some address is still missing. Lines look like
 * `>C:0801  0b 08 0a 00  99 22 48 49  ...   ascii`; only as many hex pairs
 * as the range needs are taken from each line, so the ASCII column is
 * never read as data.
 */
export function parseMemoryDump(
  output: string,
  start: number,
  end: number,
): Uint8Array | null {
  const bytes = new Uint8Array(end - start + 1)
  const seen = new Uint8Array(end - start + 1)
  for (const piece of output.split('\n')) {
    const at = piece.indexOf('>C:')
    if (at < 0) continue
    const m = /^>C:([0-9a-f]{4}) {2}(.*)$/.exec(piece.slice(at))
    if (m === null) continue
    let addr = Number.parseInt(m[1] ?? '', 16)
    const fields = (m[2] ?? '').trim().split(/\s+/)
    for (const field of fields) {
      if (addr > end || !/^[0-9a-f]{2}$/.test(field)) break
      if (addr >= start) {
        bytes[addr - start] = Number.parseInt(field, 16)
        seen[addr - start] = 1
      }
      addr++
    }
  }
  return seen.every(s => s === 1) ? bytes : null
}

/** Ask the OS for a free loopback TCP port. */
function freePort(): Promise<number> {
  return new Promise((ok, fail) => {
    const server = createServer()
    server.once('error', fail)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address ? address.port : 0
      server.close(() => (port > 0 ? ok(port) : fail(new Error('no port'))))
    })
  })
}

const sleep = (ms: number) => new Promise<void>(ok => setTimeout(ok, ms))

/** Minimal client for VICE's text remote monitor. */
class MonitorClient {
  private buffer = ''
  private wake: (() => void) | null = null
  private closed = false

  private readonly socket: Socket

  private constructor(socket: Socket) {
    this.socket = socket
    socket.on('data', chunk => {
      this.buffer += chunk.toString('latin1')
      this.wake?.()
    })
    socket.on('close', () => {
      this.closed = true
      this.wake?.()
    })
    socket.on('error', () => {
      // Reported through `closed` and the deadline.
    })
  }

  /** Connect to the monitor, retrying until it listens or `deadline`. */
  static async connect(port: number, deadline: number): Promise<MonitorClient> {
    while (Date.now() < deadline) {
      const socket = await new Promise<Socket | null>(ok => {
        const s = new Socket()
        s.once('connect', () => ok(s))
        s.once('error', () => {
          s.destroy()
          ok(null)
        })
        s.connect(port, '127.0.0.1')
      })
      if (socket !== null) return new MonitorClient(socket)
      await sleep(50)
    }
    throw new Error('x64sc remote monitor did not accept a connection')
  }

  /** Send one command without waiting for output (e.g. `x`, `quit`). */
  send(command: string): void {
    this.buffer = ''
    if (!this.closed) this.socket.write(`${command}\n`)
  }

  /** Read `start`–`end` with `m` and return the bytes. */
  async memory(
    start: number,
    end: number,
    deadline: number,
  ): Promise<Uint8Array> {
    const hex = (n: number) => n.toString(16).padStart(4, '0')
    this.send(`m ${hex(start)} ${hex(end)}`)
    for (;;) {
      if (PROMPT_AT_END.test(this.buffer)) {
        const bytes = parseMemoryDump(this.buffer, start, end)
        if (bytes !== null) return bytes
      }
      if (this.closed) throw new Error('x64sc remote monitor closed')
      const left = deadline - Date.now()
      if (left <= 0) throw new Error(`timed out reading $${hex(start)}`)
      await new Promise<void>(ok => {
        const timer = setTimeout(ok, Math.min(left, 200))
        this.wake = () => {
          clearTimeout(timer)
          ok()
        }
      })
      this.wake = null
    }
  }

  close(): void {
    this.socket.destroy()
  }
}

/**
 * Boot a fresh C64 in `x64sc`, type `lines` and `LIST`, and return what the
 * ROM stored and displayed. Rejects on timeout or emulator failure; the
 * emulator process is always terminated before this settles.
 */
export async function runX64scSession(
  lines: readonly TypedLine[],
  x64scPath: string | null = findX64sc(),
  timeoutMs: number = X64SC_TIMEOUT_MS,
): Promise<X64scSession> {
  if (x64scPath === null) throw new Error('x64sc was not found on PATH')
  const deadline = Date.now() + timeoutMs
  const keybuf =
    lines.map(l => `${l.lineNo}${toKeybuf(l.text)}\\n`).join('') + 'list\\n'
  const port = await freePort()
  const args = [
    '-default',
    '+logcolorize',
    '-warp',
    '+sound',
    '-sounddev',
    'dummy',
    '-remotemonitor',
    '-remotemonitoraddress',
    `ip4://127.0.0.1:${port}`,
    '-keybuf',
    keybuf,
  ]
  let log = ''
  const child: ChildProcess = spawn(x64scPath, args, {
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  child.stdout?.on('data', d => (log += d.toString('latin1')))
  child.stderr?.on('data', d => (log += d.toString('latin1')))
  const exited = new Promise<void>(ok => child.once('exit', () => ok()))
  const killer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
  let monitor: MonitorClient | null = null
  try {
    monitor = await MonitorClient.connect(port, deadline)
    let screen: string[] = []
    let listOutput: string[] | null = null
    while (listOutput === null) {
      screen = decodeScreen(
        await monitor.memory(
          SCREEN_START,
          SCREEN_START + SCREEN_COLUMNS * SCREEN_ROWS - 1,
          deadline,
        ),
      )
      listOutput = listOutputOf(screen)
      if (listOutput === null) {
        monitor.send('x')
        await sleep(100)
      }
    }
    const pointers = await monitor.memory(0x2b, 0x2e, deadline)
    const txttab = (pointers[0] ?? 0) | ((pointers[1] ?? 0) << 8)
    const vartab = (pointers[2] ?? 0) | ((pointers[3] ?? 0) << 8)
    if (txttab !== BASIC_START || vartab <= BASIC_START)
      throw new Error(
        `unexpected BASIC pointers TXTTAB=$${txttab.toString(16)} VARTAB=$${vartab.toString(16)}`,
      )
    const program = await monitor.memory(BASIC_START, vartab - 1, deadline)
    const image = new Uint8Array(program.length + 2)
    image[0] = BASIC_START & 0xff
    image[1] = BASIC_START >> 8
    image.set(program, 2)
    monitor.send('quit')
    await Promise.race([exited, sleep(5_000)])
    const viceVersion = /VICE Version (\S+)/.exec(log)?.[1] ?? 'unknown'
    const roms = [...log.matchAll(/Loading `[^`']*\/C64\/([^`']+)'/g)].map(
      m => m[1] ?? '',
    )
    return {
      viceVersion,
      roms,
      keybuf,
      txttab,
      vartab,
      image,
      screen,
      listOutput,
    }
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(
      `x64sc session failed: ${detail}\n--- x64sc output ---\n${log}`,
      {
        cause: error,
      },
    )
  } finally {
    clearTimeout(killer)
    monitor?.close()
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGKILL')
      await exited
    }
  }
}
