import { apiPostJson } from '@/lib/api'

export type UploadProgressHandler = (percent: number) => void

function mimeOf(file: File): string {
  if (file.type) return file.type
  return /\.pdf$/i.test(file.name) ? 'application/pdf' : 'application/octet-stream'
}

/**
 * Pide un permiso a `POST /api/upload/sign` y sube el archivo directo a Supabase Storage.
 * No pasa por la API porque Vercel rechaza peticiones de más de ~4,5 MB.
 */
export async function uploadFileToMessagesMedia(
  file: File,
  accessToken: string,
  onProgress?: UploadProgressHandler,
): Promise<{ url: string }> {
  const mimeType = mimeOf(file)
  const { uploadUrl, url } = await apiPostJson<{ uploadUrl: string; url: string }>(
    '/api/upload/sign',
    accessToken,
    { mimeType, fileName: file.name, size: file.size },
  )

  // Mismo formato que `uploadToSignedUrl` de supabase-js, que no informa del progreso.
  const body = new FormData()
  body.append('cacheControl', '3600')
  body.append('', file.type ? file : new File([file], file.name, { type: mimeType }))

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open('PUT', uploadUrl)
    xhr.setRequestHeader('x-upsert', 'false')
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable) onProgress?.(Math.min(100, Math.round((ev.loaded / ev.total) * 100)))
    }
    xhr.onerror = () => reject(new Error('Error de red al subir.'))
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve()
      else reject(new Error('No se pudo subir el archivo.'))
    }
    xhr.send(body)
  })
  onProgress?.(100)
  return { url }
}
