/**
 * Example tests for the `repair` command (ocr-adapters Req 13.2–13.11, 16.1)
 * with a fake {@link RepairIo} and fake {@link RepairDeps}: no Tesseract, no
 * canvas, no filesystem and no network.
 *
 * Pages are built in memory from `corpus/truth.json`, the project's own
 * program: the whole program read correctly (exportable), or a few rows with
 * confusions (one the repair fixes, one outside the confusion map). The
 * header and footer are the typeset page's own furniture.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import {
  memoryCacheStore,
  rowString,
  sha256Hex,
  tesseractIdentity,
  type CacheStore,
  type FetchLike,
  type OcrAdapter,
  type OcrLine,
  type OcrPage,
  type TesseractAdapterOptions,
} from '@revenant/ocr'
import { formatRawLine } from '@revenant/repair'
import {
  REPAIR_USAGE,
  runRepair,
  type RepairDeps,
  type RepairIo,
  type RepairReport,
} from '../src/cli/repair.ts'

interface Truth {
  readonly lineNo: number
  readonly text: string
  readonly code: string
}

const truth = (
  JSON.parse(
    readFileSync(
      new URL('../../../corpus/truth.json', import.meta.url),
      'utf8',
    ),
  ) as { lines: Truth[] }
).lines

function truthLine(lineNo: number): Truth {
  const line = truth.find(t => t.lineNo === lineNo)
  if (line === undefined) throw new Error(`no truth line ${lineNo}`)
  return line
}

const ocrLine = (text: string): OcrLine => ({
  text,
  confidence: Array.from(text, () => 0.9),
  bbox: null,
})

/** The text of a row of `lineNo` as OCR reads it, with `find` misread as `misread`. */
function rowText(lineNo: number, find = '', misread = ''): string {
  const t = truthLine(lineNo)
  if (!t.text.includes(find)) throw new Error(`${find} not in ${lineNo}`)
  return `${t.lineNo} ${t.text.replace(find, misread)}     ${t.code}`
}

const HEADER = 'SEANCE - A REVENANT TYPE-IN'
const FOOTER = 'PAGE 1 OF 1'

const page = (texts: readonly string[]): OcrPage => ({
  adapter: 'tesseract',
  lines: texts.map(ocrLine),
  rotationRadians: 0,
})

/** Every truth row read correctly: an exportable page. */
const CLEAN_TEXTS = [HEADER, ...truth.map(t => rowText(t.lineNo)), FOOTER]
const CLEAN = page(CLEAN_TEXTS)
/** One correct row, one fixable confusion and one misread outside the map. */
const NEEDS_PERSON = page([
  HEADER,
  rowText(10),
  rowText(30, 'GOSUB', 'G0SUB'),
  rowText(210, 'NEXT T', 'NEXT Y'),
  FOOTER,
])
const NO_ROWS = page([HEADER, FOOTER])

const PNG = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4,
])
const IMAGE = 'photos/page.png'
const DIALECT = ['--dialect', dialect.id]
const API_KEY = 'sk-test-secret-key'
const VISION_ENV = {
  REVENANT_VISION_API_KEY: API_KEY,
  REVENANT_VISION_MODEL: 'test-model',
}

/** A fake {@link RepairIo} over an in-memory file map. */
function fakeIo(
  argv: readonly string[],
  files: Record<string, Uint8Array | string> = { [IMAGE]: PNG },
  unwritable: readonly string[] = [],
) {
  const out: string[] = []
  const err: string[] = []
  const written = new Map<string, Uint8Array | string>()
  const io: RepairIo = {
    argv,
    readFile(path) {
      const data = files[path]
      if (data === undefined) {
        throw new Error(`ENOENT: no such file or directory, open '${path}'`)
      }
      return typeof data === 'string' ? new TextEncoder().encode(data) : data
    },
    mkdirp() {},
    writeFile(path, data) {
      if (unwritable.includes(path)) {
        throw new Error(`EACCES: permission denied, open '${path}'`)
      }
      written.set(path, data)
    },
    out: line => out.push(line),
    err: line => err.push(line),
  }
  return { io, out, err, written }
}

interface FakeDepsOptions {
  readonly page?: OcrPage
  readonly env?: Record<string, string>
  readonly fetch?: FetchLike
  readonly stores?: Map<string, CacheStore>
  readonly brokenDirs?: readonly string[]
}

