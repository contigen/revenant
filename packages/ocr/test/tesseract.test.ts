/**
 * Tesseract adapter example tests (ocr-adapters Req 4.1, 4.3, 4.4, 4.6,
 * 5.1–5.3, 5.9, 6.1, 6.2, 6.8, 16.2; tasks.md 5.3).
 *
 * Every adapter here gets a fake `createWorker` that records what it is
 * given, so no real Tesseract runs (the real run is in `test/ocr/`). The
 * conversion of Tesseract output is covered by Property 8; here a fixed
 * one-line result is enough. `globalThis.fetch` is replaced by a guard that
 * throws, so a network call would fail the test.
 */
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { ImageCodec, Raster } from '../src/image.ts'
import {
  BROWSER_ASSETS,
  DEFAULT_TESSERACT_CONFIG,
  MVP_WHITELIST,
  browserTesseractPaths,
  createTesseractAdapter,
  tesseractIdentity,
  type CreateWorkerLike,
  type TesseractAdapterOptions,
  type TesseractPageData,
  type TesseractPaths,
  type TesseractWorkerLike,
} from '../src/tesseract.ts'
import { OcrAdapterError, checkOcrPage, type OcrImage } from '../src/types.ts'
import { installFetchGuard, type FetchGuard } from './helpers/fakes.ts'

const VERSIONS = {
  'tesseract.js': '7.0.0',
  'tesseract.js-core': '7.0.0',
  '@tesseract.js-data/eng': '1.0.0',
}
const PATHS: TesseractPaths = {
  langPath: '/models/lang',
  versions: VERSIONS,
}
const JPEG: OcrImage = {
  bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]),
  mediaType: 'image/jpeg',
}
/** What the fake codec's `encodePng` returns. */
const ENCODED = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9,
])

/** A one-line Tesseract result: `10 X`, symbols at 90. */
const RESULT: TesseractPageData = {
  blocks: [
    {
      paragraphs: [
        {
          lines: [
            {
              text: '10 X\n',
              confidence: 80,
              bbox: { x0: 1, y0: 2, x1: 30, y1: 12 },
              words: [
                { symbols: [{ confidence: 90 }, { confidence: 90 }] },
                { symbols: [{ confidence: 90 }] },
              ],
            },
          ],
        },
      ],
    },
  ],
  rotateRadians: 0.01,
}

type WorkerEvent =
  | {
      op: 'create'
      lang: string
      oem: number
      options: Record<string, unknown>
    }
  | { op: 'setParameters'; params: Record<string, string> }
  | { op: 'recognize'; image: Uint8Array; options: unknown; output: unknown }
  | { op: 'terminate' }

interface FakeWorkerFactory {
  readonly createWorker: CreateWorkerLike
  readonly events: WorkerEvent[]
  /** How many workers were created. */
  readonly created: () => number
}

/**
 * A fake `createWorker`. `recognize` answers with `RESULT`, or throws while
 * `failRecognize` returns true.
 */
function fakeWorkers(
  failRecognize: () => boolean = () => false,
): FakeWorkerFactory {
  const events: WorkerEvent[] = []
  let created = 0
  const createWorker: CreateWorkerLike = async (lang, oem, options) => {
    created++
    events.push({ op: 'create', lang, oem, options })
    const worker: TesseractWorkerLike = {
      async setParameters(params) {
        events.push({ op: 'setParameters', params })
      },
      async recognize(image, opts, output) {
        events.push({ op: 'recognize', image, options: opts, output })
        if (failRecognize()) throw new Error('wasm abort')
        return { data: RESULT }
      },
      async terminate() {
        events.push({ op: 'terminate' })
      },
    }
    return worker
  }
  return { createWorker, events, created: () => created }
}

interface FakeCodec extends ImageCodec {
  readonly log: string[]
  readonly encoded: Raster[]
}

