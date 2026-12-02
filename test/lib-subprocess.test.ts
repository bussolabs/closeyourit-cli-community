import {type ChildProcess, spawn} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {afterEach, describe, expect, it} from 'vitest'
import {FORWARDED_SIGNALS, exitCode, runCommand} from '../src/lib/subprocess'

const HOST = fileURLToPath(new URL('./fixtures/run-command-host.ts', import.meta.url))

const listeners = (): number => FORWARDED_SIGNALS.reduce((sum, signal) => sum + process.listenerCount(signal), 0)

describe('runCommand', () => {
  it('resolves with exit code 0 when the command succeeds', async () => {
    const code = await runCommand(process.execPath, ['-e', 'process.exit(0)'], process.env)
    expect(code).toBe(0)
  })

  it('resolves with the child\'s non-zero exit code', async () => {
    const code = await runCommand(process.execPath, ['-e', 'process.exit(3)'], process.env)
    expect(code).toBe(3)
  })

  it('rejects when the command does not exist', async () => {
    await expect(runCommand('definitely-not-a-real-binary-xyz', [], process.env)).rejects.toBeInstanceOf(Error)
  })

  it('listens to the termination signals only while the child runs', async () => {
    const before = listeners()
    const running = runCommand(process.execPath, ['-e', 'setTimeout(() => process.exit(0), 200)'], process.env)
    expect(listeners()).toBe(before + FORWARDED_SIGNALS.length)
    await running
    expect(listeners()).toBe(before)
  })

  it('removes the listeners when the command fails to start', async () => {
    const before = listeners()
    await expect(runCommand('definitely-not-a-real-binary-xyz', [], process.env)).rejects.toBeInstanceOf(Error)
    expect(listeners()).toBe(before)
  })

  it('passes a termination request on to the child and reports how it ended', async () => {
    const running = runCommand(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], process.env)
    // Call our listener directly: emitting a real signal here would reach the test runner too.
    const forward = process.listeners('SIGTERM').at(-1) as (signal: NodeJS.Signals) => void
    forward('SIGTERM')
    expect(await running).toBe(143)
  })

  it('reports 128 + the signal number when a signal ends the child', async () => {
    const code = await runCommand(process.execPath, ['-e', 'process.kill(process.pid, "SIGTERM")'], process.env)
    expect(code).toBe(143)
  })
})

describe('exitCode', () => {
  it('keeps the child\'s own code', () => {
    expect(exitCode(0, null)).toBe(0)
    expect(exitCode(3, null)).toBe(3)
    expect(exitCode(null, null)).toBe(0)
  })

  it('maps a terminating signal to 128 + its number', () => {
    expect(exitCode(null, 'SIGTERM')).toBe(143)
    expect(exitCode(null, 'SIGINT')).toBe(130)
    expect(exitCode(null, 'SIGHUP')).toBe(129)
    expect(exitCode(null, 'SIGKILL')).toBe(137)
  })
})

// Real processes, real signals: the host stands in for `cyi run` and the child is a small node
// program. Each child prints `ready <pid> [<grandchild pid>]` once its own handlers are in place.
// POSIX only: Windows has no SIGHUP on terminal close nor process groups to signal. The host is a
// .ts file Node runs as is, so the block also needs type stripping on by default (Node >= 22.18):
// package.json admits older 22.x, where it is skipped instead of failing for the wrong reason.
const typeStripping = Boolean((process.features as {typescript?: string | false}).typescript)

