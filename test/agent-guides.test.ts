// CYCL-81 — a guide never cites a command this CLI does not have.
//
// The guides ship in the same package as the commands, so they cannot fall behind a release. They can
// still be wrong on the day they are written: a renamed command, a typo, a group cited as if it were
// a command. An agent following the guide would then fail on a line it believed correct. This check
// reads every shipped guide, takes every `cyi …` it cites and looks it up among the real commands.
//
// The real commands are derived from src/commands, the same tree oclif compiles into dist/commands
// and builds the manifest from (scripts/generate-manifest.mjs): a hand-written list would go out of
// sync exactly like the guides.

import {mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {fileURLToPath} from 'node:url'

import {describe, expect, it} from 'vitest'

import {citedCommands, guidesDir, loadGuides, parseGuide, unknownCommands} from '../src/lib/agent-guides'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

// Command ids as the user types them (`tickets lease claim`): one per command file, nesting by folder.
function commandIds(dir: string, prefix: string[] = []): string[] {
  const ids: string[] = []
  for (const entry of readdirSync(dir, {withFileTypes: true})) {
    if (entry.isDirectory()) {
      ids.push(...commandIds(path.join(dir, entry.name), [...prefix, entry.name]))
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      const name = entry.name.slice(0, -'.ts'.length)
      ids.push((name === 'index' ? prefix : [...prefix, name]).join(' '))
    }
  }

  return ids
}

const COMMANDS = commandIds(path.join(ROOT, 'src/commands'))
const GUIDES = loadGuides(guidesDir(ROOT))

describe('shipped guides', () => {
  it('there really are guides and commands to compare', () => {
    // On an empty list the check below would pass without checking anything.
    expect(GUIDES.length).toBeGreaterThan(0)
    expect(COMMANDS).toContain('tickets show')
  })

  it('every guide has a name, a one-line description and a text', () => {
    for (const guide of GUIDES) {
      expect(guide.name).toMatch(/^[a-z][a-z\d-]*$/)
      expect(guide.description).not.toContain('\n')
      expect(guide.body.trim()).not.toBe('')
    }
  })

  it('every guide cites at least one command, and every command it cites exists', () => {
    const wrong = GUIDES.flatMap((guide) => unknownCommands(guide.body, COMMANDS).map((cited) => `${guide.name}: cyi ${cited}`))
    // Guide and command in the message: whoever broke it reads at once which line to fix.
    expect(wrong, `guides citing commands this CLI does not have:\n${wrong.join('\n')}`).toEqual([])
    for (const guide of GUIDES) expect(citedCommands(guide.body), guide.name).not.toEqual([])
  })

  it('the guides folder is published with the package', () => {
    const files = (JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {files: string[]}).files
    expect(files).toContain('/guides')
  })
})

describe('citedCommands', () => {
  it('takes the command words and stops at arguments and flags', () => {
    const text = 'Run `cyi tickets show DRFL-3 --json`, then cyi tickets lease claim <id> and cyi kb search retry backoff.'
    expect(citedCommands(text)).toEqual(['tickets show', 'tickets lease claim', 'kb search retry backoff'])
  })

  it('cites each command once and ignores a bare cyi', () => {
    expect(citedCommands('cyi whoami\ncyi whoami --json\ncyi --help\ncyi_u_token')).toEqual(['whoami'])
  })
})

describe('unknownCommands', () => {
  const ids = ['tickets show', 'tickets lease claim', 'kb search']

  it('accepts a command followed by its free words', () => {
    expect(unknownCommands('cyi kb search kamal rollback', ids)).toEqual([])
  })

  it('names a command that does not exist', () => {
    expect(unknownCommands('cyi tickets show X\ncyi tickets frobnicate X', ids)).toEqual(['tickets frobnicate'])
  })

  it('refuses a group cited as if it were a command', () => {
    expect(unknownCommands('cyi tickets lease', ids)).toEqual(['tickets lease'])
  })

  it('fails the shipped-guides check on a guide citing a missing command, naming guide and command', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'cyi-guides-'))
    try {
      writeFileSync(path.join(dir, 'broken.md'), '---\ndescription: Broken.\n---\nRun cyi tickets frobnicate DRFL-3.\n')
      const wrong = loadGuides(dir).flatMap((g) => unknownCommands(g.body, COMMANDS).map((c) => `${g.name}: cyi ${c}`))
      expect(wrong).toEqual(['broken: cyi tickets frobnicate'])
    } finally {
      rmSync(dir, {recursive: true, force: true})
    }
  })
})

describe('parseGuide / loadGuides', () => {
  it('splits the header from the text', () => {
    expect(parseGuide('x', '---\ndescription:  Does x. \n---\n# X\nbody\n')).toEqual({
      name: 'x',
      description: 'Does x.',
      body: '# X\nbody\n',
    })
  })

  it('refuses a guide without a header', () => {
    expect(() => parseGuide('x', '# X\n')).toThrow('Guide x has no header')
  })

  it('refuses a guide without a description', () => {
    expect(() => parseGuide('x', '---\ntitle: X\n---\nbody\n')).toThrow('Guide x has no description')
  })

  it('a missing folder means no guide', () => {
    expect(loadGuides(path.join(tmpdir(), 'cyi-no-such-guides-dir'))).toEqual([])
  })

  it('reads only .md files, sorted by name', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'cyi-guides-'))
    try {
      writeFileSync(path.join(dir, 'b.md'), '---\ndescription: B.\n---\nb\n')
      writeFileSync(path.join(dir, 'a.md'), '---\ndescription: A.\n---\na\n')
      writeFileSync(path.join(dir, 'notes.txt'), 'ignored')
      expect(loadGuides(dir).map((g) => g.name)).toEqual(['a', 'b'])
    } finally {
      rmSync(dir, {recursive: true, force: true})
    }
  })
})

it('offers the public skills commands and uses fenced agent output for ticket text', () => {
  expect(COMMANDS).toEqual(expect.arrayContaining(['skills list', 'skills get']))
  for (const guide of GUIDES) {
    for (const line of guide.body.split('\n')) {
      if (/cyi tickets (?:show|work-context) /.test(line)) expect(line).toContain('--agent')
    }
  }
})
