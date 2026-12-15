import {BaseCommand} from '../../base'
import {guidesDir, loadGuides} from '../../lib/agent-guides'
import {renderTable} from '../../lib/output'

export default class SkillsList extends BaseCommand {
  protected override readonly localOnly = true

  static description =
    'List the agent guides shipped with this CLI: name and one-line description (local files, no login, no network)'

  static examples = ['<%= config.bin %> skills list', '<%= config.bin %> skills list --json']

  async run(): Promise<unknown> {
    await this.parse(SkillsList)
    // Read from the installed package, never from the server: the skills listed are the ones written
    // for this very version of the commands.
    const data = loadGuides(guidesDir(this.config.root)).map(({name, description}) => ({name, description}))

    if (!this.jsonEnabled()) {
      this.log(renderTable(['NAME', 'DESCRIPTION'], data.map((g) => [g.name, g.description])))
    }

    return {data}
  }
}
