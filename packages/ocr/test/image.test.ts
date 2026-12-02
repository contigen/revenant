/**
 * Image preparation example tests (ocr-adapters Req 5.3, 6.4–6.6): hand-built
 * tiny rasters and JPEG headers crafted byte by byte in memory.
 */
import { describe, expect, it } from 'vitest'
import {
  applyOrientation,
  binarize,
  estimateDpi,
  grayscale,
  jpegOrientation,
  otsuThreshold,
  type Raster,
} from '../src/image.ts'

/** A raster from `[r, g, b, a]` pixels, row by row. */
function raster(width: number, height: number, pixels: number[][]): Raster {
  return { width, height, data: new Uint8ClampedArray(pixels.flat()) }
}

/** A gray raster, one row, from gray values (alpha 255). */
function grayRow(values: number[]): Raster {
  return raster(
    values.length,
    1,
    values.map(v => [v, v, v, 255]),
  )
}

/** The R channel of each pixel, row by row. */
function reds(r: Raster): number[][] {
  const rows: number[][] = []
  for (let y = 0; y < r.height; y++) {
    const row: number[] = []
    for (let x = 0; x < r.width; x++) row.push(r.data[(y * r.width + x) * 4]!)
    rows.push(row)
  }
  return rows
}

describe('grayscale', () => {
  it('applies BT.601 luma to known pixels and keeps alpha (Req 6.4)', () => {
    const input = raster(5, 1, [
      [255, 0, 0, 255],
      [0, 255, 0, 128],
      [0, 0, 255, 0],
      [255, 255, 255, 9],
      // 0.114 × 250 = 28.5 exactly, which rounds up.
      [0, 0, 250, 7],
    ])
    const out = grayscale(input)
    expect(out.width).toBe(5)
    expect(out.height).toBe(1)
    expect(Array.from(out.data)).toEqual([
      76, 76, 76, 255, 150, 150, 150, 128, 29, 29, 29, 0, 255, 255, 255, 9, 29,
      29, 29, 7,
    ])
  })

  it('does not change its input', () => {
    const input = raster(1, 1, [[10, 20, 30, 40]])
    grayscale(input)
    expect(Array.from(input.data)).toEqual([10, 20, 30, 40])
  })

  it('rejects data whose length does not match the dimensions', () => {
    const bad = { width: 2, height: 1, data: new Uint8ClampedArray(4) }
    expect(() => grayscale(bad)).toThrow(RangeError)
  })
})

describe('otsuThreshold', () => {
  it('lies between the modes of a bimodal raster', () => {
    const r = grayRow([40, 50, 60, 50, 50, 190, 200, 210, 200, 200])
    const t = otsuThreshold(r)
    expect(t).toBeGreaterThanOrEqual(60)
    expect(t).toBeLessThan(190)
  })

  it('takes the lowest threshold on ties', () => {
    // {0} | {100, 200} and {0, 100} | {200} give the same variance, as do
    // all thresholds from 0 to 99 and from 100 to 199.
    expect(otsuThreshold(grayRow([0, 100, 200]))).toBe(0)
    // Two levels: every threshold from 50 to 199 splits them the same way.
    expect(otsuThreshold(grayRow([50, 50, 200, 200]))).toBe(50)
  })

  it('returns 0 for one gray level and for an empty raster', () => {
    expect(otsuThreshold(grayRow([200, 200, 200]))).toBe(0)
    expect(otsuThreshold(raster(0, 0, []))).toBe(0)
  })
})

describe('binarize', () => {
  it('maps values at most the threshold to 0, the rest to 255 (Req 6.5)', () => {
    const r = grayRow([0, 99, 100, 101, 255])
    const out = binarize(r, 100)
    expect(reds(out)).toEqual([[0, 0, 0, 255, 255]])
    expect(new Set(out.data.filter((_, i) => i % 4 !== 3))).toEqual(
      new Set([0, 255]),
    )
  })

  it('keeps alpha and the dimensions', () => {
    const out = binarize(raster(2, 1, [[10, 10, 10, 3], [200, 200, 200, 4]]), 128)
    expect(out.width).toBe(2)
    expect(out.height).toBe(1)
    expect(Array.from(out.data)).toEqual([0, 0, 0, 3, 255, 255, 255, 4])
  })
})

/** A JFIF APP0 segment, so the walk must skip a segment to reach APP1. */
const APP0 = [
  0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00,
  0x01, 0x00, 0x01, 0x00, 0x00,
]
/** Start of scan with a few entropy-coded bytes, then end of image. */
const SCAN_TAIL = [0xff, 0xda, 0x00, 0x02, 0x12, 0x34, 0xff, 0xd9]

/** The bytes of a 16-bit value in the given byte order. */
function u16(v: number, little: boolean): number[] {
  return little ? [v & 0xff, v >> 8] : [v >> 8, v & 0xff]
}
function u32(v: number, little: boolean): number[] {
  const lo = u16(v & 0xffff, little)
  const hi = u16(v >>> 16, little)
  return little ? [...lo, ...hi] : [...hi, ...lo]
}

/**
 * A JPEG header whose APP1 Exif IFD0 holds a Make tag and then the
 * Orientation tag (SHORT, count 1) with `orientation`.
 */
