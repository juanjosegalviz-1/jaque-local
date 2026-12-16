import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { TrackerState } from '../lib/chess/tracker';
import { parseUci } from '../lib/chess/pv';
import { isConfidentRead } from '../lib/vision/quality';
import {
  fetchOverlayStatus,
  sendOverlayState,
  startOverlayProcess,
  stopOverlayProcess,
  type OverlayBoard,
  type OverlayStatePayload,
} from '../lib/overlay';
import { useAppStore } from '../state/useAppStore';
import type { AnalysisModel } from './useAnalysisModel';
import { setOverlayKeepAlive, type EngineAnalysisState } from './useEngineAnalysis';
import type { LiveCaptureController } from './useLiveCapture';

export interface OverlayController {
  active: boolean;
  starting: boolean;
  error: string | null;
  /** Se puede activar ahora mismo (captura de pantalla activa y superficie válida). */
  canUse: boolean;
  /** Motivo por el que no se puede usar todavía, o null. */
  surfaceWarning: string | null;
  toggle: () => Promise<void>;
  stop: () => Promise<void>;
}

interface UseOverlayArgs {
  capture: LiveCaptureController;
  live: TrackerState;
  engine: EngineAnalysisState;
  model: AnalysisModel;
}

const HEARTBEAT_MS = 650;
const STATUS_POLL_MS = 1300;

function clamp01(n: number): number {
  return Math.max(0, Math.min(1, n));
}

/**
 * Puente entre el análisis en vivo y la ventana nativa de overlay
 * (overlay/overlay.py). Mantiene sincronizado el estado (esquinas del tablero,
 * jugada recomendada, evaluación) y se apaga solo si la captura termina.
 */
