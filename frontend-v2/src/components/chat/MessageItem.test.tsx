import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { ChannelMessage } from '@/types/models'
import { MessageItem } from './MessageItem'

const msg = {
  id: 'm1',
  channel_id: 'c1',
  author_id: 'u1',
  body: 'hola',
  created_at: '2026-01-01T00:00:00Z',
  message_type: 'text',
  reactions: [],
} as unknown as ChannelMessage

afterEach(() => vi.restoreAllMocks())

function openPicker(messageTop: number) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return { top: this.tagName === 'ARTICLE' ? messageTop : 50 } as DOMRect
  })
  render(<div role="log"><MessageItem msg={msg} /></div>)
  fireEvent.click(screen.getByTitle('Reaccionar'))
  return screen.getByRole('group', { name: 'Elegir reacción' })
}

it('opens the reaction picker downwards when the list would clip it', () => {
  expect(openPicker(60)).toHaveClass('top-5')
})

it('opens the reaction picker above the message when there is room', () => {
  expect(openPicker(300)).toHaveClass('-top-10')
})
