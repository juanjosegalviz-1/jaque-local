import { useCallback, useEffect, useRef, useState } from 'react';
import {
  attachStreamToVideo,
  isCameraSupported,
  isScreenCaptureSupported,
  isSecureCaptureContext,
  requestCameraStream,
  requestScreenStream,
  stopMediaStream,
} from '../lib/vision/capture';
import {
  recognizeVideoFrame,
  recognizeVideoRegion,
  releaseVideoFrameCanvas,
  warmUpRecognizer,
  type NormalizedRegion,
} from '../lib/vision/recognizer';
import type { CaptureRead } from '../lib/vision/types';
import { isConfidentRead } from '../lib/vision/quality';
import { useAppStore } from '../state/useAppStore';
import { playSound } from '../lib/sound';

export type CaptureMode = 'idle' | 'screen' | 'camera';
export type CapturePhase = 'idle' | 'starting' | 'scanning' | 'error';
export type CameraFacing = 'environment' | 'user';
export type DisplaySurface = 'monitor' | 'window' | 'browser' | null;

export interface CaptureStats {
  fps: number;
  elapsedMs: number;
  scans: number;
}

export interface LiveCaptureController {
  mode: CaptureMode;
  phase: CapturePhase;
  stream: MediaStream | null;
  error: string | null;
  lastRead: CaptureRead | null;
  stats: CaptureStats;
  facing: CameraFacing;
  /** Qué se está compartiendo (pantalla completa, ventana o pestaña), si el navegador lo indica. */
  displaySurface: DisplaySurface;
  /** Zona fija de lectura (0..1) o null para detección automática. */
  region: NormalizedRegion | null;
  setRegion: (region: NormalizedRegion | null) => void;
  supported: { screen: boolean; camera: boolean; secure: boolean; screenReason?: string; cameraReason?: string };
  startScreen: () => Promise<void>;
  startCamera: (facing?: CameraFacing) => Promise<void>;
  switchCamera: () => Promise<void>;
  stop: () => void;
  forceSync: () => void;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return 'No se pudo iniciar la captura.';
}

/** Aplica el criterio de confianza para lecturas en vivo (ver vision/quality.ts). */
function withConfidencePolicy(read: CaptureRead): CaptureRead {
  return { ...read, reliable: isConfidentRead(read) };
}

