import * as fs from 'node:fs'
import * as path from 'node:path'

/**
 * Guides for coding agents, shipped inside the package next to the commands they cite (CYCL-81).
 *
 * They used to live in a separate bundle, so a guide could name a flag the installed CLI did not have
 * yet. Here a guide is a plain file in `guides/`, published with the CLI: the guide an agent reads is
 * always the one written for the version it runs. Reading one is local only — no server, no login.
 */
export interface AgentGuide {
  /** File name without `.md`: what `skills get <name>` takes. */
  name: string
  /** One line, from the `description:` header. */
  description: string
  /** The guide itself, printed as is. */
  body: string
}

const EXTENSION = '.md'

/** `guides/` at the package root (oclif's `config.root`): next to `dist/`, in the published files. */
export function guidesDir(root: string): string {
  return path.join(root, 'guides')
}

/**
 * Split a guide file into its one-line description and its body.
 *
 * The header is the minimal front matter every guide starts with:
 *
 *     ---
 *     description: One line saying what the guide is for.
 *     ---
 *
 * A file without it, or without a description, is a packaging mistake: it is refused loudly instead
 * of being listed with an empty line nobody can choose from.
 */
export function parseGuide(name: string, text: string): AgentGuide {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(text)
  if (!match) throw new Error(`Guide ${name} has no header: start it with a --- block holding its description.`)

  const line = match[1].split(/\r?\n/).find((l) => l.startsWith('description:'))
  const description = line?.slice('description:'.length).trim() ?? ''
  if (description === '') throw new Error(`Guide ${name} has no description in its header.`)

  return {name, description, body: text.slice(match[0].length)}
}

/** Every guide in `dir`, sorted by name. A missing directory means no guide, not a failure. */
export function loadGuides(dir: string): AgentGuide[] {
  if (!fs.existsSync(dir)) return []
  return fs
    .readdirSync(dir)
    .filter((file) => file.endsWith(EXTENSION))
    .sort()
    .map((file) => parseGuide(file.slice(0, -EXTENSION.length), fs.readFileSync(path.join(dir, file), 'utf8')))
}

/**
 * The CLI commands a guide cites: every `cyi` followed by lowercase words, as written
 * (`cyi tickets show` → `tickets show`). Words stop at the first argument or flag, so
 * `cyi tickets show DRFL-3 --json` gives `tickets show`. Each citation is returned once.
 */
export function citedCommands(text: string): string[] {
  const cited = new Set<string>()
  for (const match of text.matchAll(/\bcyi((?: [a-z][a-z\d-]*)+)/g)) cited.add(match[1].trim())
  return [...cited]
}

/**
 * The citations that name no real command. A citation is real when its leading words are a command
 * id: `kb search kamal rollback` is `kb search` plus its query, while `tickets frobnicate` is not
 * a command at all (`tickets` alone is only a group). Ids are space-separated (`tickets lease claim`).
 */
export function unknownCommands(text: string, commandIds: string[]): string[] {
  const known = new Set(commandIds)
  return citedCommands(text).filter((cited) => {
    const words = cited.split(' ')
    return !words.some((_, i) => known.has(words.slice(0, i + 1).join(' ')))
  })
}