/** Fake {@link RepairDeps}: a Tesseract adapter answering `page`, memory stores per directory. */
function fakeDeps(o: FakeDepsOptions = {}) {
  const tesseractCalls: TesseractAdapterOptions[] = []
  let recognized = 0
  let closed = 0
  const stores = o.stores ?? new Map<string, CacheStore>()
  const fetch = vi.fn<FetchLike>(
    o.fetch ??
      (() => Promise.reject(new Error('the test fetch must not be called'))),
  )
  const deps: RepairDeps = {
    env: o.env ?? {},
    fetch,
    codec: () =>
      Promise.resolve({
        decode: () => Promise.reject(new Error('not used')),
        encodePng: () => Promise.reject(new Error('not used')),
      }),
    tesseractPaths: () => ({ langPath: '/models/eng', versions: {} }),
    fileStore(dir) {
      if (o.brokenDirs?.includes(dir)) {
        const fail = () =>
          Promise.reject(new Error(`ENOTDIR: not a directory, open '${dir}'`))
        return { get: fail, put: fail }
      }
      let store = stores.get(dir)
      if (store === undefined) {
        store = memoryCacheStore()
        stores.set(dir, store)
      }
      return store
    },
    createTesseract(options) {
      tesseractCalls.push(options)
      const adapter: OcrAdapter & { close(): Promise<void> } = {
        identity: tesseractIdentity(),
        provenance: () => ({ engine: 'fake' }),
        recognize: () => {
          recognized++
          return Promise.resolve(o.page ?? CLEAN)
        },
        close: () => {
          closed++
          return Promise.resolve()
        },
      }
      return adapter
    },
  }
  return {
    deps,
    fetch,
    stores,
    tesseractCalls,
    recognized: () => recognized,
    closed: () => closed,
  }
}

/** A fake vision endpoint answering `status` with a chat-completions body of `content`. */
function visionFetch(content: string, status = 200): FetchLike {
  return () =>
    Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      text: () =>
        Promise.resolve(
          status === 200
            ? JSON.stringify({ choices: [{ message: { content } }] })
            : `{"error":"rejected key ${API_KEY}"}`,
        ),
    })
}

