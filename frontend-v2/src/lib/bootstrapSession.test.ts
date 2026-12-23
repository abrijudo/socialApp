import type { SupabaseClient } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchUsernameAvailable } from './api'
import { ensureSupabaseSession } from './bootstrapSession'
import { SOCIALAPP_USER_KEY } from './constants'

vi.mock('./api', () => ({ fetchUsernameAvailable: vi.fn() }))

const available = vi.mocked(fetchUsernameAvailable)
const signIn = vi.fn()
const client = { auth: {
  getSession: async () => ({ data: { session: null }, error: null }),
  signInAnonymously: signIn,
} } as unknown as SupabaseClient

beforeEach(() => {
  localStorage.clear()
  vi.resetAllMocks()
})

describe('guest session', () => {
  it('does not silently replace an existing identity without its session', async () => {
    localStorage.setItem(SOCIALAPP_USER_KEY, '{"id":"old","username":"brisa"}')
    await expect(ensureSupabaseSession(client)).resolves.toMatchObject({ kind: 'needs_username', warning: expect.stringMatching(/invitado nuevo/) })
    expect(available).not.toHaveBeenCalled()
    expect(signIn).not.toHaveBeenCalled()
    expect(localStorage.getItem(SOCIALAPP_USER_KEY)).toContain('"id":"old"')
  })

  it('keeps the existing draft and distinguishes service failures from a taken name', async () => {
    localStorage.setItem(SOCIALAPP_USER_KEY, '{"id":null,"username":"brisa"}')
    available.mockResolvedValueOnce({ ok: false, available: false, error: 'internal' })
      .mockResolvedValueOnce({ ok: true, available: false, error: null })
      .mockResolvedValueOnce({ ok: true, available: true, error: null })
    signIn.mockResolvedValueOnce({ error: Error('disabled') })
    const check = () => ensureSupabaseSession(client, { interactiveUsername: 'brisa' })
    await expect(check()).rejects.toThrow(/comprobar el nombre/)
    await expect(check()).rejects.toThrow(/ya está en uso/)
    await expect(check()).rejects.toThrow(/iniciar la sesión de invitado/)
    expect(localStorage.getItem(SOCIALAPP_USER_KEY)).toContain('brisa')
  })

  it('does not turn unsupported characters into a different name', async () => {
    await expect(ensureSupabaseSession(client, { interactiveUsername: 'áé' })).rejects.toThrow(/sin tilde/)
    expect(available).not.toHaveBeenCalled()
  })
})
