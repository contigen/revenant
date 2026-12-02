/**
 * Sanity checks for the shared arbitraries and fakes (tasks.md 2.2): the
 * generators produce what the property tests assume, and the fakes behave.
 */
import { describe, expect, it } from 'vitest'
import fc from 'fast-check'
import { lintOk } from '@revenant/core'
import { computeC64Proofreader2 as dialect } from '@revenant/dialects'
import { checkOcrPage } from '../src/types.ts'
import {
  cacheEntry,
  digitLikeChars,
  jsonConfig,
  ocrPage,
  reverseKeys,
  rowSelectionPage,
  tesseractLines,
  tesseractPage,
  truthLines,
  visionTranscript,
  withChoices,
} from './arbitraries.ts'
import {
  NetworkBlockedError,
  chatCompletion,
  countingAdapter,
  createFakeAdapter,
  createFetchSpy,
  installFetchGuard,
  withFetchGuard,
} from './helpers/fakes.ts'

/** The row rule of Req 3.1, written out for the check below. */
function expectedReason(text: string, digitLike: ReadonlySet<string>) {
  const trimmed = text.trim()
  if (trimmed === '') return 'blank'
  const tokens = trimmed.split(/\s+/)
  if (tokens.length < 2) return 'one-token'
  const first = tokens[0]!
  const ok =
    first.length <= 5 && [...first].every(c => /[0-9]/.test(c) || digitLike.has(c))
  return ok ? null : 'no-line-number'
}

