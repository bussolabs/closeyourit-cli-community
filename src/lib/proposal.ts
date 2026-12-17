import {createHash} from 'node:crypto'
import {BaseCommand} from '../base'
import {TICKET_PRIORITY, TICKET_STATUS} from './ticket-lookup'

export interface Proposal {
  source: string
  title: string
  description: string
  given: string
  when: string
  then: string
  expected: string
}

export function marker(source: string): string {
  return '[source:' + createHash('sha256').update(source).digest('hex') + ']'
}

export abstract class ProposalCommand extends BaseCommand {
  protected async submit(project: string, proposal: Proposal, openOnly = true) {
    const id = await this.resolveProjectId(project)
    const endpoint = '/cli/v1/projects/' + id + '/tickets'
    const tag = marker(proposal.source)
    for (let page = 1; ; page++) {
      const result = await this.api.get<{description?: string; code: string}[]>(
        endpoint + '?page=' + page + (openOnly ? '&open=true' : ''),
      )
      const match = checkPage(result, tag, page)
      if (match.code) return {state: 'existing', code: match.code}
      if (!match.more) break
    }

    const {title, description, given, when, then, expected} = proposal
    const response = await this.api.post<{code: string}>(endpoint, {
      title, description: description + '\n\n' + tag, kind: 'task',
      status_id: await this.resolveTicketLookupId(TICKET_STATUS, 'open'),
      priority_id: await this.resolveTicketLookupId(TICKET_PRIORITY, 'medium'),
      scenarios_attributes: [{title, step_given: given, step_when: when, step_then: then, step_expected: expected}],
      conditions_attributes: [{text: expected}],
    })
    return {state: 'created', code: response.data.code}
  }
}

export function checkPage(result: {data: {description?: string; code: string}[]; meta?: Record<string, unknown>},
  tag: string, page: number) {
  const existing = result.data.find(row => row.description?.includes(tag))
  if (existing) return {code: existing.code, more: false}
  const pages = Number(result.meta?.total_pages)
  if (!Number.isSafeInteger(pages) || pages < 0) throw new Error('Cannot verify ticket pagination')
  return {more: page < pages}
}
