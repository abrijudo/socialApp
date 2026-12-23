import { resolveApiUrl, apiGetJson } from '@/lib/api'
import type { BootstrapPayload } from '@/types/models'

export function routeInvitation(pathname: string): string | null {
  const match = /^\/join\/([a-z0-9]{1,20})\/?$/i.exec(pathname)
  return match ? match[1].toUpperCase() : null
}

export function invitationInput(input: string): string | null {
  const value = input.trim()
  if (/^[a-z0-9]{1,20}$/i.test(value)) return value.toUpperCase()
  try {
    const url = new URL(value)
    return /^https?:$/.test(url.protocol) ? routeInvitation(url.pathname) : null
  } catch {
    return routeInvitation(value)
  }
}

export async function acceptInvitation(
  code: string,
  token: string,
  username: string,
): Promise<BootstrapPayload> {
  const res = await fetch(resolveApiUrl(`/api/invitations/${encodeURIComponent(code)}/join`), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  }).catch(() => { throw new Error('No se pudo conectar. Comprueba tu conexión y reintenta.') })
  if (res.status === 401) throw new Error('Tu sesión ha caducado. Recarga la página y reintenta.')
  if ([400, 403, 404, 409, 410].includes(res.status)) {
    throw new Error('Esta invitación no es válida, ha caducado o ya se ha agotado. Pide otra a tu grupo.')
  }
  if (!res.ok) throw new Error('No se pudo aceptar la invitación ahora. Vuelve a intentarlo.')
  const joined = await res.json() as { ok?: boolean; serverId?: string }
  if (!joined.ok || !joined.serverId) throw new Error('No se pudo confirmar la entrada al servidor.')
  const query = new URLSearchParams({ username, serverId: joined.serverId })
  const payload = await apiGetJson<BootstrapPayload>(`/api/bootstrap?${query}`, token).catch(() => {
    throw new Error('La invitación se aceptó, pero el servidor no se pudo abrir. Pulsa Reintentar.')
  })
  if (payload.server?.id !== joined.serverId) {
    throw new Error('La invitación se aceptó, pero el servidor no se pudo abrir. Pulsa Reintentar.')
  }
  return payload
}
