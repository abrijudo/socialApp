import { describe, expect, it } from 'vitest'
import {
  dropMatchingOptimistic,
  mergeLatestMessagePage,
  oldestPersistedMessage,
  sortMessagesChronological,
} from '@/lib/messagePagination'
import type { ChannelMessage } from '@/types/models'

function msg(partial: Partial<ChannelMessage> & Pick<ChannelMessage, 'id'>): ChannelMessage {
  return {
    channel_id: 'ch',
    author_id: 'u1',
    body: 'hola',
    created_at: '2026-01-01T00:00:00.000Z',
    edited_at: null,
    message_type: 'text',
    reactions: [],
    ...partial,
  }
}

describe('messagePagination', () => {
  it('orders equal timestamps by id and keeps database microseconds', () => {
    const list = [
      msg({ id: 'a', created_at: '2026-01-01T00:00:00.123900Z' }),
      msg({ id: 'z', created_at: '2026-01-01T00:00:00.123100+00:00' }),
      msg({ id: 'b', created_at: '2026-01-01T00:00:00.123100Z' }),
    ]
    expect(sortMessagesChronological(list).map((m) => m.id)).toEqual(['b', 'z', 'a'])
    expect(oldestPersistedMessage(list)?.id).toBe('b')
    expect(oldestPersistedMessage([msg({ id: '__local__x' })])).toBeNull()
  })

  it('consumes only one pending echo and ignores a persisted message already cached', () => {
    const first = msg({ id: '__local__a' })
    const second = msg({ id: '__local__b' })
    const persisted = msg({ id: 'sent' })
    const merged = mergeLatestMessagePage([persisted], [first, second])
    expect(merged.map((m) => m.id)).toEqual(['__local__b', 'sent'])
    expect(mergeLatestMessagePage([persisted], merged)).toEqual(merged)
  })

  it('oldestPersistedMessage ignora ids locales', () => {
    const list = [
      msg({ id: '__local__a', created_at: '2026-01-01T00:00:00.000Z' }),
      msg({ id: 'real-1', created_at: '2026-01-01T00:01:00.000Z' }),
    ]
    expect(oldestPersistedMessage(list)?.id).toBe('real-1')
  })

  it('dropMatchingOptimistic solo elimina un eco', () => {
    const list = [
      msg({ id: '__local__1', body: 'x' }),
      msg({ id: '__local__2', body: 'x' }),
    ]
    const next = dropMatchingOptimistic(list, msg({ id: 'srv', body: 'x' }))
    expect(next).toHaveLength(1)
    expect(next[0].id).toBe('__local__2')
  })

  it('mergeLatestMessagePage no pisa paginación ni locales', () => {
    const current = [
      msg({ id: 'old', created_at: '2026-01-01T00:00:00.000Z', body: 'viejo' }),
      msg({ id: '__local__p', created_at: '2026-01-01T00:03:00.000Z', body: 'nuevo' }),
    ]
    const incoming = [
      msg({ id: 'mid', created_at: '2026-01-01T00:02:00.000Z', body: 'api' }),
    ]
    const merged = mergeLatestMessagePage(incoming, current)
    expect(merged.map((m) => m.id)).toEqual(['old', 'mid', '__local__p'])
  })

  it('mergeLatestMessagePage deja que el API gane por id', () => {
    const current = [msg({ id: 'a', body: 'antes', reactions: [{ userId: 'u1', emoji: '👍' }] })]
    const incoming = [msg({ id: 'a', body: 'después', reactions: [] })]
    const merged = mergeLatestMessagePage(incoming, current)
    expect(merged).toHaveLength(1)
    expect(merged[0].body).toBe('después')
    expect(merged[0].reactions).toEqual([])
  })
})
