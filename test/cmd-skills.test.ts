import {beforeEach, describe, expect, it, vi} from 'vitest'
import {apiMock, resetApiMock} from './helpers/api-mock'
import {runCaptured, runExpectingExit, testConfig} from './helpers/command'

vi.mock('../src/lib/api', async (io) => {
  const actual = await io<typeof import('../src/lib/api')>()
  const {apiMock} = await import('./helpers/api-mock')
  return {...actual, CliApi: vi.fn(function () { return apiMock })}
})
// No token at all: the guides must work before anyone has logged in (CYCL-81).
vi.mock('../src/lib/config', async (io) => {
  const actual = await io<typeof import('../src/lib/config')>()
  return {...actual, loadConfig: vi.fn(() => ({apiUrl: 'https://api.test'}))}
})

vi.mock('../src/lib/update-check', () => ({updateNotice: vi.fn()}))

import {updateNotice} from '../src/lib/update-check'
import {loadConfig} from '../src/lib/config'
import SkillsList from '../src/commands/skills/list'
import SkillsGet from '../src/commands/skills/get'
import {guidesDir, loadGuides} from '../src/lib/agent-guides'

beforeEach(() => resetApiMock())

/** What the package really ships, read the same way the commands read it. */
async function shipped() {
  return loadGuides(guidesDir((await testConfig()).root))
}

/** Not a single request may leave: no server, no login, no network. */
function expectNoServerCall(): void {
  expect(loadConfig).not.toHaveBeenCalled()
  expect(updateNotice).not.toHaveBeenCalled()
  for (const method of ['get', 'post', 'put', 'patch', 'delete', 'upload', 'download'] as const) {
    expect(apiMock[method]).not.toHaveBeenCalled()
  }
}

describe('skills list', () => {
  it('prints one row per shipped guide with its name and description, without logging in', async () => {
    const guides = await shipped()
    expect(guides.length).toBeGreaterThan(0)

    const {stdout} = await runCaptured(SkillsList, [])
    const lines = stdout.split('\n')
    expect(lines[0]).toMatch(/^NAME\s+DESCRIPTION$/)
    // Header + separator + one line per guide, nothing else.
    expect(lines).toHaveLength(guides.length + 2)
    for (const [i, guide] of guides.entries()) {
      const row = lines[i + 2]
      expect(row.startsWith(`${guide.name} `)).toBe(true)
      expect(row.endsWith(guide.description)).toBe(true)
    }

    expectNoServerCall()
  })

  it('ships the autonomous work guide', async () => {
    const {stdout} = await runCaptured(SkillsList, [])
    expect(stdout).toMatch(/^autopilot\s+/m)
  })

  it('--json returns exactly the structured list, with no text mixed in', async () => {
    const guides = await shipped()
    const {result, stdout} = await runCaptured(SkillsList, ['--json'])
    const expected = {data: guides.map(({name, description}) => ({name, description}))}
    expect(result).toEqual(expected)
    expect(JSON.parse(stdout)).toEqual(expected)
    expectNoServerCall()
  })
})

describe('skills get', () => {
  it('prints the guide text shipped with this version, as is', async () => {
    const autopilot = (await shipped()).find((g) => g.name === 'autopilot')!
    const {stdout} = await runCaptured(SkillsGet, ['autopilot'])
    expect(stdout).toBe(autopilot.body.trimEnd())
    // The header is metadata for `skills list`, not part of the text an agent reads.
    expect(stdout).not.toContain('description:')
    expectNoServerCall()
  })

  it('--json returns name, description and body', async () => {
    const triage = (await shipped()).find((g) => g.name === 'triage')!
    const {result, stdout} = await runCaptured(SkillsGet, ['triage', '--json'])
    expect(result).toEqual({data: triage})
    expect(JSON.parse(stdout)).toEqual({data: triage})
  })

  it('an unknown name lists the available guides and exits as not found', async () => {
    const names = (await shipped()).map((g) => g.name)
    const {stderr} = await runExpectingExit(SkillsGet, ['nope'], 5)
    expect(stderr).toContain('C404-GDE-001')
    expect(stderr).toContain('Guide not found: nope')
    expect(stderr).toContain(`Available guides: ${names.join(', ')}.`)
    expect(stderr).toContain('cyi skills list')
    expectNoServerCall()
  })

  it('an unknown name in --json gives one envelope with the available guides in details', async () => {
    const guides = await shipped()
    const {stdout} = await runExpectingExit(SkillsGet, ['nope', '--json'], 5)
    const body = JSON.parse(stdout) as {error: {code: string; details: unknown; next_steps: string[]}}
    expect(body.error.code).toBe('C404-GDE-001')
    expect(body.error.details).toEqual({available: guides.map(({name, description}) => ({name, description}))})
    expect(body.error.next_steps).toEqual(['cyi skills list'])
  })
})
