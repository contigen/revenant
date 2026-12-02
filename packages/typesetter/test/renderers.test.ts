/**
 * Example tests for the three renderers (Req 7.1, 7.4, 8.1, 8.2, 9.2, 9.3,
 * 10.1, 10.2, 10.3): the HTML document's structure and escaping, the PDF's
 * font, metadata and page geometry, the Truth_File's shape and
 * serialisation, and the absence of machine-specific text in HTML and truth.
 */
import { createHash } from 'node:crypto'
import { hostname, userInfo } from 'node:os'
import { fileURLToPath } from 'node:url'
import { PageSizes, PDFDocument } from 'pdf-lib'
import { describe, expect, it } from 'vitest'
import { computeC64Proofreader2 } from '@revenant/dialects'
import { renderHtml } from '../src/html.ts'
import { layout, ROWS_PER_PAGE } from '../src/layout.ts'
import { renderPdf } from '../src/pdf.ts'
import { formatProgram, type ProgramLine } from '../src/program.ts'
import { buildTruth, renderTruth } from '../src/truth.ts'
import { documentTitle, extractCells } from './helpers/html-cells.ts'

const plugin = computeC64Proofreader2
const CODE_LENGTH = plugin.checksum(0, '').length
const TITLE = 'A&B <T> "Q"'

/** Two full pages and one partial page; the first Rows need escaping. */
const lines: ProgramLine[] = [
  { lineNo: 10, text: 'PRINT "A&B<C>D"' },
  { lineNo: 20, text: 'IF A<B AND B>C THEN PRINT "&"' },
  ...Array.from({ length: 2 * ROWS_PER_PAGE + 3 }, (_, i) => ({
    lineNo: 30 + 10 * i,
    text: `PRINT ${i}`,
  })),
]
const PAGE_COUNT = 3

const page = layout(lines, plugin, CODE_LENGTH, TITLE)
const source = new TextEncoder().encode(formatProgram(lines))
const sha256 = createHash('sha256').update(source).digest('hex')
const html = renderHtml(page)
const truthJson = renderTruth(buildTruth(page, 'game.bas', sha256))

