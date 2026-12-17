import {Args} from '@oclif/core'
import {BaseCommand} from '../../../base'
import {webUrl} from '../../../lib/approvals'
import {truncate} from '../../../lib/knowledge'
import {renderTable} from '../../../lib/output'

export default class AgentsSessionsSearch extends BaseCommand {
  // Variadic query: every positional word is joined into a single search string.
  static strict = false

  static description =
    'Search the saved conversations of past agent attempts for a text, an error code or a file path (last 30 days, visible projects only)'

  static examples = [
    '<%= config.bin %> agents sessions search LeaseExpired',
    '<%= config.bin %> agents sessions search app/models/ticket.rb --json',
  ]

  static args = {
    query: Args.string({description: 'Text to find, at least 3 characters (all positional words are joined)', required: true}),
  }

  async run(): Promise<unknown> {
    const {argv} = await this.parse(AgentsSessionsSearch)
    const q = (argv as string[]).join(' ').trim()
    if (q.length < 3) this.error('The query needs at least 3 characters', {exit: 2})

    const res = await this.api.get<Array<Record<string, unknown>>>(
      `/cli/v1/agents/conversations?${new URLSearchParams({q}).toString()}`,
    )
    const hits = res.data ?? []

    if (!this.jsonEnabled()) {
      this.log(
        renderTable(
          ['TICKET', 'STARTED', 'PHASE', 'ROLE', 'MATCH', 'OPEN'],
          hits.map((hit) => [
            String(hit.ticket ?? ''),
            String(hit.started_at ?? ''),
            String(hit.phase ?? ''),
            String(hit.role ?? ''),
            truncate(String(hit.snippet ?? '')),
            webUrl(this.cfg.apiUrl, hit.path as string | undefined) ?? '',
          ]),
        ),
      )
    }

    return res
  }
}
