import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { apiPostJson } from '@/lib/api'
import { uploadFileToMessagesMedia } from './uploadMessagesMedia'

vi.mock('@/lib/api', () => ({ apiPostJson: vi.fn() }))

let status = 200
const sent: { method: string; url: string; body: FormData }[] = []

class FakeXhr {
  status = 0
  upload: { onprogress?: (ev: object) => void } = {}
  onload?: () => void
  private target = { method: '', url: '' }
  open(method: string, url: string) { this.target = { method, url } }
  setRequestHeader() {}
  send(body: FormData) {
    sent.push({ ...this.target, body })
    this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 2 })
    this.status = status
    this.onload?.()
  }
}

beforeEach(() => {
  status = 200
  sent.length = 0
  vi.stubGlobal('XMLHttpRequest', FakeXhr)
  vi.mocked(apiPostJson).mockReset().mockResolvedValue({ uploadUrl: 'https://storage.test/put', url: 'https://storage.test/file' })
})
afterEach(() => vi.unstubAllGlobals())

it('sends the file straight to storage and only its metadata to the API', async () => {
  const file = new File(['hola'], 'foto.png', { type: 'image/png' })
  const progress = vi.fn()
  await expect(uploadFileToMessagesMedia(file, 'token', progress)).resolves.toEqual({ url: 'https://storage.test/file' })
  expect(apiPostJson).toHaveBeenCalledWith('/api/upload/sign', 'token', { mimeType: 'image/png', fileName: 'foto.png', size: 4 })
  expect(sent[0]).toMatchObject({ method: 'PUT', url: 'https://storage.test/put' })
  expect((sent[0].body.get('') as File).name).toBe('foto.png')
  expect(progress.mock.calls).toEqual([[50], [100]])
})

it('labels a PDF that the system reports without a type', async () => {
  await uploadFileToMessagesMedia(new File(['x'], 'doc.PDF'), 'token')
  expect((sent[0].body.get('') as File).type).toBe('application/pdf')
})

it('reports a rejected upload', async () => {
  status = 400
  await expect(uploadFileToMessagesMedia(new File(['x'], 'a.png', { type: 'image/png' }), 'token')).rejects.toThrow('No se pudo subir')
})
