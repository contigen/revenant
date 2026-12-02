/**
 * Test doubles for the `@revenant/ocr` tests (tasks.md 2.2).
 *
 * - {@link createFakeAdapter}: an adapter whose page depends only on the
 *   SHA-256 of the image bytes (and the options, when asked).
 * - {@link countingAdapter}: wraps an adapter and records every call.
 * - {@link createFetchSpy}: an injected `fetch` that records each call and
 *   answers with a canned response; {@link chatCompletion} builds one.
 * - {@link installFetchGuard} and {@link withFetchGuard}: replace
 *   `globalThis.fetch` with a function that records the attempt and throws,
 *   so any real network call fails the test (Req 16.1).
 *
 * These are fakes for injected dependencies, not mocks of the code under test.
 */
import {
  validateRecognizeOptions,
  type AdapterIdentity,
  type JsonValue,
  type OcrAdapter,
  type OcrImage,
  type OcrPage,
  type RecognizeOptions,
} from '../../src/types.ts'

/** The lowercase hex SHA-256 of `bytes`, with Web Crypto. */
export async function imageHash(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return Array.from(new Uint8Array(digest), b =>
    b.toString(16).padStart(2, '0'),
  ).join('')
}

/** One call an adapter received. */
export interface AdapterCall {
  readonly image: OcrImage
  readonly options: RecognizeOptions | undefined
}

/** Options of {@link createFakeAdapter}. */
export interface FakeAdapterOptions {
  readonly id?: string
  readonly config?: JsonValue
  readonly provenance?: Readonly<Record<string, string>>
  /** Pages by image SHA-256; looked up before `pageFor`. */
  readonly pages?: Readonly<Record<string, OcrPage>>
  /** Builds the page for an image hash; defaults to {@link defaultFakePage}. */
  readonly pageFor?: (hash: string, options: RecognizeOptions) => OcrPage
}

/** A fake adapter that also exposes its calls. */
export interface FakeAdapter extends OcrAdapter {
  readonly calls: readonly AdapterCall[]
}

/**
 * The default fake page: one line naming the first 8 hex digits of the hash,
 * confidence 1 per character and no bbox.
 */
export function defaultFakePage(hash: string, adapter = 'fake'): OcrPage {
  const text = `FAKE ${hash.slice(0, 8)}`
  return {
    adapter,
    lines: [{ text, confidence: Array.from(text, () => 1), bbox: null }],
    rotationRadians: 0,
  }
}

/**
 * An adapter whose page depends only on the image's SHA-256 (and on the
 * options when `pageFor` reads them). It validates the options like a real
 * adapter and never touches the network.
 */
export function createFakeAdapter(o: FakeAdapterOptions = {}): FakeAdapter {
  const identity: AdapterIdentity = {
    id: o.id ?? 'fake',
    config: o.config ?? {},
  }
  const calls: AdapterCall[] = []
  return {
    identity,
    calls,
    provenance: () => ({ ...(o.provenance ?? { fake: '1' }) }),
    async recognize(image, options) {
      calls.push({ image, options })
      validateRecognizeOptions(options)
      const hash = await imageHash(image.bytes)
      const pages = o.pages
      if (pages !== undefined && Object.hasOwn(pages, hash)) return pages[hash]!
      if (o.pageFor !== undefined) return o.pageFor(hash, options ?? {})
      return defaultFakePage(hash, identity.id)
    },
  }
}

/** An adapter that counts the calls it passes to `inner`. */
export interface CountingAdapter extends OcrAdapter {
  readonly calls: readonly AdapterCall[]
  readonly count: number
}

/** Wraps `inner`, keeping its identity and provenance, and counts calls. */
export function countingAdapter(inner: OcrAdapter): CountingAdapter {
  const calls: AdapterCall[] = []
  return {
    identity: inner.identity,
    calls,
    get count() {
      return calls.length
    },
    provenance: () => inner.provenance(),
    recognize(image, options) {
      calls.push({ image, options })
      return inner.recognize(image, options)
    },
  }
}

/** The request init the vision adapter passes to `fetch`. */
export interface FetchInitLike {
  readonly method: string
  readonly headers: Record<string, string>
  readonly body: string
}

/** The part of a `Response` the vision adapter reads. */
export interface FetchResponseLike {
  readonly ok: boolean
  readonly status: number
  text(): Promise<string>
}

/** One call a {@link FetchSpy} received. */
export interface FetchCall {
  readonly url: string
  readonly init: FetchInitLike
}

/** An injected `fetch` that records its calls. */
export interface FetchSpy {
  (url: string, init: FetchInitLike): Promise<FetchResponseLike>
  readonly calls: readonly FetchCall[]
}

/** A response with the given status and body text. */
export function textResponse(status: number, body: string): FetchResponseLike {
  return {
    ok: status >= 200 && status <= 299,
    status,
    text: async () => body,
  }
}

/** A 200 chat-completions response whose first choice holds `content`. */
export function chatCompletion(content: unknown): FetchResponseLike {
  return textResponse(
    200,
    JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }),
  )
}

/**
 * A `fetch` spy: records every call, then answers with `respond` (by default
 * an empty chat-completions response).
 */
export function createFetchSpy(
  respond: (
    url: string,
    init: FetchInitLike,
  ) => FetchResponseLike | Promise<FetchResponseLike> = () =>
    chatCompletion(''),
): FetchSpy {
  const calls: FetchCall[] = []
  const spy = async (url: string, init: FetchInitLike) => {
    calls.push({ url, init })
    return respond(url, init)
  }
  return Object.assign(spy, { calls })
}

/** Thrown by the `globalThis.fetch` guard. */
export class NetworkBlockedError extends Error {
  constructor() {
    super('network blocked: globalThis.fetch was called during a test')
    this.name = 'NetworkBlockedError'
  }
}

/** An installed `globalThis.fetch` guard. */
export interface FetchGuard {
  /** The arguments of every attempted call, in order. */
  readonly attempts: readonly (readonly unknown[])[]
  /** Puts the original `globalThis.fetch` back. */
  restore(): void
}

/**
 * Replaces `globalThis.fetch` with a function that records the attempt and
 * throws a {@link NetworkBlockedError}. Call `restore()` afterwards.
 */
export function installFetchGuard(): FetchGuard {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'fetch')
  const attempts: unknown[][] = []
  Object.defineProperty(globalThis, 'fetch', {
    configurable: true,
    writable: true,
    value: (...args: unknown[]) => {
      attempts.push(args)
      throw new NetworkBlockedError()
    },
  })
  return {
    attempts,
    restore() {
      if (original === undefined) {
        Reflect.deleteProperty(globalThis, 'fetch')
      } else {
        Object.defineProperty(globalThis, 'fetch', original)
      }
    },
  }
}

/** Runs `body` with the fetch guard installed, restoring it afterwards. */
export async function withFetchGuard<T>(
  body: (guard: FetchGuard) => T | Promise<T>,
): Promise<T> {
  const guard = installFetchGuard()
  try {
    return await body(guard)
  } finally {
    guard.restore()
  }
}
