import { execFile } from 'node:child_process'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { describe, expect, it } from 'vitest'
import { COMMANDS, runCli } from '../src/dispatch.ts'
import type { Command } from '../src/dispatch.ts'
import type { CliIo } from '@revenant/typesetter-app/cli'

/** A fake I/O surface that records output and fails on any file access. */
function fakeIo() {
  const out: string[] = []
  const err: string[] = []
  const files: string[] = []
  const io: Omit<CliIo, 'argv'> = {
    readFile(path) {
      files.push(`read ${path}`)
      throw new Error('unexpected read')
    },
    mkdirp(path) {
      files.push(`mkdirp ${path}`)
    },
    writeFile(path) {
      files.push(`write ${path}`)
    },
    out: line => out.push(line),
    err: line => err.push(line),
  }
  return { io, out, err, files }
}

/** A command that records the argv it receives and returns `code`. */
function recording(code: number) {
  const seen: (readonly string[])[] = []
  const command: Command = {
    summary: 'records its arguments',
    run: async io => {
      seen.push(io.argv)
      io.out('ran')
      return code
    },
  }
  return { command, seen }
}

describe('runCli', () => {
  it('runs a known command with the remaining arguments and returns its code', async () => {
    const echo = recording(3)
    const f = fakeIo()
    expect(await runCli(['echo', 'a', '--b', 'c'], f.io, { echo: echo.command })).toBe(3)
    expect(echo.seen).toEqual([['a', '--b', 'c']])
    expect(f.out).toEqual(['ran'])
    expect(f.err).toEqual([])
  })

  it.each([[[]], [['bogus']], [['toString']], [['--version']]])(
    'prints usage listing every command to stderr and returns 2 for %j',
    async args => {
      const f = fakeIo()
      expect(await runCli(args, f.io)).toBe(2)
      expect(f.out).toEqual([])
      const text = f.err.join('\n')
      for (const name of Object.keys(COMMANDS)) expect(text).toContain(name)
      expect(text).toMatch(/Usage: revenant/)
    },
  )

  it.each(['--help', '-h'])('prints usage with exit codes to stdout for %s', async flag => {
    const f = fakeIo()
    expect(await runCli([flag], f.io)).toBe(0)
    expect(f.err).toEqual([])
    expect(f.out.join('\n')).toMatch(/typeset[\s\S]*Exit codes:[\s\S]*4 {2}internal error/)
    expect(f.files).toEqual([])
  })

  it('lists the repair command in the usage (ocr-adapters Req 13.11)', async () => {
    const f = fakeIo()
    expect(await runCli(['--help'], f.io)).toBe(0)
    expect(f.out.join('\n')).toMatch(/^ {2}repair +OCR a listing page/m)
    expect(f.files).toEqual([])
  })
  it('passes --help after a command to that command', async () => {
    const f = fakeIo()
    expect(await runCli(['typeset', '--help'], f.io)).toBe(0)
    expect(f.out.join('\n')).toMatch(/^Usage: revenant typeset/)
  })

  it('maps a throwing command to exit 4 with the error on stderr', async () => {
    const f = fakeIo()
    const boom: Command = {
      summary: 'throws',
      run: async () => {
        throw new Error('kaboom')
      },
    }
    expect(await runCli(['boom'], f.io, { boom })).toBe(4)
    expect(f.err.join('\n')).toMatch(/internal error in "boom": Error: kaboom/)
    expect(f.out).toEqual([])
  })
})

const execFileAsync = promisify(execFile)
const ROOT = fileURLToPath(new URL('../../..', import.meta.url))

describe('main.ts under type stripping', () => {
  it('runs typeset end to end and writes the HTML and PDF', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'revenant-cli-'))
    try {
      const input = join(dir, 'scratch.bas')
      const out = join(dir, 'out')
      await writeFile(input, '10 PRINT "HELLO"\n20 GOTO 10\n')
      const { stdout, stderr } = await execFileAsync(
        process.execPath,
        [
          '--disable-warning=ExperimentalWarning',
          'apps/cli/src/main.ts',
          'typeset',
          input,
          '--dialect',
          'compute-c64-proofreader-2',
          '--out',
          out,
        ],
        { cwd: ROOT, timeout: 30_000 },
      )
      expect(stderr).toBe('')
      expect(stdout.trim().split('\n')).toEqual([
        `wrote ${join(out, 'scratch.html')}`,
        `wrote ${join(out, 'scratch.pdf')}`,
      ])
      expect((await readdir(out)).sort()).toEqual(['scratch.html', 'scratch.pdf'])
      const pdf = await readFile(join(out, 'scratch.pdf'))
      expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-')
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }, 30_000)

  it('exits 2 for an unknown command', async () => {
    const run = execFileAsync(
      process.execPath,
      ['--disable-warning=ExperimentalWarning', 'apps/cli/src/main.ts', 'bogus'],
      { cwd: ROOT, timeout: 30_000 },
    )
    await expect(run).rejects.toMatchObject({ code: 2 })
  }, 30_000)
})
