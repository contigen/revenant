/**
 * Corpus OCR regeneration tests (ocr-adapters Req 12.1–12.4) with injected
 * deps: an in-memory file system and the real Cached_Adapter over a memory
 * store and a counting fake inner adapter, so no Tesseract runs.
 */
import { describe, expect, it } from 'vitest'
import {
  cacheKey,
  createCachedAdapter,
  memoryCacheStore,
  parseCacheEntry,
  tesseractIdentity,
  type OcrAdapter,
  type OcrPage,
} from '@revenant/ocr'
import {
  PHOTOS,
  SAMPLE_MANIFEST,
  STRAIGHT_PHOTO,
  SYNTHETIC_IMAGE,
  SYNTHETIC_NOTE,
  regenerateCorpusOcr,
  type CorpusOcrDeps,
} from '../src/ocr.ts'

const PNG = (n: number) => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, n])
const JPEG = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, n])

const PAGE: OcrPage = {
  adapter: 'tesseract',
  rotationRadians: 0,
  lines: [
    {
      text: '10 X',
      confidence: [0.9, 0.9, 0.9, 0.9],
      bbox: { x0: 0, y0: 0, x1: 40, y1: 10 },
    },
  ],
}

function harness(files: Record<string, Uint8Array>) {
  const written = new Map<string, string>()
  const store = memoryCacheStore()
  const out: string[] = []
  const err: string[] = []
  let innerCalls = 0
  let closed = 0
  const inner: OcrAdapter = {
    identity: tesseractIdentity(),
    provenance: () => ({ 'tesseract.js': 'fake' }),
    recognize: async () => {
      innerCalls += 1
      return PAGE
    },
  }
  const deps: CorpusOcrDeps = {
    exists: path => path in files,
    readFile: async path => {
      const bytes = files[path]
      if (bytes === undefined) throw new Error(`ENOENT ${path}`)
      return bytes
    },
    writeFile: async (path, text) => {
      written.set(path, text)
    },
    createAdapter: async () => {
      const cached = createCachedAdapter({ store, inner })
      return {
        identity: cached.identity,
        get lastHit() {
          return cached.lastHit
        },
        provenance: () => cached.provenance(),
        recognize: (image, options) => cached.recognize(image, options),
        close: async () => {
          closed += 1
        },
      }
    },
    now: () => 0,
    out: text => out.push(text),
    err: text => err.push(text),
  }
  return {
    deps,
    written,
    store,
    out,
    err,
    get innerCalls() {
      return innerCalls
    },
    get closed() {
      return closed
    },
  }
}

const keyOf = (bytes: Uint8Array, mediaType: 'image/png' | 'image/jpeg') =>
  cacheKey({ bytes, mediaType }, tesseractIdentity(), {})

describe('regenerateCorpusOcr', () => {
  it('without the photo: prints the H2 message, keeps the sample synthetic and exits 0', async () => {
    const h = harness({ [SYNTHETIC_IMAGE]: PNG(1) })
    const result = await regenerateCorpusOcr(h.deps)
    const key = await keyOf(PNG(1), 'image/png')

    expect(result.exitCode).toBe(0)
    expect(h.err).toEqual([])
    expect(h.out.join('')).toContain(
      `${STRAIGHT_PHOTO} is missing (human stop H2): the sample stays synthetic`,
    )
    expect(h.written.get(SAMPLE_MANIFEST)).toBe(
      JSON.stringify(
        {
          image: SYNTHETIC_IMAGE,
          key,
          label: 'synthetic',
          note: SYNTHETIC_NOTE,
          schemaVersion: 1,
        },
        null,
        2,
      ) + '\n',
    )
    const entry = await h.store.get(key)
    expect(entry).toBeDefined()
    expect(parseCacheEntry(entry ?? '').page).toEqual(PAGE)
    expect(h.closed).toBe(1)
  })

  it('a second run is a cache hit and writes the same manifest', async () => {
    const h = harness({ [SYNTHETIC_IMAGE]: PNG(1) })
    await regenerateCorpusOcr(h.deps)
    const first = h.written.get(SAMPLE_MANIFEST)
    const again = await regenerateCorpusOcr(h.deps)
    expect(again.images.map(i => i.hit)).toEqual([true])
    expect(h.innerCalls).toBe(1)
    expect(h.written.get(SAMPLE_MANIFEST)).toBe(first)
  })

  it('with the photos: names straight.jpg with label photo and writes an entry per image', async () => {
    const files = {
      [SYNTHETIC_IMAGE]: PNG(1),
      [PHOTOS[0] as string]: JPEG(2),
      [PHOTOS[1] as string]: JPEG(3),
      [PHOTOS[2] as string]: JPEG(4),
    }
    const h = harness(files)
    const result = await regenerateCorpusOcr(h.deps)

    expect(result.exitCode).toBe(0)
    expect(result.images.map(i => [i.path, i.label])).toEqual([
      [SYNTHETIC_IMAGE, 'synthetic'],
      ...PHOTOS.map(p => [p, 'photo']),
    ])
    expect(h.store.size).toBe(4)
    expect(h.innerCalls).toBe(4)
    const manifest = JSON.parse(h.written.get(SAMPLE_MANIFEST) ?? '')
    expect(manifest).toMatchObject({
      image: STRAIGHT_PHOTO,
      label: 'photo',
      key: await keyOf(JPEG(2), 'image/jpeg'),
      schemaVersion: 1,
    })
    expect(manifest.note).toMatch(/not synthetic/)
    expect(h.out.join('')).not.toContain('H2): the sample stays synthetic')
  })

  it('exits 1 without a manifest when the synthetic render is missing', async () => {
    const h = harness({})
    const result = await regenerateCorpusOcr(h.deps)
    expect(result.exitCode).toBe(1)
    expect(h.err.join('')).toContain('pnpm corpus:render')
    expect(h.written.size).toBe(0)
  })

  it('exits 1 without a manifest when an image is not PNG, JPEG or WebP', async () => {
    const h = harness({
      [SYNTHETIC_IMAGE]: PNG(1),
      [STRAIGHT_PHOTO]: new Uint8Array([1, 2, 3]),
    })
    const result = await regenerateCorpusOcr(h.deps)
    expect(result.exitCode).toBe(1)
    expect(h.err.join('')).toContain(STRAIGHT_PHOTO)
    expect(h.written.size).toBe(0)
    expect(h.closed).toBe(1)
  })
})