describe.skipIf(process.platform === 'win32' || !typeStripping)('runCommand under termination signals', () => {
  const TRAPS = `
    let count = 0
    for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
      process.on(signal, () => {
        count++
        console.log('received ' + signal)
        if (count === 1) setTimeout(() => process.exit(7), 200)
      })
    }
    console.log('ready ' + process.pid)
    setInterval(() => {}, 1000)`
  const DEFAULTS = `console.log('ready ' + process.pid); setInterval(() => {}, 1000)`
  const IGNORES_SIGTERM = `
    process.on('SIGTERM', () => console.log('ignored SIGTERM'))
    console.log('ready ' + process.pid)
    setInterval(() => {}, 1000)`
  const WITH_GRANDCHILD = `
    const {spawn} = require('node:child_process')
    const grandchild = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {stdio: 'inherit'})
    console.log('ready ' + process.pid + ' ' + grandchild.pid)
    setInterval(() => {}, 1000)`

  interface Started {
    host: ChildProcess
    pids: number[]
    output: () => string
    errors: () => string
    exited: Promise<number | null>
    // Resolves once every process holding the host's stdout (host, child, grandchild) has exited.
    closed: Promise<void>
    printed: (text: string) => Promise<void>
  }

  const leftovers: number[] = []

  afterEach(() => {
    for (const pid of leftovers.splice(0)) {
      if (alive(pid)) process.kill(pid, 'SIGKILL')
    }
  })

  function alive(pid: number): boolean {
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }

  // `detached` puts the host in its own process group, like a job in a terminal: signalling the
  // group then reaches every process in it, which is what Ctrl+C does.
  function start(script: string, detached = false): Promise<Started> {
    // The fixture is ESM in a package without "type": Node says so on stderr, which we read.
    const args = ['--disable-warning=MODULE_TYPELESS_PACKAGE_JSON', HOST, process.execPath, '-e', script]
    const host = spawn(process.execPath, args, {stdio: ['ignore', 'pipe', 'pipe'], detached})
    let out = ''
    let err = ''
    host.stderr!.on('data', (chunk) => (err += chunk))
    const exited = new Promise<number | null>((done) => host.on('exit', (code) => done(code)))
    const closed = new Promise<void>((done) => host.stdout!.on('close', () => done()))
    const printed = (text: string): Promise<void> =>
      new Promise((done) => {
        const check = (): void => {
          if (!out.includes(text)) return
          host.stdout!.off('data', check)
          done()
        }

        host.stdout!.on('data', check)
        check()
      })
    return new Promise((resolve, reject) => {
      host.on('exit', () => reject(new Error(`host exited before the child was ready: ${err}`)))
      host.stdout!.on('data', (chunk) => {
        out += chunk
        const ready = /ready ([\d ]+)\n/.exec(out)
        if (!ready) return
        const pids = ready[1].trim().split(' ').map(Number)
        leftovers.push(host.pid!, ...pids)
        resolve({host, pids, output: () => out, errors: () => err, exited, closed, printed})
      })
    })
  }

  it.each(FORWARDED_SIGNALS)('passes %s sent to the host on to the child and exits with the child\'s code', async (signal) => {
    const {host, pids: [child], output, errors, exited} = await start(TRAPS)
    host.kill(signal)
    expect(await exited).toBe(7)
    expect(output()).toContain(`received ${signal}`)
    expect(alive(child)).toBe(false)
    expect(errors()).toContain('listeners 0 0')
  })

  it('reports 143 when SIGTERM ends a child that keeps the default behaviour', async () => {
    const {host, pids: [child], exited} = await start(DEFAULTS)
    host.kill('SIGTERM')
    expect(await exited).toBe(143)
    expect(alive(child)).toBe(false)
  })

  it('reports 143 when SIGTERM is sent straight to the child from outside', async () => {
    const {pids: [child], exited} = await start(DEFAULTS)
    process.kill(child, 'SIGTERM')
    expect(await exited).toBe(143)
  })

  it('handles Ctrl+C on the whole group: the child gets SIGINT and the host returns its code', async () => {
    const {host, pids: [child], output, errors, exited} = await start(TRAPS, true)
    process.kill(-host.pid!, 'SIGINT')
    expect(await exited).toBe(7)
    // The terminal signals the child directly and the host passes it on too (accepted, plan R-1).
    expect(output()).toContain('received SIGINT')
    expect(alive(child)).toBe(false)
    expect(errors()).toContain('listeners 0 0')
  })

  it('leaves no descendant running after Ctrl+C on the group', async () => {
    const {host, pids: [child], exited, closed} = await start(WITH_GRANDCHILD, true)
    process.kill(-host.pid!, 'SIGINT')
    expect(await exited).toBe(130)
    expect(alive(child)).toBe(false)
    // The grandchild inherited the host's stdout and never closes it: the pipe closes only once it
    // has exited too. Probing its pid instead would race with init reaping it.
    await closed
  })

  it('keeps waiting for a child that ignores SIGTERM and returns once it is gone', async () => {
    const {host, pids: [child], errors, exited, printed} = await start(IGNORES_SIGTERM)
    host.kill('SIGTERM')
    // The child saying so proves the host passed the request on; the host is still there after it.
    await printed('ignored SIGTERM')
    expect(host.exitCode).toBeNull()
    expect(alive(child)).toBe(true)

    process.kill(child, 'SIGKILL')
    expect(await exited).toBe(137)
    expect(errors()).toContain('listeners 0 0')
  })
})
