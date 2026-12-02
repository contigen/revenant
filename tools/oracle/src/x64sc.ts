/**
 * Trimmed x64sc driver for the Oracle_Harness (checksum-engine Req 8.5,
 * 8.7, 8.8).
 *
 * DUPLICATION NOTE: this file is adapted from the basic-core test helper
 * `packages/core/test/helpers/x64sc.ts` (`findX64sc`, `toKeybuf`,
 * `screenCodeToText`, `decodeScreen`, `parseMemoryDump`, the text remote
 * monitor client and the session runner). The oracle keeps its own copy so
 * that `@revenant/oracle` does not import another package's test tree. Both
 * copies are meant to be replaced by `packages/emulator-bridge` (spec 05);
 * see the "oracle vendors its own x64sc driver" entry in `docs/decisions.md`.
 *
 * Unlike the core helper, which types one batch through `-keybuf` and reads
 * memory once, `X64scSession` keeps one emulator running for many steps:
 * type text at runtime, write and read memory, install a tokenized BASIC
 * program, wait for something to appear on screen, and close.
 *
 * Mechanics found on VICE 3.10 (headless build), recorded in
 * `docs/decisions.md`:
 * - `x64sc` crashes (SIGSEGV in `log_archdep`) when stdout is not a terminal
 *   and log colouring is on. The driver always pipes stdout, so it always
 *   passes `+logcolorize` (Req 8.7).
 * - Every text-monitor command stops the emulation; `x` resumes it.
 * - `> <addr> <bytes>` writes memory and `m <start> <end>` reads it. The
 *   driver follows every write with an `m` of the same range, which both
 *   checks the write and gives it a reply it can wait for.
 * - Runtime typing writes PETSCII bytes straight into the KERNAL keyboard
 *   buffer (`$0277`, at most 10 bytes) and sets its count (`$C6`), with the
 *   machine stopped and only once `$C6` has dropped back to 0. That gives
 *   exact bytes (Req 8.8) and an observable "buffer drained" condition.
 *
 * Every session has a hard wall-clock timeout that SIGKILLs the emulator,
 * and every failure path terminates it, so a session can never hang
 * (Req 8.5).
 */
import { spawn, type ChildProcess } from 'node:child_process'
import { accessSync, constants, statSync } from 'node:fs'
import { createServer, Socket } from 'node:net'
import { delimiter, resolve } from 'node:path'

/** Default hard wall-clock limit for one emulator session. */
export const X64SC_TIMEOUT_MS = 30_000

/** Start of BASIC program text on a stock C64. */
export const BASIC_START = 0x0801
/** Screen RAM: 25 rows of 40 screen codes. */
export const SCREEN_START = 0x0400
export const SCREEN_COLUMNS = 40
export const SCREEN_ROWS = 25
/** KERNAL keyboard buffer, its fill count, and its size (XMAX at `$0289`). */
const KEYD = 0x0277
const NDX = 0x00c6
const KEYBUF_SIZE = 10
/** BASIC pointers: VARTAB, ARYTAB and STREND, each a little-endian word. */
const VARTAB = 0x002d
/** Largest number of bytes written by one `>` command. */
const WRITE_CHUNK = 32
/** Pause between polls while the machine runs. */
const POLL_MS = 10

/** Monitor prompt, e.g. `(C:$e5cf) `, printed when a command completes. */
const PROMPT_AT_END = /\(C:\$[0-9a-f]{4}\) $/
const PROMPTS = /\(C:\$[0-9a-f]{4}\) /g
/** Pause after `x` before the next command (2 ms was reliable in tests). */
const RESUME_GAP_MS = 5

const hex4 = (n: number) => n.toString(16).padStart(4, '0')
const hex2 = (n: number) => n.toString(16).padStart(2, '0')
const sleep = (ms: number) => new Promise<void>(ok => setTimeout(ok, ms))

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
 * PETSCII bytes a C64 keyboard produces for MVP text: each character in
 * `$20`–`$5F` becomes the byte equal to its code point (so `A`–`Z` are the
 * unshifted letters `$41`–`$5A`), and `\n` becomes RETURN (`$0D`). Throws on
 * any other character (Req 8.8).
 */
export function toPetscii(text: string): Uint8Array {
  const out: number[] = []
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0
    if (ch === '\n') out.push(0x0d)
    else if (code >= 0x20 && code <= 0x5f) out.push(code)
    else throw new Error(`cannot type U+${code.toString(16)} on the C64`)
  }
  return Uint8Array.from(out)
}

/**
 * Text for one screen code with the reverse-video bit masked off:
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

/**
 * Minimal client for VICE's text remote monitor.
 *
 * VICE 3.10 loses a command that reaches the monitor together with the one
 * before it (a `>` line and an `m` line in one socket write, or written
 * back to back, usually got no `m` reply). So exactly one command is in
 * flight at a time: each `>` or `m` waits for its own reply, and after `x`
 * (which prints nothing) the next command waits `RESUME_GAP_MS`.
 */
