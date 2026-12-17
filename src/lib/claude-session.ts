import {randomUUID} from 'node:crypto'
import * as os from 'node:os'
import * as path from 'node:path'

// CYCL-83 — turn the saved conversation of an agent attempt into a Claude Code session file, so
// `claude --resume <id>` reopens it on the person's own computer.
//
// The session file format is Claude Code's own and is not documented: only the minimum Claude needs
// to show and continue a conversation is written. The saved conversation keeps role and text only
// (tool inputs and outputs are never uploaded), so tool steps become plain text in the agent's turn.

export interface SavedMessage {
  role: 'user' | 'assistant' | 'tool' | 'system'
  text: string
}

export interface SessionSource {
  attemptId: string
  ticket: string
  ticketTitle: string
  branch: string
  truncated: boolean
  messages: SavedMessage[]
}

/** Where Claude Code keeps its sessions: `$CLAUDE_CONFIG_DIR`, else `~/.claude`. */
export function claudeConfigDir(env: NodeJS.ProcessEnv = process.env): string {
  return env.CLAUDE_CONFIG_DIR?.trim() || path.join(os.homedir(), '.claude')
}

/** The folder Claude reads the sessions of `cwd` from: every character that is not a letter or digit becomes `-`. */
export function claudeProjectDir(configDir: string, cwd: string): string {
  return path.join(configDir, 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'))
}

/** The first thing Claude reads: where the conversation comes from and what is missing from it. */
export function resumePreface(source: SessionSource): string {
  const lines = [
    `This is the saved conversation of an agent attempt (${source.attemptId}) on ticket ${source.ticket}: ${source.ticketTitle}.`,
    `It was reopened on a person's computer, on branch ${source.branch}, to continue the work by hand.`,
    'The generated prompt, the tool inputs and the tool outputs were not saved; private text shows as [REDACTED].',
  ]
  if (source.truncated) lines.push('Some messages were cut or omitted.')
  return lines.join(' ')
}

type Turn = {role: 'user' | 'assistant'; texts: string[]}

/**
 * Groups the saved messages into alternating turns: user messages open a user turn, assistant text and tool
 * steps an agent turn; system notes join the turn they follow. The preface always opens the first user turn.
 */
export function conversationTurns(source: SessionSource): Turn[] {
  const turns: Turn[] = [{role: 'user', texts: [resumePreface(source)]}]
  for (const message of source.messages) {
    const text = message.role === 'tool' ? `[tool] ${message.text}` : message.role === 'system' ? `[system] ${message.text}` : message.text
    const role = message.role === 'system' ? turns.at(-1)!.role : message.role === 'user' ? 'user' : 'assistant'
    const last = turns.at(-1)!
    if (last.role === role) last.texts.push(text)
    else turns.push({role, texts: [text]})
  }
  return turns
}

/** The session file content (JSON Lines), one line per turn, each chained to the previous one. */
export function buildClaudeSession(
  source: SessionSource,
  options: {sessionId: string; cwd: string; now?: Date; uuid?: () => string},
): string {
  const uuid = options.uuid ?? randomUUID
  const timestamp = (options.now ?? new Date()).toISOString()
  let parentUuid: string | null = null
  const lines = conversationTurns(source).map((turn, index) => {
    const id = uuid()
    const text = turn.texts.join('\n\n')
    const message =
      turn.role === 'user'
        ? {role: 'user', content: text}
        : {
            id: `msg_resumed_${index}`,
            type: 'message',
            role: 'assistant',
            model: '<synthetic>',
            content: [{type: 'text', text}],
            stop_reason: 'end_turn',
            stop_sequence: null,
            usage: {input_tokens: 0, output_tokens: 0},
          }
    const line = {
      parentUuid,
      isSidechain: false,
      userType: 'external',
      cwd: options.cwd,
      sessionId: options.sessionId,
      gitBranch: source.branch,
      type: turn.role,
      message,
      uuid: id,
      timestamp,
    }
    parentUuid = id
    return JSON.stringify(line)
  })
  return lines.join('\n') + '\n'
}
