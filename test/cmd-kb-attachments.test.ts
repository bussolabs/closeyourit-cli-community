import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {apiMock, resetApiMock} from './helpers/api-mock'
import {apiError, envelope, runCaptured, runExpectingExit} from './helpers/command'
import {readFile} from 'node:fs/promises'
import {existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

vi.mock('../src/lib/api', async (io) => {
  const actual = await io<typeof import('../src/lib/api')>()
  const {apiMock} = await import('./helpers/api-mock')
  return {...actual, CliApi: vi.fn(function () { return apiMock })}
})
vi.mock('../src/lib/config', async (io) => {
  const actual = await io<typeof import('../src/lib/config')>()
  return {...actual, loadConfig: vi.fn(() => ({apiUrl: 'https://api.test', token: 'tok_test'}))}
})
// Only readFile is faked: attachment-download writes for real, into a temporary directory.
vi.mock('node:fs/promises', async (io) => ({...(await io<typeof import('node:fs/promises')>()), readFile: vi.fn()}))

import KbAttach from '../src/commands/kb/attach'
import KbAttachmentDownload from '../src/commands/kb/attachment-download'
import KbAttachments from '../src/commands/kb/attachments'
import KbDetach from '../src/commands/kb/detach'

const ID = 'pg-1'

beforeEach(() => {
  resetApiMock()
  vi.mocked(readFile).mockReset()
})

describe('kb attachments', () => {
  it('lists the page attachments', async () => {
    apiMock.get.mockResolvedValue(
      envelope([{id: 'a1', filename: 'rollback.sh', content_type: 'text/x-sh', byte_size: 120, script: true}]),
    )
    const {stdout} = await runCaptured(KbAttachments, [ID])
    expect(apiMock.get).toHaveBeenCalledWith(`/cli/v1/knowledge/pages/${ID}/attachments?page=1&per=100`)
    expect(stdout).toContain('rollback.sh')
  })

  it('collects all the pages instead of stopping at the first', async () => {
    apiMock.get.mockImplementation((path: string) =>
      Promise.resolve(
        path.includes('page=1')
          ? envelope([{id: 'a1', filename: 'primo.sh'}], {total_pages: 2})
          : envelope([{id: 'a2', filename: 'centouno.sh'}], {total_pages: 2}),
      ),
    )
    const {result, stdout} = await runCaptured(KbAttachments, [ID])
    expect(apiMock.get).toHaveBeenCalledWith(`/cli/v1/knowledge/pages/${ID}/attachments?page=2&per=100`)
    expect((result as {data: unknown[]}).data).toHaveLength(2)
    expect(stdout).toContain('centouno.sh')
    // The list is complete: the "there is more" footer would point to a --page that does not exist.
    expect(stdout).not.toContain('Use --page')
  })

  it('marks executable attachments as scripts', async () => {
    apiMock.get.mockResolvedValue(envelope([{id: 'a1', filename: 'run.sh', script: true}]))
    const {stdout} = await runCaptured(KbAttachments, [ID])
    expect(stdout).toContain('yes')
  })

  it('renders empty cells for a row without fields', async () => {
    apiMock.get.mockResolvedValue(envelope([{}]))
    const {result} = await runCaptured(KbAttachments, [ID])
    expect((result as {data: unknown[]}).data).toHaveLength(1)
  })

  it("with --json returns the envelope and does not print the table", async () => {
    apiMock.get.mockResolvedValue(envelope([{id: 'a1', filename: 'x.png'}]))
    const {result, stdout} = await runCaptured(KbAttachments, [ID, '--json'])
    expect((result as {data: unknown[]}).data).toHaveLength(1)
    expect(stdout).not.toContain('FILENAME')
  })

  it('exits non-zero on an API error', async () => {
    apiMock.get.mockRejectedValue(apiError(404, 'R404-KNOWLEDGE-002', 'not found'))
    const {stderr} = await runExpectingExit(KbAttachments, [ID], 5)
    expect(stderr).toContain('R404-KNOWLEDGE-002')
  })
})

describe('kb attach', () => {
  it('reads the files and uploads them as multipart to the page', async () => {
    vi.mocked(readFile).mockResolvedValue(Buffer.from('#!/bin/sh'))
    apiMock.upload.mockResolvedValue(envelope([{id: 'a1', filename: 'rollback.sh'}]))
    const {stdout} = await runCaptured(KbAttach, [ID, '--file', './rollback.sh'])
    expect(vi.mocked(readFile)).toHaveBeenCalledWith('./rollback.sh')
    const [method, path, files] = apiMock.upload.mock.calls[0] as [string, string, Array<{field: string; filename: string}>]
    expect(method).toBe('POST')
    expect(path).toBe(`/cli/v1/knowledge/pages/${ID}/attachments`)
    expect(files[0].field).toBe('files[]')
    expect(files[0].filename).toBe('rollback.sh')
    expect(stdout).toContain('Attached 1 file')
  })

  it('uploads several files in a single call', async () => {
    vi.mocked(readFile).mockResolvedValue(Buffer.from('x'))
    apiMock.upload.mockResolvedValue(envelope([{id: 'a1'}, {id: 'a2'}]))
    const {stdout} = await runCaptured(KbAttach, [ID, '--file', './a.txt', '--file', './b.txt'])
    const [, , files] = apiMock.upload.mock.calls[0] as [string, string, Array<{filename: string}>]
    expect(files.map((file) => file.filename)).toEqual(['a.txt', 'b.txt'])
    expect(apiMock.upload).toHaveBeenCalledTimes(1)
    expect(stdout).toContain('Attached 2 files')
  })

  it('exits 2 when a file is not readable, without uploading anything', async () => {
    vi.mocked(readFile).mockRejectedValue(new Error('ENOENT'))
    const {message} = await runExpectingExit(KbAttach, [ID, '--file', './missing.sh'], 2)
    expect(message).toContain('File not found or unreadable')
    expect(apiMock.upload).not.toHaveBeenCalled()
  })

  it("with --json returns the envelope", async () => {
    vi.mocked(readFile).mockResolvedValue(Buffer.from('x'))
    apiMock.upload.mockResolvedValue(envelope([{id: 'a1'}]))
    const {result, stdout} = await runCaptured(KbAttach, [ID, '--file', './a.txt', '--json'])
    expect((result as {data: unknown[]}).data).toHaveLength(1)
    expect(stdout).not.toContain('Attached')
  })

  it('exits non-zero when the server rejects the file', async () => {
    vi.mocked(readFile).mockResolvedValue(Buffer.from('x'))
    apiMock.upload.mockRejectedValue(apiError(422, 'R422-KNOWLEDGE-008', 'file non ammesso'))
    const {stderr} = await runExpectingExit(KbAttach, [ID, '--file', './a.exe'], 2)
    expect(stderr).toContain('R422-KNOWLEDGE-008')
  })
})

describe('kb attachment-download', () => {
  let out: string
  const download = (argv: string[]) => runCaptured(KbAttachmentDownload, [ID, 'a1', '--out', out, ...argv])

  beforeEach(() => {
    out = mkdtempSync(join(tmpdir(), 'cyi-kb-download-'))
  })
  afterEach(() => {
    rmSync(out, {recursive: true, force: true})
  })

  it('writes the bytes to the chosen name', async () => {
    apiMock.download.mockResolvedValue({data: new Uint8Array([1, 2, 3, 4]), filename: 'server.sh'})
    const {result, stdout} = await download(['--filename', 'custom.sh'])
    expect(apiMock.download).toHaveBeenCalledWith(`/cli/v1/knowledge/pages/${ID}/attachments/a1/download`)
    expect([...readFileSync(join(out, 'custom.sh'))]).toEqual([1, 2, 3, 4])
    expect(result).toEqual({bytes: 4, filename: 'custom.sh', path: join(out, 'custom.sh')})
    expect(stdout).toContain('Saved 4 bytes')
  })

  it('keeps a chosen filename with folders as written', async () => {
    mkdirSync(join(out, 'nested'))
    apiMock.download.mockResolvedValue({data: new Uint8Array([1]), filename: 'server.sh'})
    await download(['--filename', 'nested/custom.sh'])
    expect([...readFileSync(join(out, 'nested', 'custom.sh'))]).toEqual([1])
  })

  it('falls back to the name the server sends', async () => {
    apiMock.download.mockResolvedValue({data: new Uint8Array([1]), filename: 'server.sh'})
    await download([])
    expect(readdirSync(out)).toEqual(['server.sh'])
  })

  it('does not let a server-sent name escape the chosen folder', async () => {
    const inner = join(out, 'inner')
    mkdirSync(inner)
    apiMock.download.mockResolvedValue({data: new Uint8Array([7]), filename: '../../etc/cron.d/payload'})
    await runCaptured(KbAttachmentDownload, [ID, 'a1', '--out', inner])
    expect([...readFileSync(join(inner, 'payload'))]).toEqual([7])
    expect(readdirSync(out)).toEqual(['inner'])
  })

  it('falls back to the attachment id when the server name is not a file name', async () => {
    apiMock.download.mockResolvedValue({data: new Uint8Array([1]), filename: 'scripts/..'})
    await download([])
    expect(readdirSync(out)).toEqual(['a1'])
  })

  it("falls back to the attachment id when no name is known", async () => {
    apiMock.download.mockResolvedValue({data: new Uint8Array([1]), filename: undefined})
    await download([])
    expect(readdirSync(out)).toEqual(['a1'])
  })

  it('exits 2 and writes nothing when neither name is usable', async () => {
    apiMock.download.mockResolvedValue({data: new Uint8Array([1]), filename: '.'})
    const {message} = await runExpectingExit(KbAttachmentDownload, [ID, 'x/..', '--out', out], 2)
    expect(message).toContain('pass --filename')
    expect(readdirSync(out)).toEqual([])
  })

  it('refuses to overwrite an existing file and leaves it as it was', async () => {
    writeFileSync(join(out, 'server.sh'), 'old')
    apiMock.download.mockResolvedValue({data: new Uint8Array([1]), filename: 'server.sh'})
    const {message} = await runExpectingExit(KbAttachmentDownload, [ID, 'a1', '--out', out], 2)
    expect(message).toContain(`Refusing to overwrite ${join(out, 'server.sh')}; pass --force`)
    expect(readFileSync(join(out, 'server.sh'), 'utf8')).toBe('old')
  })

  it('refuses to overwrite with a chosen filename too', async () => {
    writeFileSync(join(out, 'custom.sh'), 'old')
    apiMock.download.mockResolvedValue({data: new Uint8Array([1]), filename: 'server.sh'})
    await runExpectingExit(KbAttachmentDownload, [ID, 'a1', '--out', out, '--filename', 'custom.sh'], 2)
    expect(readFileSync(join(out, 'custom.sh'), 'utf8')).toBe('old')
  })

  it('overwrites an existing file with --force', async () => {
    writeFileSync(join(out, 'server.sh'), 'old')
    apiMock.download.mockResolvedValue({data: new Uint8Array([1, 2]), filename: 'server.sh'})
    await download(['--force'])
    expect([...readFileSync(join(out, 'server.sh'))]).toEqual([1, 2])
  })

  it('surfaces a write error other than an existing file', async () => {
    apiMock.download.mockResolvedValue({data: new Uint8Array([1]), filename: 'server.sh'})
    const missing = join(out, 'missing')
    await expect(runCaptured(KbAttachmentDownload, [ID, 'a1', '--out', missing])).rejects.toMatchObject({code: 'ENOENT'})
    expect(existsSync(missing)).toBe(false)
  })

  it('exits non-zero on an API error', async () => {
    apiMock.download.mockRejectedValue(apiError(404, 'R404-KNOWLEDGE-002', 'not found'))
    const {stderr} = await runExpectingExit(KbAttachmentDownload, [ID, 'a1', '--out', out], 5)
    expect(stderr).toContain('R404-KNOWLEDGE-002')
    expect(readdirSync(out)).toEqual([])
  })
})

describe('kb detach', () => {
  it('rejects without --confirm', async () => {
    const {message} = await runExpectingExit(KbDetach, [ID, '--attachment', 'a1'], 2)
    expect(message).toContain('Refusing to delete')
    expect(apiMock.delete).not.toHaveBeenCalled()
  })

  it("deletes the attachment with --confirm", async () => {
    apiMock.delete.mockResolvedValue(envelope({}))
    const {result, stdout} = await runCaptured(KbDetach, [ID, '--attachment', 'a1', '--confirm'])
    expect(apiMock.delete).toHaveBeenCalledWith(`/cli/v1/knowledge/pages/${ID}/attachments/a1`)
    expect((result as {detached: string}).detached).toBe('a1')
    expect(stdout).toContain('Removed attachment a1')
  })

  it('exits non-zero on an API error', async () => {
    apiMock.delete.mockRejectedValue(apiError(403, 'R403-CLIAUTH-002', 'forbidden'))
    const {stderr} = await runExpectingExit(KbDetach, [ID, '--attachment', 'a1', '--confirm'], 4)
    expect(stderr).toContain('R403-CLIAUTH-002')
  })
})
