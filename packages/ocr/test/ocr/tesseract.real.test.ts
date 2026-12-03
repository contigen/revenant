/**
 * Real, offline Tesseract run on the SYNTHETIC render (Req 4.2, 15.11, 16.2).
 *
 * Recognises `corpus/synthetic/page-1.png` (a render of `corpus/page.pdf`,
 * not a photo; task 11.1) with the default config, the Node codec and the
 * local model, while the project's network guard blocks fetch, sockets and
 * DNS in this thread and in tesseract.js's worker thread. Only the page
 * contract is asserted, never accuracy: WASM builds differ by CPU (design
 * VERIFY 5). The timing and line counts are printed, labelled synthetic.
 *
 * Skips with a reason when the model, canvas or the render is absent.
 */
import { existsSync, readFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { afterAll, describe, expect, it } from 'vitest'
import { computeC64Proofreader2 } from '@revenant/dialects'
import { selectRows } from '../../src/rows.ts'
import {
  createTesseractAdapter,
  type TesseractAdapter,
} from '../../src/tesseract.ts'
import { checkOcrPage } from '../../src/types.ts'
import {
  canvasAvailable,
  nodeCodec,
  nodeTesseractPaths,
  tesseractModelAvailable,
} from '../../src/node/index.ts'
import { NETWORK_GUARD } from './setup-network-guard.ts'

const SYNTHETIC = new URL('../../../../corpus/synthetic/page-1.png', import.meta.url)

const model = tesseractModelAvailable()
const canvas = await canvasAvailable()
const rendered = existsSync(SYNTHETIC)
const reason = !model
  ? 'the Tesseract model files do not resolve'
  : !canvas
    ? '@napi-rs/canvas does not load on this machine'
    : !rendered
      ? 'corpus/synthetic/page-1.png not rendered yet, task 11.1'
      : undefined

describe.skipIf(reason !== undefined)(
  `real Tesseract on the SYNTHETIC render${reason === undefined ? '' : ` (skipped: ${reason})`}`,
  () => {
    let adapter: TesseractAdapter | undefined
    afterAll(async () => {
      await adapter?.close()
    })

    it('reads the page offline and meets the page contract', async () => {
      expect((globalThis as Record<PropertyKey, unknown>)[NETWORK_GUARD]).toBe(
        'main',
      )
      const paths = nodeTesseractPaths()
      expect(isAbsolute(paths.langPath)).toBe(true)
      expect(existsSync(join(paths.langPath, 'eng.traineddata.gz'))).toBe(true)

      adapter = createTesseractAdapter({ paths, codec: await nodeCodec() })
      const bytes = new Uint8Array(readFileSync(SYNTHETIC))
      const started = performance.now()
      const page = await adapter.recognize({ bytes, mediaType: 'image/png' })
      const seconds = (performance.now() - started) / 1000

      expect(checkOcrPage(page)).toEqual([])
      const { rows, dropped } = selectRows(page, computeC64Proofreader2)
      expect(rows.length).toBeGreaterThan(0)

      console.log(
        `SYNTHETIC render (not a photo): Tesseract ${paths.versions['tesseract.js']} ` +
          `read ${page.lines.length} lines in ${seconds.toFixed(1)} s ` +
          `(worker start included); selectRows kept ${rows.length}, dropped ${dropped.length}; ` +
          `rotation ${page.rotationRadians.toFixed(4)} rad`,
      )
    })
  },
)
