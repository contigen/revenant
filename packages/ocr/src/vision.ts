/**
 * The bring-your-own-key vision adapter (ocr-adapters Req 7, 16.1).
 *
 * This is the only module in `@revenant/ocr` that can send an image off the
 * device. {@link createVisionAdapter} refuses to build an adapter unless the
 * caller passes `enabled: true`, a key and a model, so a disabled or keyless
 * configuration never reaches `fetch`. Each `recognize` makes one
 * OpenAI-compatible chat-completions `POST` (checked against the OpenAI API
 * reference for `POST /v1/chat/completions`, re-read 2026-12-03): a `system`
 * message with {@link VISION_PROMPT} and a `user` message with a `text` part
 * and an `image_url` part holding a base64 data URL and a `detail` level.
 * The reply's `choices[0].message.content` becomes the page through
 * {@link parseTranscript}.
 *
 * The API key goes only into the `Authorization` header. It is not part of
 * the identity, the provenance or any error message (Req 7.7); response text
 * quoted in an error has every occurrence of the key replaced by `***`.
 *
 * Browser-safe: no `node:` imports (Req 1.4). Base64 uses `btoa`, which
 * browsers and Node 24 both provide.
 *
 * @packageDocumentation
 */
import {
  OcrAdapterError,
  validateRecognizeOptions,
  type AdapterIdentity,
  type OcrAdapter,
  type OcrImage,
  type OcrLine,
  type OcrPage,
  type RecognizeOptions,
} from './types.ts'

/** The version of {@link VISION_PROMPT}; part of the identity and the cache key. */
export const VISION_PROMPT_VERSION = 'v1'

/** The fixed transcription instruction (Vision_Prompt, Req 7.4). */
export const VISION_PROMPT =
  'You are a transcription tool. The image is a printed page of a BASIC ' +
  'program listing. Transcribe the printed text exactly as printed, ' +
  'character for character, one printed line per output line, from top to ' +
  'bottom. Keep every line number, the program text and the short code ' +
  'printed at the right of each line. Keep spaces as printed. Do not correct ' +
  'spelling, syntax or typing errors, do not expand abbreviations, do not ' +
  'add or remove lines, and do not add any commentary or formatting.'

/** The text part sent with the image in the `user` message. */
const USER_TEXT = 'Transcribe this page.'

/** The default endpoint base (assumption O6). */
export const DEFAULT_VISION_BASE_URL = 'https://api.openai.com/v1'

/** The `image_url.detail` levels of the chat-completions API. */
export type VisionDetail = 'auto' | 'low' | 'high' | 'original'

const DETAILS: readonly VisionDetail[] = ['auto', 'low', 'high', 'original']

/** The default `detail`; every vision model supports it. */
export const DEFAULT_VISION_DETAIL: VisionDetail = 'high'

/** The part of `fetch` the adapter uses; `globalThis.fetch` fits. */
export type FetchLike = (
  url: string,
  init: { method: 'POST'; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>

export interface VisionAdapterOptions {
  /** Must be exactly `true`; anything else is a `config` error (Req 7.2). */
  readonly enabled: boolean
  /** The caller's API key; sent only in the `Authorization` header. */
  readonly apiKey: string
  /** The model name; there is no default, because model names change. */
  readonly model: string
  /** Defaults to {@link DEFAULT_VISION_BASE_URL}; a trailing `/` is removed. */
  readonly baseUrl?: string
  /** Defaults to {@link DEFAULT_VISION_DETAIL}. */
  readonly detail?: VisionDetail
  /**
   * The `fetch` to call. When omitted, `globalThis.fetch` is looked up at
   * the time of a `recognize` call, which only an enabled adapter with a key
   * and a model can make.
   */
  readonly fetch?: FetchLike
}

/** The most characters of a response body quoted in an error. */
const EXCERPT_LIMIT = 200

/** `text` with every occurrence of `secret` replaced by `***`. */
function mask(text: string, secret: string): string {
  return secret === '' ? text : text.split(secret).join('***')
}

/** The masked first {@link EXCERPT_LIMIT} characters of `body`. */
function excerpt(body: string, secret: string): string {
  return mask(body, secret).slice(0, EXCERPT_LIMIT)
}

/** Base64 of `bytes`, encoded in chunks so no argument list grows too long. */
function base64(bytes: Uint8Array): string {
  const CHUNK = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK))
  }
  return btoa(binary)
}

function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== ''
}

/** `globalThis.fetch` as a {@link FetchLike}, or a `config` error. */
function globalFetch(): FetchLike {
  if (typeof globalThis.fetch !== 'function') {
    throw new OcrAdapterError(
      'config',
      'vision adapter: no fetch was given and globalThis.fetch is missing',
    )
  }
  return (url, init) => globalThis.fetch(url, init)
}

