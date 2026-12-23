import { afterEach, describe, expect, it, vi } from 'vitest'
import { acceptInvitation, invitationInput, routeInvitation } from './invitations'

afterEach(() => vi.unstubAllGlobals())

describe('invitations', () => {
  it('reads shared paths and accepts pasted codes and links', () => {
    expect(routeInvitation('/join/abcD12/')).toBe('ABCD12')
    expect(invitationInput('https://social.example/join/abc12?source=chat')).toBe('ABC12')
    expect(invitationInput(' abc12 ')).toBe('ABC12')
    expect(invitationInput('javascript:alert(1)')).toBeNull()
    expect(routeInvitation('/join/abc/info')).toBeNull()
  })

  it('uses the session and opens the returned server explicitly', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json({ ok: true, serverId: 'target' }))
      .mockResolvedValueOnce(Response.json({ server: { id: 'target' } }))
    vi.stubGlobal('fetch', fetch)
    await expect(acceptInvitation('ABC', 'session', 'nick')).resolves.toMatchObject({ server: { id: 'target' } })
    expect(fetch.mock.calls[0][0]).toMatch(/\/api\/invitations\/ABC\/join$/)
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer session')
    expect(fetch.mock.calls[1][0]).toMatch(/\/api\/bootstrap\?username=nick&serverId=target$/)
  })

  it('does not open a different workspace when bootstrap fails to select the target', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(Response.json({ ok: true, serverId: 'target' }))
      .mockResolvedValueOnce(Response.json({ server: { id: 'other' } })))
    await expect(acceptInvitation('ABC', 'session', 'nick')).rejects.toThrow(/se aceptó.*no se pudo abrir/)
  })

  it('distinguishes an expired invitation from a network failure', async () => {
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 410 }))
      .mockRejectedValueOnce(new TypeError()))
    await expect(acceptInvitation('ABC', 'session', 'nick')).rejects.toThrow(/Pide otra/)
    await expect(acceptInvitation('ABC', 'session', 'nick')).rejects.toThrow(/Comprueba tu conexión/)
  })
})
