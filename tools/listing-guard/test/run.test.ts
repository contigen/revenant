/**
 * Unit tests for the Guard_CLI's argument handling, file selection and
 * reporting, run through {@link runGuard} with fake {@link GuardDeps}: an
 * in-memory file tree and a scripted `git`, so no real file system or git is
 * touched (design.md "Testing Strategy"; Req 11.1–11.7).
 *
 * Flagged fixtures are built at run time, so this file contains no
 * listing-shaped lines of its own.
 */
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { HINT, MAX_REPORTED_LINES, runGuard, USAGE } from '../src/run.ts'
import type { GuardDeps } from '../src/run.ts'
import { LISTING_THRESHOLD } from '../src/scan.ts'

/** Fake repository root. `resolve` keeps it absolute on every platform. */
const CWD = resolve('/repo')

const STAGED_ARGS = ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']
const ALL_ARGS = ['ls-files', '-z']
const STATUS_ARGS = ['status', '--porcelain', '--untracked-files=all', '-z']

/** A file's content, or `'dir'` for a directory. */
type Entry = string | Uint8Array | 'dir'

interface FakeOptions {
  /** Repository-relative (or absolute) path → entry. */
  readonly files?: Readonly<Record<string, Entry>>
  /** `args.join(' ')` → stdout, or an Error to throw. */
  readonly git?: Readonly<Record<string, string | Error>>
  readonly stdin?: string
}

interface Fake {
  readonly deps: GuardDeps
  readonly out: string[]
  readonly err: string[]
  readonly gitCalls: string[][]
  /** Absolute paths whose full text was read, i.e. the files scanned. */
  readonly read: string[]
}

function fakeDeps(options: FakeOptions = {}): Fake {
  const tree = new Map<string, Entry>()
  for (const [path, entry] of Object.entries(options.files ?? {})) {
    tree.set(resolve(CWD, path), entry)
  }
  const out: string[] = []
  const err: string[] = []
  const gitCalls: string[][] = []
  const read: string[] = []
  const bytesOf = (absPath: string): Uint8Array => {
    const entry = tree.get(absPath)
    if (entry === undefined || entry === 'dir') throw new Error(`not a file: ${absPath}`)
    return typeof entry === 'string' ? new TextEncoder().encode(entry) : entry
  }
  const deps: GuardDeps = {
    cwd: CWD,
    readStdin: () => Promise.resolve(options.stdin ?? ''),
    git: (args) => {
      gitCalls.push([...args])
      const result = options.git?.[args.join(' ')]
      if (result === undefined) throw new Error(`unexpected git ${args.join(' ')}`)
      if (result instanceof Error) throw result
      return result
    },
    stat: (absPath) => {
      const entry = tree.get(absPath)
      if (entry === undefined) return 'missing'
      return entry === 'dir' ? 'other' : 'file'
    },
    readHead: (absPath, bytes) => bytesOf(absPath).subarray(0, bytes),
    readText: (absPath) => {
      read.push(absPath)
      return new TextDecoder().decode(bytesOf(absPath))
    },
    out: (line) => out.push(line),
    err: (line) => err.push(line),
  }
  return { deps, out, err, gitCalls, read }
}

/** Absolute fake paths for repository-relative ones. */
function abs(...paths: string[]): string[] {
  return paths.map((path) => resolve(CWD, path))
}

/** NUL-separated git output. */
function nul(...entries: string[]): string {
  return entries.map((entry) => `${entry}\0`).join('')
}

/** `count` Listing_Line lines, numbered 10, 20, …, built at run time. */
function listingText(count: number): string {
  const code = ['A', 'B'].join('')
  return Array.from({ length: count }, (_, i) => `${(i + 1) * 10} PRINT "X" ${code}`).join('\n')
}

const PLAIN = 'export const answer = 42\n'

