import { useEffect, useState, type ReactNode } from 'react'
import { Loader2 } from 'lucide-react'
import { AudioTrack, LiveKitRoom, useRoomContext, useTracks } from '@livekit/components-react'
import '@livekit/components-styles'
import { VoiceControlBar } from '@/components/voice/VoiceControlBar'
import { VoiceConnectionProvider } from '@/components/voice/voiceConnectionContext'
import { useVoiceConnection } from '@/components/voice/voiceConnectionState'
import { VoiceRoomAudioDeviceSync } from '@/components/voice/VoiceRoomAudioDeviceSync'
import { roomOptionsHighQuality } from '@/components/voice/voiceQuality'
import { useLiveKitVoiceToken } from '@/hooks/useLiveKitVoiceToken'
import { useLiveKitSpeakers } from '@/hooks/useLiveKitSpeakers'
import { useVoiceChannelSoundEffects } from '@/hooks/useVoiceChannelSoundEffects'
import { useMatchMedia } from '@/hooks/useMatchMedia'
import { useAppStore } from '@/store/useAppStore'
import { ConnectionState, Track } from 'livekit-client'
import { useConnectionState } from '@livekit/components-react'
import { Button } from '@/components/ui/button'

function LiveKitSpeakerSync() {
  useLiveKitSpeakers()
  return null
}

function VoiceChannelSoundEffectsSync() {
  useVoiceChannelSoundEffects()
  return null
}

function LiveKitPageUnloadCleanup() {
  const room = useRoomContext()
  useEffect(() => {
    const handler = () => room.disconnect()
    window.addEventListener('beforeunload', handler)
    window.addEventListener('pagehide', handler)
    return () => {
      window.removeEventListener('beforeunload', handler)
      window.removeEventListener('pagehide', handler)
    }
  }, [room])
  return null
}

/** Barra fija bajo mientras se obtiene el token o hay error; el sidebar de escritorio evita la duplicación. */
function MobileVoiceStatusStrip() {
  const mdUp = useMatchMedia('(min-width: 768px)')
  const { liveKitReady, isLoading, error, retry, leave } = useVoiceConnection()
  if (mdUp || liveKitReady) return null
  return (
    <div
      className="border-border/60 bg-muted/90 supports-backdrop-filter:backdrop-blur-sm fixed right-0 bottom-0 left-0 z-[200] border-t px-3 py-2.5 text-center text-xs text-muted-foreground md:hidden"
      role="status"
    >
      {error ? (
        <div className="flex flex-col items-center gap-2">
          <p className="text-destructive leading-snug">{error}</p>
          <div className="flex gap-2">
            <Button size="sm" onClick={retry}>Reintentar</Button>
            <Button size="sm" variant="outline" onClick={leave}>Salir de voz</Button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-center gap-2">
          {isLoading ? <Loader2 className="text-primary size-4 shrink-0 motion-safe:animate-spin" aria-hidden /> : null}
          <span>{isLoading ? 'Conectando a voz…' : 'Preparando conexión…'}</span>
        </div>
      )}
    </div>
  )
}

function RemoteVoiceAudio() {
  const microphones = useTracks([Track.Source.Microphone], { onlySubscribed: true })
  return (
    <div hidden>
      {microphones.filter((ref) => !ref.participant.isLocal).map((ref) => (
        <AudioTrack key={ref.publication.trackSid} trackRef={ref} />
      ))}
    </div>
  )
}

function VoiceSessionRoomChrome({ children }: { children: ReactNode }) {
  const { liveKitReady } = useVoiceConnection()
  const mdUp = useMatchMedia('(min-width: 768px)')
  return (
    <>
      <RemoteVoiceAudio />
      <VoiceRoomAudioDeviceSync />
      <LiveKitSpeakerSync />
      <VoiceChannelSoundEffectsSync />
      <LiveKitPageUnloadCleanup />
      {children}
      {!mdUp && liveKitReady ? (
        <div className="border-border/60 bg-muted/80 supports-backdrop-filter:backdrop-blur-sm fixed right-0 bottom-0 left-0 z-[190] border-t p-3 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] md:hidden">
          <VoiceControlBar />
        </div>
      ) : null}
    </>
  )
}

export type VoiceSessionProps = {
  channelId: string
  children: ReactNode
}

/**
 * Conexión LiveKit: un único `LiveKitRoom` montado al unirse a voz, con `connect` solo
 * cuando el token está listo — evita reemplazar el layout entero (sin chunk lazy bloqueando).
 */
export function VoiceSession({ channelId, children }: VoiceSessionProps) {
  const [attempt, setAttempt] = useState(0)
  return (
    <VoiceSessionAttempt key={`${channelId}:${attempt}`} channelId={channelId} onRetry={() => setAttempt((n) => n + 1)}>
      {children}
    </VoiceSessionAttempt>
  )
}

function VoiceSessionAttempt({ channelId, children, onRetry }: VoiceSessionProps & { onRetry: () => void }) {
  const { token, serverUrl, error, isLoading } = useLiveKitVoiceToken(channelId)
  const [roomError, setRoomError] = useState<string | null>(null)
  const leave = useAppStore((s) => s.setActiveVoiceChannelId)
  const canConnect = Boolean(token && serverUrl)

  return (
    <LiveKitRoom
      token={token}
      serverUrl={serverUrl}
      connect={canConnect}
      audio={false}
      video={false}
      options={roomOptionsHighQuality}
      className="flex h-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      onConnected={() => setRoomError(null)}
      onDisconnected={() => setRoomError('Se ha cerrado la conexión de voz.')}
      onError={() => setRoomError('No se pudo conectar a la llamada. Comprueba tu conexión e inténtalo de nuevo.')}
    >
      <VoiceSessionStatus error={error ?? roomError} isLoading={isLoading || canConnect} retry={onRetry} leave={() => leave(null)}>
        {children}
      </VoiceSessionStatus>
    </LiveKitRoom>
  )
}

function VoiceSessionStatus({ children, error, isLoading, retry, leave }: {
  children: ReactNode
  error: string | null
  isLoading: boolean
  retry: () => void
  leave: () => void
}) {
  const state = useConnectionState()
  const ready = state === ConnectionState.Connected
  return (
    <VoiceConnectionProvider value={{
      liveKitReady: ready,
      isLoading: !ready && isLoading,
      error: ready ? null : error,
      retry,
      leave,
    }}>
      <VoiceSessionRoomChrome>{children}</VoiceSessionRoomChrome>
      <MobileVoiceStatusStrip />
    </VoiceConnectionProvider>
  )
}