/**
 * A fake codec: `decode` gives a `width` × `height` raster of one coloured
 * pixel value (or throws), and `encodePng` records its raster and returns
 * {@link ENCODED}.
 */
function fakeCodec(
  o: { width?: number; height?: number; failDecode?: boolean } = {},
): FakeCodec {
  const log: string[] = []
  const encoded: Raster[] = []
  const width = o.width ?? 2
  const height = o.height ?? 3
  return {
    log,
    encoded,
    async decode(image) {
      log.push(`decode ${image.mediaType}`)
      if (o.failDecode === true) throw new Error('not an image')
      const data = new Uint8ClampedArray(width * height * 4)
      for (let i = 0; i < data.length; i += 4) {
        // Alternate dark red and light blue pixels, so binarisation has two classes.
        const dark = (i / 4) % 2 === 0
        data.set(dark ? [120, 10, 10, 255] : [200, 220, 250, 255], i)
      }
      return { width, height, data }
    },
    async encodePng(raster) {
      log.push('encodePng')
      encoded.push(raster)
      return ENCODED
    },
  }
}

function adapterWith(
  workers: FakeWorkerFactory,
  extra: Partial<TesseractAdapterOptions> = {},
) {
  return createTesseractAdapter({
    paths: PATHS,
    createWorker: workers.createWorker,
    ...extra,
  })
}

function eventsOf<K extends WorkerEvent['op']>(
  events: readonly WorkerEvent[],
  op: K,
): Extract<WorkerEvent, { op: K }>[] {
  return events.filter((e): e is Extract<WorkerEvent, { op: K }> => e.op === op)
}

/** The `user_defined_dpi` set before each `recognize`. */
function dpiPerCall(events: readonly WorkerEvent[]): (string | undefined)[] {
  const out: (string | undefined)[] = []
  let dpi: string | undefined
  for (const e of events) {
    if (e.op === 'setParameters' && 'user_defined_dpi' in e.params) {
      dpi = e.params.user_defined_dpi
    }
    if (e.op === 'recognize') out.push(dpi)
  }
  return out
}

/** Runs `body` and returns the `OcrAdapterError` it rejects with. */
async function rejection(body: () => unknown): Promise<OcrAdapterError> {
  try {
    await body()
  } catch (e) {
    expect(e).toBeInstanceOf(OcrAdapterError)
    return e as OcrAdapterError
  }
  throw new Error('expected an OcrAdapterError')
}

let guard: FetchGuard
beforeEach(() => {
  guard = installFetchGuard()
})
afterEach(() => {
  expect(guard.attempts).toEqual([])
  guard.restore()
})