export function useOverlay({ capture, live, engine, model }: UseOverlayArgs): OverlayController {
  const showToast = useAppStore((s) => s.showToast);
  const [active, setActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeRef = useRef(false);
  const boardRef = useRef<OverlayBoard | null>(null);
  const lastSigRef = useRef('');
  const buildPayloadRef = useRef<() => OverlayStatePayload>(() => ({
    active: false,
    board: null,
    orientation: 'white',
    move: null,
    status: 'searching',
    title: '',
    updatedAt: Date.now(),
  }));

  const captureReady = capture.mode === 'screen' && Boolean(capture.stream);
  const surfaceBlocked = capture.displaySurface === 'window' || capture.displaySurface === 'browser';
  const canUse = captureReady && !surfaceBlocked;
  const surfaceWarning = !captureReady
    ? null
    : surfaceBlocked
      ? 'Para el overlay, vuelve a pulsar «Compartir pantalla» y elige «Pantalla completa» (todo el escritorio), no una pestaña ni una ventana.'
      : null;

  // Guardar las esquinas del tablero normalizadas (solo lecturas fiables).
  useEffect(() => {
    const read = capture.lastRead;
    const c = read?.corners;
    if (!read || !c || !read.frameWidth || !read.frameHeight) return;
    if (!isConfidentRead(read)) return;
    const w = read.frameWidth;
    const h = read.frameHeight;
    const board: OverlayBoard = {
      x0: clamp01(c.x0 / w),
      y0: clamp01(c.y0 / h),
      x1: clamp01(c.x1 / w),
      y1: clamp01(c.y1 / h),
    };
    if (board.x1 - board.x0 > 0.04 && board.y1 - board.y0 > 0.04) {
      boardRef.current = board;
    }
  }, [capture.lastRead]);

  const buildPayload = (): OverlayStatePayload => {
    const board = boardRef.current;
    const orientation = live.orientation;
    let move: OverlayStatePayload['move'] = null;
    let status: OverlayStatePayload['status'] = 'searching';
    let title = 'Buscando tablero…';

    // El tracker ya corrige orientación y piezas mal leídas (p. ej. la dama
    // coronada): solo mostramos «Leyendo jugada…» mientras confirma una posición
    // nueva. Una lectura dudosa aislada no borra la flecha actual.
    const trackerReading = live.status === 'searching';

    if (!live.synced) {
      status = 'searching';
      title = 'Buscando tablero…';
    } else if (trackerReading) {
      status = 'reading';
      title = 'Leyendo jugada…';
    } else if (engine.status.state === 'offline' || engine.status.state === 'error') {
      status = 'engine_offline';
      title = 'Motor sin conexión';
    } else if (model.info.valid && model.info.isGameOver) {
      status = 'no_move';
      title = model.info.resultLabel || 'Partida terminada';
    } else if (model.bestLine) {
      const line = model.bestLine;
      const uci = line.pv[0];
      const san = line.pvSan[0] ?? uci;
      try {
        const parsed = parseUci(uci);
        const tone: 'user' | 'rival' = model.turn === live.playerSide ? 'user' : 'rival';
        const evalTone =
          model.scorePlayerPawns === null
            ? 'neutral'
            : model.scorePlayerPawns > 0.3
              ? 'good'
              : model.scorePlayerPawns < -0.3
                ? 'bad'
                : 'neutral';
        const winSuffix =
          line.score.type === 'cp' && model.winChancePlayer !== null
            ? ` · ${Math.round(model.winChancePlayer * 100)}%`
            : '';
        move = {
          from: parsed.from,
          to: parsed.to,
          tone,
          title: `${tone === 'user' ? 'TU JUGADA' : 'RIVAL'} · ${san}`,
          evalText: `${model.evalTextPlayer ?? ''}${winSuffix}`,
          evalTone,
        };
        status = 'ready';
        title = '';
      } catch {
        status = 'searching';
        title = 'Analizando…';
      }
    } else {
      status = 'searching';
      title = 'Analizando…';
    }

    return {
      active: activeRef.current,
      board,
      orientation,
      move,
      status,
      title,
      updatedAt: Date.now(),
    };
  };
  buildPayloadRef.current = buildPayload;

  const basePayload = buildPayload();
  const signature = JSON.stringify({ ...basePayload, active: true, updatedAt: 0 });

  const deactivate = useCallback((callStopApi: boolean) => {
    const wasActive = activeRef.current;
    activeRef.current = false;
    setActive(false);
    setStarting(false);
    setOverlayKeepAlive(false);
    lastSigRef.current = '';
    if (callStopApi && wasActive) void stopOverlayProcess();
  }, []);

  const stop = useCallback(async () => {
    deactivate(true);
    boardRef.current = null;
  }, [deactivate]);

  const toggle = useCallback(async () => {
    if (starting) return;
    if (activeRef.current) {
      await stop();
      return;
    }
    if (!captureReady) {
      const msg = 'Activa primero «Compartir pantalla» para usar el overlay.';
      setError(msg);
      showToast(msg, 'danger');
      return;
    }
    if (surfaceBlocked) {
      const msg =
        'Para el overlay vuelve a compartir y elige «Pantalla completa» (todo el escritorio), no una pestaña ni una ventana.';
      setError(msg);
      showToast(msg, 'danger');
      return;
    }
    setStarting(true);
    setError(null);
    const result = await startOverlayProcess();
    if (!result.ok) {
      setStarting(false);
      setError(result.error ?? 'No se pudo iniciar el overlay.');
      showToast(result.error ?? 'No se pudo iniciar el overlay.', 'danger');
      return;
    }
    // Semilla inicial de las esquinas del tablero si ya hay una lectura fiable.
    const read = capture.lastRead;
    if (read?.corners && read.frameWidth && read.frameHeight && isConfidentRead(read)) {
      const w = read.frameWidth;
      const h = read.frameHeight;
      boardRef.current = {
        x0: clamp01(read.corners.x0 / w),
        y0: clamp01(read.corners.y0 / h),
        x1: clamp01(read.corners.x1 / w),
        y1: clamp01(read.corners.y1 / h),
      };
    }
    activeRef.current = true;
    lastSigRef.current = '';
    setOverlayKeepAlive(true);
    setActive(true);
    setStarting(false);
    showToast('Overlay activado. Deja esta ventana detrás del juego: la flecha y las casillas se dibujan sobre tu pantalla.', 'accent');
  }, [capture.lastRead, captureReady, showToast, starting, stop, surfaceBlocked]);

  // Enviar cambios relevantes al overlay (solo cuando cambia el contenido).
  useEffect(() => {
    if (!active) return;
    if (lastSigRef.current === signature) return;
    lastSigRef.current = signature;
    void sendOverlayState({ ...basePayload, active: true, updatedAt: Date.now() });
  }, [active, basePayload, signature]);

  // Latido periódico para que el overlay sepa que seguimos vivos y actualice el estado.
  useEffect(() => {
    if (!active) return;
    const send = () => {
      if (!activeRef.current) return;
      void sendOverlayState(buildPayloadRef.current());
    };
    send();
    const timer = setInterval(send, HEARTBEAT_MS);
    return () => clearInterval(timer);
  }, [active]);

  // Vigilar que el proceso de overlay siga vivo.
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const poll = async () => {
      const status = await fetchOverlayStatus();
      if (cancelled || !activeRef.current) return;
      if (status && !status.running) {
        const msg = status.error ?? 'El overlay se cerró inesperadamente.';
        deactivate(false);
        setError(msg);
        showToast(msg, 'danger');
      }
    };
    const timer = setInterval(() => void poll(), STATUS_POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [active, deactivate, showToast]);

  // Si la captura de pantalla se detiene o deja de ser válida, apagar el overlay.
  useEffect(() => {
    if (active && !canUse) {
      deactivate(true);
    }
  }, [active, canUse, deactivate]);

  // Limpieza al desmontar la pantalla En vivo.
  useEffect(() => {
    return () => {
      if (activeRef.current) void stopOverlayProcess();
      setOverlayKeepAlive(false);
    };
  }, []);

  return useMemo(
    () => ({ active, starting, error, canUse, surfaceWarning, toggle, stop }),
    [active, starting, error, canUse, surfaceWarning, toggle, stop],
  );
}
