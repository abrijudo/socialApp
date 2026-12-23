import type { ReactNode } from 'react'
import { VoiceConnectionContext, type VoiceConnectionState } from '@/components/voice/voiceConnectionState'

export function VoiceConnectionProvider({ value, children }: { value: VoiceConnectionState; children: ReactNode }) {
  return <VoiceConnectionContext.Provider value={value}>{children}</VoiceConnectionContext.Provider>
}
