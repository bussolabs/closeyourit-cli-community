import {describe, expect, it} from 'vitest'
import {buildClaudeSession, claudeConfigDir, claudeProjectDir, conversationTurns, type SessionSource} from '../src/lib/claude-session'

const SOURCE: SessionSource = {
  attemptId: 'attempt-1',
  ticket: 'CYRA-12',
  ticketTitle: 'Fix the lease',
  branch: 'ticket/CYRA-12',
  truncated: true,
  messages: [
    {role: 'user', text: '[claude session started. Generated prompt omitted for privacy]'},
    {role: 'assistant', text: 'I will look at the lease.'},
    {role: 'tool', text: 'Read [input omitted]'},
    {role: 'tool', text: '[Tool output omitted]'},
    {role: 'system', text: 'Session: failure'},
  ],
}

describe('claude session paths', () => {
  it('uses CLAUDE_CONFIG_DIR when set and ~/.claude otherwise', () => {
    expect(claudeConfigDir({CLAUDE_CONFIG_DIR: '/tmp/claude-home'})).toBe('/tmp/claude-home')
    expect(claudeConfigDir({})).toMatch(/\.claude$/)
  })

  it('encodes the working folder the way Claude names its project folders', () => {
    expect(claudeProjectDir('/home/me/.claude', '/Users/me/Work/acme_api.v2')).toBe(
      '/home/me/.claude/projects/-Users-me-Work-acme-api-v2',
    )
  })
})

describe('conversationTurns', () => {
  it('opens with the preface, groups tool steps and system notes into the agent turn', () => {
    const turns = conversationTurns(SOURCE)
    expect(turns.map((turn) => turn.role)).toEqual(['user', 'assistant'])
    expect(turns[0].texts[0]).toContain('ticket CYRA-12: Fix the lease')
    expect(turns[0].texts[0]).toContain('Some messages were cut or omitted.')
    expect(turns[1].texts).toEqual([
      'I will look at the lease.',
      '[tool] Read [input omitted]',
      '[tool] [Tool output omitted]',
      '[system] Session: failure',
    ])
  })

  it('starts an agent turn right after the preface when the conversation begins with the agent', () => {
    const turns = conversationTurns({...SOURCE, truncated: false, messages: [{role: 'system', text: 'note'}, {role: 'assistant', text: 'hi'}]})
    expect(turns.map((turn) => turn.role)).toEqual(['user', 'assistant'])
    expect(turns[0].texts[1]).toBe('[system] note')
    expect(turns[0].texts[0]).not.toContain('cut or omitted')
  })
})

describe('buildClaudeSession', () => {
  it('writes one chained JSON line per turn with the session id, folder and branch', () => {
    let n = 0
    const content = buildClaudeSession(SOURCE, {
      sessionId: 'sid-1',
      cwd: '/repo',
      now: new Date('2026-12-17T10:00:00Z'),
      uuid: () => `u${++n}`,
    })
    const lines = content.trimEnd().split('\n').map((line) => JSON.parse(line))
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({
      parentUuid: null,
      uuid: 'u1',
      type: 'user',
      sessionId: 'sid-1',
      cwd: '/repo',
      gitBranch: 'ticket/CYRA-12',
      timestamp: '2026-12-17T10:00:00.000Z',
      message: {role: 'user'},
    })
    expect(lines[1]).toMatchObject({parentUuid: 'u1', uuid: 'u2', type: 'assistant', message: {role: 'assistant', model: '<synthetic>'}})
    expect(lines[1].message.content[0].text).toContain('[system] Session: failure')
  })
})
