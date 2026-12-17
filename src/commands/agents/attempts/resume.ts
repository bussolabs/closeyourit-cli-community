import {Args} from '@oclif/core'
import {execFile} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import {promisify} from 'node:util'
import {BaseCommand} from '../../../base'
import {buildClaudeSession, claudeConfigDir, claudeProjectDir, type SavedMessage} from '../../../lib/claude-session'
import {runCommand} from '../../../lib/subprocess'

const exec = promisify(execFile)

interface SavedConversation {
  attempt_id: string
  ticket: string
  ticket_title: string
  branch: string
  truncated: boolean
  messages: SavedMessage[]
}

// The branch comes from the server and goes into git's argv: only the shape the automator creates is accepted.
const TICKET_BRANCH = /^ticket\/[A-Za-z0-9_-]+$/

export default class AgentsAttemptsResume extends BaseCommand {
  // The terminal belongs to Claude once it starts.
  static enableJsonFlag = false

  static description =
    "Continue an agent attempt on this computer: download its saved conversation, switch this repository to the ticket branch and reopen the conversation in Claude. Stops without touching anything when the repository has unsaved changes"

  static examples = ['<%= config.bin %> agents attempts resume 0f6c2a8e-1b7d-4c55-9e3a-2d4f6b8a9c01']

  static args = {
    attempt: Args.string({description: 'Attempt id (shown in the ticket Automation tab and by `agents sessions search`)', required: true}),
  }

  async run(): Promise<void> {
    const {args} = await this.parse(AgentsAttemptsResume)

    const root = await this.repositoryRoot()
    const {stdout: changes} = await this.git(root, ['status', '--porcelain'])
    if (changes.trim() !== '') {
      this.error(
        'This repository has unsaved changes: commit or stash them first. Nothing was changed.',
        {exit: 1},
      )
    }

    const {data} = await this.api.get<SavedConversation>(
      `/cli/v1/agents/conversations/${encodeURIComponent(args.attempt)}`,
    )
    if (!TICKET_BRANCH.test(data.branch)) this.error(`Unexpected branch name from the server: ${data.branch}`, {exit: 1})

    await this.switchToBranch(root, data.branch)

    const sessionId = randomUUID()
    const dir = claudeProjectDir(claudeConfigDir(), root)
    fs.mkdirSync(dir, {recursive: true, mode: 0o700})
    const content = buildClaudeSession(
      {
        attemptId: data.attempt_id,
        ticket: data.ticket,
        ticketTitle: data.ticket_title,
        branch: data.branch,
        truncated: data.truncated,
        messages: data.messages,
      },
      {sessionId, cwd: root},
    )
    fs.writeFileSync(path.join(dir, `${sessionId}.jsonl`), content, {mode: 0o600})

    this.log(`${data.ticket}: on branch ${data.branch}, opening the agent conversation in Claude (session ${sessionId}).`)
    const code = await runCommand('claude', ['--resume', sessionId], process.env)
    this.exit(code)
  }

  private async repositoryRoot(): Promise<string> {
    try {
      const {stdout} = await this.git(process.cwd(), ['rev-parse', '--show-toplevel'])
      return stdout.trim()
    } catch {
      return this.error('Run this command inside the repository of the ticket.', {exit: 1})
    }
  }

  /** Switches to the ticket branch: the local one when it exists, otherwise the one on origin. */
  private async switchToBranch(root: string, branch: string): Promise<void> {
    const {stdout: current} = await this.git(root, ['rev-parse', '--abbrev-ref', 'HEAD'])
    if (current.trim() === branch) return

    try {
      await this.git(root, ['fetch', 'origin', `+refs/heads/${branch}:refs/remotes/origin/${branch}`])
    } catch {
      // Offline or the branch is not on origin: a local branch is still fine.
    }

    if (await this.refExists(root, `refs/heads/${branch}`)) {
      await this.git(root, ['switch', branch])
    } else if (await this.refExists(root, `refs/remotes/origin/${branch}`)) {
      await this.git(root, ['switch', '--track', '-c', branch, `origin/${branch}`])
    } else {
      this.error(`Branch ${branch} is not in this repository nor on origin: run the command inside the repository of the ticket.`, {
        exit: 1,
      })
    }
  }

  private async refExists(root: string, ref: string): Promise<boolean> {
    try {
      await this.git(root, ['show-ref', '--verify', '--quiet', ref])
      return true
    } catch {
      return false
    }
  }

  private git(cwd: string, args: string[]): Promise<{stdout: string}> {
    return exec('git', args, {cwd})
  }
}
