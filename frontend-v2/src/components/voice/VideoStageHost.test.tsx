import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { VideoStageHost } from './VideoStageHost'

const state = vi.hoisted(() => ({
  activeVoiceChannelId: 'v1',
  activeServerId: 's1',
  activeDmChannelId: null as string | null,
  isVideoStageOpen: true,
  channels: [],
  setVoiceRoomHasRenderableVideo: vi.fn(),
  setIsVideoStageOpen: vi.fn(),
}))
vi.mock('@/store/useAppStore', () => ({
  useAppStore: (select: (value: typeof state) => unknown) => select(state),
}))
vi.mock('@/hooks/useMatchMedia', () => ({ useMatchMedia: () => false }))
vi.mock('@livekit/components-react', () => ({ useTracks: () => [{}] }))
vi.mock('@/components/voice/videoTrackFilters', () => ({ isRenderableVideoTrackRef: () => true }))
vi.mock('@/components/voice/VideoStage', () => ({ VideoStage: () => null }))

afterEach(() => {
  cleanup()
  state.activeDmChannelId = null
  localStorage.clear()
  vi.clearAllMocks()
})

describe('VideoStageHost sizing and controls', () => {
  it('resizes a focused separator with arrows and bounds changes', () => {
    render(<VideoStageHost voiceChannelServerId="s1">Chat</VideoStageHost>)
    const separator = screen.getByRole('separator', { name: /Altura/ })
    separator.focus()
    expect(separator).toHaveFocus()
    expect(separator).toHaveAttribute('aria-valuenow', '360')
    fireEvent.keyDown(separator, { key: 'ArrowDown' })
    expect(separator).toHaveAttribute('aria-valuenow', '384')
    fireEvent.keyDown(separator, { key: 'Home' })
    fireEvent.keyDown(separator, { key: 'ArrowUp' })
    expect(separator).toHaveAttribute('aria-valuenow', '180')
    expect(localStorage.getItem('sc_video_stage_height')).toBe('180')
  })

  it('labels the close button in floating mode', () => {
    state.activeDmChannelId = 'dm1'
    render(<VideoStageHost voiceChannelServerId="s1">Chat</VideoStageHost>)
    fireEvent.click(screen.getByRole('button', { name: /Ocultar panel/ }))
    expect(state.setIsVideoStageOpen).toHaveBeenCalledWith(false)
  })
})
