/**
 * Cached end-to-end test of the `repair` command (ocr-adapters Req 13.1,
 * 13.3, 12.5): `runRepair` with the real {@link nodeRepairDeps} on the image
 * the Sample_Manifest (`corpus/ocr/sample.json`) names, with
 * `--adapter cached` over the committed `corpus/ocr` cache.
 *
 * No Tesseract runs and no image is decoded: the deps' `createTesseract` and
 * `codec` fail the test if the command calls them.
 */
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, describe, expect, it } from 'vitest'
import { sha256Hex, tesseractIdentity } from '@revenant/ocr'
import {
  nodeRepairDeps,
  runRepair,
  type RepairDeps,
  type RepairIo,
  type RepairReport,
} from '../src/cli/repair.ts'

const ROOT = fileURLToPath(new URL('../../..', import.meta.url))
const CACHE_DIR = join(ROOT, 'corpus/ocr')
const DIALECT = 'compute-c64-proofreader-2'

interface SampleManifest {
  readonly image: string
  readonly key: string
}

const manifest = JSON.parse(
  readFileSync(join(CACHE_DIR, 'sample.json'), 'utf8'),
) as SampleManifest

/** A {@link RepairIo} over `node:fs` that records stdout and stderr lines. */
function recordingIo(argv: readonly string[]) {
  const out: string[] = []
  const err: string[] = []
  const io: RepairIo = {
    argv,
    readFile: path => readFileSync(path),
    mkdirp: path => {
      mkdirSync(path, { recursive: true })
    },
    writeFile: (path, data) => writeFileSync(path, data),
    out: line => out.push(line),
    err: line => err.push(line),
  }
  return { io, out, err }
}

/** {@link nodeRepairDeps} with the OCR engine and the codec forbidden. */
function cachedOnlyDeps(): RepairDeps {
  return {
    ...nodeRepairDeps(),
    codec: () => {
      throw new Error('the codec must not run with --adapter cached')
    },
    createTesseract: () => {
      throw new Error('Tesseract must not run with --adapter cached')
    },
  }
}

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

describe('repair --adapter cached on the Sample_Manifest image', () => {
  it('prints every row and a summary, writes the report and exits by exportable', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'revenant-repair-'))
    dirs.push(dir)
    const image = join(ROOT, manifest.image)
    const json = join(dir, 'report.json')
    const f = recordingIo([
      image,
      '--dialect',
      DIALECT,
      '--adapter',
      'cached',
      '--cache',
      CACHE_DIR,
      '--json',
      json,
    ])

    const code = await runRepair(f.io, cachedOnlyDeps())

    expect(f.err).toEqual([])
    const report = JSON.parse(readFileSync(json, 'utf8')) as RepairReport
    const bytes = readFileSync(image)
    expect(report.schemaVersion).toBe(1)
    expect(report.image).toEqual({
      path: image,
      sha256: await sha256Hex(bytes),
      byteLength: bytes.byteLength,
      mediaType: 'image/png',
    })
    expect(report.adapter.id).toBe(tesseractIdentity().id)
    expect(report.adapter.cache).toBe('hit')
    expect(report.dialect).toBe(DIALECT)

    const { summary } = report
    expect(report.lines.length).toBeGreaterThan(0)
    expect(report.lines.map(l => l.index)).toEqual(report.lines.map((_, i) => i))
    expect(report.repair.lines).toHaveLength(report.lines.length)
    expect(summary.verified + summary.ambiguous + summary.unresolved).toBe(
      report.lines.length,
    )
    expect(summary.dropped).toBe(report.dropped.length)
    for (const status of ['VERIFIED', 'AMBIGUOUS', 'UNRESOLVED'] as const) {
      const key = status.toLowerCase() as Lowercase<typeof status>
      expect(report.lines.filter(l => l.status === status)).toHaveLength(
        summary[key],
      )
    }

    expect(code).toBe(summary.exportable ? 0 : 1)
    expect(f.out.at(-1)).toBe(`wrote ${json}`)
    for (const line of report.lines) {
      expect(f.out.some(printed => printed.includes(line.status))).toBe(true)
    }
  })
})
