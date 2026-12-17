import {execFileSync} from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {apiMock, resetApiMock} from './helpers/api-mock'
import {envelope, runExpectingExit} from './helpers/command'

vi.mock('../src/lib/api', async (io) => {
  const actual = await io<typeof import('../src/lib/api')>()
  const {apiMock} = await import('./helpers/api-mock')
  return {...actual, CliApi: vi.fn(function () { return apiMock })}
})
vi.mock('../src/lib/config', async (io) => {
  const actual = await io<typeof import('../src/lib/config')>()
  return {...actual, loadConfig: vi.fn(() => ({apiUrl: 'https://api.test', token: 'tok_test'}))}
})
vi.mock('../src/lib/subprocess', () => ({runCommand: vi.fn()}))

import AgentsAttemptsResume from '../src/commands/agents/attempts/resume'
import {runCommand} from '../src/lib/subprocess'

const ATTEMPT = '0f6c2a8e-1b7d-4c55-9e3a-2d4f6b8a9c01'
const CONVERSATION = {
  attempt_id: ATTEMPT,
  ticket: 'CYRA-12',
  ticket_title: 'Fix the lease',
  branch: 'ticket/CYRA-12',
  runtime: 'claude',
  truncated: false,
  messages: [
    {role: 'user', text: '[claude session started. Generated prompt omitted for privacy]'},
    {role: 'assistant', text: 'The lease expires too early.'},
  ],
}

let tmp: string
let repo: string
let claudeHome: string
const previousClaudeHome = process.env.CLAUDE_CONFIG_DIR

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim()
}

beforeEach(() => {
  resetApiMock()
  vi.mocked(runCommand).mockReset().mockResolvedValue(0)
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cyi-resume-')))
  const origin = path.join(tmp, 'origin.git')
  repo = path.join(tmp, 'repo')
  claudeHome = path.join(tmp, 'claude')
  process.env.CLAUDE_CONFIG_DIR = claudeHome
  git(tmp, 'init', '-q', '--bare', '-b', 'main', origin)
  git(tmp, 'clone', '-q', origin, repo)
  git(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '--allow-empty', '-m', 'init')
  git(repo, 'push', '-q', 'origin', 'HEAD:refs/heads/main', 'HEAD:refs/heads/ticket/CYRA-12')
  vi.spyOn(process, 'cwd').mockReturnValue(repo)
})

afterEach(() => {
  vi.restoreAllMocks()
  if (previousClaudeHome === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = previousClaudeHome
  fs.rmSync(tmp, {recursive: true, force: true})
})

function sessionFiles(): string[] {
  const dir = path.join(claudeHome, 'projects', repo.replace(/[^A-Za-z0-9]/g, '-'))
  return fs.existsSync(dir) ? fs.readdirSync(dir).map((name) => path.join(dir, name)) : []
}

describe('agents attempts resume', () => {
  it('downloads the conversation, switches to the ticket branch and reopens it in Claude', async () => {
    apiMock.get.mockResolvedValue(envelope(CONVERSATION))

    await runExpectingExit(AgentsAttemptsResume, [ATTEMPT], 0)

    expect(apiMock.get).toHaveBeenCalledWith(`/cli/v1/agents/conversations/${ATTEMPT}`)
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('ticket/CYRA-12')
    const files = sessionFiles()
    expect(files).toHaveLength(1)
    const sessionId = path.basename(files[0], '.jsonl')
    expect(fs.readFileSync(files[0], 'utf8')).toContain('The lease expires too early.')
    expect(runCommand).toHaveBeenCalledWith('claude', ['--resume', sessionId], process.env)
  })

  it('switches to the local ticket branch when it already exists', async () => {
    git(repo, 'branch', 'ticket/CYRA-12')
    apiMock.get.mockResolvedValue(envelope(CONVERSATION))

    await runExpectingExit(AgentsAttemptsResume, [ATTEMPT], 0)

    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('ticket/CYRA-12')
    expect(runCommand).toHaveBeenCalledOnce()
  })

  it('stops before downloading anything when the repository has unsaved changes, and leaves them intact', async () => {
    fs.writeFileSync(path.join(repo, 'notes.txt'), 'mine')

    const {message} = await runExpectingExit(AgentsAttemptsResume, [ATTEMPT], 1)

    expect(message).toContain('unsaved changes')
    expect(apiMock.get).not.toHaveBeenCalled()
    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
    expect(fs.readFileSync(path.join(repo, 'notes.txt'), 'utf8')).toBe('mine')
    expect(runCommand).not.toHaveBeenCalled()
  })

  it('stops without writing a session when the ticket branch is nowhere to be found', async () => {
    apiMock.get.mockResolvedValue(envelope({...CONVERSATION, ticket: 'CYRA-99', branch: 'ticket/CYRA-99'}))

    const {message} = await runExpectingExit(AgentsAttemptsResume, [ATTEMPT], 1)

    expect(message).toContain('ticket/CYRA-99')
    expect(sessionFiles()).toHaveLength(0)
    expect(runCommand).not.toHaveBeenCalled()
  })

  it('refuses a branch name that is not a ticket branch', async () => {
    apiMock.get.mockResolvedValue(envelope({...CONVERSATION, branch: '--upload-pack=evil'}))

    await runExpectingExit(AgentsAttemptsResume, [ATTEMPT], 1)

    expect(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('main')
    expect(runCommand).not.toHaveBeenCalled()
  })

  it('refuses to run outside a git repository', async () => {
    vi.spyOn(process, 'cwd').mockReturnValue(tmp)

    const {message} = await runExpectingExit(AgentsAttemptsResume, [ATTEMPT], 1)

    expect(message).toContain('inside the repository')
    expect(apiMock.get).not.toHaveBeenCalled()
  })
})
