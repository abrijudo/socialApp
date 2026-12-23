import type { ChannelMessage } from '@/types/models'

/** Filas de la lista virtual: mensaje o separador. */
export type MessageListRow =
  | { kind: 'message'; id: string; message: ChannelMessage }
  | { kind: 'unread-separator' }

export function buildMessageListRows(messages: ChannelMessage[], readBaselineAt: string | null): MessageListRow[] {
  if (messages.length === 0) return []
  if (readBaselineAt == null) {
    return messages.map((m) => ({ kind: 'message' as const, id: m.id, message: m }))
  }
  let insertAt = -1
  for (let i = 0; i < messages.length; i++) {
    if (messages[i].created_at > readBaselineAt) {
      insertAt = i
      break
    }
  }
  if (insertAt < 0) {
    return messages.map((m) => ({ kind: 'message' as const, id: m.id, message: m }))
  }
  const out: MessageListRow[] = []
  for (let i = 0; i < insertAt; i++) {
    out.push({ kind: 'message', id: messages[i].id, message: messages[i] })
  }
  out.push({ kind: 'unread-separator' })
  for (let i = insertAt; i < messages.length; i++) {
    out.push({ kind: 'message', id: messages[i].id, message: messages[i] })
  }
  return out
}

export function findUnreadSeparatorIndex(rows: MessageListRow[]): number {
  return rows.findIndex((r) => r.kind === 'unread-separator')
}
