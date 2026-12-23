import type { SupabaseClient } from '@supabase/supabase-js'

export type AccountMode = 'login' | 'link'

export async function requestAccountCode(auth: SupabaseClient['auth'], mode: AccountMode, email: string): Promise<string | null> {
  const clean = email.trim()
  if (mode === 'login') {
    const { error } = await auth.signInWithOtp({ email: clean, options: { shouldCreateUser: false } })
    if (error) throw new Error('No pudimos enviar el código. Comprueba el correo y vuelve a intentarlo.')
    return null
  }
  const { data } = await auth.getUser()
  if (!data.user?.is_anonymous) throw new Error('Solo puedes vincular un correo nuevo desde una sesión de invitado activa.')
  const { error } = await auth.updateUser({ email: clean })
  if (error) throw new Error('No pudimos vincular ese correo. Si ya tiene cuenta, usa otro para conservar este invitado.')
  return data.user.id
}

export async function verifyAccountCode(auth: SupabaseClient['auth'], mode: AccountMode, email: string, token: string, guestId: string | null): Promise<void> {
  if (mode === 'link') {
    const { data } = await auth.getUser()
    if (!guestId || data.user?.id !== guestId) throw new Error('La sesión de invitado cambió. Vuelve a solicitar el código.')
  }
  const { error, data } = await auth.verifyOtp({ email: email.trim(), token: token.trim(), type: mode === 'link' ? 'email_change' : 'email' })
  if (error) throw new Error('El código no es válido o ha caducado. Revísalo o solicita otro.')
  if (mode === 'link') {
    const refreshed = await auth.refreshSession()
    const user = refreshed.data.user
    if (refreshed.error || !user || user.id !== guestId || user.is_anonymous || !user.email_confirmed_at || user.email?.toLowerCase() !== email.trim().toLowerCase()) {
      throw new Error('No pudimos confirmar el vínculo. No cierres la sesión de invitado todavía.')
    }
  } else if (!data.session) {
    throw new Error('No se pudo iniciar la sesión. Solicita otro código.')
  }
}
