import { afterEach, expect, it } from 'vitest'
import { useAppStore } from './useAppStore'
import type { BootstrapPayload } from '@/types/models'

const initialState = useAppStore.getState()
afterEach(() => {
  useAppStore.setState(initialState, true)
  localStorage.clear()
})

it('remembers the last opened server per user and does not erase DMs when switching', () => {
  useAppStore.setState({
    userId: 'one',
    dmMessagesByChannel: { dm: [] },
    dmMessagesHasMoreByChannel: { dm: true },
  })
  const payload = {
    profile: null,
    server: { id: 'target' },
    servers: [{ id: 'previous' }, { id: 'target' }],
    membership: { role: 'member' },
    members: [],
    channels: [],
  } as unknown as BootstrapPayload

  useAppStore.getState().applyBootstrap(payload, { preservePersonal: true })
  expect(useAppStore.getState().activeServerId).toBe('target')
  expect(useAppStore.getState().servers.map((server) => server.id)).toEqual(['previous', 'target'])
  expect(useAppStore.getState().dmMessagesHasMoreByChannel).toEqual({ dm: true })
  expect(localStorage.getItem('socialapp:last-server:one')).toBe('target')
  expect(localStorage.getItem('socialapp:last-server:two')).toBeNull()
})
