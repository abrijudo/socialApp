import { createContext, useContext } from 'react'

export type VoiceConnectionState = {
  /** LiveKit room has confirmed the connection. */
  liveKitReady: boolean
  isLoading: boolean
  error: string | null
  retry?: () => void
  leave?: () => void
}

export const VoiceConnectionContext = createContext<VoiceConnectionState>({
  liveKitReady: false,
  isLoading: false,
  error: null,
})

export function useVoiceConnection(): VoiceConnectionState {
  return useContext(VoiceConnectionContext)
}
