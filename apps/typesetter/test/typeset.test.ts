import { describe, expect, it } from 'vitest'
import { runTypeset } from '../src/cli/typeset.ts'
import { fakeIo } from './helpers/fake-io.ts'

const DIALECT = 'compute-c64-proofreader-2'

const bytes = (s: string) => new TextEncoder().encode(s)
const GOOD = bytes('10 PRINT "HELLO"\n20 GOTO 10\n')

describe('runTypeset', () => {
  it('writes HTML, PDF and truth and prints one line per file', async () => {
    const f = fakeIo(
      [
        'in/game.bas',
        '--dialect',
        DIALECT,
        '--out',
        'out',
        '--truth',
        'out/truth.json',
      ],
      { 'in/game.bas': GOOD },
    )
    expect(await runTypeset(f.io)).toBe(0)
    expect([...f.written.keys()]).toEqual([
      'out/game.html',
      'out/game.pdf',
      'out/truth.json',
    ])
    expect(f.out).toEqual([
      'wrote out/game.html',
      'wrote out/game.pdf',
      'wrote out/truth.json',
    ])
    expect(f.err).toEqual([])
    // Only the named input is read (Req 11.11); CliIo has no stdin to read.
    expect(f.calls.filter(c => c.startsWith('read '))).toEqual([
      'read in/game.bas',
    ])
    expect(f.written.get('out/game.html')).toContain('GAME')
    const pdf = f.written.get('out/game.pdf') as Uint8Array
    expect(new TextDecoder().decode(pdf.subarray(0, 5))).toBe('%PDF-')
    const truth = JSON.parse(f.written.get('out/truth.json') as string)
    expect(truth.program).toBe('GAME')
    expect(truth.provenance.source).toBe('game.bas')
    expect(truth.lines.map((l: { lineNo: number }) => l.lineNo)).toEqual([
      10, 20,
    ])
  })

  it('reports an invalid program as path:line: kind and writes nothing', async () => {
    const f = fakeIo(['p.bas', '--dialect', DIALECT, '--out', 'out'], {
      'p.bas': bytes('10 PRINT\n5 END\n'),
    })
    expect(await runTypeset(f.io)).toBe(1)
    expect(f.err).toEqual([expect.stringMatching(/^p\.bas:2: line-order: /)])
    expect(f.calls).toEqual(['read p.bas'])
  })

  it('reports a non-MVP byte at its own column (Latin-1 decode)', async () => {
    const f = fakeIo(['p.bas', '--dialect', DIALECT, '--out', 'out'], {
      'p.bas': new Uint8Array([...bytes('10 PRINT "'), 0xe9, ...bytes('"\n')]),
    })
    expect(await runTypeset(f.io)).toBe(1)
    expect(f.err[0]).toMatch(/^p\.bas:1: charset: /)
    expect(f.calls).toEqual(['read p.bas'])
  })

  it.each([
    [[]],
    [['p.bas', '--out', 'out']],
    [['p.bas', '--dialect', 'nope', '--out', 'out']],
    [['p.bas', '--dialect', DIALECT]],
    [['p.bas', '--dialect', DIALECT, '--out', 'out', '--bogus']],
    [['p.bas', '--dialect', DIALECT, '--out', 'out', '--name', 'a/b']],
    [['p.bas', '--dialect', DIALECT, '--out', 'out', '--title', ' X']],
    [['1p.bas', '--dialect', DIALECT, '--out', 'out']],
  ])('rejects bad arguments %j with exit 2 and no I/O', async argv => {
    const f = fakeIo(argv, { 'p.bas': GOOD, '1p.bas': GOOD })
    expect(await runTypeset(f.io)).toBe(2)
    expect(f.err.length).toBeGreaterThan(0)
    expect(f.calls).toEqual([])
  })

  it('prints usage with exit codes for --help', async () => {
    const f = fakeIo(['--help'])
    expect(await runTypeset(f.io)).toBe(0)
    expect(f.out.join('\n')).toMatch(/Exit codes:/)
    expect(f.calls).toEqual([])
  })

  it('maps a read failure and a write failure to exit 3', async () => {
    const missing = fakeIo(['gone.bas', '--dialect', DIALECT, '--out', 'out'])
    expect(await runTypeset(missing.io)).toBe(3)
    expect(missing.err[0]).toMatch(/gone\.bas: ENOENT/)

    const f = fakeIo(['p.bas', '--dialect', DIALECT, '--out', 'out'], {
      'p.bas': GOOD,
    })
    f.io.writeFile = () => {
      throw new Error('EACCES: permission denied')
    }
    expect(await runTypeset(f.io)).toBe(3)
    expect(f.err[0]).toMatch(/out\/p\.html: EACCES/)
  })

  it('rethrows an unexpected error for the dispatcher to map to exit 4', async () => {
    const f = fakeIo(['p.bas', '--dialect', DIALECT, '--out', 'out'], {
      'p.bas': GOOD,
    })
    f.io.out = () => {
      throw new Error('internal: stdout broke')
    }
    await expect(runTypeset(f.io)).rejects.toThrow('internal: stdout broke')
    expect(f.err).toEqual([])
  })
})
