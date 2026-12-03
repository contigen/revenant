/**
 * Corpus OCR regeneration behind `pnpm corpus:ocr` (ocr-adapters Req 12.1–12.4).
 *
 * {@link regenerateCorpusOcr} runs one adapter (in production the default
 * Tesseract_Adapter with the Node codec, wrapped in a read-write
 * Cached_Adapter over `fileCacheStore('corpus/ocr')`) on the Synthetic_Render
 * and on each photo of the printed page that exists, then writes the
 * Sample_Manifest `corpus/ocr/sample.json`. The manifest names
 * `corpus/photos/straight.jpg` once that photo exists (human stop H2) and the
 * Synthetic_Render until then.
 *
 * File access, the adapter factory, the clock and the output are injected,
 * so the tests run every path without Tesseract or a file system. Paths are
 * repository-relative; the caller's deps resolve them.
 *
 * @packageDocumentation
 */
import {
  cacheKey,
  canonicalJson,
  sniffMediaType,
  type OcrAdapter,
} from '@revenant/ocr'

/** The Synthetic_Render written by `pnpm corpus:render`. */
export const SYNTHETIC_IMAGE = 'corpus/synthetic/page-1.png'
/** The photo that becomes the sample once it exists (H2). */
export const STRAIGHT_PHOTO = 'corpus/photos/straight.jpg'
/** The photos of the printed page, in the order they are read. */
export const PHOTOS: readonly string[] = [
  STRAIGHT_PHOTO,
  'corpus/photos/skewed.jpg',
  'corpus/photos/dim.jpg',
]
/** The cache directory of the committed entries. */
export const CACHE_DIR = 'corpus/ocr'
/** The Sample_Manifest. */
export const SAMPLE_MANIFEST = `${CACHE_DIR}/sample.json`

export const SYNTHETIC_NOTE = `SYNTHETIC render of corpus/page.pdf, not a photo; replaced by ${STRAIGHT_PHOTO} after H2`
export const PHOTO_NOTE =
  'Photo of the printed corpus/page.pdf (H2), not synthetic'

/** The Sample_Manifest (Req 12.4). */
export interface SampleManifest {
  readonly schemaVersion: 1
  readonly image: string
  readonly label: 'synthetic' | 'photo'
  readonly key: string
  readonly note: string
}

/** A cached adapter, as built by {@link CorpusOcrDeps.createAdapter}. */
export type CorpusAdapter = OcrAdapter & {
  /** Whether the last `recognize` was answered from the cache. */
  readonly lastHit: boolean | undefined
  /** Releases the inner adapter (the Tesseract worker). */
  close(): Promise<void>
}

export interface CorpusOcrDeps {
  /** Whether the repository-relative file exists. */
  exists(path: string): boolean
  readFile(path: string): Promise<Uint8Array>
  writeFile(path: string, text: string): Promise<void>
  /** Builds the adapter; called once, and only when there is an image to read. */
  createAdapter(): Promise<CorpusAdapter>
  /** Milliseconds from an arbitrary origin, used only for the printed timing. */
  now(): number
  out(text: string): void
  err(text: string): void
}

/** One image read by a run. */
export interface CorpusOcrImage {
  readonly path: string
  readonly label: 'synthetic' | 'photo'
  readonly key: string
  readonly hit: boolean
  readonly lines: number
}

export interface CorpusOcrResult {
  readonly exitCode: 0 | 1
  readonly images: readonly CorpusOcrImage[]
  readonly manifest?: SampleManifest
}

/** The manifest text: canonical JSON with two-space indent and a final newline. */
export function serializeManifest(m: SampleManifest): string {
  return canonicalJson(m, 2) + '\n'
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Regenerates the committed corpus OCR (Req 12.1–12.4).
 *
 * Reads the Synthetic_Render, then each of {@link PHOTOS} that exists,
 * through one adapter with no options, printing per image its label, path,
 * Cache_Key, cache hit or miss, line count and time. Then writes
 * {@link SAMPLE_MANIFEST} naming {@link STRAIGHT_PHOTO} (label `photo`) when
 * it exists and the Synthetic_Render (label `synthetic`) otherwise; in the
 * second case it prints that the photo is missing (H2) and the sample stays
 * synthetic. The adapter is closed before returning.
 *
 * Resolves exit code 0 on success and 1, with the reason on `err` and no
 * manifest written, when the Synthetic_Render is missing, an image is not
 * PNG, JPEG or WebP, or reading, recognising or writing fails.
 */
export async function regenerateCorpusOcr(
  deps: CorpusOcrDeps,
): Promise<CorpusOcrResult> {
  if (!deps.exists(SYNTHETIC_IMAGE)) {
    deps.err(
      `corpus:ocr: ${SYNTHETIC_IMAGE} is missing; run pnpm corpus:render first\n`,
    )
    return { exitCode: 1, images: [] }
  }
  const targets: { path: string; label: 'synthetic' | 'photo' }[] = [
    { path: SYNTHETIC_IMAGE, label: 'synthetic' },
    ...PHOTOS.filter(p => deps.exists(p)).map(path => ({
      path,
      label: 'photo' as const,
    })),
  ]

  const images: CorpusOcrImage[] = []
  let adapter: CorpusAdapter | undefined
  let current = SYNTHETIC_IMAGE
  try {
    adapter = await deps.createAdapter()
    for (const { path, label } of targets) {
      current = path
      const bytes = await deps.readFile(path)
      const mediaType = sniffMediaType(bytes)
      if (mediaType === null) {
        throw new Error('the file is not a PNG, JPEG or WebP image')
      }
      const image = { bytes, mediaType }
      const key = await cacheKey(image, adapter.identity, {})
      const started = deps.now()
      const page = await adapter.recognize(image, {})
      const seconds = (deps.now() - started) / 1000
      const hit = adapter.lastHit === true
      images.push({ path, label, key, hit, lines: page.lines.length })
      deps.out(
        `${label === 'synthetic' ? 'SYNTHETIC' : 'PHOTO'} ${path}\n` +
          `  key:   ${key}\n` +
          `  cache: ${hit ? 'hit' : 'miss, written'} ${CACHE_DIR}/${key}.json\n` +
          `  lines: ${page.lines.length} in ${seconds.toFixed(1)} s (adapter ${adapter.identity.id})\n`,
      )
    }

    const straight = images.find(i => i.path === STRAIGHT_PHOTO)
    const sample = straight ?? images[0]
    if (sample === undefined) throw new Error('no image was read')
    const manifest: SampleManifest = {
      schemaVersion: 1,
      image: sample.path,
      label: sample.label,
      key: sample.key,
      note: sample.label === 'photo' ? PHOTO_NOTE : SYNTHETIC_NOTE,
    }
    current = SAMPLE_MANIFEST
    await deps.writeFile(SAMPLE_MANIFEST, serializeManifest(manifest))
    deps.out(
      `sample: ${SAMPLE_MANIFEST} -> ${manifest.image} (${manifest.label})\n`,
    )
    if (straight === undefined) {
      deps.out(
        `${STRAIGHT_PHOTO} is missing (human stop H2): the sample stays synthetic\n`,
      )
    }
    return { exitCode: 0, images, manifest }
  } catch (error) {
    deps.err(`corpus:ocr: ${current}: ${message(error)}\n`)
    return { exitCode: 1, images }
  } finally {
    await adapter?.close()
  }
}