class MonitorClient {
  private buffer = ''
  private wake: (() => void) | null = null
  private closed = false
  private resumedAt = 0

  private readonly socket: Socket

  private constructor(socket: Socket) {
    this.socket = socket
    socket.setNoDelay(true)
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

  /** Resume the emulation (`x`). The monitor prints no reply. */
  resume(): void {
    this.write('x')
    this.resumedAt = Date.now()
  }

  /** Ask the emulator to exit (`quit`), without waiting for it to exit. */
  async quit(): Promise<void> {
    const gap = this.resumedAt + RESUME_GAP_MS - Date.now()
    if (gap > 0) await sleep(gap)
    this.write('quit')
  }

  /** Read `start`–`end` with `m` and return the bytes. */
  async memory(
    start: number,
    end: number,
    deadline: number,
  ): Promise<Uint8Array> {
    let bytes: Uint8Array | null = null
    await this.exchange(
      `m ${hex4(start)} ${hex4(end)}`,
      out =>
        PROMPT_AT_END.test(out) &&
        (bytes = parseMemoryDump(out, start, end)) !== null,
      deadline,
      `reading $${hex4(start)}`,
    )
    return bytes ?? new Uint8Array(0)
  }

  /**
   * Write `bytes` (at most one command line) at `address` with `>` and wait
   * for its prompt. `prompts` is 2 when the machine was running (the
   * monitor prints a prompt on entry and one after the command), else 1.
   */
  async fill(
    address: number,
    bytes: Uint8Array,
    prompts: 1 | 2,
    deadline: number,
  ): Promise<void> {
    await this.exchange(
      `> ${hex4(address)} ${Array.from(bytes, hex2).join(' ')}`,
      out =>
        PROMPT_AT_END.test(out) && (out.match(PROMPTS) ?? []).length >= prompts,
      deadline,
      `writing $${hex4(address)}`,
    )
  }

  close(): void {
    this.socket.destroy()
  }

  private write(command: string): void {
    this.buffer = ''
    if (!this.closed) this.socket.write(`${command}\n`)
  }

  /** Send `command` and wait until `done(output)` holds. */
  private async exchange(
    command: string,
    done: (output: string) => boolean,
    deadline: number,
    what: string,
  ): Promise<void> {
    const gap = this.resumedAt + RESUME_GAP_MS - Date.now()
    if (gap > 0) await sleep(gap)
    this.write(command)
    for (;;) {
      if (done(this.buffer)) return
      if (this.closed)
        throw new Error(`x64sc remote monitor closed while ${what}`)
      const left = deadline - Date.now()
      if (left <= 0) throw new Error(`timed out ${what}`)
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
}

/** Options for {@link X64scSession.start}. */
export interface X64scOptions {
  /** Path to `x64sc`; defaults to {@link findX64sc}. */
  readonly x64scPath?: string | null
  /** Hard wall-clock limit for the whole session; default 30 s. */
  readonly timeoutMs?: number
  /** Extra command-line arguments, appended after the driver's own. */
  readonly extraArgs?: readonly string[]
}

/**
 * One running headless `x64sc` driven through the text remote monitor.
 *
 * Methods that read or write memory stop the machine and leave it stopped;
 * `resume()`, `typeText()` and `waitFor()` let it run. Calls must not
 * overlap: await each one before the next. Always call `close()` (or use
 * {@link withX64scSession}); the hard timeout kills the emulator anyway.
 */
export class X64scSession {
  private running = true
  private closing: Promise<void> | null = null
  private timedOut = false

  private readonly child: ChildProcess
  private readonly monitor: MonitorClient
  private readonly exited: Promise<void>
  private readonly killer: NodeJS.Timeout
  private readonly logRef: { text: string }
  /** Epoch milliseconds at which the hard timeout fires. */
  readonly deadline: number

  private constructor(
    child: ChildProcess,
    monitor: MonitorClient,
    exited: Promise<void>,
    killer: NodeJS.Timeout,
    logRef: { text: string },
    deadline: number,
  ) {
    this.child = child
    this.monitor = monitor
    this.exited = exited
    this.killer = killer
    this.logRef = logRef
    this.deadline = deadline
  }

  /**
   * Spawn `x64sc` (warp, no sound, remote monitor on a free loopback port),
   * connect to its monitor, and wait until BASIC prints `READY.`.
   * Rejects, with the emulator log, on timeout or failure; the emulator is
   * terminated before it rejects.
   */
  static async start(options: X64scOptions = {}): Promise<X64scSession> {
    const x64scPath =
      options.x64scPath === undefined ? findX64sc() : options.x64scPath
    if (x64scPath === null) throw new Error('x64sc was not found on PATH')
    const timeoutMs = options.timeoutMs ?? X64SC_TIMEOUT_MS
    const deadline = Date.now() + timeoutMs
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
      ...(options.extraArgs ?? []),
    ]
    const logRef = { text: '' }
    const child = spawn(x64scPath, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    child.stdout?.on('data', d => (logRef.text += d.toString('latin1')))
    child.stderr?.on('data', d => (logRef.text += d.toString('latin1')))
    const exited = new Promise<void>(ok => child.once('exit', () => ok()))
    let session: X64scSession | null = null
    const killer = setTimeout(() => {
      if (session !== null) session.timedOut = true
      child.kill('SIGKILL')
    }, timeoutMs)
    try {
      const monitor = await MonitorClient.connect(port, deadline)
      session = new X64scSession(
        child,
        monitor,
        exited,
        killer,
        logRef,
        deadline,
      )
      await session.waitForScreen(rows => rows.includes('READY.'))
      return session
    } catch (error) {
      if (session !== null) await session.close()
      else {
        clearTimeout(killer)
        if (child.exitCode === null && child.signalCode === null) {
          child.kill('SIGKILL')
          await exited
        }
      }
      throw new Error(
        `x64sc failed to start: ${messageOf(error)}\n--- x64sc output ---\n${logRef.text}`,
        { cause: error },
      )
    }
  }

  /**
   * Everything the emulator wrote to stdout and stderr so far. VICE buffers
   * its piped output, so the log is usually empty until the process exits.
   */
  get log(): string {
    return this.logRef.text
  }

  /** Version from the emulator banner, e.g. `3.10` (known after `close()`). */
  get viceVersion(): string {
    return /VICE Version (\S+)/.exec(this.logRef.text)?.[1] ?? 'unknown'
  }

  /** ROM image files the emulator loaded (known after `close()`). */
  get roms(): string[] {
    return [
      ...this.logRef.text.matchAll(/Loading `[^`']*\/C64\/([^`']+)'/g),
    ].map(m => m[1] ?? '')
  }

  /** True once the emulator process has exited. */
  get hasExited(): boolean {
    return this.child.exitCode !== null || this.child.signalCode !== null
  }

  /** Let the emulation run (monitor `x`). */
  resume(): void {
    this.assertOpen()
    if (!this.running) this.monitor.resume()
    this.running = true
  }

  /** Read `length` bytes from `address`; leaves the machine stopped. */
  async readMemory(address: number, length: number): Promise<Uint8Array> {
    this.assertOpen()
    if (length <= 0) return new Uint8Array(0)
    checkRange(address, length)
    this.running = false
    try {
      return await this.monitor.memory(
        address,
        address + length - 1,
        this.deadline,
      )
    } catch (error) {
      throw this.failure(error)
    }
  }

  /**
   * Write `bytes` at `address` with `>` and read them back to confirm the
   * write; leaves the machine stopped. Throws if the read-back differs.
   */
  async writeMemory(address: number, bytes: Uint8Array): Promise<void> {
    this.assertOpen()
    if (bytes.length === 0) return
    checkRange(address, bytes.length)
    for (let i = 0; i < bytes.length; i += WRITE_CHUNK) {
      const chunk = bytes.subarray(i, i + WRITE_CHUNK)
      const prompts = this.running ? 2 : 1
      this.running = false
      try {
        await this.monitor.fill(address + i, chunk, prompts, this.deadline)
      } catch (error) {
        throw this.failure(error)
      }
      const back = await this.readMemory(address + i, chunk.length)
      for (let j = 0; j < chunk.length; j++)
        if (back[j] !== chunk[j])
          throw this.failure(
            new Error(`write to $${hex4(address + i + j)} did not stick`),
          )
    }
  }

  /** Raw screen RAM (`$0400`–`$07E7`), reverse-video bit included. */
  async readScreenCodes(): Promise<Uint8Array> {
    return this.readMemory(SCREEN_START, SCREEN_COLUMNS * SCREEN_ROWS)
  }

  /** Screen RAM decoded to 25 right-trimmed rows (see `screenCodeToText`). */
  async readScreen(): Promise<string[]> {
    return decodeScreen(await this.readScreenCodes())
  }

  /**
   * Poll `probe` until it returns something other than null, undefined or
   * false, letting the machine run between polls. Rejects after
   * `timeoutMs` (capped by the session's hard deadline). Leaves the machine
   * stopped when it resolves.
   */
  async waitFor<T>(
    probe: (
      session: this,
    ) => Promise<T | null | undefined | false> | T | null | undefined | false,
    timeoutMs: number = this.deadline - Date.now(),
  ): Promise<T> {
    const until = Math.min(this.deadline, Date.now() + timeoutMs)
    for (;;) {
      const value = await probe(this)
      if (value !== null && value !== undefined && value !== false) return value
      if (Date.now() >= until)
        throw this.failure(new Error(`waitFor timed out after ${timeoutMs} ms`))
      this.resume()
      await sleep(POLL_MS)
    }
  }

  /** Wait until `predicate` holds for the decoded screen; returns the rows. */
  async waitForScreen(
    predicate: (rows: readonly string[]) => boolean,
    timeoutMs?: number,
  ): Promise<string[]> {
    return this.waitFor(async s => {
      const rows = await s.readScreen()
      return predicate(rows) ? rows : null
    }, timeoutMs)
  }

  /**
   * Type MVP text (`$20`–`$5F`, `\n` for RETURN) as keyboard input at
   * runtime. Writes at most 10 PETSCII bytes at a time into the KERNAL
   * keyboard buffer once it is empty, and resolves when the last chunk has
   * been taken out of the buffer. The machine is running when it resolves.
   */
  async typeText(text: string): Promise<void> {
    await this.typeBytes(toPetscii(text))
  }

  /**
   * Type raw PETSCII key bytes, as {@link typeText} does for MVP text. Use
   * it for editor keys that have no MVP character, such as CLR (`$93`).
   * The machine is running when it resolves.
   */
  async typeBytes(bytes: Uint8Array): Promise<void> {
    for (let i = 0; i < bytes.length; i += KEYBUF_SIZE) {
      await this.waitForKeyboardBufferEmpty()
      const chunk = bytes.subarray(i, i + KEYBUF_SIZE)
      await this.writeMemory(KEYD, chunk)
      await this.writeMemory(NDX, Uint8Array.of(chunk.length))
      this.resume()
    }
    await this.waitForKeyboardBufferEmpty()
    this.resume()
  }

  /**
   * Install a BASIC program from a PRG image (Load_Address `$0801`, as made
   * by core's `assemblePrg`): write its bytes at `$0801` and set VARTAB,
   * ARYTAB and STREND to the byte after them, as `LOAD` would. Call while
   * BASIC is at `READY.`; leaves the machine stopped.
   */
  async installBasicProgram(image: Uint8Array): Promise<void> {
    const load = (image[0] ?? 0) | ((image[1] ?? 0) << 8)
    if (image.length < 4 || load !== BASIC_START)
      throw new Error(`not a BASIC PRG at $0801 (load address $${hex4(load)})`)
    const body = image.subarray(2)
    const end = BASIC_START + body.length
    await this.writeMemory(BASIC_START, body)
    const word = [end & 0xff, end >> 8]
    await this.writeMemory(VARTAB, Uint8Array.from([...word, ...word, ...word]))
  }

  /**
   * Quit the emulator (monitor `quit`, then SIGKILL if it has not exited
   * within 2 s). Safe to call more than once; always resolves.
   */
  close(): Promise<void> {
    this.closing ??= (async () => {
      clearTimeout(this.killer)
      if (!this.hasExited) {
        await this.monitor.quit()
        await Promise.race([this.exited, sleep(2_000)])
      }
      this.monitor.close()
      if (!this.hasExited) {
        this.child.kill('SIGKILL')
        await this.exited
      }
    })()
    return this.closing
  }

  private async waitForKeyboardBufferEmpty(): Promise<void> {
    await this.waitFor(async s => (await s.readMemory(NDX, 1))[0] === 0)
  }

  private assertOpen(): void {
    if (this.closing !== null) throw new Error('x64sc session is closed')
    if (this.hasExited) throw this.failure(new Error('x64sc has exited'))
  }

  /** Wrap an error with the hard-timeout flag and the emulator log. */
  private failure(error: unknown): Error {
    const why = this.timedOut ? 'hard timeout reached; ' : ''
    return new Error(
      `x64sc session failed: ${why}${messageOf(error)}\n--- x64sc output ---\n${this.logRef.text}`,
      { cause: error },
    )
  }
}

/**
 * Run `body` with a fresh session and always close it, whether `body`
 * resolves or throws.
 */
export async function withX64scSession<T>(
  body: (session: X64scSession) => Promise<T>,
  options?: X64scOptions,
): Promise<T> {
  const session = await X64scSession.start(options)
  try {
    return await body(session)
  } finally {
    await session.close()
  }
}

function checkRange(address: number, length: number): void {
  if (
    !Number.isInteger(address) ||
    !Number.isInteger(length) ||
    address < 0 ||
    address + length > 0x10000
  )
    throw new RangeError(
      `memory range $${address.toString(16)}+${length} is outside $0000-$FFFF`,
    )
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
