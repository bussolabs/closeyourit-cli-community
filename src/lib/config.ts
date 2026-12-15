import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import {ErrorCodes} from '../errors/error-codes'
import {ApiRequestError} from './api'
import {writePrivateFileSync} from './private-file'

export interface CliConfig {
  apiUrl: string
  token?: string
  account?: {id: string; name: string; email: string}
  organization?: {id: string; name: string; slug: string}
  /** One token per organization already signed into, so `org switch` needs no browser the second time. */
  logins?: SavedLogin[]
}

/** A token is bound to one organization by the server: switching organization means switching token. */
export interface SavedLogin {
  apiUrl: string
  token: string
  account?: {id: string; name: string; email: string}
  organization: {id: string; name: string; slug: string}
}

/** The fields a login produces; the organization is missing only if whoami did not return one. */
export type LoginIdentity = Omit<SavedLogin, 'organization'> & {organization?: SavedLogin['organization']}

const DEFAULT_API_URL = 'https://app.closeyour.it'

/** Directory holding config.json. Overridable via CLOSEYOURIT_CONFIG_DIR (read at call time). */
function configDir(): string {
  const override = process.env.CLOSEYOURIT_CONFIG_DIR
  if (override && override.trim() !== '') return override
  return path.join(os.homedir(), '.config', 'closeyourit')
}

export function configPath(): string {
  return path.join(configDir(), 'config.json')
}

/**
 * API URL from CLOSEYOURIT_API_URL env (overrides the stored config apiUrl), for pointing the CLI
 * at another server on the fly — symmetric with envToken(), so URL and token behave the same way.
 */
function envApiUrl(): string | undefined {
  const fromEnv = process.env.CLOSEYOURIT_API_URL
  return fromEnv && fromEnv.trim() !== '' ? fromEnv.trim() : undefined
}

export function defaultApiUrl(): string {
  return envApiUrl() ?? DEFAULT_API_URL
}

/**
 * Token from CLOSEYOURIT_TOKEN env, for headless/CI/agent use (overrides the stored config token).
 * Lets a service account (cyi_u_) authenticate non-interactively without the device-flow login:
 *   CLOSEYOURIT_TOKEN=cyi_u_... cyi secrets bundle -p KEY -e development
 */
function envToken(): string | undefined {
  const fromEnv = process.env.CLOSEYOURIT_TOKEN
  return fromEnv && fromEnv.trim() !== '' ? fromEnv.trim() : undefined
}

/**
 * A config that exists and cannot be read stops the command. Read as empty, the next save would
 * overwrite it and drop every other saved organization.
 */
function unreadableConfig(file: string, reason: string): ApiRequestError {
  return new ApiRequestError(
    0,
    ErrorCodes.Config.corrupted,
    `Cannot read the CLI config at ${file} (${reason}). Move it away or fix it, then run the command again.`,
  )
}

