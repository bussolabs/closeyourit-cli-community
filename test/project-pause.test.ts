import {Parser} from '@oclif/core'
import {describe, expect, it} from 'vitest'
import ProjectsUpdate from '../src/commands/projects/update'
import ApprovalsList from '../src/commands/approvals/list'
import ApprovalsReview from '../src/commands/approvals/review'

describe('project pause', () => {
  it.each([['--paused', true], ['--no-paused', false]] as const)('accepts %s', async (arg, paused) => {
    const {flags} = await Parser.parse(['-p', 'HCRA', arg], {flags: ProjectsUpdate.flags})
    expect(flags.paused).toBe(paused)
  })

  it('does not resume a project on unrelated updates', async () => {
    const {flags} = await Parser.parse(['-p', 'HCRA', '--name', 'HCRA'], {flags: ProjectsUpdate.flags})
    expect(flags.paused).toBeUndefined()
  })

  for (const command of [ApprovalsList, ApprovalsReview]) {
    it(`includes paused projects only on request for ${command.name}`, async () => {
      const {flags} = await Parser.parse(['--include-paused'], {flags: command.flags})
      expect(flags['include-paused']).toBe(true)
      expect((await Parser.parse([], {flags: command.flags})).flags['include-paused']).toBeFalsy()
    })
  }
})
