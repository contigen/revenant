/**
 * Example tests for the HTML renderer (Req 7.1, 7.3, 7.4, 9.3).
 */
import { describe, expect, it } from 'vitest'
import { computeC64Proofreader2 } from '@revenant/dialects'
import { renderHtml } from '../src/html.ts'
import { ROWS_PER_PAGE, layout, pageText } from '../src/layout.ts'
import { extract } from './helpers/html-cells.ts'

const plugin = computeC64Proofreader2
const CODE_LENGTH = plugin.checksum(0, '').length

const tricky = [
  { lineNo: 10, text: 'PRINT "A&B<C>D"' },
  { lineNo: 20, text: 'PRINT "  TWO  SPACES"' },
  ...Array.from({ length: ROWS_PER_PAGE }, (_, i) => ({
    lineNo: 30 + i,
    text: 'REM',
  })),
]

describe('renderHtml', () => {
  const page = layout(tricky, plugin, CODE_LENGTH, 'A&B <T> "Q"')
  const html = renderHtml(page)

  it('renders one section per page and the Page_Text round-trips', () => {
    expect(page.pages).toHaveLength(2)
    expect(extract(html)).toEqual(pageText(page))
  })

  it('escapes & < > " and has no script, font, image or URL', () => {
    expect(html).toContain('PRINT &quot;A&amp;B&lt;C&gt;D&quot;')
    expect(html).toContain('<title>A&amp;B &lt;T&gt; &quot;Q&quot;</title>')
    expect(html).not.toMatch(/<script|@font-face|<img|url\(|https?:|<link/i)
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
    expect(html).toContain('<meta charset="utf-8">')
    expect(html).toContain('size: A4')
  })

  it('is deterministic', () => {
    expect(renderHtml(page)).toBe(html)
  })
})