describe('renderHtml', () => {
  it('returns a complete document with one section per page', () => {
    expect(page.pages).toHaveLength(PAGE_COUNT)
    expect(html.startsWith('<!DOCTYPE html>\n<html lang="en">\n<head>\n')).toBe(
      true,
    )
    expect(html.endsWith('</body>\n</html>\n')).toBe(true)
    expect(html).toContain('<meta charset="utf-8">')
    expect(html.match(/<section class="page"/g)).toHaveLength(PAGE_COUNT)
    const sections = extractCells(html)
    expect(sections).toHaveLength(PAGE_COUNT)
    sections.forEach((cells, i) => {
      const p = page.pages[i]!
      expect(cells[0]).toEqual([{ cell: 'header', text: p.header }])
      expect(cells.at(-1)).toEqual([{ cell: 'footer', text: p.footer }])
      expect(cells).toHaveLength(p.rows.length + 2)
    })
  })

  it('loads no external resource', () => {
    expect(html).not.toMatch(
      /<script|<img|<link|<iframe|<object|@import|@font-face|url\(|src=|href=|https?:|\/\//i,
    )
  })

  it('escapes & < > " in the title, header and cells', () => {
    expect(html).toContain('<title>A&amp;B &lt;T&gt; &quot;Q&quot;</title>')
    expect(html).toContain(
      'data-cell="header">A&amp;B &lt;T&gt; &quot;Q&quot; ',
    )
    expect(html).toContain('10 PRINT &quot;A&amp;B&lt;C&gt;D&quot;')
    expect(html).toContain(
      '20 IF A&lt;B AND B&gt;C THEN PRINT &quot;&amp;&quot;',
    )
    // Outside markup (and the CSS, whose font stack is quoted), no raw
    // special character survives.
    const text = html
      .replace(/<style>[^]*<\/style>/, '')
      .replace(/<[^>]*>/g, '')
      .replace(/&(amp|lt|gt|quot);/g, '')
    expect(text).not.toMatch(/[&<>"]/)
    // The parser decodes them back to the original text.
    expect(documentTitle(html)).toBe(TITLE)
  })
})

describe('renderPdf', () => {
  it('uses standard Courier with WinAnsi encoding, no font program and no metadata', async () => {
    const bytes = await renderPdf(page)
    // Object streams are off, so every dictionary is plain text.
    const text = new TextDecoder('latin1').decode(bytes)
    expect(text).toMatch(/\/BaseFont \/Courier\b/)
    expect(text).toContain('/Encoding /WinAnsiEncoding')
    expect(text).not.toContain('FontFile')
    expect(text).not.toMatch(
      /\/CreationDate|\/ModDate|\/Producer|\/Creator|\/ID\b/,
    )
  })

  it('has one A4 portrait page per layout page', async () => {
    const doc = await PDFDocument.load(await renderPdf(page), {
      updateMetadata: false,
    })
    const [width, height] = PageSizes.A4
    const pages = doc.getPages()
    expect(pages).toHaveLength(PAGE_COUNT)
    for (const p of pages) {
      expect(p.getSize()).toEqual({ width, height })
    }
  })
})

describe('renderTruth', () => {
  const truth = JSON.parse(truthJson) as Record<string, unknown>

  it('has the documented shape and key order', () => {
    expect(Object.keys(truth)).toEqual([
      'schemaVersion',
      'program',
      'dialect',
      'lines',
      'provenance',
    ])
    expect(truth.schemaVersion).toBe(1)
    expect(truth.program).toBe(TITLE)
    expect(truth.dialect).toBe(plugin.id)
    const truthLines = truth.lines as Record<string, unknown>[]
    expect(truthLines).toHaveLength(lines.length)
    for (const l of truthLines) {
      expect(Object.keys(l)).toEqual(['lineNo', 'text', 'code', 'page', 'row'])
    }
    expect(truthLines[0]).toEqual({
      lineNo: 10,
      text: 'PRINT "A&B<C>D"',
      code: plugin.checksum(10, 'PRINT "A&B<C>D"'),
      page: 1,
      row: 1,
    })
    // The first Row of page 2 is Row 1 again.
    expect(truthLines[ROWS_PER_PAGE]).toMatchObject({ page: 2, row: 1 })
    expect(truthLines.at(-1)).toMatchObject({ page: 3, row: 5 })
  })

  it('records the provenance', () => {
    const provenance = truth.provenance as Record<string, unknown>
    expect(Object.keys(provenance)).toEqual([
      'source',
      'sha256',
      'generator',
      'layout',
      'codes',
    ])
    expect(provenance).toEqual({
      source: 'game.bas',
      sha256,
      generator: '@revenant/typesetter',
      layout: 'revenant-typeset-v1',
      codes: `computed by the checksum function of dialect ${plugin.id}`,
    })
  })

  it('uses two-space indentation and one final LF', () => {
    expect(truthJson).toBe(`${JSON.stringify(truth, null, 2)}\n`)
    expect(truthJson.split('\n')[1]).toBe('  "schemaVersion": 1,')
    expect(truthJson.endsWith('}\n')).toBe(true)
    expect(truthJson.endsWith('\n\n')).toBe(false)
  })

  it('rejects a source name that is a path', () => {
    expect(() => buildTruth(page, '/tmp/game.bas', sha256)).toThrow(RangeError)
    expect(() => buildTruth(page, 'corpus\\game.bas', sha256)).toThrow(
      RangeError,
    )
  })
})

describe('HTML and truth hold no machine-specific text', () => {
  const repoRoot = fileURLToPath(new URL('../../..', import.meta.url))
  const markers = [
    repoRoot.replace(/\/$/, ''),
    userInfo().username,
    hostname(),
  ].filter(m => m.length > 0)

  it.each([
    ['HTML', html],
    ['truth', truthJson],
  ])('%s has no absolute path, user name, host name or date', (_, out) => {
    for (const marker of markers) expect(out).not.toContain(marker)
    expect(out).not.toMatch(/\/Users\/|\/home\/|[A-Za-z]:\\/)
    expect(out).not.toMatch(/\d{4}-\d{2}-\d{2}/)
  })
})
