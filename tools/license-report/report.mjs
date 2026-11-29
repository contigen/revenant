// Prints the licence of every direct dev dependency as a Markdown table, read
// from the installed packages, for pasting into docs/licenses.md.
//
// Run from anywhere: node tools/license-report/report.mjs
//
// Plain ESM with no dependencies, so it runs before `pnpm install` has added
// anything and needs no package.json of its own. Because this folder has no
// package.json it is not a workspace package and is never read as a declarer.

import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

// The globs of pnpm-workspace.yaml (`packages/*`, `apps/*`, `tools/*`),
// hard-coded so the script needs no YAML parser. Keep the two lists in step.
const WORKSPACE_PARENTS = ['packages', 'apps', 'tools']

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

/** Directories that declare dependencies: the root, then each workspace package. */
function declaringDirs() {
  const dirs = [repoRoot]
  for (const parent of WORKSPACE_PARENTS) {
    const parentDir = join(repoRoot, parent)
    if (!existsSync(parentDir)) continue // e.g. apps/ before the first app exists
    const children = readdirSync(parentDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(parentDir, entry.name))
      // A folder without a package.json (such as tools/license-report) is not
      // a workspace package.
      .filter((dir) => existsSync(join(dir, 'package.json')))
      .sort()
    dirs.push(...children)
  }
  return dirs
}

function declarerName(dir, manifest) {
  if (dir === repoRoot) return `${manifest.name ?? 'root'} (root)`
  return manifest.name ?? relative(repoRoot, dir)
}

/**
 * The `license` field as printed. A string is printed as is. Anything else (an
 * object such as `{ "type": "MIT" }`, or the legacy `licenses` array) is
 * printed as its JSON rather than interpreted.
 */
function licenseOf(manifest) {
  if (typeof manifest.license === 'string') return manifest.license
  if (manifest.license !== undefined) return JSON.stringify(manifest.license)
  if (manifest.licenses !== undefined) return JSON.stringify(manifest.licenses)
  return 'NO LICENSE FIELD'
}

function escapeCell(text) {
  return String(text).replaceAll('|', '\\|')
}

const rows = []
for (const dir of declaringDirs()) {
  const manifest = readJson(join(dir, 'package.json'))
  const declaredIn = declarerName(dir, manifest)
  for (const name of Object.keys(manifest.devDependencies ?? {})) {
    const installed = join(dir, 'node_modules', name, 'package.json')
    if (!existsSync(installed)) {
      rows.push({ name, version: 'NOT INSTALLED', license: 'NOT INSTALLED', declaredIn })
      continue
    }
    const dep = readJson(installed)
    rows.push({ name, version: dep.version ?? 'NO VERSION FIELD', license: licenseOf(dep), declaredIn })
  }
}

// Plain code-unit comparison, so the order does not depend on the locale.
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0)
rows.sort((a, b) => compare(a.name, b.name) || compare(a.declaredIn, b.declaredIn))

const lines = [
  '| Package | Version | License | Declared in |',
  '| --- | --- | --- | --- |',
  ...rows.map(
    (row) =>
      `| ${[row.name, row.version, row.license, row.declaredIn].map(escapeCell).join(' | ')} |`,
  ),
]
process.stdout.write(`${lines.join('\n')}\n`)
