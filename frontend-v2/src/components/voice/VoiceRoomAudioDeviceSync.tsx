import { useEffect, useRef } from 'react'
import { useRoomContext } from '@livekit/components-react'
import { ConnectionState, Room, RoomEvent } from 'livekit-client'
import { useAppStore } from '@/store/useAppStore'

async function syncRoomAudioDevices(
  room: Room,
  micPreferred: string | null,
  speakerPreferred: string | null,
): Promise<void> {
  if (room.state !== ConnectionState.Connected) return

  const apply = async (kind: 'audioinput' | 'audiooutput', preferred: string | null) => {
    const explicit = preferred?.trim()
    if (explicit) {
      try {
        if (await room.switchActiveDevice(kind, explicit, true)) return
      } catch {
        // El dispositivo guardado puede haberse desconectado.
      }
    }
    const devices = await Room.getLocalDevices(kind, false)
    const fallback = devices.find((device) => device.deviceId === 'default') ?? devices[0]
    if (fallback?.deviceId) await room.switchActiveDevice(kind, fallback.deviceId, false)
  }

  for (const [kind, preferred] of [['audioinput', micPreferred], ['audiooutput', speakerPreferred]] as const) {
    if (room.state !== ConnectionState.Connected) return
    try {
      await apply(kind, preferred)
    } catch (error) {
      console.warn('[VoiceRoomAudioDeviceSync] No se pudo aplicar dispositivo:', kind, error)
    }
  }
}

/**
 * Aplica los micrófonos / salidas guardados en el store cuando la sala LiveKit está conectada.
 */
export function VoiceRoomAudioDeviceSync() {
  const room = useRoomContext()
  const micPref = useAppStore((s) => s.preferredVoiceMicDeviceId)
  const speakerPref = useAppStore((s) => s.preferredVoiceSpeakerDeviceId)
  const pending = useRef(Promise.resolve())

  useEffect(() => {
    if (!room) return
    let active = true
    let queued = false
    const run = (): void => {
      if (queued) return
      queued = true
      pending.current = pending.current.then(async () => {
        queued = false
        if (active) await syncRoomAudioDevices(room, micPref, speakerPref)
      })
    }

    if (room.state === ConnectionState.Connected) run()

    const onState = (state: ConnectionState): void => {
      if (state === ConnectionState.Connected) run()
    }
    const onReconnected = (): void => {
      run()
    }

    room.on(RoomEvent.ConnectionStateChanged, onState)
    room.on(RoomEvent.Reconnected, onReconnected)

    return () => {
      active = false
      room.off(RoomEvent.ConnectionStateChanged, onState)
      room.off(RoomEvent.Reconnected, onReconnected)
    }
  }, [room, micPref, speakerPref])

  return null
}
