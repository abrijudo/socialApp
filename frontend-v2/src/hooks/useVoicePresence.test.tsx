import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VoiceOccupantsByChannel } from '@/types/models'
import { useVoicePresence } from './useVoicePresence'

const harness = vi.hoisted(() => {
  const state = {
    userId: 'local', accessToken: 'mock-token', activeServerId: 'one' as string | null,
    username: 'Yo', profile: null, activeVoiceChannelId: null as string | null,
    localVoiceMuted: false, localCameraEnabled: false, localScreenShareEnabled: false,
    channels: [
      { id: 'alpha', server_id: 'one', type: 'voice', is_archived: false },
      { id: 'beta', server_id: 'two', type: 'voice', is_archived: false },
    ],
    voiceChannelOccupants: {} as VoiceOccupantsByChannel,
    setVoiceChannelOccupants: vi.fn((value: VoiceOccupantsByChannel) => { state.voiceChannelOccupants = value }),
  }
  return { state, request: vi.fn() }
})

vi.mock('@/store/useAppStore', () => ({
  useAppStore: Object.assign((select: (value: typeof harness.state) => unknown) => select(harness.state), {
    getState: () => harness.state,
  }),
}))
vi.mock('@/lib/api', () => ({ resolveApiUrl: (path: string) => path }))

const success = (byChannel: Record<string, unknown>, unavailableChannelIds: string[] = []) => ({
  status: 200, ok: true, json: async () => ({ byChannel, unavailableChannelIds }),
})
const row = { identity: 'remote', name: 'Remoto', micMuted: true }
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve() })

beforeEach(() => {
  vi.useFakeTimers()
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
  vi.stubGlobal('fetch', harness.request)
  Object.assign(harness.state, { activeServerId: 'one', activeVoiceChannelId: null, voiceChannelOccupants: {} })
  harness.request.mockReset()
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('authenticated voice presence', () => {
  it('distinguishes confirmed empty from temporary failure and maps remote mute', async () => {
    harness.request
      .mockResolvedValueOnce(success({ alpha: [row] }))
      .mockResolvedValueOnce(success({}, ['alpha']))
      .mockResolvedValueOnce(success({ alpha: [] }))
    renderHook(() => useVoicePresence({ subscribe: true }))
    await flush()
    expect(harness.state.voiceChannelOccupants.alpha[0]).toMatchObject({ userId: 'remote', isMuted: true })
    expect(harness.request).toHaveBeenCalledWith('/api/servers/one/voice-participants',
      expect.objectContaining({ headers: { Authorization: 'Bearer mock-token' }, cache: 'no-store' }))
    await act(() => vi.advanceTimersByTimeAsync(8000))
    expect(harness.state.voiceChannelOccupants.alpha).toHaveLength(1)
    await act(() => vi.advanceTimersByTimeAsync(8000))
    expect(harness.state.voiceChannelOccupants).toEqual({})
  })

  it('expires stale data and clears cached identities immediately on denied access', async () => {
    harness.request
      .mockResolvedValueOnce(success({ alpha: [row] }))
      .mockResolvedValue(success({}, ['alpha']))
    renderHook(() => useVoicePresence({ subscribe: true }))
    await flush()
    await act(() => vi.advanceTimersByTimeAsync(24000))
    expect(harness.state.voiceChannelOccupants).toEqual({})
    harness.request.mockResolvedValueOnce(success({ alpha: [row] }))
    await act(() => vi.advanceTimersByTimeAsync(8000))
    expect(harness.state.voiceChannelOccupants.alpha).toHaveLength(1)
    harness.request.mockResolvedValueOnce({ status: 403, ok: false })
    await act(() => vi.advanceTimersByTimeAsync(8000))
    expect(harness.state.voiceChannelOccupants).toEqual({})
  })

  it('drops old server state and ignores late replies while switching server or entering a DM', async () => {
    let finish!: (value: unknown) => void
    harness.request.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
      .mockResolvedValueOnce(success({ beta: [{ ...row, identity: 'other' }] }))
    const { rerender } = renderHook(() => useVoicePresence({ subscribe: true }))
    harness.state.activeServerId = 'two'
    rerender()
    await flush()
    expect(harness.state.voiceChannelOccupants.beta[0].userId).toBe('other')
    finish(success({ alpha: [row] }))
    await flush()
    expect(harness.state.voiceChannelOccupants.alpha).toBeUndefined()
    harness.state.activeServerId = null
    harness.state.activeVoiceChannelId = 'beta'
    rerender()
    expect(harness.state.voiceChannelOccupants).toEqual({})
    expect(harness.request).toHaveBeenCalledTimes(2)
  })
})