describe('createTesseractAdapter: worker and settings', () => {
  it('creates one worker lazily with the offline options, OEM 1 and eng (Req 4.1, 16.2)', async () => {
    const workers = fakeWorkers()
    const adapter = adapterWith(workers, {
      paths: { ...PATHS, workerPath: '/w/worker.min.js', corePath: '/w/core' },
    })
    expect(workers.created()).toBe(0)
    await adapter.recognize(JPEG)
    await adapter.recognize(JPEG)
    expect(workers.created()).toBe(1)

    const [create] = eventsOf(workers.events, 'create')
    expect(create).toMatchObject({ lang: 'eng', oem: 1 })
    expect(create!.options).toMatchObject({
      langPath: '/models/lang',
      workerPath: '/w/worker.min.js',
      corePath: '/w/core',
      cacheMethod: 'none',
      gzip: true,
    })
    expect(typeof create!.options.logger).toBe('function')
    for (const value of Object.values(create!.options)) {
      if (typeof value === 'string') expect(value).not.toMatch(/^https?:/i)
    }
  })

  it('leaves workerPath and corePath unset when the paths have none', async () => {
    const workers = fakeWorkers()
    await adapterWith(workers).recognize(JPEG)
    const options = eventsOf(workers.events, 'create')[0]!.options
    expect(Object.hasOwn(options, 'workerPath')).toBe(false)
    expect(Object.hasOwn(options, 'corePath')).toBe(false)
  })

  it('sets PSM 6, the MVP whitelist and preserve_interword_spaces once (Req 5.1)', async () => {
    const workers = fakeWorkers()
    await adapterWith(workers).recognize(JPEG)
    const [first] = eventsOf(workers.events, 'setParameters')
    expect(first!.params).toEqual({
      tessedit_pageseg_mode: '6',
      tessedit_char_whitelist: MVP_WHITELIST,
      preserve_interword_spaces: '1',
    })
    expect(MVP_WHITELIST).toHaveLength(64)
    expect(MVP_WHITELIST[0]).toBe(' ')
    expect(MVP_WHITELIST.at(-1)).toBe('_')
  })

  it('asks for blocks with rotateAuto and converts them (Req 5.1, 5.4)', async () => {
    const workers = fakeWorkers()
    const page = await adapterWith(workers).recognize(JPEG)
    const [call] = eventsOf(workers.events, 'recognize')
    expect(call!.options).toEqual({ rotateAuto: true })
    expect(call!.output).toEqual({ blocks: true, text: false })
    expect(page).toEqual({
      adapter: 'tesseract',
      lines: [
        {
          text: '10 X',
          confidence: [0.9, 0.9, 0.9, 0.9],
          bbox: { x0: 1, y0: 2, x1: 30, y1: 12 },
        },
      ],
      rotationRadians: 0.01,
    })
    expect(checkOcrPage(page)).toEqual([])
  })

  it('passes rotateAuto false from the config', async () => {
    const workers = fakeWorkers()
    const config = { ...DEFAULT_TESSERACT_CONFIG, rotateAuto: false }
    await adapterWith(workers, { config }).recognize(JPEG)
    expect(eventsOf(workers.events, 'recognize')[0]!.options).toEqual({
      rotateAuto: false,
    })
  })

  it('puts every setting in the identity and the versions in provenance (Req 4.6, 5.1)', () => {
    const adapter = adapterWith(fakeWorkers())
    expect(adapter.identity).toEqual({
      id: 'tesseract',
      config: {
        lang: 'eng',
        model: '4.0.0_best_int',
        oem: 1,
        psm: 6,
        whitelist: MVP_WHITELIST,
        preserveInterwordSpaces: true,
        rotateAuto: true,
        binarize: false,
      },
    })
    expect(adapter.identity).toEqual(tesseractIdentity())
    expect(adapter.provenance()).toEqual({
      'tesseract.js': '7.0.0',
      'tesseract.js-core': '7.0.0',
      langData: '@tesseract.js-data/eng@1.0.0 4.0.0_best_int',
    })
  })

  it('refuses a URL or empty langPath with a config error', () => {
    for (const langPath of ['https://cdn.example/lang', '//cdn/lang', '']) {
      expect(() =>
        createTesseractAdapter({
          paths: { ...PATHS, langPath },
          createWorker: fakeWorkers().createWorker,
        }),
      ).toThrow(expect.objectContaining({ kind: 'config' }))
    }
  })

  it('refuses a URL or empty workerPath or corePath with a config error (Req 16.2)', () => {
    const bad = ['http://cdn.example/x', 'HTTPS://cdn.example/x', '//cdn/x', '']
    for (const key of ['workerPath', 'corePath'] as const) {
      for (const value of bad) {
        const workers = fakeWorkers()
        expect(() =>
          createTesseractAdapter({
            paths: { ...PATHS, [key]: value },
            createWorker: workers.createWorker,
          }),
        ).toThrow(expect.objectContaining({ kind: 'config' }))
        expect(workers.created()).toBe(0)
      }
    }
  })
})

