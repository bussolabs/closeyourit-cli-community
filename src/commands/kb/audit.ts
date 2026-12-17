import {Args, Flags} from '@oclif/core'
import {UUID_RE} from '../../lib/lookup'
import {auditState, checkRule} from '../../lib/kb-audit'
import {projectFromGitRemote} from '../../lib/knowledge-context'
import {sanitize} from '../../lib/output'
import {ProposalCommand} from '../../lib/proposal'

export default class KbAudit extends ProposalCommand {
  static description = 'Check a literal knowledge rule against local repository HEADs. Preview by default.'
  static args = {page: Args.string({required: true, description: 'Knowledge page UUID'})}
  static flags = {
    repo: Flags.string({multiple: true, required: true, description: 'Local repository root (repeatable)'}),
    file: Flags.string({required: true, description: 'AGENTS.md, CLAUDE.md, README.md or .github/workflows/*.yml'}),
    contains: Flags.string({required: true, description: 'Required literal from the page'}),
    create: Flags.string({description: 'Create a missing task only for this mapped project key'}),
  }

  async run() {
    const {args, flags} = await this.parse(KbAudit)
    if (!UUID_RE.test(args.page)) this.error('Expected a knowledge page UUID')
    const page = await this.api.get<{body: string}>('/cli/v1/knowledge/pages/' + args.page)
    if (!page.data.body?.includes(flags.contains)) this.error('The literal is absent from the source page')
    const rows = []
    for (const repo of new Set(flags.repo)) {
      let project, proposal
      try {
        proposal = checkRule(repo, flags.file, flags.contains, args.page)
        project = await projectFromGitRemote(this.api, repo, 5000)
      } catch {
        rows.push({repo, state: 'unverified'})
        continue
      }
      const state = auditState(project, proposal, flags.create)
      const result = state === 'create' && project && proposal ? await this.submit(project, proposal) : {state}
      rows.push({repo, project, proposal, ...result})
    }
    if (!this.jsonEnabled()) for (const row of rows) this.log(sanitize(JSON.stringify(row)))
    return {data: rows}
  }
}
