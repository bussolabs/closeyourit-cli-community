import {join} from 'node:path'

import {Args, Flags} from '@oclif/core'

import {BaseCommand} from '../../base'
import {downloadFileName, writeDownloadFile} from '../../lib/download-file'

export default class KbAttachmentDownload extends BaseCommand {
  static args = {
    id: Args.string({description: 'Knowledge page id', required: true}),
    attachment: Args.string({description: 'Attachment id', required: true}),
  }

  // The server delivers the binary with a neutral type and attachment disposition: the file lands on
  // disk and that is it, no channel opens or runs it on behalf of whoever downloads it.
  static description = "Download a knowledge page's attachment to disk"

  static examples = [
    '<%= config.bin %> kb attachment-download <page-id> <attachment-id>',
    '<%= config.bin %> kb attachment-download <page-id> <attachment-id> --out ./downloads',
    '<%= config.bin %> kb attachment-download <page-id> <attachment-id> --force',
  ]

  static flags = {
    out: Flags.string({default: '.', description: 'Output directory'}),
    filename: Flags.string({description: 'Override the output filename'}),
    force: Flags.boolean({default: false, description: 'Overwrite a file that already exists at the destination'}),
  }

  async run(): Promise<unknown> {
    const {args, flags} = await this.parse(KbAttachmentDownload)

    const {data, filename} = await this.api.download(
      `/cli/v1/knowledge/pages/${encodeURIComponent(args.id)}/attachments/${encodeURIComponent(args.attachment)}/download`,
    )

    // The name coming from the server is reduced to its last segment: a `filename` with separators
    // inside, read from Content-Disposition, would write outside --out instead of inside. Not so for
    // `--filename`: that one is written by whoever runs the command, who chooses where the file goes.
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
