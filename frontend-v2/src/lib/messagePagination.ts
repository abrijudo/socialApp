import { isOptimisticMessageId } from '@/lib/optimisticMessage'
import type { ChannelMessage } from '@/types/models'

function subMillisecond(timestamp: string): number {
  const fraction = /\.(\d{1,6})/.exec(timestamp)?.[1] ?? ''
  return Number(fraction.padEnd(6, '0').slice(3))
}

function compareMessages(a: ChannelMessage, b: ChannelMessage): number {
  const ta = Date.parse(a.created_at) || 0
  const tb = Date.parse(b.created_at) || 0
  if (ta !== tb) return ta - tb
  const fractionOrder = subMillisecond(a.created_at) - subMillisecond(b.created_at)
  return fractionOrder || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

export function sortMessagesChronological(list: ChannelMessage[]): ChannelMessage[] {
  return [...list].sort(compareMessages)
}

/** Mensaje más antiguo persistido (excluye filas optimistas `__local__…`) para cursor `before=`. */
export function oldestPersistedMessage(messages: ChannelMessage[]): ChannelMessage | null {
  let oldest: ChannelMessage | null = null
  for (const message of messages) {
    if (!isOptimisticMessageId(message.id) && (!oldest || compareMessages(message, oldest) < 0)) oldest = message
  }
  return oldest
}

export function isOptimisticEchoOf(local: ChannelMessage, persisted: ChannelMessage): boolean {
  if (!isOptimisticMessageId(local.id) || isOptimisticMessageId(persisted.id)) return false
  return (
    local.author_id === persisted.author_id &&
    local.body === persisted.body &&
    (local.parent_message_id ?? null) === (persisted.parent_message_id ?? null) &&
    (local.message_type || 'text') === (persisted.message_type || 'text')
  )
}

/** Quita como máximo un mensaje optimista que coincida con el persistido (evita borrar envíos gemelos). */
export function dropMatchingOptimistic(
  list: ChannelMessage[],
  persisted: ChannelMessage,
): ChannelMessage[] {
  if (isOptimisticMessageId(persisted.id)) return list
  const idx = list.findIndex((m) => isOptimisticEchoOf(m, persisted))
  if (idx < 0) return list
  const next = list.slice()
  next.splice(idx, 1)
  return next
}

/**
 * Fusiona la página reciente del API con el caché: el servidor gana por `id`,
 * se conservan hilos paginados, INSERT realtime y envíos `__local__` sin eco.
 */
export function mergeLatestMessagePage(
  incoming: ChannelMessage[],
  current: ChannelMessage[],
): ChannelMessage[] {
  const byId = new Map(current.map((message) => [message.id, message] as const))
  const unmatched = current.filter((message) => isOptimisticMessageId(message.id))
  for (const persisted of incoming) {
    if (byId.has(persisted.id) || isOptimisticMessageId(persisted.id)) continue
    const index = unmatched.findIndex((local) => isOptimisticEchoOf(local, persisted))
    if (index >= 0) {
      byId.delete(unmatched[index].id)
      unmatched.splice(index, 1)
    }
  }
  for (const m of incoming) {
    byId.set(m.id, m)
  }
  return sortMessagesChronological(Array.from(byId.values()))
}
