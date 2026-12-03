/**
 * `pnpm corpus:render`: renders page 1 of `corpus/page.pdf` at 300 DPI to
 * `corpus/synthetic/page-1.png` and prints the facts later tasks record
 * (ocr-adapters Req 11.2, 11.4). The image is a synthetic render, not a photo.
 *
 * Paths resolve from this file, so the command works from any directory:
 * `node --disable-warning=ExperimentalWarning tools/corpus-images/src/render-cli.ts`
 *
 * @packageDocumentation
 */
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { renderPdfPage } from './render.ts'

const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url))
const SOURCE = 'corpus/page.pdf'
const OUTPUT = 'corpus/synthetic/page-1.png'
const PAGE = 1
const DPI = 300

const pdf = new Uint8Array(readFileSync(join(REPO_ROOT, SOURCE)))
const { png, width, height } = await renderPdfPage(pdf, { page: PAGE, dpi: DPI })
const outputPath = join(REPO_ROOT, OUTPUT)
mkdirSync(dirname(outputPath), { recursive: true })
writeFileSync(outputPath, png)
const sha256 = createHash('sha256').update(png).digest('hex')

process.stdout.write(
  [
    `SYNTHETIC render of ${SOURCE} (not a photo)`,
    `  path:   ${OUTPUT}`,
    `  size:   ${width} x ${height} px (page ${PAGE} at ${DPI} DPI)`,
    `  bytes:  ${png.byteLength}`,
    `  sha256: ${sha256}`,
    '',
  ].join('\n'),
)
