import type { Session, SupabaseClient, User } from '@supabase/supabase-js'
import { SOCIALAPP_USER_KEY } from '@/lib/constants'
import { fetchUsernameAvailable } from '@/lib/api'
import { normalizeUsername } from '@/lib/username'

/** Migra la clave antigua `session-display-name` al formato actual (`SOCIALAPP_USER_KEY`). */
function migrateLegacyDisplayNameKey(): void {
  if (typeof localStorage === 'undefined') return
  if (localStorage.getItem(SOCIALAPP_USER_KEY)) return
  const legacy = localStorage.getItem('session-display-name')?.trim()
  if (!legacy) return
  const u = normalizeUsername(legacy)
  if (u) localStorage.setItem(SOCIALAPP_USER_KEY, JSON.stringify({ id: null, username: u }))
  localStorage.removeItem('session-display-name')
}

function parseSocialappUserRaw(): { id: string | null; username: string } | null {
  if (typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(SOCIALAPP_USER_KEY)
    if (!raw) return null
    const o = JSON.parse(raw) as { id?: unknown; username?: unknown }
    if (!o || typeof o !== 'object') return null
    const id = typeof o.id === 'string' ? o.id : null
    const username = typeof o.username === 'string' ? o.username.trim() : ''
    if (!username) return null
    return { id, username }
  } catch {
    return null
  }
}

function persistSocialappUser(userId: string, username: string): void {
  if (typeof localStorage === 'undefined') return
  const n = normalizeUsername(String(username || ''))
  if (!n || !userId) return
  localStorage.setItem(SOCIALAPP_USER_KEY, JSON.stringify({ id: userId, username: n }))
}

function deriveUsername(user: User): string {
  const fromMeta =
    (user.user_metadata?.username as string | undefined) ||
    (user.user_metadata?.display_name as string | undefined) ||
    ''
  const fromEmail = user.email ? user.email.split('@')[0] : ''
  return normalizeUsername(fromMeta || fromEmail || '')
}

/** Expuesto para `onAuthStateChange` (mismo criterio que al iniciar sesión). */
export function usernameFromSupabaseUser(user: User): string {
  return deriveUsername(user)
}

async function trySignInAnonymously(
  sb: SupabaseClient,
  usernameRaw: string,
): Promise<{ session: Session; user: User; username: string }> {
  const username = usernameRaw.trim()
  if (!/^[a-zA-Z0-9._-]{2,20}$/.test(username)) {
    throw new Error('Usa de 2 a 20 caracteres: letras sin tilde, números, punto, guion o guion bajo.')
  }
  const { ok, available } = await fetchUsernameAvailable(username).catch(() => {
    throw new Error('No pudimos comprobar el nombre. Revisa tu conexión y reintenta.')
  })
  if (!ok) throw new Error('No pudimos comprobar el nombre. Reintenta en unos momentos.')
  if (!available) throw new Error('Ese nombre ya está en uso. Elige otro.')
  const { data, error } = await sb.auth.signInAnonymously({
    options: { data: { username, display_name: username } },
  }).catch(() => { throw new Error('No pudimos iniciar la sesión de invitado. Reintenta.') })
  if (error || !data.session || !data.user) {
    throw new Error('No pudimos iniciar la sesión de invitado. Reintenta.')
  }
  persistSocialappUser(data.user.id, username)
  return { session: data.session, user: data.user, username }
}
export type EnsureSessionResult =
  | { kind: 'ready'; session: Session; user: User; username: string }
  | { kind: 'needs_username'; warning?: string }

/**
 * Asegura sesión Supabase para el bootstrap de la SPA: reutiliza JWT existente, intenta auth anónima
 * con username guardado en `localStorage` (`SOCIALAPP_USER_KEY`) o con `interactiveUsername`.
 * El resultado alimenta `useAppStore.initializeSession`.
 */
export async function ensureSupabaseSession(
  sb: SupabaseClient,
  options?: { interactiveUsername?: string },
): Promise<EnsureSessionResult> {
  migrateLegacyDisplayNameKey()

  const { data, error } = await sb.auth.getSession()
  if (error) throw error

  if (data.session?.user && data.session.access_token) {
    const username = deriveUsername(data.session.user)
    persistSocialappUser(data.session.user.id, username)
    return {
      kind: 'ready',
      session: data.session,
      user: data.session.user,
      username,
    }
  }

  if (options?.interactiveUsername !== undefined) {
    const signed = await trySignInAnonymously(sb, options.interactiveUsername)
    return { kind: 'ready', ...signed }
  }

  const stored = parseSocialappUserRaw()
  if (stored?.id) {
    return {
      kind: 'needs_username',
      warning: 'La sesión guardada ya no está disponible. Si continúas, crearás un invitado nuevo; el nombre no recupera la sesión anterior.',
    }
  }

  return { kind: 'needs_username' }
}