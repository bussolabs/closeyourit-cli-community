import {beforeEach, describe, expect, it, vi} from 'vitest'
import {apiMock, resetApiMock} from './helpers/api-mock'
import {envelope, runCaptured, runExpectingExit} from './helpers/command'

vi.mock('../src/lib/api', async (io) => {
  const actual = await io<typeof import('../src/lib/api')>()
  const {apiMock} = await import('./helpers/api-mock')
  return {...actual, CliApi: vi.fn(function () { return apiMock })}
})
vi.mock('../src/lib/config', async (io) => {
  const actual = await io<typeof import('../src/lib/config')>()
  return {...actual, loadConfig: vi.fn(() => ({apiUrl: 'https://api.test', token: 'tok_test'}))}
})

import AgentsSessionsSearch from '../src/commands/agents/sessions/search'

const HIT = {
  attempt_id: 'attempt-1',
  phase: 'autopilot',
  status: 'failed',
  started_at: '2026-12-16T10:00:00Z',
  ticket: 'CYRA-12',
  ticket_title: 'Fix the lease',
  role: 'tool',
  message_index: 3,
  snippet: 'raised LeaseExpired at claim',
  path: '/member/tickets/t-1?conversation=attempt-1&tab=automation#conversation-message-3',
}

beforeEach(() => resetApiMock())

describe('agents sessions search', () => {
  it('joins the words into one query and prints ticket, date, match and the link to the match', async () => {
    apiMock.get.mockResolvedValue(envelope([HIT]))
    const {stdout} = await runCaptured(AgentsSessionsSearch, ['Lease', 'Expired'])
    expect(apiMock.get).toHaveBeenCalledWith('/cli/v1/agents/conversations?q=Lease+Expired')
    expect(stdout).toContain('CYRA-12')
    expect(stdout).toContain('2026-12-16T10:00:00Z')
    expect(stdout).toContain('raised LeaseExpired at claim')
    expect(stdout).toContain('https://api.test/member/tickets/t-1?conversation=attempt-1&tab=automation#conversation-message-3')
  })

  it('refuses a query shorter than 3 characters without calling the server', async () => {
    await runExpectingExit(AgentsSessionsSearch, ['ab'], 2)
    expect(apiMock.get).not.toHaveBeenCalled()
  })
})
