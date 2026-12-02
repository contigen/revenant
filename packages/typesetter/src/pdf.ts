/**
 * PDF rendering of a typeset listing (typesetter-corpus Req 8, 9).
 *
 * {@link renderPdf} draws a {@link PageLayout} with `pdf-lib` on A4 pages in
 * the PDF standard font Courier (WinAnsi encoding, no font program
 * embedded). Each Row is two text runs: the Typed_Line at the
 * Program_Column's left edge and the code at the Code_Column's left edge.
 *
 * Geometry (design, "Page geometry and OCR"): Courier 10 pt with a 6 pt
 * advance (0.6 em) and a 16 pt line pitch. The Row block of
 * `PROGRAM_COLUMN + CODE_GAP + codeLength` cells is centred across the page
 * width (87 cells = 522 pt, so a 36.64 pt margin each side). The header
 * baseline sits 72 pt below the top edge, a blank line follows, then the
 * Rows, a blank line, and the footer.
 *
 * The output is deterministic (Req 9.1, 9.2): no creation or modification
 * date, producer, creator or document ID is written, and object streams are
 * off so the byte layout is stable.
 *
 * @packageDocumentation
 */
import { PageSizes, PDFDocument, rgb, StandardFonts } from 'pdf-lib'
import {
  CODE_GAP,
  PROGRAM_COLUMN,
  ROWS_PER_PAGE,
  type PageLayout,
} from './layout.ts'
import { typedLine } from './program.ts'

/** A4 portrait, in points. */
const [PAGE_WIDTH, PAGE_HEIGHT] = PageSizes.A4

/** Courier size in points. */
const FONT_SIZE = 10

/** Courier advance width per character cell: 0.6 em. */
const CELL_WIDTH = 0.6 * FONT_SIZE

/** Distance between consecutive baselines, in points. */
const LINE_PITCH = 16

/** Distance from the top edge to the header baseline, in points. */
const TOP_MARGIN = 72

/** Pure black (Req 6.5). */
const BLACK = rgb(0, 0, 0)

/** Round to 0.01 pt so offsets print without floating-point noise. */
function centipoints(x: number): number {
  return Math.round(x * 100) / 100
}

/**
 * Render the PDF bytes of a Page_Layout (Req 8.1–8.3, 9.1, 9.2).
 *
 * @param page - The layout from `layout`.
 * @returns The bytes of a PDF with one A4 page per layout page.
 */
export async function renderPdf(page: PageLayout): Promise<Uint8Array> {
  const doc = await PDFDocument.create({ updateMetadata: false })
  doc.setTitle('')
  doc.setAuthor('')
  doc.setSubject('')
  doc.setKeywords([])
  const font = await doc.embedFont(StandardFonts.Courier)

  const cells = PROGRAM_COLUMN + CODE_GAP + page.codeLength
  const left = centipoints((PAGE_WIDTH - cells * CELL_WIDTH) / 2)
  const codeLeft = centipoints(left + (PROGRAM_COLUMN + CODE_GAP) * CELL_WIDTH)
  const headerY = centipoints(PAGE_HEIGHT - TOP_MARGIN)
  /** Baseline of the n-th line below the header (the header is line 0). */
  const baseline = (n: number): number => centipoints(headerY - n * LINE_PITCH)

  for (const p of page.pages) {
    const pdfPage = doc.addPage([PAGE_WIDTH, PAGE_HEIGHT])
    const draw = (text: string, x: number, y: number): void => {
      pdfPage.drawText(text, { x, y, font, size: FONT_SIZE, color: BLACK })
    }
    draw(p.header, left, headerY)
    p.rows.forEach((row, i) => {
      const y = baseline(2 + i)
      draw(typedLine(row), left, y)
      draw(row.code, codeLeft, y)
    })
    draw(p.footer, left, baseline(3 + ROWS_PER_PAGE))
  }

  return doc.save({ useObjectStreams: false })
}
