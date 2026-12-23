import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocalParticipant, useRoomContext } from '@livekit/components-react';
import { useKrispNoiseFilter } from '@livekit/components-react/krisp';
import { isKrispNoiseFilterSupported } from '@livekit/krisp-noise-filter';
import { LocalTrack, ParticipantEvent, RoomEvent, Track } from 'livekit-client';
import { toast } from 'sonner';
import { Mic, MicOff, MonitorOff, MonitorUp, PhoneOff, RefreshCw, Video, VideoOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Toggle } from '@/components/ui/toggle';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import {
  ElectronDesktopPicker,
  type ElectronShareConfirmPayload,
} from '@/components/voice/ElectronDesktopPicker';
import {
  createLocalScreenShareTracksFromElectronSource,
  type ElectronScreenCaptureResult,
} from '@/components/voice/electronScreenCapture';
import { createLocalScreenShareTracks } from '@/components/voice/screenShareDisplayMedia';
import {
  cameraCaptureOptions,
  cameraPublishOptions,
  electronNativeScreenAudioPublishOptions,
  microphoneCaptureOptionsWithPreferredMic,
  screenShareCaptureOptions,
  screenSharePublishOptions,
} from '@/components/voice/voiceQuality';
import { getKrispFilterBasePath } from '@/lib/publicAssetPath';
import { cn } from '@/lib/utils';
import { isElectronRuntime } from '@/lib/electron';
import { useAppStore } from '@/store/useAppStore';

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

const ICON_TOGGLE_CLASS =
  'size-9 shrink-0 rounded-lg border border-border/60 bg-background/80 p-0 data-[state=on]:bg-muted motion-safe:active:scale-[0.97] motion-safe:transition-[color,background-color,transform] motion-safe:duration-150 motion-safe:ease-[cubic-bezier(0.23,1,0.32,1)]';

const SPEAKING_THRESHOLD = 0.018;
const RELEASE_TAIL_MS = 140;
const MIC_POLL_MAX_ATTEMPTS = 30;
const MIC_POLL_WAIT_MS = 120;

const TOOLTIP_SCREEN_SHARE_WEB =
  "Para compartir sonido sin eco, elige la opción 'Pestaña'.";

