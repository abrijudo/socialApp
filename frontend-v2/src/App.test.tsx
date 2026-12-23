import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'

const state = vi.hoisted(() => ({
  initializeSession: vi.fn(),
  needsUsername: true,
  sessionInitializing: false,
  sessionError: null as string | null,
  initialBootDone: false,
}))

const otpAuth = vi.hoisted(() => ({ signInWithOtp: vi.fn(), verifyOtp: vi.fn() }))
vi.mock('@/lib/supabase', () => ({ createSupabaseBrowserClient: async () => ({ auth: otpAuth }) }))
vi.mock('@/store/useAppStore', () => ({
  useAppStore: (select: (value: typeof state) => unknown) => select(state),
}))
vi.mock('@/components/layout/AppLayout', () => ({ AppLayout: () => null }))
vi.mock('@/components/electron/UpdaterNag', () => ({ UpdaterNag: () => null }))
vi.mock('@/components/ui/sonner', () => ({ Toaster: () => null }))
vi.mock('@/lib/uiTheme', () => ({ applyUiThemeToDocument: vi.fn() }))

beforeEach(() => {
  state.initializeSession.mockReset()
  state.sessionInitializing = false
  state.sessionError = null
  localStorage.clear()
})
afterEach(cleanup)

describe('Guest access', () => {
  it('uses a named native form control and forwards the trimmed username', () => {
    render(<App />)
    const input = screen.getByRole('textbox', { name: 'Nombre de usuario' })
    expect(input).toHaveAccessibleDescription(/De 2 a 20 caracteres/)
    expect(input).toBeRequired()
    fireEvent.change(input, { target: { value: ' brisa ' } })
    const form = input.closest('form')
    expect(form).not.toBeNull()
    fireEvent.submit(form!)
    expect(state.initializeSession).toHaveBeenLastCalledWith({ interactiveUsername: 'brisa' })
  })

  it('announces a connection in progress and does not submit a second request', () => {
    state.sessionInitializing = true
    render(<App />)
    const input = screen.getByRole('textbox', { name: 'Nombre de usuario' })
    expect(screen.getByRole('button', { name: /Conectando/ })).toBeDisabled()
    expect(screen.getByRole('status')).toHaveTextContent('Conectando a Social Club.')
    fireEvent.submit(input.closest('form')!)
    expect(state.initializeSession).toHaveBeenCalledTimes(1)
    expect(state.initializeSession).toHaveBeenCalledWith()
  })

  it('announces a session error and associates it with the username field', () => {
    state.sessionError = 'Nombre no disponible'
    render(<App />)
    expect(screen.getByRole('alert')).toHaveTextContent('Nombre no disponible')
    expect(screen.getByRole('textbox', { name: 'Nombre de usuario' })).toHaveAccessibleDescription(
      /Nombre no disponible/,
    )
  })
})

it('keeps the incoming invitation URL while a guest enters', () => {
  history.replaceState(null, '', '/join/ABCD1234')
  try {
    render(<App />)
    expect(screen.getByText(/Tienes una invitación/)).toBeVisible()
    const input = screen.getByRole('textbox', { name: 'Nombre de usuario' })
    fireEvent.change(input, { target: { value: 'brisa' } })
    fireEvent.submit(input.closest('form')!)
    expect(location.pathname).toBe('/join/ABCD1234')
  } finally {
    history.replaceState(null, '', '/')
  }
})
it('signs into an existing account with a mock code and keeps the invitation', async () => {
  history.replaceState(null, '', '/join/ABCD1234')
  try {
    otpAuth.signInWithOtp.mockResolvedValue({ error: null })
    otpAuth.verifyOtp.mockResolvedValue({ error: null, data: { session: {} } })
    render(<App />)
    fireEvent.click(screen.getByRole('button', { name: 'Ya tengo cuenta' }))
    const email = screen.getByRole('textbox', { name: 'Correo electrónico' })
    fireEvent.change(email, { target: { value: 'friend@example.test' } })
    fireEvent.click(screen.getByRole('button', { name: 'Enviar código' }))
    const code = await screen.findByRole('textbox', { name: 'Código del correo' })
    expect(otpAuth.signInWithOtp).toHaveBeenCalledWith({ email: 'friend@example.test', options: { shouldCreateUser: false } })
    fireEvent.change(code, { target: { value: '123456' } })
    fireEvent.click(screen.getByRole('button', { name: 'Verificar código' }))
    await waitFor(() => expect(state.initializeSession).toHaveBeenCalledTimes(2))
    expect(otpAuth.verifyOtp).toHaveBeenCalledWith({ email: 'friend@example.test', token: '123456', type: 'email' })
    expect(location.pathname).toBe('/join/ABCD1234')
  } finally {
    history.replaceState(null, '', '/')
  }
})
