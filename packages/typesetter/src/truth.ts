/**
 * The Truth_File: a machine-readable record of what a typeset listing printed
 * (typesetter-corpus Req 10). The OCR evaluation scores recovered lines
 * against it.
 *
 * {@link buildTruth} turns a {@link PageLayout} and the source file's base
 * name and SHA-256 into a {@link TruthFile}; {@link renderTruth} serialises it
 * with a fixed key order, two-space indentation and one final LF. The output
 * holds no timestamp, absolute path, user name or host name (Req 9.3), so the
 * same layout and source always give the same bytes (Req 9.1).
 *
 * The module is pure and performs no I/O.
 *
 * @packageDocumentation
 */
import type { PageLayout } from './layout.ts'

/** The generator named in the provenance (Req 10.2). */
const GENERATOR = '@revenant/typesetter'

/** The layout name named in the provenance (Req 10.2). */
const LAYOUT_NAME = 'revenant-typeset-v1'

/** One printed Row with its 1-based page and 1-based row on that page. */
export interface TruthLine {
  readonly lineNo: number
  readonly text: string
  readonly code: string
  readonly page: number
  readonly row: number
}

/** Where the Truth_File came from (Req 10.2). */
export interface TruthProvenance {
  /** The source file's base name, never a path. */
  readonly source: string
  /** SHA-256 of the source bytes, 64 lowercase hex digits. */
  readonly sha256: string
  readonly generator: string
  readonly layout: string
  /** How the codes were computed. */
  readonly codes: string
}

/** The Truth_File model (Req 10.1). */
export interface TruthFile {
  readonly schemaVersion: 1
  /** The title printed in each header. */
  readonly program: string
  /** The Dialect id. */
  readonly dialect: string
  readonly lines: readonly TruthLine[]
  readonly provenance: TruthProvenance
}

/**
 * Build the Truth_File model from a layout and the source bytes (Req 10).
 *
 * @param page - The Page_Layout that was rendered.
 * @param sourceBaseName - The source file's base name, such as `game.bas`.
 * @param sourceSha256 - SHA-256 of the source bytes, as lowercase hex.
 * @throws RangeError if the base name is empty or holds a path separator, or
 *   the digest is not 64 lowercase hex digits.
 */
export function buildTruth(
  page: PageLayout,
  sourceBaseName: string,
  sourceSha256: string,
): TruthFile {
  if (sourceBaseName.length === 0 || /[/\\]/.test(sourceBaseName)) {
    throw new RangeError(
      `the source name "${sourceBaseName}" must be a non-empty base name with no path separator`,
    )
  }
  if (!/^[0-9a-f]{64}$/.test(sourceSha256)) {
    throw new RangeError(
      'the source SHA-256 must be 64 lowercase hexadecimal digits',
    )
  }
  const lines: TruthLine[] = page.pages.flatMap((p, pageIndex) =>
    p.rows.map((r, rowIndex) => ({
      lineNo: r.lineNo,
      text: r.text,
      code: r.code,
      page: pageIndex + 1,
      row: rowIndex + 1,
    })),
  )
  return {
    schemaVersion: 1,
    program: page.title,
    dialect: page.dialectId,
    lines,
    provenance: {
      source: sourceBaseName,
      sha256: sourceSha256,
      generator: GENERATOR,
      layout: LAYOUT_NAME,
      codes: `computed by the checksum function of dialect ${page.dialectId}`,
    },
  }
}

/**
 * Serialise with fixed key order, two-space indent and a final LF (Req 10.3).
 *
 * The objects are rebuilt in the documented key order, so the output does
 * not depend on the key order of the value passed in.
 */
export function renderTruth(truth: TruthFile): string {
  const ordered = {
    schemaVersion: truth.schemaVersion,
    program: truth.program,
    dialect: truth.dialect,
    lines: truth.lines.map(l => ({
      lineNo: l.lineNo,
      text: l.text,
      code: l.code,
      page: l.page,
      row: l.row,
    })),
    provenance: {
      source: truth.provenance.source,
      sha256: truth.provenance.sha256,
      generator: truth.provenance.generator,
      layout: truth.provenance.layout,
      codes: truth.provenance.codes,
    },
  }
  return JSON.stringify(ordered, null, 2) + '\n'
}