/** Opening fence line: three backticks and an optional info string. */
const FENCE_OPEN = /^\s*```[^`]*$/
/** Closing fence line: three backticks only. */
const FENCE_CLOSE = /^\s*```\s*$/

/**
 * Turns a vision model's transcript into lines (Req 7.5).
 *
 * Splits `content` on line breaks (`\r\n`, `\n` or `\r`). When the first and
 * last non-blank lines are an opening and a closing Markdown code fence,
 * both are removed; this undoes output framing and changes no text. Lines
 * that are empty after trimming are dropped. Every other line is kept with
 * its characters unchanged, confidence 0.5 per UTF-16 code unit
 * (assumption O5) and `bbox` null (assumption O4).
 */
export function parseTranscript(content: string): OcrLine[] {
  const lines = content.split(/\r\n|\n|\r/)
  const isBlank = (line: string) => line.trim() === ''
  const first = lines.findIndex(line => !isBlank(line))
  const last = lines.findLastIndex(line => !isBlank(line))
  if (
    first !== -1 &&
    first < last &&
    FENCE_OPEN.test(lines[first]!) &&
    FENCE_CLOSE.test(lines[last]!)
  ) {
    lines.splice(last, 1)
    lines.splice(first, 1)
  }
  return lines
    .filter(line => !isBlank(line))
    .map(text => ({
      text,
      confidence: Array.from({ length: text.length }, () => 0.5),
      bbox: null,
    }))
}

/** `choices[0].message.content` when it is a string, else `undefined`. */
function messageContent(body: unknown): string | undefined {
  if (typeof body !== 'object' || body === null) return undefined
  const choices: unknown = (body as { choices?: unknown }).choices
  if (!Array.isArray(choices)) return undefined
  const choice: unknown = choices[0]
  if (typeof choice !== 'object' || choice === null) return undefined
  const message: unknown = (choice as { message?: unknown }).message
  if (typeof message !== 'object' || message === null) return undefined
  const content: unknown = (message as { content?: unknown }).content
  return typeof content === 'string' ? content : undefined
}

/**
 * Builds the vision adapter (Req 7.1–7.8).
 *
 * The identity is `{ id: 'vision', config: { model, baseUrl, detail,
 * prompt } }` with the normalised base URL; provenance is
 * `{ promptVersion }`. Neither holds the key.
 *
 * `recognize` validates the options, then makes exactly one `POST` to
 * `<baseUrl>/chat/completions` with `Authorization: Bearer <apiKey>` and
 * `Content-Type: application/json`, and a body of only `model` and
 * `messages`. A non-2xx status rejects `http` with the status and a masked
 * body excerpt of at most 200 characters; a failed request rejects `http`
 * without a status; a body that is not JSON or lacks a string
 * `choices[0].message.content` rejects `response`.
 *
 * @throws OcrAdapterError of kind `config`, without calling `fetch`, unless
 *   `enabled` is `true` and `apiKey` and `model` are non-empty, or when
 *   `baseUrl` is empty or `detail` is not a known level.
 */
export function createVisionAdapter(o: VisionAdapterOptions): OcrAdapter {
  if (o.enabled !== true) {
    throw new OcrAdapterError(
      'config',
      'vision adapter is disabled; pass enabled: true to send images to the vision endpoint',
    )
  }
  if (!nonEmpty(o.apiKey)) {
    throw new OcrAdapterError('config', 'vision adapter needs an API key')
  }
  if (!nonEmpty(o.model)) {
    throw new OcrAdapterError('config', 'vision adapter needs a model name')
  }
  const apiKey = o.apiKey
  const model = o.model
  const baseUrl = (o.baseUrl ?? DEFAULT_VISION_BASE_URL).replace(/\/+$/, '')
  if (!nonEmpty(baseUrl)) {
    throw new OcrAdapterError('config', 'vision adapter needs a base URL')
  }
  const detail = o.detail ?? DEFAULT_VISION_DETAIL
  if (!DETAILS.includes(detail)) {
    throw new OcrAdapterError(
      'config',
      `vision detail must be one of ${DETAILS.join(', ')}; got ${String(detail)}`,
    )
  }
  const url = `${baseUrl}/chat/completions`
  const identity: AdapterIdentity = {
    id: 'vision',
    config: { model, baseUrl, detail, prompt: VISION_PROMPT_VERSION },
  }

  return {
    identity,
    provenance: () => ({ promptVersion: VISION_PROMPT_VERSION }),
    async recognize(
      image: OcrImage,
      options: RecognizeOptions = {},
    ): Promise<OcrPage> {
      validateRecognizeOptions(options)
      const send = o.fetch ?? globalFetch()
      const body = JSON.stringify({
        model,
        messages: [
          { role: 'system', content: VISION_PROMPT },
          {
            role: 'user',
            content: [
              { type: 'text', text: USER_TEXT },
              {
                type: 'image_url',
                image_url: {
                  url: `data:${image.mediaType};base64,${base64(image.bytes)}`,
                  detail,
                },
              },
            ],
          },
        ],
      })

      let response: Awaited<ReturnType<FetchLike>>
      try {
        response = await send(url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
          },
          body,
        })
      } catch (e) {
        // The cause is not attached: a header error can quote the key.
        const why = e instanceof Error ? e.message : String(e)
        throw new OcrAdapterError(
          'http',
          `vision request to ${url} failed: ${excerpt(why, apiKey)}`,
        )
      }

      let text: string
      try {
        text = await response.text()
      } catch (e) {
        const why = e instanceof Error ? e.message : String(e)
        throw new OcrAdapterError(
          'response',
          `vision response body could not be read: ${excerpt(why, apiKey)}`,
        )
      }

      if (!response.ok) {
        const quoted = excerpt(text, apiKey)
        throw new OcrAdapterError(
          'http',
          `vision endpoint answered HTTP ${response.status}: ${quoted}`,
          { detail: { status: response.status, body: quoted } },
        )
      }

      let parsed: unknown
      try {
        parsed = JSON.parse(text)
      } catch {
        throw new OcrAdapterError(
          'response',
          `vision response is not JSON: ${excerpt(text, apiKey)}`,
        )
      }
      const content = messageContent(parsed)
      if (content === undefined) {
        throw new OcrAdapterError(
          'response',
          `vision response has no string choices[0].message.content: ${excerpt(text, apiKey)}`,
        )
      }
      return {
        adapter: identity.id,
        lines: parseTranscript(content),
        rotationRadians: 0,
      }
    },
  }
}
