/**
 * Reads the printed lines back out of a `renderHtml` document with `parse5`
 * (typesetter-corpus Req 7.5). Shared by the HTML example tests and the
 * Property 5 round trip.
 *
 * A printed line is an element whose `class` list holds `line`; its cells are
 * the descendant elements with a `data-cell` attribute, in document order.
 * parse5 decodes character references, so cell texts are the plain text.
 */
import { parse, type DefaultTreeAdapterMap } from 'parse5'

type Node = DefaultTreeAdapterMap['node']
type Element = DefaultTreeAdapterMap['element']

/** One `data-cell` element: its attribute value and its decoded text. */
export interface Cell {
  readonly cell: string
  readonly text: string
}

function isElement(node: Node): node is Element {
  return 'tagName' in node
}

function textOf(node: Node): string {
  if (node.nodeName === '#text') return (node as { value: string }).value
  return 'childNodes' in node ? node.childNodes.map(textOf).join('') : ''
}

function elements(node: Node, out: Element[] = []): Element[] {
  if (isElement(node)) out.push(node)
  const kids = 'childNodes' in node ? node.childNodes : []
  for (const kid of kids) elements(kid, out)
  return out
}

function attr(el: Element, name: string): string | undefined {
  return el.attrs.find(a => a.name === name)?.value
}

/** The parsed document's `<title>` text, or `undefined` when it has none. */
export function documentTitle(html: string): string | undefined {
  const el = elements(parse(html)).find(e => e.tagName === 'title')
  return el === undefined ? undefined : textOf(el)
}

/** Per page section, per printed line, its cells in document order. */
export function extractCells(html: string): Cell[][][] {
  return elements(parse(html))
    .filter(el => el.tagName === 'section')
    .map(section =>
      elements(section)
        .filter(el => (attr(el, 'class') ?? '').split(' ').includes('line'))
        .map(line =>
          elements(line).flatMap(el => {
            const cell = attr(el, 'data-cell')
            return cell === undefined ? [] : [{ cell, text: textOf(el) }]
          }),
        ),
    )
}

/** Rebuild the Page_Text: per page, per line, its cell texts joined. */
export function extract(html: string): string[][] {
  return extractCells(html).map(page =>
    page.map(cells => cells.map(c => c.text).join('')),
  )
}