describe('shared arbitraries', () => {
  it('digitLikeChars follows the Confusion_Sets', () => {
    const like = digitLikeChars(dialect)
    for (const c of ['O', 'o', 'I', 'i', 'l', '|', 'S', 's', 'B', 'Z', 'G']) {
      expect(like.has(c), c).toBe(true)
    }
    for (const c of ['A', 'L', 'X', ' ', ',']) expect(like.has(c), c).toBe(false)
  })

  it('ocrPage yields pages that meet the contract', () => {
    fc.assert(
      fc.property(ocrPage(), page => {
        expect(checkOcrPage(page)).toEqual([])
      }),
      { numRuns: 200 },
    )
  })

  it('rowSelectionPage labels every line as the row rule does', () => {
    const like = digitLikeChars(dialect)
    fc.assert(
      fc.property(rowSelectionPage(dialect), c => {
        expect(checkOcrPage(c.page)).toEqual([])
        c.cases.forEach((rowCase, i) => {
          expect(c.page.lines[i]!.text).toBe(rowCase.text)
          expect(expectedReason(rowCase.text, like)).toBe(rowCase.reason)
        })
        expect(c.rows.length + c.dropped.length).toBe(c.page.lines.length)
        for (const row of c.rows) expect(c.page.lines).toContain(row)
      }),
      { numRuns: 200 },
    )
  })

  it('rowSelectionPage produces every class of line', () => {
    const seen = new Set<string | null>()
    for (const c of fc.sample(rowSelectionPage(dialect), { numRuns: 200, seed: 1 })) {
      for (const rowCase of c.cases) seen.add(rowCase.reason)
    }
    expect([...seen].sort()).toEqual(['blank', 'no-line-number', 'one-token', null].sort())
  })

  it('tesseractPage has ordered boxes, both symbol-count cases, empty lines and junk choices', () => {
    let matched = 0
    let mismatched = 0
    let empty = 0
    let outOfRange = 0
    let choices = 0
    for (const page of fc.sample(tesseractPage, { numRuns: 300, seed: 1 })) {
      let previousY0 = -Infinity
      for (const line of tesseractLines(page)) {
        expect(line.bbox.x0).toBeLessThanOrEqual(line.bbox.x1)
        expect(line.bbox.y0).toBeLessThanOrEqual(line.bbox.y1)
        expect(line.bbox.y0).toBeGreaterThanOrEqual(previousY0)
        previousY0 = line.bbox.y0
        const text = line.text.replace(/\n$/, '')
        expect(text).not.toMatch(/[\n\r]/)
        if (text === '') {
          empty++
          continue
        }
        const symbols = line.words.flatMap(w => w.symbols)
        const nonSpace = text.replace(/\s/g, '').length
        if (symbols.length === nonSpace) matched++
        else mismatched++
        const all = [line.confidence, ...symbols.map(s => s.confidence)]
        if (all.some(x => x < 0 || x > 100)) outOfRange++
        if (line.words.some(w => w.choices.length > 0)) choices++
      }
    }
    for (const n of [matched, mismatched, empty, outOfRange, choices]) {
      expect(n).toBeGreaterThan(0)
    }
  })

  it('withChoices replaces choices and leaves the rest of the page alone', () => {
    fc.assert(
      fc.property(tesseractPage, page => {
        const copy = withChoices(page, [{ text: 'Q', confidence: 7 }])
        const strip = (p: typeof page) =>
          tesseractLines(p).map(l => ({
            ...l,
            words: l.words.map(w => ({ ...w, choices: [] })),
          }))
        expect(strip(copy)).toEqual(strip(page))
        for (const line of tesseractLines(copy)) {
          for (const w of line.words) expect(w.choices).toEqual([{ text: 'Q', confidence: 7 }])
        }
      }),
      { numRuns: 100 },
    )
  })

  it('visionTranscript lines are non-empty, break-free and appear in the content', () => {
    fc.assert(
      fc.property(visionTranscript, t => {
        expect(t.lines.length).toBeGreaterThan(0)
        for (const line of t.lines) {
          expect(line.trim()).not.toBe('')
          expect(line).not.toMatch(/[\n\r`]/)
          expect(t.content).toContain(line)
        }
      }),
      { numRuns: 100 },
    )
  })

  it('cacheEntry values meet the page contract and survive JSON', () => {
    fc.assert(
      fc.property(cacheEntry, e => {
        expect(e.key).toMatch(/^[0-9a-f]{64}$/)
        expect(e.image.sha256).toMatch(/^[0-9a-f]{64}$/)
        expect(e.page.adapter).toBe(e.identity.id)
        expect(checkOcrPage(e.page)).toEqual([])
        expect(JSON.parse(JSON.stringify(e))).toEqual(e)
      }),
      { numRuns: 100 },
    )
  })

  it('reverseKeys keeps the content and reverses the key order', () => {
    fc.assert(
      fc.property(jsonConfig, config => {
        const reversed = reverseKeys(config)
        expect(reversed).toEqual(config)
        const keys = Object.keys(config).filter(k => !/^\d+$/.test(k))
        const reversedKeys = Object.keys(reversed).filter(k => !/^\d+$/.test(k))
        expect(reversedKeys).toEqual([...keys].reverse())
      }),
      { numRuns: 100 },
    )
  })

  it('truthLines are ascending, lint-clean and checksummed', () => {
    fc.assert(
      fc.property(truthLines(dialect), lines => {
        lines.forEach((line, i) => {
          if (i > 0) expect(line.lineNo).toBeGreaterThan(lines[i - 1]!.lineNo)
          expect(lintOk(line.text)).toBe(true)
          expect(line.code).toBe(dialect.checksum(line.lineNo, line.text))
        })
      }),
      { numRuns: 100 },
    )
  })
})

describe('fakes', () => {
  const image = (bytes: number[]) => ({
    bytes: new Uint8Array(bytes),
    mediaType: 'image/png' as const,
  })

  it('the fake adapter answers by image hash and validates options', async () => {
    const fake = createFakeAdapter()
    const a = await fake.recognize(image([1, 2]))
    expect(await fake.recognize(image([1, 2]), {})).toEqual(a)
    expect(await fake.recognize(image([3]))).not.toEqual(a)
    expect(checkOcrPage(a)).toEqual([])
    await expect(fake.recognize(image([1]), { dpi: 5 })).rejects.toMatchObject({
      kind: 'config',
    })
    expect(fake.calls).toHaveLength(4)
  })

  it('the counting adapter counts calls and keeps the identity', async () => {
    const inner = createFakeAdapter({ id: 'inner', config: { a: 1 } })
    const counting = countingAdapter(inner)
    await counting.recognize(image([1]))
    await counting.recognize(image([1]))
    expect(counting.count).toBe(2)
    expect(counting.identity).toBe(inner.identity)
  })

  it('the fetch spy records calls and returns its response', async () => {
    const spy = createFetchSpy(() => chatCompletion('LINE'))
    const init = { method: 'POST', headers: {}, body: '{}' }
    const response = await spy('https://example.invalid/x', init)
    expect(JSON.parse(await response.text())).toMatchObject({
      choices: [{ message: { content: 'LINE' } }],
    })
    expect(spy.calls).toEqual([{ url: 'https://example.invalid/x', init }])
  })

  it('the fetch guard throws, records the attempt and restores fetch', async () => {
    const original = globalThis.fetch
    await withFetchGuard(guard => {
      expect(() => globalThis.fetch('https://example.invalid')).toThrow(
        NetworkBlockedError,
      )
      expect(guard.attempts).toHaveLength(1)
    })
    expect(globalThis.fetch).toBe(original)
    const guard = installFetchGuard()
    guard.restore()
    expect(globalThis.fetch).toBe(original)
  })
})
