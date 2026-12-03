/**
 * Renders one page of a PDF to PNG bytes with pdfjs-dist on an
 * `@napi-rs/canvas` canvas (ocr-adapters Req 11.2, 11.3).
 *
 * The output depends only on the PDF bytes, the options and the installed
 * versions of pdfjs-dist and `@napi-rs/canvas`: fonts come from the standard
 * font data shipped in pdfjs-dist (never the system's), glyphs are drawn as
 * paths (`disableFontFace`), and the PNG encoder writes no timestamp.
 *
 * `isEvalSupported` from the design is not passed: pdfjs-dist 6 removed the
 * option and its `DocumentInitParameters` type rejects it.
 *
 * @packageDocumentation
 */
import { createCanvas } from '@napi-rs/canvas'
import { createRequire } from 'node:module'
import { dirname, join, sep } from 'node:path'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

/** PDF user-space units per inch. */
const POINTS_PER_INCH = 72

/** Which page to render, and at what resolution. */
export interface RenderOptions {
  /** 1-based page number. */
  readonly page: number
  /** Dots per inch; the page's size in points times `dpi / 72`, rounded. */
  readonly dpi: number
}

/** A rendered page. */
export interface RenderedPage {
  readonly png: Uint8Array
  readonly width: number
  readonly height: number
}

/**
 * The installed pdfjs-dist `standard_fonts/` folder as a filesystem path with
 * a trailing separator. pdfjs reads `<url><file>` with `fs.readFile` in Node
 * and rejects a URL without the trailing slash.
 */
export function standardFontDataPath(): string {
  const require = createRequire(import.meta.url)
  const packageDir = dirname(require.resolve('pdfjs-dist/package.json'))
  return join(packageDir, 'standard_fonts') + sep
}

/**
 * Renders page `options.page` of `pdf` at `options.dpi` onto a white canvas
 * and returns the PNG bytes and pixel size. `pdf` is copied before pdfjs sees
 * it, so the caller's bytes stay usable for a second render.
 */
export async function renderPdfPage(pdf: Uint8Array, options: RenderOptions): Promise<RenderedPage> {
  const loadingTask = getDocument({
    data: pdf.slice(),
    standardFontDataUrl: standardFontDataPath(),
    useSystemFonts: false,
    disableFontFace: true,
  })
  try {
    const document = await loadingTask.promise
    const page = await document.getPage(options.page)
    const viewport = page.getViewport({ scale: options.dpi / POINTS_PER_INCH })
    const width = Math.round(viewport.width)
    const height = Math.round(viewport.height)
    const canvas = createCanvas(width, height)
    const context = canvas.getContext('2d')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, width, height)
    await page.render({
      // pdfjs types the canvas as a DOM element; in Node it only calls
      // getContext('2d') and reads the size, which @napi-rs/canvas provides.
      canvas: canvas as unknown as HTMLCanvasElement,
      viewport,
      background: '#ffffff',
    }).promise
    const png = await canvas.encode('png')
    return { png: new Uint8Array(png.buffer, png.byteOffset, png.byteLength), width, height }
  } finally {
    await loadingTask.destroy()
  }
}
