/**
 * Sample consistency (ocr-adapters Req 12.5): the committed Sample_Manifest
 * `corpus/ocr/sample.json` names an image whose Cache_Key, with the default
 * Tesseract Adapter_Identity and no options, is the manifest's key, and the
 * committed entry `corpus/ocr/<key>.json` parses and describes that image.
 * No Tesseract runs.
 */
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { cacheKey, parseCacheEntry, sha256Hex } from '../src/cache.ts'
import { tesseractIdentity } from '../src/tesseract.ts'
import { sniffMediaType } from '../src/types.ts'

const REPO_ROOT = new URL('../../../', import.meta.url)
const read = (path: string) => readFileSync(new URL(path, REPO_ROOT))

describe('the committed Sample_Manifest', () => {
  const manifest = JSON.parse(read('corpus/ocr/sample.json').toString('utf8'))
  const bytes = new Uint8Array(read(manifest.image))
  const mediaType = sniffMediaType(bytes)

  it('has the manifest fields', () => {
    expect(Object.keys(manifest).sort()).toEqual([
      'image',
      'key',
      'label',
      'note',
      'schemaVersion',
    ])
    expect(manifest.schemaVersion).toBe(1)
    expect(['synthetic', 'photo']).toContain(manifest.label)
    expect(mediaType).not.toBeNull()
  })

  it('names the Cache_Key of its image with the default Tesseract identity', async () => {
    if (mediaType === null) throw new Error(`${manifest.image} is not an image`)
    const key = await cacheKey({ bytes, mediaType }, tesseractIdentity(), {})
    expect(manifest.key).toBe(key)
  })

  it('points at a committed entry that parses and describes the image', async () => {
    const entry = parseCacheEntry(
      read(`corpus/ocr/${manifest.key}.json`).toString('utf8'),
    )
    expect(entry.key).toBe(manifest.key)
    expect(entry.identity).toEqual(tesseractIdentity())
    expect(entry.image).toEqual({
      sha256: await sha256Hex(bytes),
      byteLength: bytes.byteLength,
      mediaType,
    })
  })
})
