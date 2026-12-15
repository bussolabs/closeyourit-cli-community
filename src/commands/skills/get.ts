import {Args} from '@oclif/core'
import {BaseCommand} from '../../base'
import {ErrorCodes} from '../../errors/error-codes'
import {guidesDir, loadGuides} from '../../lib/agent-guides'
import {ApiRequestError} from '../../lib/api'

export default class SkillsGet extends BaseCommand {
  protected override readonly localOnly = true

  static description =
    'Print an agent guide shipped with this CLI, as written for this version (local files, no login, no network)'

  static examples = [
    '<%= config.bin %> skills get autopilot',
    '<%= config.bin %> skills get triage --json',
  ]

  static args = {
    name: Args.string({description: 'Guide name, as `skills list` shows it', required: true}),
  }

  async run(): Promise<unknown> {
    const {args} = await this.parse(SkillsGet)
    const guides = loadGuides(guidesDir(this.config.root))
    const guide = guides.find((g) => g.name === args.name)
    if (!guide) {
      // Through `catch` in the base like any other failure: the same exit code (not found) and, with
      // --json, the same envelope — the available guides travel in `details` for a script to pick from.
      const available = guides.map(({name, description}) => ({name, description}))
      throw new ApiRequestError(
        404,
        ErrorCodes.Guide.notFound,
        `Guide not found: ${args.name}. Available guides: ${available.map((g) => g.name).join(', ') || 'none'}.`,
        {available},
      )
    }

    // The text as it is in the package: no sanitizing, no reflow — an agent reads exactly what was shipped.
    if (!this.jsonEnabled()) this.log(guide.body.trimEnd())

    return {data: guide}
  }
}