describe('createTesseractAdapter: image preparation and DPI', () => {
  it('passes the bytes unchanged and sets no DPI without a codec (Req 6.2)', async () => {
    const workers = fakeWorkers()
    await adapterWith(workers).recognize(JPEG)
    expect(eventsOf(workers.events, 'recognize')[0]!.image).toBe(JPEG.bytes)
    expect(dpiPerCall(workers.events)).toEqual(['0'])
  })

  it('sets user_defined_dpi from the options (Req 5.2)', async () => {
    const workers = fakeWorkers()
    const adapter = adapterWith(workers, { codec: fakeCodec({ height: 3508 }) })
    await adapter.recognize(JPEG, { dpi: 150 })
    await adapterWith(workers).recognize(JPEG, { dpi: 600 })
    expect(dpiPerCall(workers.events)).toEqual(['150', '600'])
  })

  it('estimates the DPI from the image height with a codec (Req 5.3)', async () => {
    const workers = fakeWorkers()
    await adapterWith(workers, {
      codec: fakeCodec({ height: 3508 }),
    }).recognize(JPEG)
    // 3508 / 11.69 = 300.09
    expect(dpiPerCall(workers.events)).toEqual(['300'])
    await adapterWith(workers, { codec: fakeCodec({ height: 10 }) }).recognize(
      JPEG,
    )
    expect(dpiPerCall(workers.events)).toEqual(['300', '70'])
  })

  it('decodes, grays and encodes, and hands the PNG to the worker (Req 6.1)', async () => {
    const workers = fakeWorkers()
    const codec = fakeCodec()
    await adapterWith(workers, { codec }).recognize(JPEG)
    expect(codec.log).toEqual(['decode image/jpeg', 'encodePng'])
    expect(eventsOf(workers.events, 'recognize')[0]!.image).toBe(ENCODED)
    const raster = codec.encoded[0]!
    expect([raster.width, raster.height]).toEqual([2, 3])
    // round(0.299 * 120 + 0.587 * 10 + 0.114 * 10) = 43
    expect(Array.from(raster.data.slice(0, 4))).toEqual([43, 43, 43, 255])
  })

  it('binarises only when the config asks (Req 6.1)', async () => {
    const plain = fakeCodec()
    await adapterWith(fakeWorkers(), { codec: plain }).recognize(JPEG)
    // The two gray levels of the fake image: 43 and 217.
    const gray = plain.encoded[0]!.data.filter((_, i) => i % 4 === 0)
    expect(new Set(gray)).toEqual(new Set([43, 217]))

    const codec = fakeCodec()
    const config = { ...DEFAULT_TESSERACT_CONFIG, binarize: true }
    await adapterWith(fakeWorkers(), { codec, config }).recognize(JPEG)
    const red = codec.encoded[0]!.data.filter((_, i) => i % 4 === 0)
    expect(new Set(red)).toEqual(new Set([0, 255]))
  })

  it('rejects a dpi outside 70–1200 with a config error before any work', async () => {
    const workers = fakeWorkers()
    const error = await rejection(() =>
      adapterWith(workers).recognize(JPEG, { dpi: 69 }),
    )
    expect(error.kind).toBe('config')
    expect(workers.events).toEqual([])
  })
})

