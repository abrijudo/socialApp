import { useLayoutEffect, useRef } from 'react'
import { resolveApiUrl } from '@/lib/api'
import { useAppStore } from '@/store/useAppStore'
import type { VoiceOccupantsByChannel, VoiceParticipantsSnapshot } from '@/types/models'
import { normalizeSnapshot } from '@/hooks/voicePresenceUtils'
export type { VoiceChannelOccupant, VoiceOccupantsByChannel } from '@/types/models'

const POLL_INTERVAL_MS = 8_000
const MAX_STALE_MS = 24_000
const REQUEST_TIMEOUT_MS = 6_000

type SnapshotRow = NonNullable<VoiceParticipantsSnapshot['byChannel']>[string][number] & {
  micMuted?: boolean
}
type PresencePayload = {
  byChannel: Record<string, SnapshotRow[]>
  unavailableChannelIds?: string[]
}
type CachedChannel = { occupants: VoiceOccupantsByChannel[string]; lastSeenAt: number }

/**
 * La presencia remota solo procede del API autenticado; el estado local permite
 * responder al instante a la selección de canal y los controles propios.
 */
export function useVoicePresence(options?: { subscribe?: boolean }) {
  const subscribe = options?.subscribe === true
  const userId = useAppStore((s) => s.userId)
  const accessToken = useAppStore((s) => s.accessToken)
  const activeServerId = useAppStore((s) => s.activeServerId)
  const channels = useAppStore((s) => s.channels)
  const usernameFromProfile = useAppStore((s) => s.profile?.username)
  const usernameFallback = useAppStore((s) => s.username)
  const activeVoiceChannelId = useAppStore((s) => s.activeVoiceChannelId)
  const localVoiceMuted = useAppStore((s) => s.localVoiceMuted)
  const localCameraEnabled = useAppStore((s) => s.localCameraEnabled)
  const localScreenShareEnabled = useAppStore((s) => s.localScreenShareEnabled)
  const occupants = useAppStore((s) => s.voiceChannelOccupants)
  const publishRef = useRef<() => void>(() => {})
  const refreshRef = useRef<() => void>(() => {})

  useLayoutEffect(() => {
    if (!subscribe) return
    const setOccupants = useAppStore.getState().setVoiceChannelOccupants
    setOccupants({})
    if (!userId || !accessToken || !activeServerId) return

    let stopped = false
    let forbidden = false
    let pending: AbortController | null = null
    let pollTimer: ReturnType<typeof setTimeout> | null = null
    let expireTimer: ReturnType<typeof setTimeout> | null = null
    const cached = new Map<string, CachedChannel>()
    const isCurrent = () => {
      const current = useAppStore.getState()
      return !stopped && current.userId === userId && current.accessToken === accessToken
        && current.activeServerId === activeServerId
    }

    const publish = () => {
      if (!isCurrent()) return
      if (expireTimer != null) clearTimeout(expireTimer)
      expireTimer = null
      if (forbidden) {
        setOccupants({})
        return
      }
      const state = useAppStore.getState()
      const currentChannels = new Set(state.channels.filter((c) =>
        c.server_id === activeServerId && c.type === 'voice' && !c.is_archived,
      ).map((c) => c.id))
      const visible: VoiceOccupantsByChannel = {}
      const now = Date.now()
      let nextExpiry = Infinity
      for (const [channelId, entry] of cached) {
        const expiresAt = entry.lastSeenAt + MAX_STALE_MS
        if (expiresAt <= now) {
          cached.delete(channelId)
          continue
        }
        nextExpiry = Math.min(nextExpiry, expiresAt)
        if (!currentChannels.has(channelId)) continue
        const remote = entry.occupants.filter((p) => p.userId !== userId)
        if (remote.length) visible[channelId] = remote
      }

      const channelId = state.activeVoiceChannelId
      if (channelId && currentChannels.has(channelId)) {
        const username = state.profile?.username?.trim() || state.username?.trim() || userId.slice(0, 8)
        visible[channelId] = [
          {
            userId,
            username,
            isMuted: state.localVoiceMuted,
            isCameraOn: state.localCameraEnabled,
            isScreenSharing: state.localScreenShareEnabled,
            isSpeaking: false,
          },
          ...(visible[channelId] || []),
        ]
      }
      setOccupants(visible)
      if (Number.isFinite(nextExpiry)) expireTimer = setTimeout(publish, nextExpiry - now)
    }

    const clearPoll = () => {
      if (pollTimer != null) clearTimeout(pollTimer)
      pollTimer = null
    }

    const refresh = async () => {
      clearPoll()
      if (!isCurrent() || document.hidden || pending) return
      const request = new AbortController()
      pending = request
      const deadline = setTimeout(() => request.abort(), REQUEST_TIMEOUT_MS)
      try {
        const response = await fetch(resolveApiUrl(
          `/api/servers/${encodeURIComponent(activeServerId)}/voice-participants`,
        ), { headers: { Authorization: `Bearer ${accessToken}` }, cache: 'no-store', signal: request.signal })
        if (!isCurrent() || request.signal.aborted) return
        if ([401, 403, 404].includes(response.status)) {
          forbidden = true
          cached.clear()
          publish()
          return
        }
        if (!response.ok) return
        const payload = await response.json() as PresencePayload
        if (!isCurrent() || request.signal.aborted) return
        if (!payload?.byChannel || typeof payload.byChannel !== 'object' || Array.isArray(payload.byChannel)) return
        forbidden = false
        const unavailable = new Set(Array.isArray(payload.unavailableChannelIds) ? payload.unavailableChannelIds : [])
        const allowed = new Set([...Object.keys(payload.byChannel), ...unavailable])
        for (const channelId of cached.keys()) {
          if (!allowed.has(channelId)) cached.delete(channelId)
        }
        const normalized = normalizeSnapshot(payload.byChannel)
        const now = Date.now()
        for (const [channelId, rows] of Object.entries(payload.byChannel)) {
          if (!Array.isArray(rows) || unavailable.has(channelId)) continue
          const rowById = new Map(rows.map((row) => [row?.identity, row]))
          cached.set(channelId, {
            lastSeenAt: now,
            occupants: (normalized[channelId] || []).map((p) => ({
              ...p, isMuted: rowById.get(p.userId)?.micMuted === true,
            })),
          })
        }
        publish()
      } catch {
        // Una caída no equivale a una sala vacía. Los datos previos caducan
        // por separado y nunca se comparten entre cuentas o servidores.
      } finally {
        clearTimeout(deadline)
        pending = null
        if (isCurrent() && !document.hidden) pollTimer = setTimeout(refresh, POLL_INTERVAL_MS)
      }
    }

    const onVisibilityChange = () => {
      if (document.hidden) clearPoll()
      else {
        publish()
        void refresh()
      }
    }
    publishRef.current = publish
    refreshRef.current = () => { void refresh() }
    document.addEventListener('visibilitychange', onVisibilityChange)
    publish()
    void refresh()

    return () => {
      stopped = true
      pending?.abort()
      clearPoll()
      if (expireTimer != null) clearTimeout(expireTimer)
      document.removeEventListener('visibilitychange', onVisibilityChange)
      publishRef.current = () => {}
      refreshRef.current = () => {}
      setOccupants({})
    }
  }, [subscribe, userId, accessToken, activeServerId])

  useLayoutEffect(() => {
    if (subscribe) publishRef.current()
  }, [
    subscribe, channels, activeVoiceChannelId, usernameFromProfile, usernameFallback,
    localVoiceMuted, localCameraEnabled, localScreenShareEnabled,
  ])

  useLayoutEffect(() => {
    if (subscribe) refreshRef.current()
  }, [subscribe, activeVoiceChannelId])

  return occupants
}
