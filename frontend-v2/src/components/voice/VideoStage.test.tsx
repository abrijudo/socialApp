import { fireEvent, render, screen } from '@testing-library/react'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { Track } from 'livekit-client'
import { VideoStage } from '@/components/voice/VideoStage'

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('hover: none'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  })
})

const useTracksMock = vi.fn()

vi.mock('@livekit/components-react', () => ({
  useTracks: (...args: unknown[]) => useTracksMock(...args),
  AudioTrack: ({ trackRef }: { trackRef: { publication: { trackSid: string } } }) => (
    <audio data-testid={`audio-${trackRef.publication.trackSid}`} />
  ),
  ParticipantTile: ({ trackRef }: { trackRef: { id: string } }) => (
    <div data-testid={`participant-tile-${trackRef.id}`} />
  ),
}))

describe('VideoStage', () => {
  it('solo reproduce audio de pantalla al ver la transmisión y lo desmonta al ocultarla', () => {
    const participant = { identity: 'streamer' }
    useTracksMock.mockReturnValue([
      {
        id: 'screen-audible',
        source: Track.Source.ScreenShare,
        publication: { trackSid: 'screen', track: {}, isMuted: false },
        participant,
      },
      {
        id: 'screen-audio',
        source: Track.Source.ScreenShareAudio,
        publication: { trackSid: 'screen-audio', track: {}, isMuted: false },
        participant,
      },
    ])
    render(<VideoStage />)
    expect(screen.queryByTestId('audio-screen-audio')).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /ver transmisión/i }))
    expect(screen.getByTestId('audio-screen-audio')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /dejar de ver/i }))
    expect(screen.queryByTestId('audio-screen-audio')).not.toBeInTheDocument()
  })

  it('renderiza una tarjeta por cada track simultáneo', () => {
    const audioTrackPubMap = new Map([
      [
        'audio-screen',
        {
          source: Track.Source.ScreenShareAudio,
          audioTrack: {
            setVolume: vi.fn(),
          },
        },
      ],
    ])
    const activePub = { track: {}, isMuted: false, trackSid: 'x' }
    useTracksMock.mockReturnValue([
      {
        id: 'camera-self',
        source: Track.Source.Camera,
        publication: activePub,
        participant: { identity: 'self', audioTrackPublications: audioTrackPubMap },
      },
      {
        id: 'screen-self',
        source: Track.Source.ScreenShare,
        publication: { ...activePub, trackSid: 'screen-self-sid' },
        participant: { identity: 'self', audioTrackPublications: audioTrackPubMap },
      },
      {
        id: 'screen-other-user',
        source: Track.Source.ScreenShare,
        publication: { ...activePub, trackSid: 'screen-other-user-sid' },
        participant: { identity: 'otro', audioTrackPublications: audioTrackPubMap },
      },
    ])

    render(<VideoStage />)

    expect(screen.getByTestId('participant-tile-camera-self')).toBeInTheDocument()
    expect(screen.getByTestId('participant-tile-screen-self')).toBeInTheDocument()
    expect(screen.getByTestId('participant-tile-screen-other-user')).toBeInTheDocument()
    // Pantallas compartidas ocultas por defecto: sin controles de pantalla completa ni volumen hasta «Ver transmisión»
    expect(screen.getAllByTitle('Pantalla completa')).toHaveLength(1)
    expect(screen.getAllByTitle('Volumen de transmisión')).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: /ver transmisión/i })).toHaveLength(2)
  })

  it('no renderiza grid cuando no hay tracks', () => {
    useTracksMock.mockReturnValue([])

    const { container } = render(<VideoStage />)

    expect(container).toBeEmptyDOMElement()
  })

  it('ajusta volumen por transmisión individual', () => {
    const setVolumeScreen = vi.fn()
    const participant = {
      identity: 'streamer',
      audioTrackPublications: new Map([
        [
          'audio-screen',
          {
            source: Track.Source.ScreenShareAudio,
            audioTrack: { setVolume: setVolumeScreen },
          },
        ],
      ]),
    }

    useTracksMock.mockReturnValue([
      {
        id: 'screen-streamer',
        source: Track.Source.ScreenShare,
        publication: { track: {}, isMuted: false, trackSid: 'screen-streamer-sid' },
        participant,
      },
    ])

    render(<VideoStage />)
    fireEvent.click(screen.getByRole('button', { name: /ver transmisión de streamer/i }))
    const slider = screen.getByLabelText('Volumen de transmisión de streamer')
    fireEvent.change(slider, { target: { value: '0' } })

    expect(setVolumeScreen).toHaveBeenCalledWith(0)
  })

  it('does not change microphone volume when a screen has no audio', () => {
    const setMicVolume = vi.fn()
    const setScreenVolume = vi.fn()
    const audioTrackPublications = new Map([
      ['mic', { source: Track.Source.Microphone, audioTrack: { setVolume: setMicVolume } }],
    ])
    const video = {
      id: 'silent-screen',
      source: Track.Source.ScreenShare,
      publication: { track: {}, isMuted: false, trackSid: 'silent-screen-sid' },
      participant: { identity: 'streamer', audioTrackPublications },
    }

    useTracksMock.mockReturnValue([video])
    const { rerender } = render(<VideoStage />)
    const watch = screen.getByRole('button', { name: /streamer/i })
    fireEvent.click(watch)
    fireEvent.change(screen.getByRole('slider'), { target: { value: '35' } })
    expect(setMicVolume).not.toHaveBeenCalled()

    audioTrackPublications.set('screen', {
      source: Track.Source.ScreenShareAudio,
      audioTrack: { setVolume: setScreenVolume },
    })
    useTracksMock.mockReturnValue([video, {
      source: Track.Source.ScreenShareAudio,
      publication: { trackSid: 'late-screen-audio', track: {}, isMuted: false },
      participant: video.participant,
    }])
    rerender(<VideoStage />)
    expect(setScreenVolume).toHaveBeenLastCalledWith(0.35)
    expect(setMicVolume).not.toHaveBeenCalled()
  })
})
