/**
 * Worker-thread probe for `worker-thread.test.ts` (design VERIFY 3).
 *
 * Started with `new Worker(<this file>)` and no options, as tesseract.js
 * starts its Node worker. It reports whether the network guard preload ran
 * in this thread and whether `fetch` throws here. The URL is a closed local
 * port, so nothing leaves the machine even if the guard is missing.
 */
import { parentPort } from 'node:worker_threads'

const marker = (globalThis as Record<PropertyKey, unknown>)[
  Symbol.for('revenant.ocr.networkGuard')
]
let fetchThrows = false
try {
  await fetch('http://127.0.0.1:9/')
} catch (error) {
  fetchThrows =
    error instanceof Error && error.message.includes('network access is blocked')
}
parentPort?.postMessage({ marker: String(marker), fetchThrows })