const TOOLTIP_SCREEN_SHARE_ELECTRON =
  'Elige ventana o pantalla en el selector nativo.';

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/** Detiene y libera un array de LocalTrack, limpiando WASAPI si procede. */
async function stopTracksAndDispose(
  tracks: LocalTrack[],
  capture?: ElectronScreenCaptureResult,
): Promise<void> {
  await capture?.disposeWasapi?.().catch(() => undefined);
  for (const track of tracks) {
    try { track.stop(); } catch { /* noop */ }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// ScreenShareMenu — sub-component
// ─────────────────────────────────────────────────────────────────────────────

// ─────────────────────────────────────────────────────────────────────────────
// VoiceControlBar
// ─────────────────────────────────────────────────────────────────────────────

export function VoiceControlBar({ className }: { className?: string }) {
  const {
    isMicrophoneEnabled,
    isCameraEnabled,
    isScreenShareEnabled,
    localParticipant,
  } = useLocalParticipant();

  const room = useRoomContext();

  const preferredVoiceMicDeviceId = useAppStore((s) => s.preferredVoiceMicDeviceId);
  const micCaptureOpts = useMemo(
    () => microphoneCaptureOptionsWithPreferredMic(preferredVoiceMicDeviceId),
    [preferredVoiceMicDeviceId],
  );

  const setActiveVoiceChannelId   = useAppStore((s) => s.setActiveVoiceChannelId);
  const setLocalVoiceMuted        = useAppStore((s) => s.setLocalVoiceMuted);
  const setLocalCameraEnabled     = useAppStore((s) => s.setLocalCameraEnabled);
  const setLocalScreenShareEnabled = useAppStore((s) => s.setLocalScreenShareEnabled);
  const setLocalVoiceSpeaking     = useAppStore((s) => s.setLocalVoiceSpeaking);

  // ── Screen share state ────────────────────────────────────────────────────
  // Declarado antes de cualquier función que lo use para evitar referencias
  // a variables de estado antes de su inicialización.

  const [electronPickerOpen, setElectronPickerOpen]   = useState(false);
  const electronShareIntentRef = useRef<'start' | 'change'>('start');
  const wasapiDisposeRef       = useRef<(() => Promise<void>) | null>(null);
  const sharingBusy = useRef(false);

  // ── Krisp noise filter ────────────────────────────────────────────────────
  const {
    isNoiseFilterEnabled,
    setNoiseFilterEnabled,
    isNoiseFilterPending,
  } = useKrispNoiseFilter({
    // @ts-expect-error -- basePath no está en los tipos públicos pero es requerido por el WASM de Krisp
    filterOptions: { basePath: getKrispFilterBasePath() },
  });

  const isNoiseFilterSupported = isKrispNoiseFilterSupported();

  // Guards contra doble activación y race conditions en el auto-enable de Krisp
  const didAutoEnableKrispRef    = useRef(false);
  const autoEnableKrispInFlight  = useRef(false);

  // ── Helpers memorizados ───────────────────────────────────────────────────

  const runWasapiDispose = useCallback(async (): Promise<void> => {
    const dispose = wasapiDisposeRef.current;
    wasapiDisposeRef.current = null;
    if (dispose) await dispose();
  }, []);

  /**
   * Espera mediante polling a que el track del micrófono esté publicado en LiveKit.
   * Necesario porque `setNoiseFilterEnabled` falla si se llama antes de que el track
   * exista en la publicación local.
   */
  const waitForMicPublication = useCallback(async (): Promise<boolean> => {
    for (let i = 0; i < MIC_POLL_MAX_ATTEMPTS; i += 1) {
      const publication = localParticipant.getTrackPublication(Track.Source.Microphone);
      if (publication?.track) return true;
      await new Promise<void>((resolve) => { setTimeout(resolve, MIC_POLL_WAIT_MS); });
    }
    return false;
  }, [localParticipant]);

  const applyKrispToMic = useCallback(async (): Promise<void> => {
    const isMicReady = await waitForMicPublication();
    if (!isMicReady) throw new Error('El micrófono no está listo para aplicar el filtro IA.');
    await setNoiseFilterEnabled(true);
  }, [setNoiseFilterEnabled, waitForMicPublication]);

  // ── Auto-aplicar Krisp al activar el mic ──────────────────────────────────
  // No se activa al montar: el mic empieza apagado para que el audio de
  // screen share salga por el altavoz multimedia y no por el auricular.

  useEffect(() => {
    if (!isMicrophoneEnabled) return;
    if (!isNoiseFilterSupported || isNoiseFilterEnabled || isNoiseFilterPending) return;
    if (didAutoEnableKrispRef.current || autoEnableKrispInFlight.current) return;

    autoEnableKrispInFlight.current = true;
    void applyKrispToMic()
      .then(() => { didAutoEnableKrispRef.current = true; })
      .catch((error: unknown) => { console.error('[Krisp] Auto-enable error:', error); })
      .finally(() => { autoEnableKrispInFlight.current = false; });
  }, [
    isMicrophoneEnabled,
    applyKrispToMic,
    isNoiseFilterEnabled,
    isNoiseFilterPending,
    isNoiseFilterSupported,
  ]);

  // ── Store sync ────────────────────────────────────────────────────────────

  useEffect(() => {
    setLocalVoiceMuted(!isMicrophoneEnabled);
  }, [isMicrophoneEnabled, setLocalVoiceMuted]);

  useEffect(() => {
    setLocalCameraEnabled(isCameraEnabled);
  }, [isCameraEnabled, setLocalCameraEnabled]);

  useEffect(() => {
    setLocalScreenShareEnabled(isScreenShareEnabled);
  }, [isScreenShareEnabled, setLocalScreenShareEnabled]);

  // ── Speaking detection (RMS via Web Audio API) ────────────────────────────

  useEffect(() => {
    if (!isMicrophoneEnabled) {
      setLocalVoiceSpeaking(false);
      return;
    }

    const publication = localParticipant.getTrackPublication(Track.Source.Microphone);
    const mediaTrack = (
      publication?.track as unknown as { mediaStreamTrack?: MediaStreamTrack } | undefined
    )?.mediaStreamTrack;

    // Soporte para navegadores que usan el prefijo webkit
    const AudioContextCtor =
      typeof window !== 'undefined'
        ? (
            (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext ??
            (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
          )
        : undefined;

    if (AudioContextCtor != null && mediaTrack != null && typeof MediaStream !== 'undefined') {
      let rafId = 0;
      let released = false;
      let isSpeakingNow = false;
      let holdSpeakingUntil = 0;

      const context = new AudioContextCtor();

      // Algunos navegadores arrancan el contexto en "suspended"; sin resume() el RMS es siempre 0.
      if (context.state === 'suspended') {
        void context.resume().catch(() => { /* noop */ });
      }

      const source   = context.createMediaStreamSource(new MediaStream([mediaTrack]));
      const analyser = context.createAnalyser();
      analyser.fftSize               = 512;
      analyser.smoothingTimeConstant = 0.08;
      source.connect(analyser);

      const data = new Uint8Array(analyser.fftSize);

      const loop = (): void => {
        if (released) return;
        if (context.state === 'suspended') {
          rafId = window.requestAnimationFrame(loop);
          return;
        }

        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i += 1) {
          const normalized = (data[i]! - 128) / 128;
          sum += normalized * normalized;
        }
        const rms = Math.sqrt(sum / data.length);
        const now = performance.now();

        if (rms > SPEAKING_THRESHOLD) holdSpeakingUntil = now + RELEASE_TAIL_MS;

        const nextSpeaking = rms > SPEAKING_THRESHOLD || now < holdSpeakingUntil;
        if (nextSpeaking !== isSpeakingNow) {
          isSpeakingNow = nextSpeaking;
          setLocalVoiceSpeaking(nextSpeaking);
        }

        rafId = window.requestAnimationFrame(loop);
      };

      rafId = window.requestAnimationFrame(loop);

      return () => {
        released = true;
        window.cancelAnimationFrame(rafId);
        try { source.disconnect(); analyser.disconnect(); } catch { /* noop */ }
        void context.close().catch(() => { /* noop */ });
        setLocalVoiceSpeaking(false);
      };
    }

    // Fallback: evento IsSpeakingChanged de LiveKit cuando Web Audio no está disponible
    const onSpeakingChanged = (speaking: boolean): void => {
      setLocalVoiceSpeaking(Boolean(speaking));
    };

    onSpeakingChanged(Boolean((localParticipant as { isSpeaking?: boolean }).isSpeaking));
    localParticipant.on(ParticipantEvent.IsSpeakingChanged, onSpeakingChanged);

    return () => {
      localParticipant.off(ParticipantEvent.IsSpeakingChanged, onSpeakingChanged);
      setLocalVoiceSpeaking(false);
    };
  }, [isMicrophoneEnabled, localParticipant, setLocalVoiceSpeaking]);

  // ── Cerrar menú al hacer click fuera ─────────────────────────────────────


  // ── Microphone ────────────────────────────────────────────────────────────

  const toggleMicrophone = useCallback(async (): Promise<void> => {
    try {
      const next = !isMicrophoneEnabled;
      await localParticipant.setMicrophoneEnabled(next, micCaptureOpts);
      setLocalVoiceMuted(!next);
      if (!next) setLocalVoiceSpeaking(false);
    } catch (e) {
      console.warn('[VoiceControlBar] Error al alternar micrófono:', e);
    }
  }, [isMicrophoneEnabled, localParticipant, micCaptureOpts, setLocalVoiceMuted, setLocalVoiceSpeaking]);

  // ── Camera ────────────────────────────────────────────────────────────────

  const toggleCamera = useCallback(async (): Promise<void> => {
    try {
      const next = !isCameraEnabled;
      await localParticipant.setCameraEnabled(next, cameraCaptureOptions, cameraPublishOptions);
      setLocalCameraEnabled(next);
    } catch (e) {
      console.warn('[VoiceControlBar] Error al alternar cámara:', e);
    }
  }, [isCameraEnabled, localParticipant, setLocalCameraEnabled]);

  // ── Screen share helpers ──────────────────────────────────────────────────

  useEffect(() => {
    const onDisconnected = () => { void runWasapiDispose().catch(() => undefined); };
    room.on?.(RoomEvent.Disconnected, onDisconnected);
    return () => { room.off?.(RoomEvent.Disconnected, onDisconnected); };
  }, [room, runWasapiDispose]);

  const unpublishScreenShareAudioIfPublished = useCallback(async (): Promise<void> => {
    const track = localParticipant.getTrackPublication(Track.Source.ScreenShareAudio)?.track;
    if (track == null) return;
    try { await localParticipant.unpublishTrack(track, true); } catch { /* noop */ }
  }, [localParticipant]);

  /**
   * Publica un conjunto de tracks de pantalla en el orden correcto.
   * @remarks CRÍTICO: no usar `setScreenShareEnabled(true)` — solo `publishTrack` manual.
   * El audio debe publicarse antes que el vídeo para evitar condiciones de carrera SFU/WebRTC.
   */
  const publishLocalScreenShareTracks = useCallback(async (tracks: LocalTrack[]): Promise<void> => {
    const ordered = [...tracks].sort((a, b) => {
      const isAudio = (t: LocalTrack): boolean => t.source === Track.Source.ScreenShareAudio;
      return Number(isAudio(b)) - Number(isAudio(a));
    });

    const published: LocalTrack[] = [];
    try {
      for (const track of ordered) {
        const opts =
          track.source === Track.Source.ScreenShareAudio
            ? electronNativeScreenAudioPublishOptions
            : screenSharePublishOptions;
        await localParticipant.publishTrack(track, opts);
        published.push(track);
      }
    } catch (error) {
      await Promise.allSettled(published.map((track) => localParticipant.unpublishTrack(track, true)));
      throw error;
    }
    const display = ordered.find((track) => track.source === Track.Source.ScreenShare);
    const audio = ordered.find((track) => track.source === Track.Source.ScreenShareAudio);
    const onEnded = () => {
      if (audio) void localParticipant.unpublishTrack(audio, true).catch(() => undefined);
      if (display && localParticipant.getTrackPublication(Track.Source.ScreenShare)?.track === display) {
        setLocalScreenShareEnabled(false);
      }
    };
    display?.mediaStreamTrack?.addEventListener?.('ended', onEnded, { once: true });
    setLocalScreenShareEnabled(true);
  }, [localParticipant, setLocalScreenShareEnabled]);

  // Keep the old capture alive until the new tracks are ready. If publishing fails,
  // re-publish any retained tracks rather than making the user share again.
  const replaceScreenShareTracks = useCallback(async (nextTracks: LocalTrack[], restoreOldAudio = true) => {
    const current = [Track.Source.ScreenShareAudio, Track.Source.ScreenShare]
      .map((source) => localParticipant.getTrackPublication(source)?.track)
      .filter((track): track is LocalTrack => track instanceof LocalTrack);
    const removed: LocalTrack[] = [];
    try {
      for (const track of current) {
        await localParticipant.unpublishTrack(track, false);
        removed.push(track);
      }
      await publishLocalScreenShareTracks(nextTracks);
    } catch (error) {
      const restore = removed.filter((track) =>
        track.mediaStreamTrack.readyState !== 'ended' &&
        (restoreOldAudio || track.source !== Track.Source.ScreenShareAudio));
      const restored = await Promise.allSettled(restore.map((track) => localParticipant.publishTrack(track,
        track.source === Track.Source.ScreenShareAudio
          ? electronNativeScreenAudioPublishOptions
          : screenSharePublishOptions)));
      for (const [index, track] of restore.entries()) {
        if (restored[index].status === 'rejected') track.stop();
      }
      for (const track of removed) {
        if (!restore.includes(track)) track.stop();
      }
      throw error;
    }
    await stopTracksAndDispose(current);
  }, [localParticipant, publishLocalScreenShareTracks]);

  /**
   * Captura desde una fuente Electron y publica los tracks resultantes.
   * Usado tanto en 'start' como en 'change' (en 'change' se hace teardown antes de llamar).
   */
  const captureElectronAndPublish = useCallback(async (
    payload: ElectronShareConfirmPayload,
    change: boolean,
  ): Promise<void> => {
    let capture: ElectronScreenCaptureResult;
    let previousLoopbackStopped = false;
    try {
      capture = await createLocalScreenShareTracksFromElectronSource(payload.sourceId, {
        captureAudio: payload.captureAudio,
        kind:         payload.kind,
        processId:    payload.processId,
        beforeStartLoopback: async () => {
          if (!wasapiDisposeRef.current) return;
          previousLoopbackStopped = true;
          await runWasapiDispose();
          await unpublishScreenShareAudioIfPublished();
        },
      });
    } catch (e) {
      console.warn('[VoiceControlBar] Error al capturar escritorio en Electron:', e);
      toast.error(change ? 'No se pudo abrir la nueva fuente.' : 'No se pudo capturar la pantalla.');
      return;
    }

    if (capture.tracks == null || capture.tracks.length === 0) return;

    try {
      if (change) {
        await replaceScreenShareTracks(capture.tracks, !previousLoopbackStopped);
        if (!previousLoopbackStopped) await runWasapiDispose().catch(() => undefined);
      } else {
        await publishLocalScreenShareTracks(capture.tracks);
      }
      if (capture.missingRequestedAudio) toast.warning('Se comparte el vídeo, pero esta fuente no pudo enviar audio.');
      const dispose = capture.disposeWasapi;
      if (dispose) {
        const video = capture.tracks.find((track) => track.source === Track.Source.ScreenShare)?.mediaStreamTrack;
        const clean = () => {
          if (wasapiDisposeRef.current === wrappedDispose) wasapiDisposeRef.current = null;
          void wrappedDispose().catch(() => undefined);
        };
        let disposed = false;
        const wrappedDispose = async () => {
          if (disposed) return;
          disposed = true;
          video?.removeEventListener?.('ended', clean);
          room.off?.(RoomEvent.Disconnected, clean);
          await dispose();
        };
        wasapiDisposeRef.current = wrappedDispose;
        if (video?.readyState === 'ended') clean();
        else {
          video?.addEventListener?.('ended', clean, { once: true });
          room.on?.(RoomEvent.Disconnected, clean);
        }
      }
    } catch (e) {
      console.warn('[VoiceControlBar] Error al publicar captura Electron:', e);
      await stopTracksAndDispose(capture.tracks, capture);
      toast.error('No se pudo enviar la transmisión.');
    }
  }, [publishLocalScreenShareTracks, replaceScreenShareTracks, room, runWasapiDispose, unpublishScreenShareAudioIfPublished]);

  const startScreenShareWeb = useCallback(async (): Promise<void> => {
    if (sharingBusy.current) return;
    sharingBusy.current = true;
    let tracks: LocalTrack[] | null = null;
    try {
      tracks = await createLocalScreenShareTracks(screenShareCaptureOptions);
      if (tracks?.length) await publishLocalScreenShareTracks(tracks);
    } catch (e) {
      if (tracks) await stopTracksAndDispose(tracks);
      if (!(e instanceof DOMException && e.name === 'NotAllowedError')) {
        toast.error('No se pudo compartir pantalla.');
      }
      console.warn('[VoiceControlBar] Error al compartir pantalla:', e);
    } finally {
      sharingBusy.current = false;
    }
  }, [publishLocalScreenShareTracks]);

  const stopScreenShare = useCallback(async (): Promise<void> => {
    try {
      await runWasapiDispose().catch(() => undefined);
      await unpublishScreenShareAudioIfPublished();
      await localParticipant.setScreenShareEnabled(false);
      setLocalScreenShareEnabled(false);
    } catch (e) {
      console.warn('[VoiceControlBar] Error al detener pantalla compartida:', e);
    }
  }, [
    localParticipant,
    runWasapiDispose,
    setLocalScreenShareEnabled,
    unpublishScreenShareAudioIfPublished,
  ]);

  // ── Screen share event handlers ───────────────────────────────────────────

  const handleScreenShareButton = useCallback((): void => {
    if (isScreenShareEnabled) {
      void stopScreenShare();
      return;
    }
    if (isElectronRuntime()) {
      electronShareIntentRef.current = 'start';
      setElectronPickerOpen(true);
    } else {
      void startScreenShareWeb();
    }
  }, [isScreenShareEnabled, startScreenShareWeb, stopScreenShare]);

  const handleChangeScreenShare = useCallback((): void => {
    if (isElectronRuntime()) {
      electronShareIntentRef.current = 'change';
      setElectronPickerOpen(true);
      return;
    }

    if (sharingBusy.current) return;
    sharingBusy.current = true;
    void (async () => {
      let newTracks: LocalTrack[] | null = null;
      try {
        newTracks = await createLocalScreenShareTracks(screenShareCaptureOptions);
        if (newTracks?.length) await replaceScreenShareTracks(newTracks);
      } catch (e) {
        if (newTracks) await stopTracksAndDispose(newTracks);
        if (!(e instanceof DOMException && e.name === 'NotAllowedError')) {
          toast.error('No se pudo cambiar la fuente.');
        }
      } finally {
        sharingBusy.current = false;
      }
    })();
  }, [replaceScreenShareTracks]);

  const onElectronPickerConfirm = useCallback(async (
    payload: ElectronShareConfirmPayload,
  ): Promise<void> => {
    if (sharingBusy.current) return;
    sharingBusy.current = true;
    try {
      await captureElectronAndPublish(payload, electronShareIntentRef.current === 'change');
    } finally {
      sharingBusy.current = false;
    }
  }, [captureElectronAndPublish]);

  // ── Krisp AI toggle ───────────────────────────────────────────────────────

  const handleAiToggle = useCallback(async (): Promise<void> => {
    try {
      if (isNoiseFilterEnabled) {
        await setNoiseFilterEnabled(false);
        return;
      }
      if (!isMicrophoneEnabled) return;
      await applyKrispToMic();
    } catch (error) {
      console.error('[Krisp] Toggle error:', error);
    }
  }, [
    applyKrispToMic,
    isMicrophoneEnabled,
    isNoiseFilterEnabled,
    setNoiseFilterEnabled,
  ]);

  // ── Disconnect ────────────────────────────────────────────────────────────

  const handleDisconnect = useCallback((): void => {
    room.disconnect();
    setActiveVoiceChannelId(null);
    setLocalVoiceMuted(true);
    setLocalCameraEnabled(false);
    setLocalScreenShareEnabled(false);
    setLocalVoiceSpeaking(false);
  }, [
    room,
    setActiveVoiceChannelId,
    setLocalCameraEnabled,
    setLocalScreenShareEnabled,
    setLocalVoiceMuted,
    setLocalVoiceSpeaking,
  ]);

  // ─────────────────────────────────────────────────────────────────────────
  // Render
  // ─────────────────────────────────────────────────────────────────────────

  return (
    <TooltipProvider>
      <div
        className={cn('flex w-full flex-nowrap items-center justify-center gap-2', className)}
        role="toolbar"
        aria-label="Controles de voz"
      >
        {/* Micrófono */}
        <Toggle
          variant="outline"
          pressed={isMicrophoneEnabled}
          onPressedChange={() => { void toggleMicrophone(); }}
          aria-label={isMicrophoneEnabled ? 'Silenciar micrófono' : 'Activar micrófono'}
          title="Micrófono"
          className={ICON_TOGGLE_CLASS}
        >
          {isMicrophoneEnabled
            ? <Mic    className="size-4" aria-hidden />
            : <MicOff className="size-4" aria-hidden />}
        </Toggle>

        {/* Krisp AI */}
        <Tooltip>
          <TooltipTrigger asChild>
            <button
              type="button"
              onClick={() => { void handleAiToggle(); }}
              disabled={isNoiseFilterPending || !isNoiseFilterSupported || (!isMicrophoneEnabled && !isNoiseFilterEnabled)}
              aria-label={
                !isNoiseFilterSupported
                  ? 'Supresión de ruido IA no soportada'
                  : isNoiseFilterEnabled
                    ? 'Desactivar supresión de ruido IA'
                    : 'Activar supresión de ruido IA'
              }
              aria-pressed={isNoiseFilterEnabled}
              className={cn(
                'size-9 shrink-0 rounded-lg border border-border/60 p-0 transition-colors',
                'flex items-center justify-center text-[10px] font-bold font-mono',
                isNoiseFilterEnabled
                  ? 'bg-primary text-primary-foreground'
                  : 'bg-background/80 text-muted-foreground hover:bg-muted',
                (isNoiseFilterPending || !isNoiseFilterSupported || (!isMicrophoneEnabled && !isNoiseFilterEnabled)) &&
                  'cursor-not-allowed opacity-50',
              )}
            >
              IA
            </button>
          </TooltipTrigger>
          <TooltipContent side="top">
            {!isNoiseFilterSupported
              ? 'Supresión de ruido IA no soportada en este navegador'
              : isNoiseFilterEnabled
                ? 'Desactivar supresión de ruido IA'
                : 'Activar supresión de ruido IA'}
          </TooltipContent>
        </Tooltip>

        {/* Cámara */}
        <Toggle
          variant="outline"
          pressed={isCameraEnabled}
          onPressedChange={() => { void toggleCamera(); }}
          aria-label={isCameraEnabled ? 'Apagar cámara' : 'Encender cámara'}
          title="Cámara"
          className={ICON_TOGGLE_CLASS}
        >
          {isCameraEnabled
            ? <Video    className="size-4" aria-hidden />
            : <VideoOff className="size-4" aria-hidden />}
        </Toggle>

        {/* Compartir pantalla */}
        <div className="relative">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                type="button"
                onClick={handleScreenShareButton}
                aria-label={
                  isScreenShareEnabled ? 'Dejar de compartir pantalla' : 'Compartir pantalla'
                }
                className={cn(
                  ICON_TOGGLE_CLASS,
                  'inline-flex items-center justify-center',
                  isScreenShareEnabled &&
                    'border-red-700 bg-red-600 text-white hover:bg-red-700',
                )}
              >
                {isScreenShareEnabled
                  ? <MonitorOff className="size-4" aria-hidden />
                  : <MonitorUp  className="size-4" aria-hidden />}
              </button>
            </TooltipTrigger>
            <TooltipContent side="top">
              {isScreenShareEnabled
                ? 'Dejar de compartir pantalla'
                : isElectronRuntime()
                  ? TOOLTIP_SCREEN_SHARE_ELECTRON
                  : TOOLTIP_SCREEN_SHARE_WEB}
            </TooltipContent>
          </Tooltip>

          <ElectronDesktopPicker
            open={electronPickerOpen}
            onOpenChange={setElectronPickerOpen}
            onConfirm={(payload) => { void onElectronPickerConfirm(payload); }}
          />

        </div>

        {isScreenShareEnabled ? (
          <Button
            type="button"
            variant="outline"
            size="icon"
            className={ICON_TOGGLE_CLASS}
            onClick={handleChangeScreenShare}
            aria-label="Cambiar ventana o pantalla"
            title="Cambiar ventana o pantalla"
          >
            <RefreshCw className="size-4" aria-hidden />
          </Button>
        ) : null}

        {/* Colgar */}
        <Button
          type="button"
          variant="destructive"
          size="icon"
          className="size-9 shrink-0 rounded-lg"
          onClick={handleDisconnect}
          aria-label="Colgar y salir del canal de voz"
          title="Colgar"
        >
          <PhoneOff className="size-4" aria-hidden />
        </Button>
      </div>
    </TooltipProvider>
  );
}