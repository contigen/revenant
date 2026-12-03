/**
 * The Node {@link RepairDeps} of the `repair` command (ocr-adapters design,
 * "apps/photo-to-playable"), passed by the CLI dispatcher.
 *
 * Building these makes no request and loads no native module: the codec,
 * the model paths and the Tesseract worker are created only when
 * `runRepair` asks for them, and `fetch` reaches an adapter only for
 * `--adapter vision` with its key and model set (Req 16.1).
 *
 * @packageDocumentation
 */
import { createTesseractAdapter } from '@revenant/ocr'
import {
  fileCacheStore,
  nodeCodec,
  nodeTesseractPaths,
} from '@revenant/ocr/node'
import type { RepairDeps } from './repair.ts'

/** The Node defaults: `process.env`, the global `fetch`, the Node codec and file store. */
export function nodeRepairDeps(): RepairDeps {
  return {
    env: process.env,
    fetch: globalThis.fetch,
    codec: nodeCodec,
    tesseractPaths: nodeTesseractPaths,
    fileStore: fileCacheStore,
    createTesseract: createTesseractAdapter,
  }
}
