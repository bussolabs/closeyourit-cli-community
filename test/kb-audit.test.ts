import {execFileSync} from 'node:child_process'
import {copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {beforeAll, afterAll, describe, expect, it} from 'vitest'
import {auditState, checkRule} from '../src/lib/kb-audit'
import {marker} from '../src/lib/proposal'

// Public package tests run from an archive without Git history.
const repo = mkdtempSync(join(tmpdir(), 'knowledge-rule-'))
afterAll(() => rmSync(repo, {recursive: true, force: true}))
beforeAll(() => {
  const git = (...args: string[]) => execFileSync('git', args, {cwd: repo, stdio: 'pipe'})
  git('init', '-q')
  mkdirSync(join(repo, 'src'))
  copyFileSync('README.md', join(repo, 'README.md'))
  symlinkSync('README.md', join(repo, 'CLAUDE.md'))
  git('add', 'README.md', 'CLAUDE.md')
  git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgSign=false', 'commit', '-qm', 'Record the guide')
})

describe('knowledge checks against committed files', () => {
  it('distinguishes matches, missing files and missing literals', () => {
    expect(checkRule(repo, 'README.md', 'closeyourit-cli', 'page')).toBeUndefined()
    const issue = checkRule(repo, 'README.md', 'require-this-specific-policy', 'page')!
    expect(issue.expected).toContain('require-this-specific-policy')
    expect(marker(issue.source)).not.toEqual(marker(checkRule(repo, '.github/workflows/absent-policy.yml', 'rule', 'page')!.source))
  })
  it('refuses traversal, private files and empty checks', () => {
    for (const file of ['../README.md', '.env', '/README.md']) expect(() => checkRule(repo, file, 'x', 'p')).toThrow()
    expect(() => checkRule(repo, 'README.md', ' ', 'p')).toThrow()
  })
})

it('rejects checks outside the repository root and invalid literals', () => {
  expect(() => checkRule(join(repo, 'src'), 'README.md', 'rule', 'page')).toThrow('repository root')
  expect(() => checkRule(repo, 'CLAUDE.md', 'rule', 'page')).toThrow('regular file')
  for (const text of ['two\nlines', 'x'.repeat(201)]) {
    expect(() => checkRule(repo, 'README.md', text, 'page')).toThrow('short literal')
  }
})

it('allows creation only for the explicitly selected noncompliant project', () => {
  const issue = checkRule(repo, 'README.md', 'require-this-specific-policy', 'page')
  expect(auditState(undefined, issue)).toBe('unmapped')
  expect(auditState('CYCL', undefined, 'CYCL')).toBe('compliant')
  expect(auditState('CYCL', issue)).toBe('proposed')
  expect(auditState('CYCL', issue, 'CYRA')).toBe('proposed')
  expect(auditState('CYCL', issue, 'CYCL')).toBe('create')
})
