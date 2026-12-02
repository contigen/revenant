/**
 * Vision adapter example tests (ocr-adapters Req 7, 16.1; tasks.md 6.4).
 *
 * Every adapter here gets an injected `fetch` spy, and `globalThis.fetch` is
 * replaced by a guard that throws, so no test reaches the network. The one
 * test of the `globalThis.fetch` default checks that the guard saw exactly
 * the call it expected.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createCachedAdapter, memoryCacheStore } from '../src/cache.ts'
import { OcrAdapterError, checkOcrPage, type OcrImage } from '../src/types.ts'
import {
  DEFAULT_VISION_BASE_URL,
  VISION_PROMPT,
  VISION_PROMPT_VERSION,
  createVisionAdapter,
  parseTranscript,
  type VisionAdapterOptions,
} from '../src/vision.ts'
import {
  chatCompletion,
  createFetchSpy,
  installFetchGuard,
  textResponse,
  type FetchGuard,
  type FetchSpy,
} from './helpers/fakes.ts'

const KEY = 'sk-test-SECRET-0123456789'
const PNG: OcrImage = {
  bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 255]),
  mediaType: 'image/png',
}

let guard: FetchGuard
beforeEach(() => {
  guard = installFetchGuard()
})
afterEach(() => {
  guard.restore()
})

function options(
  spy: FetchSpy,
  extra: Partial<VisionAdapterOptions> = {},
): VisionAdapterOptions {
  return { enabled: true, apiKey: KEY, model: 'test-model', fetch: spy, ...extra }
}

/** Runs `body` and returns the `OcrAdapterError` it rejects with. */
async function rejection(body: () => unknown): Promise<OcrAdapterError> {
  try {
    await body()
  } catch (e) {
    expect(e).toBeInstanceOf(OcrAdapterError)
    return e as OcrAdapterError
  }
  throw new Error('expected an OcrAdapterError')
}

interface SentBody {
  model: string
  messages: [
    { role: string; content: string },
    {
      role: string
      content: [
        { type: string; text: string },
        { type: string; image_url: { url: string; detail: string } },
      ]
    },
  ]
}

describe('the request (Req 7.1, 7.3)', () => {
  it('makes one POST to <baseUrl>/chat/completions with the documented body', async () => {
    const spy = createFetchSpy(() => chatCompletion('10 PRINT "HI" AB'))
    const page = await createVisionAdapter(options(spy)).recognize(PNG)

    expect(spy.calls).toHaveLength(1)
    const call = spy.calls[0]!
    expect(call.url).toBe(`${DEFAULT_VISION_BASE_URL}/chat/completions`)
    expect(call.init.method).toBe('POST')
    expect(call.init.headers).toEqual({
      Authorization: `Bearer ${KEY}`,
      'Content-Type': 'application/json',
    })
    const body = JSON.parse(call.init.body) as SentBody
    expect(Object.keys(body).sort()).toEqual(['messages', 'model'])
    expect(body.model).toBe('test-model')
    expect(body.messages).toHaveLength(2)
    expect(body.messages[0]).toEqual({ role: 'system', content: VISION_PROMPT })
    const user = body.messages[1]
    expect(user.role).toBe('user')
    expect(user.content.map(part => part.type)).toEqual(['text', 'image_url'])
    expect(user.content[1].image_url).toEqual({
      url: `data:image/png;base64,${Buffer.from(PNG.bytes).toString('base64')}`,
      detail: 'high',
    })

    expect(page).toEqual({
      adapter: 'vision',
      lines: [
        { text: '10 PRINT "HI" AB', confidence: Array(16).fill(0.5), bbox: null },
      ],
      rotationRadians: 0,
    })
    expect(checkOcrPage(page)).toEqual([])
  })

  it('removes a trailing / from baseUrl and sends the configured detail', async () => {
    const spy = createFetchSpy()
    const adapter = createVisionAdapter(
      options(spy, { baseUrl: 'https://vision.example.invalid/v1/', detail: 'original' }),
    )
    await adapter.recognize(PNG)
    expect(spy.calls[0]!.url).toBe('https://vision.example.invalid/v1/chat/completions')
    const body = JSON.parse(spy.calls[0]!.init.body) as SentBody
    expect(body.messages[1].content[1].image_url.detail).toBe('original')
    expect(adapter.identity.config).toEqual({
      model: 'test-model',
      baseUrl: 'https://vision.example.invalid/v1',
      detail: 'original',
      prompt: VISION_PROMPT_VERSION,
    })
  })

  it.each(['image/png', 'image/jpeg', 'image/webp'] as const)(
    'builds a data URL for %s',
    async mediaType => {
      const spy = createFetchSpy()
      await createVisionAdapter(options(spy)).recognize({ ...PNG, mediaType })
      const body = JSON.parse(spy.calls[0]!.init.body) as SentBody
      expect(body.messages[1].content[1].image_url.url).toMatch(
        new RegExp(`^data:${mediaType};base64,[A-Za-z0-9+/]+=*$`),
      )
    },
  )

  it('encodes an image larger than one base64 chunk correctly', async () => {
    const bytes = Uint8Array.from({ length: 100_003 }, (_, i) => (i * 31) % 256)
    const spy = createFetchSpy()
    await createVisionAdapter(options(spy)).recognize({ bytes, mediaType: 'image/png' })
    const body = JSON.parse(spy.calls[0]!.init.body) as SentBody
    expect(body.messages[1].content[1].image_url.url).toBe(
      `data:image/png;base64,${Buffer.from(bytes).toString('base64')}`,
    )
  })
})

