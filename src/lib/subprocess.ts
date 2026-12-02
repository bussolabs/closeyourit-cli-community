import {spawn} from 'node:child_process'
import {constants} from 'node:os'

/**
 * Termination requests `cyi run` passes on to the child: Ctrl+C (SIGINT), `kill` or a service
 * manager stopping it (SIGTERM), the terminal being closed (SIGHUP). Without a listener Node would
 * die on them at once and leave the child, with the secrets in its env, running on its own.
 */
export const FORWARDED_SIGNALS: readonly NodeJS.Signals[] = ['SIGINT', 'SIGTERM', 'SIGHUP']

/**
 * Exit code of a finished child, shell style: its own code, or 128 + the signal number when a
 * signal ended it (SIGTERM → 143, SIGKILL → 137), so the caller can tell what stopped it.
 */
export function exitCode(code: number | null, signal: NodeJS.Signals | null): number {
  if (code !== null) return code
  return signal ? 128 + constants.signals[signal] : 0
}

/**
 * Run a child process inheriting stdio, resolving with its exit code. Unlike `openUrl` (browser.ts)
 * this is NOT detached/unref'd: `cyi run` must stay attached and propagate the child's exit code.
 * While the child runs, every FORWARDED_SIGNALS request is passed on to it and we keep waiting: the
 * child decides how to shut down, and we return only once it is gone. The listeners are removed as
 * soon as the child exits or fails to start.
 */
export function runCommand(command: string, args: string[], env: NodeJS.ProcessEnv): Promise<number> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {stdio: 'inherit', env})
    const forward = (signal: NodeJS.Signals): void => {
      child.kill(signal)
    }

    const stopForwarding = (): void => {
      for (const signal of FORWARDED_SIGNALS) process.removeListener(signal, forward)
    }

    for (const signal of FORWARDED_SIGNALS) process.on(signal, forward)
    child.on('error', (error) => {
      stopForwarding()
      reject(error)
    })
    child.on('exit', (code, signal) => {
      stopForwarding()
      resolve(exitCode(code, signal))
    })
  })
}
