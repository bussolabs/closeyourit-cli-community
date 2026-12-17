import {execFileSync} from 'node:child_process'
import type {Proposal} from './proposal'

export function checkRule(repo: string, file: string, literal: string, page: string): Proposal | undefined {
  if (!/^(?:AGENTS\.md|CLAUDE\.md|README\.md|\.github\/workflows\/[\w.-]+\.ya?ml)$/.test(file))
    throw new Error('Expected a repository guide or GitHub Actions workflow')
  if (!literal.trim() || literal.length > 200 || /[\r\n]/.test(literal)) throw new Error('Expected one short literal')
  const git = (...args: string[]) => execFileSync('git', args, {cwd: repo, encoding: 'utf8', stdio: 'pipe'})
  if (git('rev-parse', '--show-prefix').trim()) throw new Error('Expected a repository root')
  const entry = git('ls-tree', 'HEAD', '--', file)
  if (entry && !entry.startsWith('100')) throw new Error('Expected a regular file')
  if (entry && git('show', 'HEAD:' + file).includes(literal)) return
  return {
    source: JSON.stringify(['kb', page, file, literal]),
    title: 'Apply the knowledge rule to ' + file,
    description: 'Knowledge page ' + page + ' requires “' + literal + '” in ' + file + '. Verify the convention and update the project.',
    given: 'The project follows knowledge page ' + page,
    when: 'The repository is checked against that rule',
    then: file + ' is present',
    expected: file + ' contains “' + literal + '”',
  }
}

export function auditState(project: string | undefined, proposal: Proposal | undefined, requested?: string) {
  if (!project) return 'unmapped'
  if (!proposal) return 'compliant'
  return requested === project ? 'create' : 'proposed'
}