describe('the prompt (Req 7.4)', () => {
  it('asks for a verbatim, line-for-line transcription without corrections', () => {
    expect(VISION_PROMPT).toMatch(/exactly as printed/)
    expect(VISION_PROMPT).toMatch(/one printed line per output line/)
    expect(VISION_PROMPT).toMatch(/top to bottom/)
    expect(VISION_PROMPT).toMatch(/Keep spaces as printed/)
    expect(VISION_PROMPT).toMatch(/Do not correct/)
    expect(VISION_PROMPT).toMatch(/do not add or remove lines/)
    expect(VISION_PROMPT).toMatch(/do not add any commentary/)
  })
})

describe('disabled or incomplete configuration (Req 7.2, 16.1)', () => {
  it.each([
    ['disabled', { enabled: false }],
    ['enabled not exactly true', { enabled: 'true' as unknown as boolean }],
    ['an empty key', { apiKey: '' }],
    ['a blank key', { apiKey: '   ' }],
    ['an empty model', { model: '' }],
  ])('%s throws config and calls no fetch', async (_name, extra) => {
    const spy = createFetchSpy()
    const error = await rejection(() => createVisionAdapter(options(spy, extra)))
    expect(error.kind).toBe('config')
    expect(error.message).not.toContain(KEY)
    expect(spy.calls).toHaveLength(0)
    expect(guard.attempts).toHaveLength(0)
  })

  it('does not touch globalThis.fetch when disabled without an injected fetch', async () => {
    const error = await rejection(() =>
      createVisionAdapter({ enabled: false, apiKey: KEY, model: 'm' }),
    )
    expect(error.kind).toBe('config')
    expect(guard.attempts).toHaveLength(0)
  })

  it('falls back to globalThis.fetch only on an enabled recognize', async () => {
    const adapter = createVisionAdapter({ enabled: true, apiKey: KEY, model: 'm' })
    expect(guard.attempts).toHaveLength(0)
    const error = await rejection(() => adapter.recognize(PNG))
    expect(guard.attempts).toHaveLength(1)
    expect(guard.attempts[0]![0]).toBe(`${DEFAULT_VISION_BASE_URL}/chat/completions`)
    expect(error.kind).toBe('http')
    expect(error.message).not.toContain(KEY)
  })

  it('rejects an invalid dpi with config before any request', async () => {
    const spy = createFetchSpy()
    const error = await rejection(() =>
      createVisionAdapter(options(spy)).recognize(PNG, { dpi: 5 }),
    )
    expect(error.kind).toBe('config')
    expect(spy.calls).toHaveLength(0)
  })
})

