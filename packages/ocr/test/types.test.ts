/**
 * Contract examples (ocr-adapters Req 2.3–2.5, 2.7): one page per
 * `checkOcrPage` violation, `sniffMediaType` on each signature and on other
 * bytes, and the `dpi` bounds of `validateRecognizeOptions`.
 */
import { describe, expect, it } from 'vitest'
import {
  checkOcrPage,
  MAX_DPI,
  MIN_DPI,
  OcrAdapterError,
  sniffMediaType,
  validateRecognizeOptions,
  type Bbox,
  type OcrLine,
  type OcrPage,
  type RecognizeOptions,
} from '../src/types.ts'

function line(
  text: string,
  bbox: Bbox | null = null,
  confidence: readonly number[] = Array.from(text, () => 0.9),
): OcrLine {
  return { text, confidence, bbox }
}

function page(lines: readonly OcrLine[]): OcrPage {
  return { adapter: 'test', lines, rotationRadians: 0 }
}

function box(y0: number, x0 = 0, x1 = 100, y1 = y0 + 10): Bbox {
  return { x0, y0, x1, y1 }
}

describe('checkOcrPage (Req 2.3, 2.4, 2.5)', () => {
  it('returns no violation for a conforming page', () => {
    expect(checkOcrPage(page([]))).toEqual([])
    expect(
      checkOcrPage(page([line('AB', box(0)), line('', box(0)), line('C', box(5))])),
    ).toEqual([])
    expect(checkOcrPage(page([line('A', null, [0]), line('B', null, [1])]))).toEqual([])
  })

  it('reports a confidence length that differs from the text length', () => {
    const v = checkOcrPage(page([line('OK'), line('ABC', null, [0.5, 0.5])]))
    expect(v).toHaveLength(1)
    expect(v[0]).toMatch(/^line 1: confidence length 2 differs from text length 3/)
  })

  it.each([-0.1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'reports the out-of-range confidence %s',
    c => {
      const v = checkOcrPage(page([line('AB', null, [0.5, c])]))
      expect(v).toHaveLength(1)
      expect(v[0]).toMatch(/^line 0: confidence at index 1 is /)
    },
  )

  it.each(['A\nB', 'A\rB'])('reports a line break in %j', text => {
    const v = checkOcrPage(page([line(text)]))
    expect(v).toEqual(['line 0: text holds a line break'])
  })

  it('reports a bbox with x0 > x1', () => {
    const v = checkOcrPage(page([line('A', box(0, 50, 10))]))
    expect(v).toHaveLength(1)
    expect(v[0]).toMatch(/^line 0: bbox .* x0 <= x1/)
  })

  it('reports a bbox with y0 > y1', () => {
    const v = checkOcrPage(page([line('A', box(20, 0, 100, 10))]))
    expect(v).toHaveLength(1)
    expect(v[0]).toMatch(/^line 0: bbox .* y0 <= y1/)
  })

  it('reports lines out of reading order when every line has a bbox', () => {
    const v = checkOcrPage(page([line('A', box(30)), line('B', box(10))]))
    expect(v).toHaveLength(1)
    expect(v[0]).toMatch(/^line 1: y0 10 is above the previous line's y0 30/)
  })

  it('does not check reading order when a line has no bbox', () => {
    const lines = [line('A', box(30)), line('B', box(10)), line('C')]
    expect(checkOcrPage(page(lines))).toEqual([])
  })
})

const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const JPEG = [0xff, 0xd8, 0xff]
/** `RIFF`, a four-byte size, `WEBP`. */
const WEBP = [0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50]

function bytes(...parts: readonly (readonly number[])[]): Uint8Array {
  return Uint8Array.from(parts.flat())
}

describe('sniffMediaType (Req 2.7)', () => {
  it('recognises PNG, JPEG and WebP signatures', () => {
    expect(sniffMediaType(bytes(PNG, [0, 0, 0, 13]))).toBe('image/png')
    expect(sniffMediaType(bytes(PNG))).toBe('image/png')
    expect(sniffMediaType(bytes(JPEG, [0xe0]))).toBe('image/jpeg')
    expect(sniffMediaType(bytes(WEBP, [0x56, 0x50, 0x38]))).toBe('image/webp')
  })

  it('returns null for truncated signatures', () => {
    expect(sniffMediaType(bytes(PNG.slice(0, 7)))).toBeNull()
    expect(sniffMediaType(bytes(JPEG.slice(0, 2)))).toBeNull()
    expect(sniffMediaType(bytes(WEBP.slice(0, 11)))).toBeNull()
    expect(sniffMediaType(new Uint8Array(0))).toBeNull()
  })

  it('returns null for other bytes', () => {
    const text = new TextEncoder()
    expect(sniffMediaType(text.encode('%PDF-1.7'))).toBeNull()
    expect(sniffMediaType(text.encode('GIF89a'))).toBeNull()
    // RIFF without WEBP at offset 8 (a WAV file).
    expect(sniffMediaType(text.encode('RIFF\0\0\0\0WAVE'))).toBeNull()
    // The PNG signature with one byte changed.
    expect(sniffMediaType(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0b]))).toBeNull()
    // The signature not at offset 0.
    expect(sniffMediaType(bytes([0], JPEG))).toBeNull()
  })
})

describe('validateRecognizeOptions dpi bounds', () => {
  it('accepts no options, no dpi and integers from 70 to 1200', () => {
    expect(MIN_DPI).toBe(70)
    expect(MAX_DPI).toBe(1200)
    expect(() => validateRecognizeOptions()).not.toThrow()
    expect(() => validateRecognizeOptions({})).not.toThrow()
    for (const dpi of [70, 71, 300, 1199, 1200]) {
      expect(() => validateRecognizeOptions({ dpi }), String(dpi)).not.toThrow()
    }
  })

  it.each([69, 1201, 0, -300, 300.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects dpi %s with a config error',
    dpi => {
      let error: unknown
      try {
        validateRecognizeOptions({ dpi })
      } catch (e) {
        error = e
      }
      expect(error).toBeInstanceOf(OcrAdapterError)
      expect((error as OcrAdapterError).kind).toBe('config')
      expect((error as OcrAdapterError).message).toMatch(/from 70 to 1200/)
      expect((error as OcrAdapterError).detail).toEqual({ dpi })
    },
  )

  it('rejects a non-number dpi with a config error', () => {
    const options = { dpi: '300' } as unknown as RecognizeOptions
    expect(() => validateRecognizeOptions(options)).toThrow(
      expect.objectContaining({ kind: 'config', detail: { dpi: '300' } }),
    )
  })
})
