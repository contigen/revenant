// Feature: typesetter-corpus, Property 7: For all Valid_Programs and titles, rendering the HTML, the PDF and the truth JSON twice, with the system clock advanced between the two renders, produces identical strings and identical bytes
//
// The clock is moved with Vitest's fake Date only (`toFake: ['Date']`).
// pdf-lib's `save` yields with `setTimeout(…, 0)`, so faking timers as well
// would stall the render. Between the two renders the clock jumps forward
// by a generated 1 to 10 000 days. One example test also uses the real
// clock with a real delay, so the second render sees a later `Date.now()`
// without any stubbing.
//
// The property also checks the PDF bytes for the metadata keys that pdf-lib
// would fill from the clock or its own name (CreationDate, ModDate,
// Producer, Creator) and for a document `/ID`, which Req 9.2 rules out.
//
// **Validates: Requirements 9.1**
// - 9.1: rendering the HTML_Page, the PDF_Page or the Truth_File twice gives
//   identical strings or bytes, regardless of the system clock between the
//   two renders.
import fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderHtml } from '../../src/html.ts'
import { layout, type PageLayout } from '../../src/layout.ts'
import { renderPdf } from '../../src/pdf.ts'
import { buildTruth, renderTruth } from '../../src/truth.ts'
import { plugin, programLines, title } from '../arbitraries.ts'

const CODE_LENGTH = plugin.checksum(0, '').length
const NUM_RUNS = 100
const DAY_MS = 24 * 60 * 60 * 1000
// Each run renders up to three PDF pages twice, so allow more than Vitest's
// default 5 s.
const TIMEOUT_MS = 120_000

/** PDF keys whose values would depend on the clock, the tool or a random source. */
const FORBIDDEN_PDF_KEYS = [
  'CreationDate',
  'ModDate',
  'Producer',
  'Creator',
  '/ID',
]

/** A SHA-256 digest as 64 lowercase hex digits. */
const sha256 = fc
  .array(fc.constantFrom(...'0123456789abcdef'), {
    minLength: 64,
    maxLength: 64,
  })
  .map(digits => digits.join(''))

/** A source base name with no path separator. */
const baseName = fc.constantFrom('game.bas', 'listing.bas', 'a.bas')

/** All three renders of one layout. */
interface Rendered {
  readonly html: string
  readonly pdf: Uint8Array
  readonly truth: string
}

async function renderAll(
  page: PageLayout,
  source: string,
  digest: string,
): Promise<Rendered> {
  return {
    html: renderHtml(page),
    pdf: await renderPdf(page),
    truth: renderTruth(buildTruth(page, source, digest)),
  }
}

/** Asserts two renders are identical and the PDF holds no forbidden key. */
function expectIdentical(first: Rendered, second: Rendered): void {
  expect(second.html).toBe(first.html)
  expect(second.truth).toBe(first.truth)
  expect(Buffer.from(second.pdf).equals(Buffer.from(first.pdf))).toBe(true)
  const pdfText = Buffer.from(first.pdf).toString('latin1')
  for (const key of FORBIDDEN_PDF_KEYS) {
    expect(pdfText.includes(key), `PDF contains ${key}`).toBe(false)
  }
}

describe('Property 7: deterministic rendering', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it(
    'HTML, PDF and truth JSON are identical after the clock moves forward by days',
    async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      await fc.assert(
        fc.asyncProperty(
          programLines,
          title,
          baseName,
          sha256,
          fc.date({
            min: new Date('1980-01-01T00:00:00Z'),
            max: new Date('2060-01-01T00:00:00Z'),
            noInvalidDate: true,
          }),
          fc.integer({ min: 1, max: 10_000 }),
          async (lines, name, source, digest, start, days) => {
            const page = layout(lines, plugin, CODE_LENGTH, name)
            vi.setSystemTime(start)
            const first = await renderAll(page, source, digest)
            vi.setSystemTime(start.getTime() + days * DAY_MS)
            expect(Date.now()).toBe(start.getTime() + days * DAY_MS)
            const second = await renderAll(page, source, digest)
            expectIdentical(first, second)
          },
        ),
        { numRuns: NUM_RUNS },
      )
    },
    TIMEOUT_MS,
  )

  it('renders identically on the real clock across a real delay', async () => {
    const lines = [
      { lineNo: 10, text: 'PRINT"HELLO"' },
      { lineNo: 20, text: 'GOTO10' },
    ]
    const page = layout(lines, plugin, CODE_LENGTH, 'DELAY TEST')
    const digest = 'a'.repeat(64)
    const first = await renderAll(page, 'game.bas', digest)
    // No assertion on elapsed time (timing checks belong to the perf project).
    await new Promise(resolve => setTimeout(resolve, 25))
    const second = await renderAll(page, 'game.bas', digest)
    expectIdentical(first, second)
  })
})
