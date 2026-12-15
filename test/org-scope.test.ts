import {mkdtempSync, readFileSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

import Login from '../src/commands/login'
import Logout from '../src/commands/logout'
import OrgList from '../src/commands/org/list'
import OrgShow from '../src/commands/org/show'
import OrgSwitch from '../src/commands/org/switch'
import {configPath, loadConfig, loadStoredConfig, saveConfig, withActiveLogin} from '../src/lib/config'
import {deviceLogin} from '../src/lib/login'
import {updateNotice} from '../src/lib/update-check'
import {runCaptured, runExpectingExit} from './helpers/command'

vi.mock('../src/lib/login', () => ({deviceLogin: vi.fn()}))
vi.mock('../src/lib/update-check', () => ({updateNotice: vi.fn()}))

const apiUrl = 'https://api.test'
const login = (slug: string) => ({
  apiUrl, token: 'fixture-' + slug,
  account: {id: slug, name: slug, email: slug + '@example.test'},
  organization: {id: slug, slug, name: slug},
})
const alpha = login('alpha')
const beta = login('beta')
const shared = withActiveLogin(withActiveLogin({apiUrl}, alpha), beta)
const request = vi.fn()
let dir: string
let original: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'cyi-org-scope-'))
  vi.clearAllMocks()
  vi.stubGlobal('fetch', request)
  vi.stubEnv('CLOSEYOURIT_CONFIG_DIR', dir)
  vi.stubEnv('CLOSEYOURIT_TOKEN', undefined)
  vi.stubEnv('CLOSEYOURIT_API_URL', undefined)
  vi.stubEnv('CLOSEYOURIT_ORGANIZATION', undefined)
  saveConfig(shared)
  original = readFileSync(configPath(), 'utf8')
  vi.stubEnv('CLOSEYOURIT_ORGANIZATION', ' Alpha ')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  rmSync(dir, {recursive: true, force: true})
})

describe('process-scoped organization selection', () => {
  it('uses the selected login only for this process and keeps the original default', () => {
    vi.stubEnv('CLOSEYOURIT_API_URL', apiUrl + ':443/')
    expect(loadConfig()).toMatchObject({...alpha, apiUrl: apiUrl + ':443/'})
    expect(loadStoredConfig()).toEqual(shared)
    vi.stubEnv('CLOSEYOURIT_ORGANIZATION', undefined)
    vi.stubEnv('CLOSEYOURIT_API_URL', undefined)
    expect(loadConfig()).toEqual(shared)
    expect(readFileSync(configPath(), 'utf8')).toBe(original)
  })

  it('org show authenticates with the selected login and org list marks the same organization', async () => {
    request.mockResolvedValueOnce(Response.json({data: alpha.organization}))
    const shown = await runCaptured(OrgShow, ['--json'])
    expect(JSON.parse(shown.stdout).data.slug).toBe('alpha')
    expect(request).toHaveBeenCalledTimes(1)
    expect(request.mock.calls[0][0]).toBe(apiUrl + '/cli/v1/organization')
    expect(request.mock.calls[0][1].headers.Authorization).toBe('Bearer ' + alpha.token)
    const listed = await runCaptured(OrgList, ['--json'])
    expect(JSON.parse(listed.stdout)).toMatchObject([{slug: 'alpha', active: true}, {slug: 'beta', active: false}])
    expect(shown.stdout + listed.stdout).not.toContain('fixture-')
    expect(readFileSync(configPath(), 'utf8')).toBe(original)
  })

  it('supports a legacy single saved login and a saved profile without an active login', () => {
    for (const cfg of [alpha, {apiUrl, logins: [alpha]}]) {
      vi.stubEnv('CLOSEYOURIT_ORGANIZATION', undefined)
      saveConfig(cfg)
      vi.stubEnv('CLOSEYOURIT_ORGANIZATION', 'alpha')
      expect(loadConfig()).toMatchObject(alpha)
    }
  })

  it.each([
    ['unknown', {CLOSEYOURIT_ORGANIZATION: 'missing'}],
    ['blank', {CLOSEYOURIT_ORGANIZATION: ' '}],
    ['explicit token', {CLOSEYOURIT_TOKEN: 'fixture-explicit'}],
    ['different endpoint', {CLOSEYOURIT_API_URL: 'https://other.test'}],
  ] as const)('rejects %s before any request, without falling back', async (_, overrides) => {
    for (const [key, value] of Object.entries(overrides)) vi.stubEnv(key, value)
    await expectRejected(OrgShow)
  })

  it('cannot persist a scoped selection, even when a caller saves the runtime configuration', () => {
    expect(() => saveConfig(loadConfig())).toThrow(/CLOSEYOURIT_ORGANIZATION/)
    expect(readFileSync(configPath(), 'utf8')).toBe(original)
  })

  it('rejects conflicting active and saved identities even when their organization id matches', async () => {
    vi.stubEnv('CLOSEYOURIT_ORGANIZATION', undefined)
    saveConfig({...alpha, logins: [{...alpha, token: 'fixture-other'}]})
    original = readFileSync(configPath(), 'utf8')
    vi.stubEnv('CLOSEYOURIT_ORGANIZATION', 'alpha')
    await expectRejected(OrgShow)
  })

  it('never sends a request with an empty saved credential', async () => {
    vi.stubEnv('CLOSEYOURIT_ORGANIZATION', undefined)
    saveConfig({...beta, logins: [{...alpha, token: ' '}]})
    original = readFileSync(configPath(), 'utf8')
    vi.stubEnv('CLOSEYOURIT_ORGANIZATION', 'alpha')
    await expectRejected(OrgShow)
  })

  it('only considers the issuing endpoint even if a different endpoint also has the requested slug', async () => {
    vi.stubEnv('CLOSEYOURIT_ORGANIZATION', undefined)
    saveConfig({...beta, logins: [{...alpha, apiUrl: 'https://other.test'}]})
    original = readFileSync(configPath(), 'utf8')
    vi.stubEnv('CLOSEYOURIT_ORGANIZATION', 'alpha')
    await expectRejected(OrgShow)
    vi.stubEnv('CLOSEYOURIT_API_URL', 'https://other.test')
    await expectRejected(OrgShow)
  })

  it('rejects case-insensitive collisions between organizations without exposing logins', async () => {
    vi.stubEnv('CLOSEYOURIT_ORGANIZATION', undefined)
    saveConfig({...beta, logins: [alpha, {...login('third'), organization: {...alpha.organization, id: 'third', slug: 'ALPHA'}}]})
    original = readFileSync(configPath(), 'utf8')
    vi.stubEnv('CLOSEYOURIT_ORGANIZATION', 'alpha')
    await expectRejected(OrgShow)
  })

  it.each([['login', Login, []], ['logout', Logout, []], ['org switch', OrgSwitch, ['other']]] as const)(
    'prevents changes to saved logins in %s', async (_, command, args) => {
      await expectRejected(command, [...args])
    },
  )
})

async function expectRejected(command: Parameters<typeof runExpectingExit>[0], args: string[] = []) {
  const {stdout} = await runExpectingExit(command, [...args, '--json'], 2)
  expect(JSON.parse(stdout).error.message).toContain('CLOSEYOURIT_ORGANIZATION')
  expect(stdout).not.toContain('fixture-')
  expect(request).not.toHaveBeenCalled()
  expect(deviceLogin).not.toHaveBeenCalled()
  expect(updateNotice).not.toHaveBeenCalled()
  expect(readFileSync(configPath(), 'utf8')).toBe(original)
}