describe('errors (Req 7.6, 7.7)', () => {
  it.each([401, 500])('HTTP %i rejects http with the status and a masked excerpt', async status => {
    const body = JSON.stringify({ error: { message: `bad key ${KEY}` } }) + 'x'.repeat(500)
    const spy = createFetchSpy(() => textResponse(status, body))
    const error = await rejection(() => createVisionAdapter(options(spy)).recognize(PNG))
    expect(error.kind).toBe('http')
    expect(error.detail?.status).toBe(status)
    expect(error.message).toContain(`HTTP ${status}`)
    expect(error.message).toContain('***')
    expect(error.message).not.toContain(KEY)
    expect(String(error.detail?.body).length).toBeLessThanOrEqual(200)
  })

  it.each([
    ['no choices', JSON.stringify({ object: 'chat.completion' })],
    ['null content', JSON.stringify({ choices: [{ message: { content: null } }] })],
    ['a body that is not JSON', `<html>${KEY}</html>`],
  ])('a 200 with %s rejects response', async (_name, body) => {
    const spy = createFetchSpy(() => textResponse(200, body))
    const error = await rejection(() => createVisionAdapter(options(spy)).recognize(PNG))
    expect(error.kind).toBe('response')
    expect(error.message).not.toContain(KEY)
  })

  it('a failed request rejects http without quoting the key', async () => {
    const spy = createFetchSpy(() => {
      throw new TypeError(`invalid header value "Bearer ${KEY}"`)
    })
    const error = await rejection(() => createVisionAdapter(options(spy)).recognize(PNG))
    expect(error.kind).toBe('http')
    expect(error.message).not.toContain(KEY)
    expect(error.cause).toBeUndefined()
  })

  it('keeps the key out of the identity, provenance and a cache entry', async () => {
    const spy = createFetchSpy(() => chatCompletion(`10 REM ${KEY}`))
    const vision = createVisionAdapter(options(spy))
    expect(JSON.stringify(vision.identity)).not.toContain(KEY)
    expect(JSON.stringify(vision.provenance())).not.toContain(KEY)
    expect(vision.provenance()).toEqual({ promptVersion: VISION_PROMPT_VERSION })

    const store = memoryCacheStore()
    const json: string[] = []
    const cached = createCachedAdapter({
      store: {
        get: key => store.get(key),
        put: async (key, text) => {
          json.push(text)
          await store.put(key, text)
        },
      },
      inner: vision,
    })
    await cached.recognize(PNG)
    expect(json).toHaveLength(1)
    // The model echoed the key into the transcript; that text is the page's
    // data, so check the entry's other fields, not the page.
    const entry = JSON.parse(json[0]!) as Record<string, unknown>
    const { page: _page, ...rest } = entry
    expect(JSON.stringify(rest)).not.toContain(KEY)
  })
})

describe('parseTranscript (Req 7.5)', () => {
  it('removes one enclosing fence, CR and blank lines, keeping spaces', () => {
    const lines = parseTranscript('```basic\r\n10 PRINT  "A" XY\r\n\r\n  \n20 END QZ\r\n```\n')
    expect(lines.map(line => line.text)).toEqual(['10 PRINT  "A" XY', '20 END QZ'])
    for (const line of lines) {
      expect(line.confidence).toEqual(Array(line.text.length).fill(0.5))
      expect(line.bbox).toBeNull()
    }
  })

  it('keeps a fence that does not enclose the whole transcript', () => {
    expect(parseTranscript('```\n10 END AB').map(line => line.text)).toEqual([
      '```',
      '10 END AB',
    ])
  })

  it('returns no lines for an empty transcript', () => {
    expect(parseTranscript('')).toEqual([])
    expect(parseTranscript('```\n```')).toEqual([])
  })
})
