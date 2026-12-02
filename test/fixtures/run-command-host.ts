// Stands in for `cyi run` in the signal tests (test/lib-subprocess.test.ts): a real process that
// runs its arguments through runCommand and exits with the result, like the run commands do. It
// reports the termination listeners before and after, so the test can see they were removed.
// Node runs it directly (type stripping, on by default from Node 22.18), so the import names the
// .ts file; on an older Node the test skips the block that uses it.
import {FORWARDED_SIGNALS, runCommand} from '../../src/lib/subprocess.ts'

const listeners = (): number => FORWARDED_SIGNALS.reduce((sum, signal) => sum + process.listenerCount(signal), 0)

const [command, ...args] = process.argv.slice(2)
const before = listeners()
const code = await runCommand(command, args, process.env)
process.stderr.write(`listeners ${before} ${listeners()}\n`)
process.exit(code)
