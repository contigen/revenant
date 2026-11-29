/**
 * Helpers for the petcat parity test (Req 12.1, 12.4, 12.5).
 * See `docs/decisions.md` ("petcat case convention") for the case rule.
 */
import { spawnSync } from 'node:child_process'
import {
  accessSync,
  constants,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
  existsSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

/** Maximum wall-clock time for one petcat invocation (Req 12.5). */
export const PETCAT_TIMEOUT_MS = 10_000

/**
 * Find an executable `petcat` on `process.env.PATH` without spawning a shell.
 * Returns its absolute path, or null when none is found.
 */
export function findPetcat(): string | null {
  const entries = (process.env.PATH ?? '').split(delimiter)
  for (const dir of entries) {
    if (dir === '') continue
    const candidate = resolve(dir, 'petcat')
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
 * Convert MVP text to the case `petcat -w2` maps to unshifted PETSCII letters:
 * lowercase every `A`–`Z`, inside and outside quotes. Other characters are unchanged.
 */
export function toPetcatCase(text: string): string {
  return text.replace(/[A-Z]/g, c =>
    String.fromCharCode(c.charCodeAt(0) + 0x20),
  )
}

/** Error thrown when a petcat invocation fails (Req 12.5). */
export class PetcatError extends Error {
  readonly status: number | null
  readonly timedOut: boolean
  readonly stderr: string

  constructor(
    message: string,
    status: number | null,
    timedOut: boolean,
    stderr: string,
  ) {
    super(message)
    this.name = 'PetcatError'
    this.status = status
    this.timedOut = timedOut
    this.stderr = stderr
  }
}

/**
 * Tokenize `listing` (newline-separated lines, already in petcat case) with one
 * `petcat -w2 -o <out.prg> -- <in.lst>` run and return the PRG bytes.
 * Throws PetcatError on non-zero exit, timeout, or missing output PRG.
 */
export function runPetcat(
  listing: string,
  petcatPath: string | null = findPetcat(),
): Uint8Array {
  if (petcatPath === null)
    throw new PetcatError('petcat was not found on PATH', null, false, '')
  const dir = mkdtempSync(join(tmpdir(), 'revenant-petcat-'))
  try {
    const input = join(dir, 'in.lst')
    const output = join(dir, 'out.prg')
    writeFileSync(
      input,
      listing.endsWith('\n') ? listing : `${listing}\n`,
      'latin1',
    )
    const result = spawnSync(petcatPath, ['-w2', '-o', output, '--', input], {
      encoding: 'latin1',
      timeout: PETCAT_TIMEOUT_MS,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const stderr = result.stderr ?? ''
    const timedOut =
      (result.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT'
    if (timedOut) {
      throw new PetcatError(
        `petcat timed out after ${PETCAT_TIMEOUT_MS} ms; stderr: ${stderr}`,
        result.status,
        true,
        stderr,
      )
    }
    if (result.error) {
      throw new PetcatError(
        `petcat failed to run: ${result.error.message}; stderr: ${stderr}`,
        result.status,
        false,
        stderr,
      )
    }
    if (result.status !== 0) {
      const how =
        result.status === null
          ? `signal ${result.signal}`
          : `status ${result.status}`
      throw new PetcatError(
        `petcat exited with ${how}; stderr: ${stderr}`,
        result.status,
        false,
        stderr,
      )
    }
    const bytes = existsSync(output)
      ? new Uint8Array(readFileSync(output))
      : null
    if (bytes === null || bytes.length === 0) {
      throw new PetcatError(
        `petcat wrote no output PRG; stderr: ${stderr}`,
        result.status,
        false,
        stderr,
      )
    }
    return bytes
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
