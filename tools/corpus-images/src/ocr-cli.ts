/**
 * `pnpm corpus:ocr`: regenerates the committed corpus OCR cache in
 * `corpus/ocr/` and the Sample_Manifest `corpus/ocr/sample.json`
 * (ocr-adapters Req 12.1–12.4).
 *
 * Runs the default Tesseract_Adapter, offline with the local model and the
 * Node codec, wrapped in a read-write Cached_Adapter over
 * `fileCacheStore('corpus/ocr')`. Paths resolve from this file, so the
 * command works from any directory:
 * `node --disable-warning=ExperimentalWarning tools/corpus-images/src/ocr-cli.ts`
 *
 * @packageDocumentation
 */
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { fileURLToPath } from 'node:url'
import { createCachedAdapter, createTesseractAdapter } from '@revenant/ocr'
import {
  fileCacheStore,
  nodeCodec,
  nodeTesseractPaths,
} from '@revenant/ocr/node'
import { CACHE_DIR, regenerateCorpusOcr, type CorpusAdapter } from './ocr.ts'

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const resolve = (path: string): string => join(REPO_ROOT, path)

const { exitCode } = await regenerateCorpusOcr({
  exists: path => existsSync(resolve(path)),
  readFile: async path => new Uint8Array(await readFile(resolve(path))),
  writeFile: async (path, text) => {
    await mkdir(dirname(resolve(path)), { recursive: true })
    await writeFile(resolve(path), text, 'utf8')
  },
  createAdapter: async (): Promise<CorpusAdapter> => {
    const tesseract = createTesseractAdapter({
      paths: nodeTesseractPaths(),
      codec: await nodeCodec(),
    })
    const cached = createCachedAdapter({
      store: fileCacheStore(resolve(CACHE_DIR)),
      inner: tesseract,
    })
    return {
      identity: cached.identity,
      get lastHit() {
        return cached.lastHit
      },
      provenance: () => cached.provenance(),
      recognize: (image, options) => cached.recognize(image, options),
      close: () => tesseract.close(),
    }
  },
  now: () => performance.now(),
  out: text => process.stdout.write(text),
  err: text => process.stderr.write(text),
})
process.exitCode = exitCode
