import {join} from 'node:path'

import {Args, Flags} from '@oclif/core'

import {BaseCommand, projectFlag} from '../../base'
import {downloadFileName, writeDownloadFile} from '../../lib/download-file'

export default class TicketsAttachmentDownload extends BaseCommand {
  static args = {
    id: Args.string({description: 'Ticket id or code (e.g. DRFL-3)', required: true}),
    attachment: Args.string({description: 'Attachment id (ticket attachment or comment file)', required: true}),
  }

  static description = 'Download a ticket binary to disk: works for ticket attachments AND files attached to its comments'

  static examples = [
    '<%= config.bin %> tickets attachment-download <ticket-id> <attachment-id> --project acme-api',
    '<%= config.bin %> tickets attachment-download <ticket-id> <attachment-id> -p acme-api --out ./downloads',
    '<%= config.bin %> tickets attachment-download <ticket-id> <attachment-id> -p acme-api --force',
  ]

  static flags = {
    ...projectFlag,
    out: Flags.string({default: '.', description: 'Output directory'}),
    filename: Flags.string({description: 'Override the output filename'}),
    force: Flags.boolean({default: false, description: 'Overwrite a file that already exists at the destination'}),
  }

  async run(): Promise<unknown> {
    const {args, flags} = await this.parse(TicketsAttachmentDownload)
    const projectId = await this.resolveProjectId(flags.project)

    const {data, filename} = await this.api.download(
      `/cli/v1/projects/${encodeURIComponent(projectId)}/tickets/${encodeURIComponent(args.id)}/attachments/${encodeURIComponent(args.attachment)}/download`,
    )

    // Same naming as `kb attachment-download`: the server's name never writes outside --out.
    const name = downloadFileName(flags.filename, filename, args.attachment)
    if (name === undefined) this.error('Neither the server name nor the attachment id is a usable file name; pass --filename', {exit: 2})
    const dest = join(flags.out, name)
    await writeDownloadFile(dest, data, flags.force).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'EEXIST') this.error(`Refusing to overwrite ${dest}; pass --force`, {exit: 2})
      throw error
    })

    if (!this.jsonEnabled()) {
      this.log(`Saved ${data.byteLength} bytes → ${dest}`)
    }

    return {bytes: data.byteLength, filename: name, path: dest}
  }
}
