/**
 * The Node Image_Codec over `@napi-rs/canvas` (Req 6.7, design VERIFY 1).
 *
 * - The SYNTHETIC render `corpus/synthetic/page-1.png` (task 11.1) decodes
 *   to 2480 × 3508; skipped with a reason until that file exists.
 * - A 40 × 20 JPEG (left half red, right half blue) with an orientation-6
 *   Exif segment spliced in decodes as 20 × 40, red on top: rotated 90°
 *   clockwise. The segment is built here in big-endian (`MM`) order,
 *   independently of the codec's own little-endian probe.
 * - A PNG round trip through `encodePng` and `decode` keeps every pixel.
 */
import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { jpegOrientation, type Raster } from '../../src/image.ts'
import { canvasAvailable, nodeCodec } from '../../src/node/index.ts'

const canvas = await canvasAvailable()
const SYNTHETIC = new URL('../../../../corpus/synthetic/page-1.png', import.meta.url)
const syntheticPresent = existsSync(SYNTHETIC)

/** `jpeg` with an APP1 Exif segment (big-endian TIFF) holding `orientation` after SOI. */
function spliceOrientation(jpeg: Uint8Array, orientation: number): Uint8Array {
  const tiff = [
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08, // MM, 42, IFD0 at 8
    0x00, 0x01, // one entry
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, // 0x0112 SHORT x1
    0x00, orientation, 0x00, 0x00, // the value, left-justified
    0x00, 0x00, 0x00, 0x00, // no next IFD
  ]
  const payload = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...tiff]
  const length = payload.length + 2
  const segment = [0xff, 0xe1, length >> 8, length & 0xff, ...payload]
  return Uint8Array.from([...jpeg.subarray(0, 2), ...segment, ...jpeg.subarray(2)])
}

/** The RGBA of pixel (x, y). */
function pixel(r: Raster, x: number, y: number): number[] {
  const i = (y * r.width + x) * 4
  return Array.from(r.data.subarray(i, i + 4))
}

const isRed = ([r, g, b]: number[]): boolean => r! > 200 && g! < 60 && b! < 60
const isBlue = ([r, g, b]: number[]): boolean => b! > 200 && r! < 60 && g! < 60

describe.skipIf(!canvas)(
  `nodeCodec${canvas ? '' : ' (skipped: @napi-rs/canvas does not load on this machine)'}`,
  () => {
    async function twoColourJpeg(): Promise<Uint8Array> {
      const { createCanvas } = await import('@napi-rs/canvas')
      const c = createCanvas(40, 20)
      const ctx = c.getContext('2d')
      ctx.fillStyle = '#ff0000'
      ctx.fillRect(0, 0, 20, 20)
      ctx.fillStyle = '#0000ff'
      ctx.fillRect(20, 0, 20, 20)
      return new Uint8Array(await c.encode('jpeg', 95))
    }

    it.skipIf(!syntheticPresent)(
      `decodes the SYNTHETIC render to 2480 x 3508${syntheticPresent ? '' : ' (skipped: corpus/synthetic/page-1.png not rendered yet, task 11.1)'}`,
      async () => {
        const codec = await nodeCodec()
        const bytes = new Uint8Array(readFileSync(SYNTHETIC))
        const r = await codec.decode({ bytes, mediaType: 'image/png' })
        expect([r.width, r.height]).toEqual([2480, 3508])
        expect(r.data.length).toBe(2480 * 3508 * 4)
      },
    )

    it('decodes an orientation-6 JPEG with swapped dimensions, rotated clockwise', async () => {
      const codec = await nodeCodec()
      const plain = await twoColourJpeg()
      const rotated = spliceOrientation(plain, 6)
      expect(jpegOrientation(rotated)).toBe(6)

      const upright = await codec.decode({ bytes: plain, mediaType: 'image/jpeg' })
      expect([upright.width, upright.height]).toEqual([40, 20])

      const r = await codec.decode({ bytes: rotated, mediaType: 'image/jpeg' })
      expect([r.width, r.height]).toEqual([20, 40])
      // The stored left (red) half is shown on top, the right (blue) half below.
      expect(isRed(pixel(r, 10, 5))).toBe(true)
      expect(isBlue(pixel(r, 10, 35))).toBe(true)
    })

    it('records whether the loader applied the orientation itself', async () => {
      const codec = await nodeCodec()
      // @napi-rs/canvas 1.2.1 applies it (design VERIFY 1); either value
      // gives the same decode, which the test above checks.
      expect(typeof codec.loaderAppliesOrientation).toBe('boolean')
    })

    it('keeps every pixel through encodePng and decode', async () => {
      const codec = await nodeCodec()
      const width = 7
      const height = 5
      const data = new Uint8ClampedArray(width * height * 4)
      for (let i = 0; i < data.length; i += 4) {
        data[i] = (i * 7) % 256
        data[i + 1] = (i * 13) % 256
        data[i + 2] = (i * 29) % 256
        data[i + 3] = 255
      }
      const png = await codec.encodePng({ width, height, data })
      expect(Array.from(png.subarray(0, 8))).toEqual([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
      ])
      const back = await codec.decode({ bytes: png, mediaType: 'image/png' })
      expect([back.width, back.height]).toEqual([width, height])
      expect(Array.from(back.data)).toEqual(Array.from(data))
    })

    it('rejects bytes that are not an image', async () => {
      const codec = await nodeCodec()
      await expect(
        codec.decode({ bytes: new Uint8Array([1, 2, 3, 4]), mediaType: 'image/png' }),
      ).rejects.toThrow()
    })
  },
)
