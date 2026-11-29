import {describe, expect, it} from 'vitest'
import {childCommand} from '../src/lib/child-command'

describe('childCommand', () => {
  it('takes everything after the first -- from the raw line, ignoring the parsed argv', () => {
    const raw = ['-p', 'acme', '--', 'echo', '-p', '3021']
    // What oclif hands back after re-sorting the tokens (CYCL-63).
    const parsed = ['-p', 'echo', '3021']

    expect(childCommand(raw, parsed)).toEqual(['echo', '-p', '3021'])
  })

  it('keeps repeated arguments in the written order', () => {
    const raw = ['--', 'echo', 'b', 'a', 'b', 'a']

    expect(childCommand(raw, ['echo', 'b', 'b', 'a', 'a'])).toEqual(['echo', 'b', 'a', 'b', 'a'])
  })

  it('splits on the first -- only and leaves a second -- to the child', () => {
    const raw = ['--', 'pnpm', 'test', '--', '--coverage']

    expect(childCommand(raw, [])).toEqual(['pnpm', 'test', '--', '--coverage'])
  })

  it('returns an empty command when nothing follows --', () => {
    expect(childCommand(['-p', 'acme', '--'], [])).toEqual([])
  })

  it('without -- returns the parsed argv unchanged', () => {
    const parsed = ['printenv', 'DATABASE_URL']

    expect(childCommand(['printenv', 'DATABASE_URL'], parsed)).toBe(parsed)
  })

  it('without -- and without arguments returns an empty command', () => {
    expect(childCommand([], [])).toEqual([])
  })
})
