import {writeFile} from 'node:fs/promises'

/**
 * Last segment of a name, cut at both `/` and `\`: what is left can only name a file inside the
 * output directory. Empty, `.`, `..` and names carrying a NUL byte name no file there at all.
 */
function lastSegment(name: string | undefined): string | undefined {
  if (name === undefined) return undefined
  const segment = name.slice(Math.max(name.lastIndexOf('/'), name.lastIndexOf('\\')) + 1)
  if (segment === '' || segment === '.' || segment === '..' || segment.includes('\0')) return undefined
  return segment
}

/**
 * The name a downloaded attachment is saved under. `--filename` is written by whoever runs the
 * command, who chooses where the file goes, and is kept as it is. The server's name (read from
 * Content-Disposition) and the attachment id are reduced to their last segment, so they never write
 * outside --out; an invalid server name falls back to the id. Undefined when neither is usable.
 */
export function downloadFileName(chosen: string | undefined, fromServer: string | undefined, attachmentId: string): string | undefined {
  return chosen ?? lastSegment(fromServer) ?? lastSegment(attachmentId)
}

/**
 * Write a downloaded file. Without `overwrite` the file is created only if nothing is there yet —
 * the check and the creation are one step (O_EXCL), so no other file slips in between — and an
 * existing one, symlinks included, fails with EEXIST and stays untouched.
 */
export async function writeDownloadFile(destination: string, content: Uint8Array, overwrite: boolean): Promise<void> {
  await writeFile(destination, content, {flag: overwrite ? 'w' : 'wx'})
}