describe('createTesseractAdapter: errors and close', () => {
  it('rejects with decode when the codec cannot decode (Req 6.8)', async () => {
    const workers = fakeWorkers()
    const error = await rejection(() =>
      adapterWith(workers, {
        codec: fakeCodec({ failDecode: true }),
      }).recognize(JPEG),
    )
    expect(error.kind).toBe('decode')
    expect(error.cause).toBeInstanceOf(Error)
    expect(workers.created()).toBe(0)
  })

  it('rejects with engine when the worker fails, then starts a new worker', async () => {
    let fail = true
    const workers = fakeWorkers(() => fail)
    const adapter = adapterWith(workers)
    const error = await rejection(() => adapter.recognize(JPEG))
    expect(error.kind).toBe('engine')
    expect(error.message).toContain('wasm abort')
    expect(eventsOf(workers.events, 'terminate')).toHaveLength(1)

    fail = false
    const page = await adapter.recognize(JPEG)
    expect(page.lines).toHaveLength(1)
    expect(workers.created()).toBe(2)
  })

  it('rejects with engine when the worker cannot be created', async () => {
    const adapter = createTesseractAdapter({
      paths: PATHS,
      createWorker: async () => {
        throw new Error('no core')
      },
    })
    expect((await rejection(() => adapter.recognize(JPEG))).kind).toBe('engine')
  })

  it('runs concurrent calls one at a time, each with its own DPI', async () => {
    const workers = fakeWorkers()
    const adapter = adapterWith(workers)
    await Promise.all([
      adapter.recognize(JPEG, { dpi: 100 }),
      adapter.recognize(JPEG, { dpi: 200 }),
      adapter.recognize(JPEG),
    ])
    expect(dpiPerCall(workers.events)).toEqual(['100', '200', '0'])
    expect(workers.created()).toBe(1)
  })

  it('terminates the worker on close, then rejects recognize with config (Req 5.9)', async () => {
    const workers = fakeWorkers()
    const adapter = adapterWith(workers)
    const before = adapter.recognize(JPEG)
    await adapter.close()
    expect((await before).lines).toHaveLength(1)
    expect(eventsOf(workers.events, 'terminate')).toHaveLength(1)

    const error = await rejection(() => adapter.recognize(JPEG))
    expect(error.kind).toBe('config')
    await adapter.close()
    expect(workers.created()).toBe(1)
    expect(eventsOf(workers.events, 'terminate')).toHaveLength(1)
  })
})

describe('browserTesseractPaths (Req 4.3, 4.4)', () => {
  it.each([
    ['/', '/'],
    ['/assets', '/assets/'],
    ['/a/b/', '/a/b/'],
  ])('puts every path under %s', (assetBase, prefix) => {
    const paths = browserTesseractPaths(assetBase, VERSIONS)
    expect(paths).toEqual({
      workerPath: `${prefix}tesseract/worker.min.js`,
      corePath: `${prefix}tesseract/core`,
      langPath: `${prefix}tesseract/lang`,
      versions: VERSIONS,
    })
  })

  it.each(['https://x', '//cdn', 'rel', '', '/\\cdn'])(
    'rejects %j with a config error',
    assetBase => {
      expect(() => browserTesseractPaths(assetBase, VERSIONS)).toThrow(
        expect.objectContaining({ kind: 'config' }),
      )
    },
  )

  it('targets the files the browser paths point at', () => {
    const targets = BROWSER_ASSETS.map(a => a.to)
    expect(targets).toContain('tesseract/worker.min.js')
    expect(targets).toContain('tesseract/lang/eng.traineddata.gz')
    for (const build of ['', 'simd-', 'relaxedsimd-']) {
      expect(targets).toContain(
        `tesseract/core/tesseract-core-${build}lstm.wasm.js`,
      )
    }
    expect(
      targets.filter(t => t.startsWith('tesseract/licenses/')),
    ).toHaveLength(2)
  })
})

describe('BROWSER_ASSETS sources', () => {
  // `tesseract.js-core` is a dependency of `tesseract.js`, not of this
  // package, so it resolves from `tesseract.js`'s own folder.
  const own = createRequire(import.meta.url)
  const fromTesseract = createRequire(own.resolve('tesseract.js/package.json'))
  function packageDir(name: string): string {
    const resolve = name === 'tesseract.js-core' ? fromTesseract : own
    return dirname(resolve.resolve(`${name}/package.json`))
  }

  it.each(BROWSER_ASSETS.map(a => a.from))(
    '%s resolves under node_modules',
    from => {
      const parts = from.split('/')
      const nameLength = from.startsWith('@') ? 2 : 1
      const name = parts.slice(0, nameLength).join('/')
      const file = join(packageDir(name), ...parts.slice(nameLength))
      expect(file).toContain('node_modules')
      expect(existsSync(file)).toBe(true)
    },
  )
})
