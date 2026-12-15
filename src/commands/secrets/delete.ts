import {withoutValue} from '../../lib/vault-requests'
import {Args} from '@oclif/core'
import {BaseCommand, environmentFlag, projectFlag} from '../../base'

export default class SecretsDelete extends BaseCommand {
  static args = {
    name: Args.string({description: 'Secret name', required: true}),
  }

  static description = 'Delete a secret from a project environment'

  static examples = ['<%= config.bin %> secrets delete -p acme-api -e production API_KEY']

  static flags = {
    ...projectFlag,
    ...environmentFlag,
  }

  async run(): Promise<unknown> {
    const {args, flags} = await this.parse(SecretsDelete)
    const projectId = await this.resolveProjectId(flags.project)
    const name = args.name.toUpperCase()

    const res = await this.api.delete<Record<string, unknown>>(
      `/cli/v1/projects/${encodeURIComponent(projectId)}/secrets/${encodeURIComponent(name)}?environment=${encodeURIComponent(flags.environment)}`,
    )

    if (res.data?.status === 'pending') {
      if (!this.jsonEnabled()) this.log(`Secret ${name.toUpperCase()} pending approval (request ${res.data.id}).`)
      return {data: withoutValue(res.data), pending: true}
    }

    if (!this.jsonEnabled()) {
      this.log(`Secret ${name} deleted (${flags.environment}).`)
    }

    return {deleted: name, pending: false}
  }
}