describe('runGuard: file selection by mode (Req 11.1–11.3)', () => {
  it('scans each named path, resolved against cwd', async () => {
    const fake = fakeDeps({ files: { 'a.md': PLAIN, 'src/b.ts': PLAIN } })
    expect(await runGuard(['a.md', 'src/b.ts'], fake.deps)).toBe(0)
    expect(fake.read).toEqual(abs('a.md', 'src/b.ts'))
    expect(fake.gitCalls).toEqual([])
    expect(fake.out).toEqual(['listing-guard: ok, scanned 2 file(s)'])
    expect(fake.err).toEqual([])
  })

  it('--staged scans the added, copied, modified or renamed files in the index', async () => {
    const fake = fakeDeps({
      files: { 'a.md': PLAIN, 'b.ts': PLAIN },
      git: { [STAGED_ARGS.join(' ')]: nul('a.md', 'b.ts') },
    })
    expect(await runGuard(['--staged'], fake.deps)).toBe(0)
    expect(fake.gitCalls).toEqual([STAGED_ARGS])
    expect(fake.read).toEqual(abs('a.md', 'b.ts'))
    expect(fake.out).toEqual(['listing-guard: ok, scanned 2 file(s)'])
  })

  it('--all scans each file from git ls-files', async () => {
    const fake = fakeDeps({
      files: { 'a.md': PLAIN, 'dir/c.ts': PLAIN },
      git: { [ALL_ARGS.join(' ')]: nul('a.md', 'dir/c.ts') },
    })
    expect(await runGuard(['--all'], fake.deps)).toBe(0)
    expect(fake.gitCalls).toEqual([ALL_ARGS])
    expect(fake.read).toEqual(abs('a.md', 'dir/c.ts'))
  })
})

describe('runGuard --hook (Req 11.4)', () => {
  it('scans a path from a flat payload and names its key, keeping the first key per file', async () => {
    const fake = fakeDeps({
      files: { 'src/a.ts': PLAIN },
      stdin: JSON.stringify({ path: 'src/a.ts', again: 'src/a.ts', note: 'not a file' }),
    })
    expect(await runGuard(['--hook'], fake.deps)).toBe(0)
    expect(fake.gitCalls).toEqual([])
    expect(fake.read).toEqual(abs('src/a.ts'))
    expect(fake.out).toEqual(['listing-guard: ok, scanned 1 file(s): src/a.ts (from path)'])
  })

  it('names a dotted key path for a nested payload', async () => {
    const fake = fakeDeps({
      files: { 'docs/x.md': PLAIN },
      stdin: JSON.stringify({ event: 'save', a: { b: 'docs/x.md' } }),
    })
    expect(await runGuard(['--hook'], fake.deps)).toBe(0)
    expect(fake.out).toEqual(['listing-guard: ok, scanned 1 file(s): docs/x.md (from a.b)'])
  })

  it('names indexed key paths for an array, and (root) for a bare string', async () => {
    const arrayFake = fakeDeps({
      files: { 'x.md': PLAIN, 'y.md': PLAIN },
      stdin: JSON.stringify({ files: ['x.md', 'y.md'] }),
    })
    expect(await runGuard(['--hook'], arrayFake.deps)).toBe(0)
    expect(arrayFake.out).toEqual([
      'listing-guard: ok, scanned 2 file(s): x.md (from files[0]), y.md (from files[1])',
    ])

    const rootFake = fakeDeps({ files: { 'x.md': PLAIN }, stdin: JSON.stringify('x.md') })
    expect(await runGuard(['--hook'], rootFake.deps)).toBe(0)
    expect(rootFake.out).toEqual(['listing-guard: ok, scanned 1 file(s): x.md (from (root))'])
  })

  it('accepts an absolute path inside the repository', async () => {
    const fake = fakeDeps({
      files: { 'a.md': PLAIN },
      stdin: JSON.stringify({ filePath: resolve(CWD, 'a.md') }),
    })
    expect(await runGuard(['--hook'], fake.deps)).toBe(0)
    expect(fake.out).toEqual(['listing-guard: ok, scanned 1 file(s): a.md (from filePath)'])
  })

  it('ignores paths outside the repository and falls back to git status', async () => {
    const outside = resolve(CWD, '..', 'elsewhere', 'big.md')
    const fake = fakeDeps({
      files: { [outside]: listingText(LISTING_THRESHOLD + 2), 'a.md': PLAIN },
      stdin: JSON.stringify({ path: outside, rel: '../elsewhere/big.md', root: '.' }),
      git: { [STATUS_ARGS.join(' ')]: nul(' M a.md') },
    })
    expect(await runGuard(['--hook'], fake.deps)).toBe(0)
    expect(fake.gitCalls).toEqual([STATUS_ARGS])
    expect(fake.read).toEqual(abs('a.md'))
    expect(fake.out).toEqual(['listing-guard: ok, scanned 1 file(s): a.md (from git status)'])
  })

  it.each([
    ['invalid JSON', '{"path": '],
    ['empty STDIN', ''],
    ['whitespace-only STDIN', ' \n'],
  ])('falls back to git status on %s', async (_label, stdin) => {
    const fake = fakeDeps({
      files: { 'a.md': PLAIN, 'b.md': PLAIN, 'new.md': PLAIN, 'old.md': PLAIN, 'added.md': PLAIN },
      stdin,
      git: {
        [STATUS_ARGS.join(' ')]: nul(' M a.md', 'M  b.md', '?? new.md', 'R  moved.md', 'old.md', 'A  added.md'),
      },
    })
    expect(await runGuard(['--hook'], fake.deps)).toBe(0)
    expect(fake.gitCalls).toEqual([STATUS_ARGS])
    // Modified in either column and untracked are scanned; a rename's original
    // path entry and an added-only file are not.
    expect(fake.read).toEqual(abs('a.md', 'b.md', 'new.md'))
    expect(fake.out).toEqual([
      'listing-guard: ok, scanned 3 file(s): a.md (from git status), b.md (from git status), new.md (from git status)',
    ])
  })

  it('scans each file inside a new untracked directory via --untracked-files=all', async () => {
    const fake = fakeDeps({
      files: { 'tools/new': 'dir', 'tools/new/file.md': listingText(LISTING_THRESHOLD), 'tools/new/b.ts': PLAIN },
      stdin: '',
      git: { [STATUS_ARGS.join(' ')]: nul('?? tools/new/file.md', '?? tools/new/b.ts') },
    })
    expect(await runGuard(['--hook'], fake.deps)).toBe(1)
    expect(fake.gitCalls).toEqual([STATUS_ARGS])
    expect(fake.read).toEqual(abs('tools/new/file.md', 'tools/new/b.ts'))
    expect(fake.err[0]).toMatch(/^listing-guard: tools\/new\/file\.md: listing 10 lines /)
  })
})

