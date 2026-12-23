import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VoiceModerationMenu } from './VoiceModerationMenu'
import { canModerateVoice } from './voiceModerationPolicy'

const request = vi.hoisted(() => vi.fn())
vi.mock('@/lib/api', () => ({ apiPostJson: request }))
vi.mock('@/store/useAppStore', () => ({ useAppStore: (select: (s: { accessToken: string }) => unknown) => select({ accessToken: 'test-token' }) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

afterEach(() => {
  cleanup()
  request.mockReset()
})

describe('Voice moderation controls', () => {
  it('only offers owner/admin/mod actions against strictly lower roles', () => {
    expect(canModerateVoice('owner', 'admin')).toBe(true)
    expect(canModerateVoice('admin', 'mod')).toBe(true)
    expect(canModerateVoice('mod', 'member')).toBe(true)
    expect(canModerateVoice('mod', 'mod')).toBe(false)
    expect(canModerateVoice('admin', 'owner')).toBe(false)
    expect(canModerateVoice('member', 'member')).toBe(false)
    expect(canModerateVoice('owner', undefined)).toBe(false)
  })

  it('sends an authenticated removal only after explicit confirmation', async () => {
    request.mockResolvedValue({})
    render(<VoiceModerationMenu channelId="test-channel" userId="test-user" name="Brisa" muted={false} />)
    const trigger = screen.getByRole('button', { name: 'Moderar a Brisa' })
    fireEvent.keyDown(trigger, { key: 'Enter' })
    const option = await screen.findByRole('menuitem', { name: /Expulsar de la llamada/ })
    fireEvent.click(option)
    const confirm = await screen.findByRole('button', { name: 'Expulsar de la llamada' })
    expect(request).not.toHaveBeenCalled()
    await act(async () => { fireEvent.click(confirm) })
    expect(request).toHaveBeenCalledWith(
      '/api/channels/test-channel/voice/moderate',
      'test-token',
      { userId: 'test-user', action: 'remove' },
    )
  })
})
