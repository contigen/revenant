/**
 * Checks on the `@revenant/ocr` barrel (Req 1.4, 2.1): every public value is
 * re-exported, module-internal constants are not, Node loads the package by
 * name with type stripping alone (no build step), and importing it loads
 * neither tesseract.js nor `@napi-rs/canvas` (tesseract.js is imported
 * lazily, on the first `recognize` that uses the default worker).
 */
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import * as ocr from '../src/index.ts'

const RUNTIME_EXPORTS = [
  'BROWSER_ASSETS',
  'DEFAULT_TESSERACT_CONFIG',
  'DEFAULT_VISION_BASE_URL',
  'MVP_WHITELIST',
  'OcrAdapterError',
  'VISION_PROMPT',
  'VISION_PROMPT_VERSION',
  'applyOrientation',
  'binarize',
  'browserTesseractPaths',
  'cacheKey',
  'canonicalJson',
  'checkOcrPage',
  'compareWithTruth',
  'createCachedAdapter',
  'createKeyStore',
  'createTesseractAdapter',
  'createVisionAdapter',
  'digitLikeSet',
  'estimateDpi',
  'fromTesseractPage',
  'grayscale',
  'jpegOrientation',
  'levenshtein',
  'memoryCacheStore',
  'otsuThreshold',
  'parseCacheEntry',
  'parseTranscript',
  'rowString',
  'selectRows',
  'serializeCacheEntry',
  'sha256Hex',
  'sniffMediaType',
  'tesseractIdentity',
  'validateRecognizeOptions',
] as const

const packageDir = fileURLToPath(new URL('..', import.meta.url))

/** Runs an ES module script with Node from `packages/ocr`. */
function runNode(script: string) {
  return spawnSync(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', '--input-type=module', '-e', script],
    { cwd: packageDir, encoding: 'utf8' },
  )
}

describe('index barrel', () => {
  it('exposes exactly the public values', () => {
    expect(Object.keys(ocr).sort()).toEqual([...RUNTIME_EXPORTS].sort())
  })

  it('re-exports the public functions and the error class', () => {
    const callables = RUNTIME_EXPORTS.filter(name => !/^[A-Z_]+$/.test(name))
    for (const name of callables) {
      expect(typeof ocr[name], name).toBe('function')
    }
    expect(ocr.OcrAdapterError.prototype).toBeInstanceOf(Error)
  })

  it('does not expose module-internal constants', () => {
    for (const name of [
      'MIN_DPI',
      'MAX_DPI',
      'TESSERACT_ADAPTER_ID',
      'TESSERACT_PACKAGES',
      'DEFAULT_VISION_DETAIL',
      'DEFAULT_KEY_STORAGE_KEY',
    ]) {
      expect(name in ocr, name).toBe(false)
    }
  })

  it('loads by package name under Node type stripping', () => {
    const result = runNode(
      "import('@revenant/ocr').then(m => console.log(Object.keys(m).sort().join(',')))",
    )
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    expect(result.stdout.trim()).toBe([...RUNTIME_EXPORTS].sort().join(','))
  })

  it('loads neither tesseract.js nor @napi-rs/canvas at import time (Req 1.4)', () => {
    // A resolve hook records every dependency module Node loads. Importing
    // tesseract.js afterwards is the control that shows the hook sees it.
    const script = `
      import { registerHooks } from 'node:module'
      const seen = []
      registerHooks({
        resolve(specifier, context, next) {
          const result = next(specifier, context)
          if (/\\/node_modules\\/.*(?:tesseract|@napi-rs)/.test(result.url)) seen.push(result.url)
          return result
        },
      })
      await import('@revenant/ocr')
      const atImport = seen.length
      await import('tesseract.js')
      console.log(JSON.stringify({ atImport, afterControl: seen.length }))
    `
    const result = runNode(script)
    expect(result.stderr).toBe('')
    expect(result.status).toBe(0)
    const counts = JSON.parse(result.stdout) as {
      atImport: number
      afterControl: number
    }
    expect(counts.atImport).toBe(0)
    expect(counts.afterControl).toBeGreaterThan(0)
  })
})