describe('runGuard: skipped files (Req 11.5)', () => {
  it('skips missing paths, directories and files with a NUL in the first bytes, without a finding', async () => {
    const binary = new TextEncoder().encode(`\0${listingText(LISTING_THRESHOLD + 2)}`)
    const fake = fakeDeps({ files: { 'a.md': PLAIN, dir: 'dir', 'image.png': binary } })
    expect(await runGuard(['missing.md', 'dir', 'image.png', 'a.md'], fake.deps)).toBe(0)
    expect(fake.read).toEqual(abs('a.md'))
    expect(fake.err).toEqual([])
    expect(fake.out).toEqual(['listing-guard: ok, scanned 1 file(s)'])
  })
})

describe('runGuard: findings (Req 11.6)', () => {
  it('reports path, kind, count, threshold and at most 5 line numbers, no content, then the hint, and exits 1', async () => {
    const count = LISTING_THRESHOLD + 2
    const fake = fakeDeps({ files: { 'docs/big.md': listingText(count), 'a.md': PLAIN } })
    expect(await runGuard(['docs/big.md', 'a.md'], fake.deps)).toBe(1)
    expect(fake.err).toEqual([
      `listing-guard: docs/big.md: listing ${count} lines (threshold ${LISTING_THRESHOLD}), first at lines 1, 2, 3, 4, 5`,
      HINT,
    ])
    expect(MAX_REPORTED_LINES).toBe(5)
    for (const line of fake.err) expect(line).not.toContain('PRINT')
    expect(fake.out).toEqual([])
  })
})

describe('runGuard: invalid arguments and git failures (Req 11.7)', () => {
  it.each([
    ['no mode', []],
    ['two modes', ['--staged', '--all']],
    ['a path and a flag', ['a.md', '--hook']],
    ['a repeated flag', ['--all', '--all']],
    ['an unknown flag', ['--nope']],
  ])('exits 2 with the reason and usage for %s', async (_label, argv) => {
    const fake = fakeDeps({ files: { 'a.md': PLAIN } })
    expect(await runGuard(argv, fake.deps)).toBe(2)
    expect(fake.err).toHaveLength(2)
    expect(fake.err[0]).toMatch(/^listing-guard: \S/)
    expect(fake.err[1]).toBe(USAGE)
    expect(fake.out).toEqual([])
    expect(fake.gitCalls).toEqual([])
  })

  it('names the unknown flag', async () => {
    const fake = fakeDeps()
    await runGuard(['--nope'], fake.deps)
    expect(fake.err[0]).toBe('listing-guard: unknown option "--nope"')
  })

  it.each([
    ['--all', ALL_ARGS],
    ['--staged', STAGED_ARGS],
    ['--hook', STATUS_ARGS],
  ])('exits 2 naming the command when git throws in %s mode', async (flag, args) => {
    const fake = fakeDeps({ git: { [args.join(' ')]: new Error('fatal: not a git repository\n') } })
    expect(await runGuard([flag], fake.deps)).toBe(2)
    expect(fake.err).toEqual([`listing-guard: git ${args.join(' ')} failed: fatal: not a git repository`])
    expect(fake.out).toEqual([])
  })
})
