/**
 * `fileCacheStore(dir)` (Req 10.7) in a temporary directory: `put` creates
 * the directory and writes `<dir>/<key>.json`, `get` reads it back, a
 * missing key resolves `undefined`, and a key that is not a safe file name
 * rejects with `config`. Needs neither the model nor canvas, so it never
 * skips.
 */
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fileCacheStore } from '../../src/node/index.ts'
import { OcrAdapterError } from '../../src/types.ts'

const KEY = 'a'.repeat(64)

describe('fileCacheStore', () => {
  let root: string
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'revenant-ocr-store-'))
  })
  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('resolves undefined for a missing key, even before the directory exists', async () => {
    const dir = join(root, 'absent')
    expect(await fileCacheStore(dir).get(KEY)).toBeUndefined()
    expect(existsSync(dir)).toBe(false)
  })

  it('creates the directory on put and round-trips the text', async () => {
    const dir = join(root, 'nested', 'cache')
    const store = fileCacheStore(dir)
    const json = '{\n  "schemaVersion": 1\n}\n'
    await store.put(KEY, json)
    expect(readFileSync(join(dir, `${KEY}.json`), 'utf8')).toBe(json)
    expect(await store.get(KEY)).toBe(json)
    expect(await fileCacheStore(dir).get('b'.repeat(64))).toBeUndefined()
  })

  it('rejects a key that is not a safe file name', async () => {
    const store = fileCacheStore(join(root, 'unsafe'))
    for (const key of ['', '../escape', 'a/b', 'a.b']) {
      await expect(store.get(key)).rejects.toSatisfy(
        e => e instanceof OcrAdapterError && e.kind === 'config',
      )
      await expect(store.put(key, '{}')).rejects.toSatisfy(
        e => e instanceof OcrAdapterError && e.kind === 'config',
      )
    }
    expect(existsSync(join(root, 'unsafe'))).toBe(false)
  })

  it('rejects other filesystem errors unchanged', async () => {
    // A directory where the entry file should be: reading it fails with EISDIR.
    const dir = join(root, 'clash')
    const key = 'c'.repeat(64)
    await mkdir(join(dir, `${key}.json`), { recursive: true })
    await expect(fileCacheStore(dir).get(key)).rejects.toHaveProperty(
      'code',
      'EISDIR',
    )
  })
})