describe('runRepair: --help', () => {
  it('prints the usage with every option, the environment variables and the exit codes', async () => {
    const { io, out } = fakeIo(['--help'])
    const { deps, fetch } = fakeDeps()
    expect(await runRepair(io, deps)).toBe(0)
    expect(out).toEqual([REPAIR_USAGE])
    for (const text of [
      '--dialect <id>',
      '--adapter <name>',
      '--cache <dir>',
      '--json <file>',
      '--help',
      dialect.id,
      'REVENANT_VISION_API_KEY',
      'REVENANT_VISION_MODEL',
      'REVENANT_VISION_BASE_URL',
      '  4  internal error',
    ]) {
      expect(REPAIR_USAGE).toContain(text)
    }
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('runRepair: results and exit codes 0 and 1', () => {
  it('exits 0 on an exportable page and closes the Tesseract adapter', async () => {
    const { io, out, err } = fakeIo([IMAGE, ...DIALECT])
    const fake = fakeDeps()
    expect(await runRepair(io, fake.deps)).toBe(0)
    expect(err).toEqual([])
    expect(out).toHaveLength(truth.length + 1)
    expect(out.at(-1)).toBe(
      `${truth.length} rows: ${truth.length} VERIFIED, 0 AMBIGUOUS, 0 UNRESOLVED; 2 lines dropped; adapter tesseract; exportable: yes`,
    )
    expect(fake.tesseractCalls).toEqual([
      expect.objectContaining({
        paths: { langPath: '/models/eng', versions: {} },
      }),
    ])
    expect(fake.tesseractCalls[0]?.codec).toBeDefined()
    expect(fake.closed()).toBe(1)
    expect(fake.fetch).not.toHaveBeenCalled()
  })

  it('exits 1 on a page that needs a person and prints before and after', async () => {
    const { io, out } = fakeIo([IMAGE, ...DIALECT])
    const fake = fakeDeps({ page: NEEDS_PERSON })
    expect(await runRepair(io, fake.deps)).toBe(1)
    const t30 = formatRawLine(truthLine(30))
    const read30 = rowString(ocrLine(rowText(30, 'GOSUB', 'G0SUB')))
    expect(out[0]).toMatch(/^ 1 VERIFIED {4}10 /)
    expect(out.slice(1, 3)).toEqual([
      ` 2 VERIFIED    before: ${read30}`,
      `               after:  ${t30}`,
    ])
    expect(out[3]).toMatch(/^ 3 UNRESOLVED .* {3}\(no-match\)$/)
    expect(out[4]).toBe(
      '3 rows: 2 VERIFIED, 0 AMBIGUOUS, 1 UNRESOLVED; 2 lines dropped; adapter tesseract; exportable: no',
    )
    expect(fake.closed()).toBe(1)
  })

  it('exits 1 for bytes that are not an image, before building an adapter', async () => {
    const { io, err } = fakeIo([IMAGE, ...DIALECT], { [IMAGE]: 'not a png' })
    const fake = fakeDeps()
    expect(await runRepair(io, fake.deps)).toBe(1)
    expect(err).toEqual([`repair: ${IMAGE} is not a PNG, JPEG or WebP image`])
    expect(fake.tesseractCalls).toEqual([])
  })

  it('exits 1 when no listing row is found and still closes the adapter', async () => {
    const { io, out, err } = fakeIo([IMAGE, ...DIALECT])
    const fake = fakeDeps({ page: NO_ROWS })
    expect(await runRepair(io, fake.deps)).toBe(1)
    expect(out).toEqual([])
    expect(err).toEqual([
      `repair: no listing rows found in ${IMAGE} (2 OCR lines dropped)`,
    ])
    expect(fake.closed()).toBe(1)
  })

  it('exits 1 on a cached miss without running Tesseract', async () => {
    const { io, err } = fakeIo([IMAGE, ...DIALECT, '--adapter', 'cached'])
    const fake = fakeDeps()
    expect(await runRepair(io, fake.deps)).toBe(1)
    expect(err).toHaveLength(1)
    expect(err[0]).toMatch(/^repair: OCR failed \(cache-miss\): /)
    expect(err[0]).toContain('--adapter tesseract --cache corpus/ocr')
    expect(fake.tesseractCalls).toEqual([])
    expect(fake.stores.has('corpus/ocr')).toBe(true)
  })

  it('fills a --cache directory with tesseract and answers from it with cached', async () => {
    const stores = new Map<string, CacheStore>()
    const first = fakeIo([IMAGE, ...DIALECT, '--cache', 'cache'])
    const tess = fakeDeps({ stores })
    expect(await runRepair(first.io, tess.deps)).toBe(0)
    expect(first.out.at(-1)).toContain('adapter tesseract (cache miss)')

    const again = fakeIo([IMAGE, ...DIALECT, '--cache', 'cache'])
    const tessAgain = fakeDeps({ stores })
    expect(await runRepair(again.io, tessAgain.deps)).toBe(0)
    expect(again.out.at(-1)).toContain('adapter tesseract (cache hit)')
    expect(tessAgain.recognized()).toBe(0)
    expect(tessAgain.closed()).toBe(1)

    const cached = fakeIo([
      IMAGE,
      ...DIALECT,
      '--adapter',
      'cached',
      '--cache',
      'cache',
    ])
    const cachedDeps = fakeDeps({ stores })
    expect(await runRepair(cached.io, cachedDeps.deps)).toBe(0)
    expect(cached.out.at(-1)).toContain('adapter tesseract (cache hit)')
    expect(cachedDeps.tesseractCalls).toEqual([])
  })
})

describe('runRepair: vision', () => {
  it('prints the notice naming the host before the one request, and reads the base URL', async () => {
    const { io, out, err } = fakeIo([IMAGE, ...DIALECT, '--adapter', 'vision'])
    const transcript = NEEDS_PERSON.lines.map(l => l.text).join('\n')
    let errAtRequest: string[] = []
    const fake = fakeDeps({
      env: {
        ...VISION_ENV,
        REVENANT_VISION_BASE_URL: 'http://localhost:8080/v1',
      },
      fetch: (url, init) => {
        errAtRequest = [...err]
        return visionFetch(transcript)(url, init)
      },
    })
    expect(await runRepair(io, fake.deps)).toBe(1)
    expect(fake.fetch).toHaveBeenCalledTimes(1)
    expect(fake.fetch.mock.calls[0]?.[0]).toBe(
      'http://localhost:8080/v1/chat/completions',
    )
    expect(errAtRequest).toEqual([
      `repair: sending the image ${IMAGE} to the vision endpoint at localhost:8080`,
    ])
    expect(out.at(-1)).toContain('adapter vision; exportable: no')
    expect(fake.tesseractCalls).toEqual([])
  })

  it('exits 1 on an http error and never prints the key', async () => {
    const { io, out, err } = fakeIo([IMAGE, ...DIALECT, '--adapter', 'vision'])
    const fake = fakeDeps({ env: VISION_ENV, fetch: visionFetch('', 401) })
    expect(await runRepair(io, fake.deps)).toBe(1)
    expect(fake.fetch).toHaveBeenCalledTimes(1)
    expect(err[0]).toContain('api.openai.com')
    expect(err[1]).toMatch(/^repair: OCR failed \(http\): .*HTTP 401/)
    expect([...out, ...err].join('\n')).not.toContain(API_KEY)
  })

  it.each([
    ['the key', { REVENANT_VISION_MODEL: 'test-model' }],
    ['the model', { REVENANT_VISION_API_KEY: API_KEY }],
    ['both', {}],
  ])('exits 2 without %s and never calls fetch', async (_name, env) => {
    const { io, err } = fakeIo([IMAGE, ...DIALECT, '--adapter', 'vision'])
    const fake = fakeDeps({ env, fetch: visionFetch('') })
    expect(await runRepair(io, fake.deps)).toBe(2)
    expect(err[0]).toMatch(/^repair: --adapter vision needs REVENANT_VISION_/)
    expect(err[1]).toBe(REPAIR_USAGE)
    expect(fake.fetch).not.toHaveBeenCalled()
  })
})

describe('runRepair: usage errors (exit 2)', () => {
  it.each([
    ['no image', [...DIALECT]],
    ['two images', [IMAGE, 'other.png', ...DIALECT]],
    ['no --dialect', [IMAGE]],
    ['an unknown dialect', [IMAGE, '--dialect', 'nope']],
    ['an unknown adapter', [IMAGE, ...DIALECT, '--adapter', 'nope']],
    ['an option without a value', [IMAGE, ...DIALECT, '--json']],
    ['an option followed by an option', [IMAGE, '--cache', ...DIALECT]],
    ['an unknown option', [IMAGE, ...DIALECT, '--fast']],
    ['a repeated option', [IMAGE, ...DIALECT, ...DIALECT]],
  ])(
    'exits 2 for %s with the problem and the usage on stderr',
    async (_name, argv) => {
      const { io, out, err } = fakeIo(argv)
      const fake = fakeDeps()
      expect(await runRepair(io, fake.deps)).toBe(2)
      expect(out).toEqual([])
      expect(err).toHaveLength(2)
      expect(err[0]).toMatch(/^repair: /)
      expect(err[1]).toBe(REPAIR_USAGE)
      expect(fake.tesseractCalls).toEqual([])
    },
  )
})

describe('runRepair: I/O errors (exit 3)', () => {
  it('exits 3 when the image cannot be read', async () => {
    const { io, err } = fakeIo(['missing.png', ...DIALECT])
    expect(await runRepair(io, fakeDeps().deps)).toBe(3)
    expect(err).toEqual([
      "repair: missing.png: ENOENT: no such file or directory, open 'missing.png'",
    ])
  })

  it('exits 3 when the report cannot be written', async () => {
    const { io, err } = fakeIo(
      [IMAGE, ...DIALECT, '--json', 'out/report.json'],
      undefined,
      ['out/report.json'],
    )
    const fake = fakeDeps()
    expect(await runRepair(io, fake.deps)).toBe(3)
    expect(err).toEqual([
      "repair: out/report.json: EACCES: permission denied, open 'out/report.json'",
    ])
    expect(fake.closed()).toBe(1)
  })

  it('exits 3 when the cache directory cannot be read', async () => {
    const { io, err } = fakeIo([IMAGE, ...DIALECT, '--cache', 'broken'])
    const fake = fakeDeps({ brokenDirs: ['broken'] })
    expect(await runRepair(io, fake.deps)).toBe(3)
    expect(err).toEqual([
      "repair: cache broken: ENOTDIR: not a directory, open 'broken'",
    ])
    expect(fake.closed()).toBe(1)
  })
})

describe('runRepair: --json report', () => {
  it('writes the image, adapter, dialect, dropped lines, rows and repair', async () => {
    const { io, out, written } = fakeIo([
      IMAGE,
      ...DIALECT,
      '--json',
      'out/report.json',
    ])
    expect(await runRepair(io, fakeDeps({ page: NEEDS_PERSON }).deps)).toBe(1)
    expect(out.at(-1)).toBe('wrote out/report.json')
    const text = written.get('out/report.json')
    expect(typeof text).toBe('string')
    const report = JSON.parse(text as string) as RepairReport
    expect(report.schemaVersion).toBe(1)
    expect(report.image).toEqual({
      path: IMAGE,
      sha256: await sha256Hex(PNG),
      byteLength: PNG.byteLength,
      mediaType: 'image/png',
    })
    expect(report.adapter).toEqual({ ...tesseractIdentity(), cache: 'none' })
    expect(report.dialect).toBe(dialect.id)
    expect(report.dropped).toEqual([
      { index: 0, reason: 'no-line-number', text: HEADER },
      { index: 4, reason: 'no-line-number', text: FOOTER },
    ])
    expect(report.lines.map(l => l.status)).toEqual([
      'VERIFIED',
      'VERIFIED',
      'UNRESOLVED',
    ])
    expect(report.lines[1]?.after).toBe(formatRawLine(truthLine(30)))
    expect(report.lines[2]?.unresolvedReason).toBe('no-match')
    expect(report.summary).toEqual({
      verified: 2,
      ambiguous: 0,
      unresolved: 1,
      dropped: 2,
      exportable: false,
    })
    expect(report.repair.lines).toHaveLength(3)
  })
})
