/**
 * Checksum and freshness checks for the committed Corpus_Artifacts
 * (Req 13.2, 13.3): `corpus/page.html`, `corpus/page.pdf` and
 * `corpus/truth.json`, generated from `corpus/game.bas` by `pnpm
 * corpus:typeset`.
 *
 * The regeneration options (input, dialect, output directory, name, truth
 * path and title) are read from the root `corpus:typeset` script rather than
 * repeated here or taken from `truth.json`. The script is what writes the
 * committed files (Req 13.1), so this is the only source that cannot drift
 * from it. Taking the title from `truth.json` would be circular: after a
 * title change in the script, the stale files would be regenerated with
 * their own stale title and the test would still pass.
 *
 * The source is read as bytes and decoded as Latin-1, and its SHA-256 is
 * taken over those bytes, as the typeset command does (Req 11.12, 10.2).
 */
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { describe, expect, it } from 'vitest'
import { computeC64Proofreader2, findDialect } from '@revenant/dialects'
import {
  buildTruth,
  layout,
  parseProgram,
  renderHtml,
  renderPdf,
  renderTruth,
  type TruthFile,
} from '../src/index.ts'

const ROOT = new URL('../../../', import.meta.url)
const REGENERATE = 'run `pnpm corpus:typeset` and commit the result'

/** Splits a shell command line on spaces, honouring double quotes. */
function shellWords(command: string): string[] {
  const words: string[] = []
  for (const m of command.matchAll(/"([^"]*)"|(\S+)/g)) {
    words.push(m[1] ?? m[2] ?? '')
  }
  return words
}

/** The typeset options of the root `corpus:typeset` script. */
interface ScriptOptions {
  readonly input: string
  readonly dialect: string
  readonly out: string
  readonly name: string
  readonly truth: string
  readonly title: string
}

function scriptOptions(): ScriptOptions {
  const pkg = JSON.parse(
    readFileSync(new URL('package.json', ROOT), 'utf8'),
  ) as { scripts?: Record<string, string> }
  const script = pkg.scripts?.['corpus:typeset']
  if (script === undefined) {
    throw new Error('the root package.json has no corpus:typeset script')
  }
  const words = shellWords(script)
  const at = words.indexOf('typeset')
  const input = words[at + 1]
  if (at < 0 || input === undefined) {
    throw new Error(`corpus:typeset does not run "typeset <file>": ${script}`)
  }
  const option = (flag: string): string => {
    const i = words.indexOf(flag)
    const value = i < 0 ? undefined : words[i + 1]
    if (value === undefined) {
      throw new Error(`corpus:typeset has no ${flag} <value>: ${script}`)
    }
    return value
  }
  return {
    input,
    dialect: option('--dialect'),
    out: option('--out'),
    name: option('--name'),
    truth: option('--truth'),
    title: option('--title'),
  }
}

const options = scriptOptions()
const fromRoot = (path: string): URL => new URL(path, ROOT)
const outPath = (ext: string): string => `${options.out}/${options.name}.${ext}`

const sourceBytes = readFileSync(fromRoot(options.input))
const programLines = parseProgram(sourceBytes.toString('latin1'))
const committedTruthBytes = readFileSync(fromRoot(options.truth))
const committedTruth = JSON.parse(
  committedTruthBytes.toString('utf8'),
) as TruthFile

/** Byte offset of the first difference, or -1 when the bytes are equal. */
function firstDifference(a: Uint8Array, b: Uint8Array): number {
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i
  return a.length === b.length ? -1 : n
}

/** Asserts that `fresh` equals the committed file's bytes. */
function expectFresh(path: string, fresh: Uint8Array | string): void {
  const actual =
    typeof fresh === 'string' ? new TextEncoder().encode(fresh) : fresh
  const committed = readFileSync(fromRoot(path))
  const at = firstDifference(actual, committed)
  expect(
    at,
    `${path} differs from a fresh render at byte ${at} ` +
      `(fresh ${actual.length} bytes, committed ${committed.length}); ${REGENERATE}`,
  ).toBe(-1)
}

describe('corpus artifacts', () => {
  it('uses the compute-c64-proofreader-2 dialect and corpus/game.bas (Req 13.1)', () => {
    expect(options.input).toBe('corpus/game.bas')
    expect(options.dialect).toBe(computeC64Proofreader2.id)
    expect(committedTruth.dialect, REGENERATE).toBe(computeC64Proofreader2.id)
  })

  it('has every truth code equal to computeC64Proofreader2.checksum(lineNo, text) (Req 13.2)', () => {
    const wrong = committedTruth.lines.filter(
      l => l.code !== computeC64Proofreader2.checksum(l.lineNo, l.text),
    )
    expect(wrong, REGENERATE).toEqual([])
  })

  it('has truth lines equal to the Program_Lines of corpus/game.bas, in order (Req 13.2)', () => {
    expect(
      committedTruth.lines.map(l => ({ lineNo: l.lineNo, text: l.text })),
      REGENERATE,
    ).toEqual(programLines.map(l => ({ lineNo: l.lineNo, text: l.text })))
  })

  it('regenerates HTML, PDF and truth byte-identical to the committed files (Req 13.3)', async () => {
    const dialect = findDialect(options.dialect)
    if (dialect === undefined) {
      throw new Error(`corpus:typeset names unknown dialect ${options.dialect}`)
    }
    const codeLength = dialect.checksum(0, '').length
    const page = layout(programLines, dialect, codeLength, options.title)
    const sha256 = createHash('sha256').update(sourceBytes).digest('hex')
    const truth = buildTruth(page, basename(options.input), sha256)

    expectFresh(outPath('html'), renderHtml(page))
    expectFresh(outPath('pdf'), await renderPdf(page))
    expectFresh(options.truth, renderTruth(truth))
  })
})
