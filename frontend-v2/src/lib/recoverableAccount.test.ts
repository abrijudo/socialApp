import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it, vi } from 'vitest'
import { requestAccountCode, verifyAccountCode } from './recoverableAccount'

function fixture() {
  const mock = {
    signInWithOtp: vi.fn().mockResolvedValue({ error: null }),
    getUser: vi.fn().mockResolvedValue({ data: { user: { id: 'guest', is_anonymous: true } } }),
    updateUser: vi.fn().mockResolvedValue({ error: null }),
    verifyOtp: vi.fn().mockResolvedValue({ error: null, data: { session: {} } }),
    refreshSession: vi.fn().mockResolvedValue({ error: null, data: {
      user: { id: 'guest', email: 'guest@example.test', email_confirmed_at: 'confirmed', is_anonymous: false },
    } }),
  }
  return { mock, auth: mock as unknown as SupabaseClient['auth'] }
}

describe('recoverable accounts', () => {
  it('only opens an existing identity and verifies the email OTP', async () => {
    const { mock, auth } = fixture()
    await requestAccountCode(auth, 'login', 'guest@example.test')
    expect(mock.signInWithOtp).toHaveBeenCalledWith({ email: 'guest@example.test', options: { shouldCreateUser: false } })
    await verifyAccountCode(auth, 'login', 'guest@example.test', '123456', null)
    expect(mock.verifyOtp).toHaveBeenCalledWith({ email: 'guest@example.test', token: '123456', type: 'email' })
    expect(mock.updateUser).not.toHaveBeenCalled()
  })

  it('links the verified email without replacing the guest UUID', async () => {
    const { mock, auth } = fixture()
    const id = await requestAccountCode(auth, 'link', 'guest@example.test')
    expect(id).toBe('guest')
    await verifyAccountCode(auth, 'link', 'guest@example.test', '123456', id)
    expect(mock.updateUser).toHaveBeenCalledWith({ email: 'guest@example.test' })
    expect(mock.verifyOtp).toHaveBeenCalledWith({ email: 'guest@example.test', token: '123456', type: 'email_change' })
    expect(mock.refreshSession).toHaveBeenCalledOnce()
  })

  it('never applies a code if the original guest changed', async () => {
    const { mock, auth } = fixture()
    await expect(verifyAccountCode(auth, 'link', 'guest@example.test', '123456', 'other')).rejects.toThrow(/cambió/)
    expect(mock.verifyOtp).not.toHaveBeenCalled()
  })

  it('does not confirm linking if refresh returns a different or anonymous user', async () => {
    const { mock, auth } = fixture()
    mock.refreshSession.mockResolvedValueOnce({ data: { user: { id: 'guest', is_anonymous: true } } })
    await expect(verifyAccountCode(auth, 'link', 'guest@example.test', '123456', 'guest')).rejects.toThrow(/No cierres/)
  })
})
