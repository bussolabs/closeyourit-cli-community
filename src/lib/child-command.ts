/**
 * The child command + its args, taken from the raw command line starting after the first `--`.
 * Shared by `cyi run` and `cyi personal run` so the two cannot drift apart again (CYCL-88).
 *
 * oclif's own `argv` can't be used: the parser re-sorts the tokens by the FIRST position the same
 * text has on the line, so `-- echo -p 3021` comes back as `['-p', 'echo', '3021']` and we would
 * spawn `-p` (CYCL-63). Without a `--` there is nothing to protect: oclif's `argv` already holds
 * the plain arguments.
 *
 * Kept out of `subprocess.ts` on purpose: the command tests mock that module as a whole.
 */
export function childCommand(raw: string[], parsed: string[]): string[] {
  const separator = raw.indexOf('--')
  return separator === -1 ? parsed : raw.slice(separator + 1)
}
