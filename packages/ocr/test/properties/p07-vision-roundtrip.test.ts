// Feature: ocr-adapters, Property 7: Vision transcription round trip
//
// For any list of transcript lines that hold no line break and are not empty
// after trimming, a Vision_Adapter whose fake `fetch` returns them joined by
// `\n` (optionally `\r\n`, optionally inside one Markdown code fence,
// optionally with blank lines between) returns lines whose texts equal the
// transcript lines in order, each with confidence 0.5 per UTF-16 code unit
// and `bbox` null.
//
// **Validates: Requirements 7.5, 15.7**
// - 7.5: one enclosing code fence is removed, the content is split on line
//   breaks (a trailing `\r` removed), blank lines are dropped, and each
//   remaining line keeps its characters, with confidence 0.5 and no bbox.
// - 15.7: the property itself, through `parseTranscript` and end to end
//   through `createVisionAdapter` with an injected `fetch`.
//
// The generated lines never contain a backtick, so no transcript line looks
// like a fence; the test checks that precondition before the property.
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { checkOcrPage, type OcrImage, type OcrLine } from '../../src/types.ts'
import { createVisionAdapter, parseTranscript } from '../../src/vision.ts'
import { ocrImage, visionTranscript } from '../arbitraries.ts'
import {
  chatCompletion,
  createFetchSpy,
  withFetchGuard,
} from '../helpers/fakes.ts'

const NUM_RUNS = 200

/** The lines the property expects for a transcript. */
function expectedLines(lines: readonly string[]): OcrLine[] {
  return lines.map(text => ({
    text,
    confidence: Array.from({ length: text.length }, () => 0.5),
    bbox: null,
  }))
}

/** The generator's promise: non-blank lines without breaks or backticks. */
function checkPrecondition(lines: readonly string[]): void {
  for (const line of lines) {
    expect(line.trim()).not.toBe('')
    expect(line).not.toMatch(/[\r\n`]/)
  }
}

describe('Property 7: vision transcription round trip', () => {
  it('parseTranscript gives back the transcript lines, confidence 0.5 per code unit and no bbox', () => {
    fc.assert(
      fc.property(visionTranscript, ({ lines, content }) => {
        checkPrecondition(lines)
        const parsed = parseTranscript(content)
        expect(parsed.map(l => l.text)).toStrictEqual([...lines])
        expect(parsed).toStrictEqual(expectedLines(lines))
        expect(
          checkOcrPage({ adapter: 'vision', lines: parsed, rotationRadians: 0 }),
        ).toStrictEqual([])
      }),
      { numRuns: NUM_RUNS },
    )
  })

  it('a vision adapter whose fetch returns the content gives back the same lines with one call and no global fetch', async () => {
    await fc.assert(
      fc.asyncProperty(
        visionTranscript,
        ocrImage,
        async ({ lines, content }, image: OcrImage) => {
          checkPrecondition(lines)
          await withFetchGuard(async guard => {
            const fetch = createFetchSpy(() => chatCompletion(content))
            const adapter = createVisionAdapter({
              enabled: true,
              apiKey: 'sk-test-fake-key',
              model: 'fake-vision-model',
              fetch,
            })
            const page = await adapter.recognize(image)
            expect(page.adapter).toBe('vision')
            expect(page.rotationRadians).toBe(0)
            expect(page.lines.map(l => l.text)).toStrictEqual([...lines])
            expect(page.lines).toStrictEqual(expectedLines(lines))
            expect(checkOcrPage(page)).toStrictEqual([])
            expect(fetch.calls).toHaveLength(1)
            expect(guard.attempts).toHaveLength(0)
          })
        },
      ),
      { numRuns: NUM_RUNS },
    )
  })
})