export function useLiveCapture(): LiveCaptureController {
  const [mode, setMode] = useState<CaptureMode>('idle');
  const [phase, setPhase] = useState<CapturePhase>('idle');
  const [stream, setStream] = useState<MediaStream | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastRead, setLastRead] = useState<CaptureRead | null>(null);
  const [stats, setStats] = useState<CaptureStats>({ fps: 0, elapsedMs: 0, scans: 0 });
  const [facing, setFacing] = useState<CameraFacing>('environment');
  const [displaySurface, setDisplaySurface] = useState<DisplaySurface>(null);
  const [region, setRegionState] = useState<NormalizedRegion | null>(null);
  const regionRef = useRef<NormalizedRegion | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const runningRef = useRef(false);
  const runIdRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastReadRef = useRef<CaptureRead | null>(null);
  const facingRef = useRef<CameraFacing>('environment');
  const statsRef = useRef({ windowStart: 0, scansInWindow: 0, totalScans: 0 });
  const consecutiveErrorsRef = useRef(0);
  const startingRef = useRef(false);

  const supported = (() => {
    const screen = isScreenCaptureSupported();
    const camera = isCameraSupported();
    const secure = isSecureCaptureContext();
    const insecureLan = !secure && typeof window !== 'undefined' && window.location.protocol === 'http:';
    // En una IP local por HTTP el navegador oculta mediaDevices: la causa real es
    // la falta de contexto seguro, así que lo explicamos antes que "no soportado".
    return {
      screen: screen && !insecureLan,
      camera: camera && !insecureLan,
      secure,
      screenReason: insecureLan
        ? 'Compartir pantalla necesita localhost o HTTPS. Abre la dirección https:// de Jaque en este dispositivo y acepta el certificado local.'
        : !screen
          ? 'Este navegador no permite compartir pantalla. En el móvil puedes usar la cámara o subir una captura.'
          : undefined,
      cameraReason: insecureLan
        ? 'La cámara necesita HTTPS o localhost. Abre la dirección https:// de Jaque en este dispositivo y acepta el certificado local.'
        : !camera
          ? 'Este navegador no permite usar la cámara.'
          : undefined,
    };
  })();

  const clearTimer = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  const cleanupInternal = useCallback(
    (keepError: boolean) => {
      runIdRef.current += 1;
      runningRef.current = false;
      startingRef.current = false;
      clearTimer();
      const current = streamRef.current;
      streamRef.current = null;
      stopMediaStream(current);
      const video = videoRef.current;
      if (video) {
        try {
          video.pause();
        } catch {
          /* noop */
        }
        video.srcObject = null;
        video.load?.();
        video.remove();
      }
      videoRef.current = null;
      lastReadRef.current = null;
      regionRef.current = null;
      statsRef.current = { windowStart: 0, scansInWindow: 0, totalScans: 0 };
      releaseVideoFrameCanvas();
      setRegionState(null);
      setDisplaySurface(null);
      setStream(null);
      setMode('idle');
      setPhase('idle');
      setLastRead(null);
      setStats({ fps: 0, elapsedMs: 0, scans: 0 });
      if (!keepError) setError(null);
    },
    [clearTimer],
  );

  const stop = useCallback(() => {
    cleanupInternal(false);
  }, [cleanupInternal]);

  const loop = useCallback(
    async (video: HTMLVideoElement, runId: number) => {
      if (!runningRef.current || runId !== runIdRef.current) return;
      const started = performance.now();
      let read: CaptureRead | null = null;
      let fatalMessage: string | null = null;
      try {
        read = regionRef.current
          ? await recognizeVideoRegion(video, regionRef.current)
          : await recognizeVideoFrame(video);
        consecutiveErrorsRef.current = 0;
      } catch (err) {
        consecutiveErrorsRef.current += 1;
        if (consecutiveErrorsRef.current >= 3) {
          fatalMessage = errorMessage(err);
        }
      }
      if (!runningRef.current || runId !== runIdRef.current) return;

      const now = performance.now();
      const elapsed = now - started;

      if (fatalMessage) {
        setError(fatalMessage);
        cleanupInternal(true);
        setPhase('error');
        return;
      }

      if (read) {
        lastReadRef.current = read;
        setLastRead(read);
        const store = useAppStore.getState();
        if (store.settings.autoSync) {
          const beforeTurn = store.live.turn;
          const update = store.liveIngest(withConfidencePolicy(read));
          if (update.committed) {
            const s = useAppStore.getState().settings;
            if (s.sound) {
              const isUserTurn = update.state.turn === update.state.playerSide;
              playSound(beforeTurn === update.state.turn ? 'sync' : isUserTurn ? 'ready' : 'move');
            }
          }
        }
      } else {
        if (lastReadRef.current !== null) {
          lastReadRef.current = null;
          setLastRead(null);
        }
      }

      // Estadísticas ventana de 1 s
      const sref = statsRef.current;
      sref.totalScans += 1;
      if (!sref.windowStart) sref.windowStart = now;
      sref.scansInWindow += 1;
      const windowElapsed = now - sref.windowStart;
      let fps = 0;
      if (windowElapsed >= 900) {
        fps = (sref.scansInWindow * 1000) / windowElapsed;
        sref.windowStart = now;
        sref.scansInWindow = 0;
      }
      setStats((prev) => ({
        fps: fps || prev.fps,
        elapsedMs: Math.round(elapsed),
        scans: sref.totalScans,
      }));

      // En cuanto hay una posición nueva pendiente de confirmar, se acelera el
      // sondeo (hasta ~160 ms) para aplicar la jugada antes; en reposo se usa el
      // intervalo configurado para no gastar CPU.
      const storeNow = useAppStore.getState();
      const collectingMove = storeNow.live.synced && storeNow.live.status === 'searching';
      const interval = storeNow.settings.captureIntervalMs;
      const effective = collectingMove ? Math.min(160, interval) : interval;
      const wait = Math.max(70, effective - elapsed);
      clearTimer();
      timerRef.current = setTimeout(() => void loop(video, runId), wait);
    },
    [cleanupInternal, clearTimer],
  );

  const start = useCallback(
    async (targetMode: 'screen' | 'camera', requestedFacing: CameraFacing = 'environment') => {
      if (startingRef.current) return;
      startingRef.current = true;
      cleanupInternal(true);
      const runId = runIdRef.current + 1;
      runIdRef.current = runId;
      setError(null);
      setPhase('starting');
      consecutiveErrorsRef.current = 0;

      let media: MediaStream | null = null;
      try {
        if (targetMode === 'screen') {
          if (!isScreenCaptureSupported()) throw new Error(supported.screenReason ?? 'Captura de pantalla no disponible.');
          media = await requestScreenStream();
        } else {
          if (!isCameraSupported()) throw new Error(supported.cameraReason ?? 'Cámara no disponible.');
          media = await requestCameraStream(requestedFacing);
        }
      } catch (err) {
        if (runIdRef.current === runId) {
          startingRef.current = false;
          setError(errorMessage(err));
          setPhase('error');
        }
        return;
      }

      if (runIdRef.current !== runId) {
        stopMediaStream(media);
        return;
      }

      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.autoplay = true;
      video.setAttribute('aria-hidden', 'true');
      video.style.position = 'fixed';
      video.style.width = '1px';
      video.style.height = '1px';
      video.style.opacity = '0';
      video.style.pointerEvents = 'none';
      video.style.left = '-9999px';
      document.body.appendChild(video);

      try {
        await attachStreamToVideo(video, media);
      } catch (err) {
        stopMediaStream(media);
        video.remove();
        if (runIdRef.current === runId) {
          startingRef.current = false;
          setError('No se pudo iniciar la vista previa de la captura.');
          setPhase('error');
        }
        return;
      }

      if (runIdRef.current !== runId) {
        stopMediaStream(media);
        video.remove();
        return;
      }

      streamRef.current = media;
      videoRef.current = video;
      facingRef.current = requestedFacing;
      runningRef.current = true;
      startingRef.current = false;
      statsRef.current = { windowStart: 0, scansInWindow: 0, totalScans: 0 };
      setFacing(requestedFacing);
      // El navegador indica si se comparte toda la pantalla, una ventana o una pestaña.
      try {
        const settings = media.getVideoTracks()[0]?.getSettings?.() as
          | (MediaTrackSettings & { displaySurface?: string })
          | undefined;
        const surface = settings?.displaySurface;
        setDisplaySurface(surface === 'monitor' || surface === 'window' || surface === 'browser' ? surface : null);
      } catch {
        setDisplaySurface(null);
      }
      setStream(media);
      setMode(targetMode);
      setPhase('scanning');
      void warmUpRecognizer();

      if (targetMode === 'screen') {
        const track = media.getVideoTracks()[0];
        track?.addEventListener('ended', () => {
          if (runIdRef.current === runId) stop();
        });
      }

      void loop(video, runId);
    },
    [cleanupInternal, loop, stop, supported.cameraReason, supported.screenReason],
  );

  const startScreen = useCallback(async () => {
    await start('screen');
  }, [start]);

  const startCamera = useCallback(
    async (requestedFacing: CameraFacing = 'environment') => {
      await start('camera', requestedFacing);
    },
    [start],
  );

  const switchCamera = useCallback(async () => {
    const nextFacing: CameraFacing = facingRef.current === 'environment' ? 'user' : 'environment';
    await start('camera', nextFacing);
  }, [start]);

  const setRegion = useCallback((next: NormalizedRegion | null) => {
    regionRef.current = next;
    setRegionState(next);
    // Reiniciar la última lectura para que la vista previa refleje la nueva zona.
    lastReadRef.current = null;
    setLastRead(null);
  }, []);

  const forceSync = useCallback(() => {
    const read = lastReadRef.current;
    if (!read) {
      useAppStore.getState().showToast('Aún no hay una lectura del tablero para sincronizar.', 'default');
      return;
    }
    const update = useAppStore.getState().liveForceSync(withConfidencePolicy(read));
    if (update.committed) {
      useAppStore.getState().showToast('Posición sincronizada.', 'accent');
      playSound('sync');
    } else {
      useAppStore.getState().showToast('La última lectura no parece un tablero válido.', 'danger');
    }
  }, []);

  useEffect(() => {
    void warmUpRecognizer();
    return () => {
      cleanupInternal(true);
    };
  }, [cleanupInternal]);

  return {
    mode,
    phase,
    stream,
    error,
    lastRead,
    stats,
    facing,
    displaySurface,
    region,
    setRegion,
    supported,
    startScreen,
    startCamera,
    switchCamera,
    stop,
    forceSync,
  };
}