function exifJpeg(orientation: number, little: boolean): Uint8Array {
  const entry = (tag: number, type: number, value: number[]): number[] => [
    ...u16(tag, little),
    ...u16(type, little),
    ...u32(1, little),
    ...value,
  ]
  const tiff = [
    ...(little ? [0x49, 0x49] : [0x4d, 0x4d]),
    ...u16(42, little),
    ...u32(8, little),
    ...u16(2, little),
    // Make: ASCII, count 1 is enough here; the value is ignored.
    ...entry(0x010f, 2, [0x41, 0, 0, 0]),
    ...entry(0x0112, 3, [...u16(orientation, little), 0, 0]),
    ...u32(0, little),
  ]
  const payload = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...tiff]
  const app1 = [0xff, 0xe1, ...u16(payload.length + 2, false), ...payload]
  return new Uint8Array([0xff, 0xd8, ...APP0, ...app1, ...SCAN_TAIL])
}

describe('jpegOrientation', () => {
  for (const little of [true, false]) {
    it(`reads orientations 1–8 in ${little ? 'II' : 'MM'} byte order (Req 6.6)`, () => {
      for (let o = 1; o <= 8; o++) {
        expect(jpegOrientation(exifJpeg(o, little))).toBe(o)
      }
    })
  }

  it('returns 1 for a JPEG without Exif', () => {
    expect(
      jpegOrientation(new Uint8Array([0xff, 0xd8, ...APP0, ...SCAN_TAIL])),
    ).toBe(1)
  })

  it('returns 1 for non-JPEG bytes', () => {
    expect(jpegOrientation(new Uint8Array())).toBe(1)
    expect(
      jpegOrientation(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      ),
    ).toBe(1)
    expect(jpegOrientation(new TextEncoder().encode('not an image'))).toBe(1)
  })

  it('returns 1 for an out-of-range orientation value', () => {
    expect(jpegOrientation(exifJpeg(0, true))).toBe(1)
    expect(jpegOrientation(exifJpeg(9, false))).toBe(1)
  })

  it('returns 1 for an unknown TIFF byte order', () => {
    const bytes = exifJpeg(6, true)
    // The TIFF header starts after SOI, APP0, the APP1 marker and length,
    // and `Exif\0\0`.
    const tiffStart = 2 + APP0.length + 4 + 6
    bytes[tiffStart] = 0x58
    expect(jpegOrientation(bytes)).toBe(1)
  })

  it('never throws on any truncation of a valid header', () => {
    for (const little of [true, false]) {
      const full = exifJpeg(6, little)
      for (let n = 0; n <= full.length; n++) {
        const o = jpegOrientation(full.subarray(0, n))
        expect(o === 1 || o === 6).toBe(true)
      }
    }
  })

  it('returns 1 when a segment length runs past the end', () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x7f, 0xff, 0x45])
    expect(jpegOrientation(bytes)).toBe(1)
  })
})

describe('applyOrientation', () => {
  // A 3 × 2 raster whose R channel labels each pixel:
  //   1 2 3
  //   4 5 6
  const stored = raster(
    3,
    2,
    [1, 2, 3, 4, 5, 6].map(v => [v, 10 * v, 0, 255 - v]),
  )
  const expected: Record<number, number[][]> = {
    1: [
      [1, 2, 3],
      [4, 5, 6],
    ],
    2: [
      [3, 2, 1],
      [6, 5, 4],
    ],
    3: [
      [6, 5, 4],
      [3, 2, 1],
    ],
    4: [
      [4, 5, 6],
      [1, 2, 3],
    ],
    5: [
      [1, 4],
      [2, 5],
      [3, 6],
    ],
    6: [
      [4, 1],
      [5, 2],
      [6, 3],
    ],
    7: [
      [6, 3],
      [5, 2],
      [4, 1],
    ],
    8: [
      [3, 6],
      [2, 5],
      [1, 4],
    ],
  }

  for (let o = 1; o <= 8; o++) {
    it(`shows orientation ${o} as EXIF defines it`, () => {
      const out = applyOrientation(stored, o)
      const swapped = o >= 5
      expect(out.width).toBe(swapped ? 2 : 3)
      expect(out.height).toBe(swapped ? 3 : 2)
      expect(reds(out)).toEqual(expected[o])
    })
  }

  it('moves whole pixels, keeping G, B and alpha with R', () => {
    const out = applyOrientation(stored, 6)
    for (let i = 0; i < out.data.length; i += 4) {
      const v = out.data[i]!
      expect([out.data[i + 1], out.data[i + 2], out.data[i + 3]]).toEqual([
        10 * v,
        0,
        255 - v,
      ])
    }
  })

  it('gives back the original after an orientation and its inverse', () => {
    const inverse: Record<number, number> = {
      1: 1,
      2: 2,
      3: 3,
      4: 4,
      5: 5,
      6: 8,
      7: 7,
      8: 6,
    }
    for (let o = 1; o <= 8; o++) {
      const back = applyOrientation(applyOrientation(stored, o), inverse[o]!)
      expect(back).toEqual(stored)
    }
  })

  it('treats an unknown orientation as 1 and does not change its input', () => {
    const before = Array.from(stored.data)
    const out = applyOrientation(stored, 0)
    expect(out).toEqual(stored)
    expect(out.data).not.toBe(stored.data)
    applyOrientation(stored, 6)
    expect(Array.from(stored.data)).toEqual(before)
  })
})

describe('estimateDpi', () => {
  const tall = (height: number): Raster => ({
    width: 0,
    height,
    data: new Uint8ClampedArray(0),
  })

  it('divides the height by the A4 height in inches (Req 5.3)', () => {
    expect(estimateDpi(tall(3508))).toBe(300)
  })

  it('clamps to 70–1200', () => {
    expect(estimateDpi(tall(10))).toBe(70)
    expect(estimateDpi(tall(100_000))).toBe(1200)
  })
})
