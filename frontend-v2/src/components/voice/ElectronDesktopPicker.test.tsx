import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ElectronDesktopPicker } from './ElectronDesktopPicker'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function renderPicker() {
  const sources = [
    { id: 'win:1', name: 'Juego', sourceType: 'window', thumbnailDataUrl: '', processId: '611' },
    { id: 'win:2', name: 'Notas', sourceType: 'window', thumbnailDataUrl: '' },
    { id: 'screen:1', name: 'Monitor principal', sourceType: 'screen', thumbnailDataUrl: '' },
  ]
  const getDesktopSources = vi.fn().mockResolvedValue(sources)
  vi.stubGlobal('electronAPI', { platform: 'win32', getDesktopSources, startAppLoopbackAudio: vi.fn() })
  const onConfirm = vi.fn()
  render(<ElectronDesktopPicker open onOpenChange={vi.fn()} onConfirm={onConfirm} />)
  return { onConfirm, getDesktopSources }
}

describe('ElectronDesktopPicker', () => {
  it('requires explicit selection and makes application audio opt-in', async () => {
    const { onConfirm } = renderPicker()
    const game = await screen.findByRole('button', { name: /Juego/ })
    const share = screen.getByRole('button', { name: 'Compartir' })
    expect(share).toBeDisabled()
    fireEvent.click(game)
    expect(game).toHaveAttribute('aria-pressed', 'true')
    const audio = screen.getByRole('checkbox', { name: /audio/ })
    expect(audio).not.toBeChecked()
    fireEvent.click(audio)
    fireEvent.click(share)
    expect(onConfirm).toHaveBeenCalledWith(
      { sourceId: 'win:1', kind: 'window', captureAudio: true, processId: '611' },
    )
  })

  it('never sends window audio for an unsupported source or a full screen', async () => {
    const { onConfirm, getDesktopSources } = renderPicker()
    fireEvent.click(await screen.findByRole('button', { name: /Juego/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /audio/ }))
    fireEvent.click(screen.getByRole('button', { name: /Notas/ }))
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Pantallas' }))
    const share = screen.getByRole('button', { name: 'Compartir' })
    expect(share).toBeDisabled()
    fireEvent.click(screen.getByRole('button', { name: /Monitor principal/ }))
    fireEvent.click(share)
    expect(onConfirm).toHaveBeenCalledWith(
      { sourceId: 'screen:1', kind: 'screen', captureAudio: false, processId: undefined },
    )
    expect(getDesktopSources).toHaveBeenCalledTimes(1)
  })
})
