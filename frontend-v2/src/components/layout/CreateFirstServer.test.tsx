import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { CreateFirstServer } from './CreateFirstServer'

const mock = vi.hoisted(() => ({ post: vi.fn(), get: vi.fn(), apply: vi.fn() }))
vi.mock('@/lib/api', () => ({ apiPostJson: mock.post, apiGetJson: mock.get }))
vi.mock('@/store/useAppStore', () => ({
  useAppStore: { getState: () => ({ userId: 'u', username: 'nick', accessToken: 'token', applyBootstrap: mock.apply }) },
}))

afterEach(cleanup)

it('creates the named workspace once and retries opening the exact one', async () => {
  mock.post.mockResolvedValue({ serverId: 'new' })
  mock.get.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ server: { id: 'new' } })
  render(<CreateFirstServer />)
  fireEvent.change(screen.getByLabelText('Nombre de tu servidor'), { target: { value: '  Equipo ' } })
  fireEvent.click(screen.getByRole('button', { name: 'Crear mi servidor' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(/está creado/)
  fireEvent.click(screen.getByRole('button', { name: 'Reintentar' }))
  await waitFor(() => expect(mock.apply).toHaveBeenCalledWith({ server: { id: 'new' } }))
  expect(mock.post).toHaveBeenCalledOnce()
  expect(mock.post).toHaveBeenCalledWith('/api/servers', 'token', { name: 'Equipo' })
  expect(mock.get).toHaveBeenLastCalledWith('/api/bootstrap?username=nick&serverId=new', 'token')
})
