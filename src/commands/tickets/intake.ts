import {Flags} from '@oclif/core'
import {projectFlag} from '../../base'
import {intake} from '../../lib/intake'
import {sanitize} from '../../lib/output'
import {ProposalCommand} from '../../lib/proposal'
import {readStream} from '../../lib/stdin'

export default class TicketsIntake extends ProposalCommand {
  static description = 'Preview one Gmail, Plaud or Calendar commitment from stdin. See cyi skills get intake.'
  static flags = {...projectFlag, create: Flags.boolean({description: 'Create unless this source item already exists'})}

  async run() {
    const {flags} = await this.parse(TicketsIntake)
    if (process.stdin.isTTY) this.error('Pipe one JSON commitment on stdin')
    const proposal = intake(await readStream())
    const result = flags.create ? await this.submit(flags.project, proposal, false) : {state: 'preview', proposal}
    const data = {project: flags.project, ...result}
    if (!this.jsonEnabled()) this.log(sanitize(JSON.stringify(data)))
    return {data}
  }
}