/** The file as stored, or nothing when it does not exist yet: the only case that means "not logged in". */
function readConfigFile(file: string): Partial<CliConfig> {
  let raw: string
  try {
    raw = fs.readFileSync(file, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return {}
    throw unreadableConfig(file, (error as NodeJS.ErrnoException).code ?? 'read failed')
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    throw unreadableConfig(file, 'not valid JSON')
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) throw unreadableConfig(file, 'not a JSON object')
  return parsed as Partial<CliConfig>
}

/**
 * Config exactly as stored on disk, ignoring env overrides. Non-login mutations such as logout
 * preserve this issuer. A successful login separately persists the issuer of its newly issued token.
 */
export function loadStoredConfig(): CliConfig {
  const parsed = readConfigFile(configPath())
  return {
    apiUrl: parsed.apiUrl && parsed.apiUrl.trim() !== '' ? parsed.apiUrl : DEFAULT_API_URL,
    token: parsed.token,
    account: parsed.account,
    organization: parsed.organization,
    logins: Array.isArray(parsed.logins) ? parsed.logins.filter(isSavedLogin) : undefined,
  }
}

function isSavedLogin(value: unknown): value is SavedLogin {
  if (typeof value !== 'object' || value === null) return false
  const login = value as Partial<SavedLogin>
  return (
    typeof login.apiUrl === 'string' &&
    typeof login.token === 'string' &&
    typeof login.organization?.id === 'string' &&
    typeof login.organization.slug === 'string'
  )
}

/** An endpoint override must never carry a token issued by the stored endpoint. */
function sameEndpoint(left: string, right: string): boolean {
  try {
    const normalize = (value: string): string => new URL(value).href.replace(/\/+$/, '')
    return normalize(left) === normalize(right)
  } catch {
    return false
  }
}

function scopeError(reason: string): ApiRequestError {
  return new ApiRequestError(400, ErrorCodes.Config.organizationScope, `CLOSEYOURIT_ORGANIZATION: ${reason}`)
}

/** Reject before a device flow starts, and again at the file boundary. */
function assertLoginWritable(): void {
  if (process.env.CLOSEYOURIT_ORGANIZATION !== undefined) {
    throw scopeError('unset it before running login, logout or org switch.')
  }
}

/** A process override may only select one saved login from the original issuer. */
export function loadConfig({changesLogin = false} = {}): CliConfig {
  if (changesLogin) assertLoginWritable()
  const stored = loadStoredConfig()
  const apiUrl = envApiUrl() ?? stored.apiUrl
  const matched = sameEndpoint(apiUrl, stored.apiUrl)
  const slug = process.env.CLOSEYOURIT_ORGANIZATION?.trim().toLowerCase()
  if (slug !== undefined) {
    if (!slug) throw scopeError('provide a non-empty organization slug.')
    if (envToken()) throw scopeError('cannot be combined with CLOSEYOURIT_TOKEN.')
    if (!matched) throw scopeError('the API URL differs from the saved endpoint.')
    const logins = savedLogins(stored)
    const matches = logins.filter((login) => login.organization.slug?.toLowerCase() === slug)
    // The active login is normally a copy of one saved login. A stale copy must not
    // silently select a different credential for the same organization.
    const active = activeLogin(stored)
    const login = matches[0]
    if (matches.length > 1 || (login && active && sameLogin(login, active) && active.token !== login.token)) {
      throw scopeError('the slug matches more than one saved login.')
    }
    if (!login?.token?.trim()) throw scopeError('no saved login for this slug. Unset it and check cyi org list.')
    return {apiUrl, token: login.token, account: login.account, organization: login.organization, logins}
  }

  return {
    ...stored,
    apiUrl,
    token: envToken() ?? (matched ? stored.token : undefined),
    account: matched ? stored.account : undefined,
    organization: matched ? stored.organization : undefined,
  }
}

export function saveConfig(cfg: CliConfig): void {
  assertLoginWritable()
  const dir = configDir()
  fs.mkdirSync(dir, {recursive: true})
  // Written aside and renamed over the old file: a command reading it at the same time never finds
  // it empty or half-written, and the new inode is owner-only even if the old one was looser.
  writePrivateFileSync(configPath(), `${JSON.stringify(cfg, null, 2)}\n`)
}

function activeLogin(cfg: CliConfig): SavedLogin | undefined {
  if (!cfg.token || !cfg.organization) return undefined
  return {apiUrl: cfg.apiUrl, token: cfg.token, account: cfg.account, organization: cfg.organization}
}

function sameLogin(left: SavedLogin, right: SavedLogin): boolean {
  return sameEndpoint(left.apiUrl, right.apiUrl) && left.organization.id === right.organization.id
}

/** Every saved login, plus the active one: a config written before `logins` existed only has that. */
function allLogins(cfg: CliConfig): SavedLogin[] {
  const logins = [...(cfg.logins ?? [])]
  const active = activeLogin(cfg)
  if (active && !logins.some((login) => sameLogin(login, active))) logins.unshift(active)
  return logins
}

/** The organizations `org switch` can reach without a browser: the logins issued by the config endpoint. */
export function savedLogins(cfg: CliConfig): SavedLogin[] {
  return allLogins(cfg).filter((login) => sameEndpoint(login.apiUrl, cfg.apiUrl))
}

/** Make `login` the active credential and keep every other saved login, the previously active one included. */
export function withActiveLogin(cfg: CliConfig, login: LoginIdentity): CliConfig {
  const logins = allLogins(cfg)
  const next: CliConfig = {apiUrl: login.apiUrl, token: login.token}
  if (login.account) next.account = login.account
  if (login.organization) {
    const saved: SavedLogin = {...login, organization: login.organization}
    next.organization = saved.organization
    const index = logins.findIndex((existing) => sameLogin(existing, saved))
    if (index === -1) logins.push(saved)
    else logins[index] = saved
  }
  if (logins.length > 0) next.logins = logins
  return next
}

/** Remove token + identity, keep the on-disk apiUrl (never a temporary env override) and the other organizations. */
export function clearToken(): void {
  const cfg = loadStoredConfig()
  const active = activeLogin(cfg)
  const logins = (cfg.logins ?? []).filter((login) => !active || !sameLogin(login, active))
  delete cfg.token
  delete cfg.account
  delete cfg.organization
  if (logins.length > 0) cfg.logins = logins
  else delete cfg.logins
  saveConfig(cfg)
}
