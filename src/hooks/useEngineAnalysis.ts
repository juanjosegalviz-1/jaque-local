import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AppSettings, EngineInfo, EngineLine, EngineSnapshot, EngineStatus, MoveRecord } from '../types';
import { engineClient } from '../lib/engine/client';
import type { AnalysisMessage, BestMoveMessage, ErrorMessage, ReadyMessage, StoppedMessage } from '../lib/engine/protocol';
import { buildEngineHistory } from '../lib/chess/history';
import { pvToSan } from '../lib/chess/pv';
import { inspectPosition } from '../lib/chess/position';
import { orderEngineLines } from '../lib/chess/verdugo';

export interface AnalysisBudget {
  /** Límite de profundidad (null = sin límite de profundidad). */
  depth: number | null;
  /** Presupuesto máximo de tiempo por búsqueda; el servidor lo hace cumplir siempre. */
  movetimeMs: number | null;
}

/**
 * Presupuestos por nivel. El tiempo máximo garantiza que el motor termine
 * siempre (nunca se queda "pensando" minutos) y libera CPU para la captura.
 */
export const ANALYSIS_BUDGETS: Record<AppSettings['analysisMode'], AnalysisBudget> = {
  fast: { depth: 22, movetimeMs: 400 },
  balanced: { depth: 30, movetimeMs: 1200 },
  max: { depth: 42, movetimeMs: 4500 },
  // Perfil Verdugo: búsqueda profunda de élite; la primera línea sigue saliendo en milisegundos.
  ultra: { depth: 64, movetimeMs: 9000 },
};

export const MAX_ANALYSIS_CACHE = 72;
const AUTO_TRIM_CACHE = 24;
/** Si no llega ninguna línea nueva en este tiempo, se fuerza la reconexión. */
const FIRST_RESPONSE_WATCHDOG_MS = 2200;
/** Durante una búsqueda en curso se permite una iteración profunda más lenta. */
const STALL_WATCHDOG_MS = 6500;
const WATCHDOG_BUDGET_MARGIN_MS = 3500;
const FLUSH_MS = 55;
const MAX_SAN_CACHE = 700;

/** Vigilancia de estancamiento adaptada al presupuesto (nunca corta una búsqueda de 9 s). */
export function stallWatchdogFor(budget: AnalysisBudget): number {
  return Math.max(STALL_WATCHDOG_MS, (budget.movetimeMs ?? 0) + WATCHDOG_BUDGET_MARGIN_MS);
}

export interface EngineAnalysisState {
  snapshot: EngineSnapshot | null;
  status: EngineStatus;
  isAnalyzing: boolean;
  engineError: string | null;
  reconnect: () => void;
}

/* Caché LRU en memoria (nunca se guarda en disco ni sale del navegador). */
const analysisCache = new Map<string, EngineSnapshot>();

function cacheKey(fen: string, s: Pick<AppSettings, 'analysisMode' | 'multiPv' | 'fastWin'>, historySig = ''): string {
  return `${s.analysisMode}|${s.multiPv}|${s.fastWin ? 'verdugo' : 'clasico'}|${historySig}|${fen}`;
}

function cacheGet(key: string): EngineSnapshot | null {
  const value = analysisCache.get(key);
  if (!value) return null;
  analysisCache.delete(key);
  analysisCache.set(key, value);
  return value;
}

function cacheSet(key: string, snapshot: EngineSnapshot): void {
  analysisCache.delete(key);
  analysisCache.set(key, snapshot);
  while (analysisCache.size > MAX_ANALYSIS_CACHE) {
    const oldest = analysisCache.keys().next().value;
    if (oldest === undefined) break;
    analysisCache.delete(oldest);
  }
}

/** Vacía la caché de análisis en memoria. No toca ajustes, partidas ni historial. */
export function clearAnalysisCache(): number {
  const removed = analysisCache.size;
  analysisCache.clear();
  return removed;
}

/** Recorta la caché conservando las entradas más recientes y la posición activa. */
export function trimAnalysisCache(maxEntries = AUTO_TRIM_CACHE, keepKey?: string | null): number {
  let removed = 0;
  while (analysisCache.size > Math.max(1, maxEntries)) {
    let oldest = analysisCache.keys().next().value;
    if (oldest === undefined) break;
    if (oldest === keepKey) {
      const [key, value] = analysisCache.entries().next().value ?? [];
      if (!key || !value) break;
      analysisCache.delete(key);
      analysisCache.set(key, value);
      oldest = analysisCache.keys().next().value;
      if (oldest === undefined || oldest === keepKey) break;
    }
    analysisCache.delete(oldest);
    removed += 1;
  }
  return removed;
}

export function analysisCacheSize(): number {
  return analysisCache.size;
}

/**
 * Con el overlay activo, el análisis debe seguir funcionando aunque la ventana
 * de Jaque quede tapada por el juego (ventana dedicada sin throttling).
 */
let overlayKeepAlive = false;
export function setOverlayKeepAlive(value: boolean): void {
  overlayKeepAlive = value;
}

/** Vacía la caché y avisa a la interfaz para que los ajustes muestren el cambio. */
export function purgeAnalysisCache(): number {
  const removed = clearAnalysisCache();
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('jaque:clear-cache'));
  }
  return removed;
}

/**
 * Conecta la posición activa con Stockfish (servidor local) y devuelve las
 * líneas principales en streaming. Cada petición lleva un presupuesto de tiempo
 * máximo; si el motor no responde, un watchdog reconecta y reintenta solo.
 */
export function useEngineAnalysis(
  fen: string | null,
  settings: AppSettings,
  historyRecords?: readonly MoveRecord[] | null,
): EngineAnalysisState {
  const [snapshot, setSnapshot] = useState<EngineSnapshot | null>(null);
  const [status, setStatus] = useState<EngineStatus>(() => engineClient.getStatus());
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [engineError, setEngineError] = useState<string | null>(null);

  const fenRef = useRef<string | null>(fen);
  const historyRecordsRef = useRef<readonly MoveRecord[] | null | undefined>(historyRecords);
  const readyRef = useRef(false);
  const terminalRef = useRef(true);
  const settingsRef = useRef(settings);
  const rawLinesRef = useRef<Map<number, EngineInfo>>(new Map());
  const sanCacheRef = useRef<Map<string, string[]>>(new Map());
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const watchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentKeyRef = useRef<string | null>(null);
  const metaRef = useRef({ depth: 0, seldepth: 0, nodes: 0, nps: 0, timeMs: 0, complete: false });
  const lastConfigRef = useRef<string>('');
  const mountedRef = useRef(true);

  settingsRef.current = settings;
  historyRecordsRef.current = historyRecords;

  const clearFlush = useCallback(() => {
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
  }, []);

  const clearWatchdog = useCallback(() => {
    if (watchdogRef.current) {
      clearTimeout(watchdogRef.current);
      watchdogRef.current = null;
    }
  }, []);

  /** Si el motor deja de emitir mensajes para la posición activa, reconecta solo. */
  const armWatchdog = useCallback(
    (targetFen: string, delayMs: number = STALL_WATCHDOG_MS) => {
      clearWatchdog();
      watchdogRef.current = setTimeout(() => {
        watchdogRef.current = null;
        if (!mountedRef.current) return;
        if (fenRef.current !== targetFen || terminalRef.current) return;
        // Sin noticias del motor: nuevo WebSocket → nuevo proceso Stockfish.
        readyRef.current = false;
        lastConfigRef.current = '';
        engineClient.reconnectNow();
      }, delayMs);
    },
    [clearWatchdog],
  );

  const getSan = useCallback((targetFen: string, pv: string[]): string[] => {
    const cache = sanCacheRef.current;
    const key = `${targetFen}|${pv.join(' ')}`;
    const hit = cache.get(key);
    if (hit) return hit;
    if (cache.size >= MAX_SAN_CACHE) cache.clear();
    const san = pvToSan(targetFen, pv, 12);
    cache.set(key, san);
    return san;
  }, []);

  const flush = useCallback(() => {
    flushTimerRef.current = null;
    if (!mountedRef.current) return;
    const currentFen = fenRef.current;
    if (!currentFen || terminalRef.current) return;
    const raw = [...rawLinesRef.current.values()].sort((a, b) => a.multipv - b.multipv);
    if (!raw.length) return;
    const mapped: EngineLine[] = raw.map((info) => ({
      ...info,
      pvSan: getSan(currentFen, info.pv),
    }));
    // Remate Verdugo: recomendada práctica primero (más % de victoria / mate más corto).
    const lines = orderEngineLines(mapped, settingsRef.current.fastWin);
    const meta = metaRef.current;
    const maxLineDepth = lines.reduce((acc, line) => Math.max(acc, line.depth), 0);
    const next: EngineSnapshot = {
      fen: currentFen,
      depth: Math.max(meta.depth, maxLineDepth),
      seldepth: meta.seldepth,
      nodes: meta.nodes,
      nps: meta.nps,
      timeMs: meta.timeMs,
      lines,
      complete: meta.complete,
      updatedAt: Date.now(),
    };
    setSnapshot(next);
    if (currentKeyRef.current) cacheSet(currentKeyRef.current, next);
  }, [getSan]);

  const scheduleFlush = useCallback(() => {
    if (flushTimerRef.current) return;
    flushTimerRef.current = setTimeout(flush, FLUSH_MS);
  }, [flush]);

  const startAnalysis = useCallback(() => {
    const currentFen = fenRef.current;
    const s = settingsRef.current;
    const budget = ANALYSIS_BUDGETS[s.analysisMode] ?? ANALYSIS_BUDGETS.balanced;
    clearFlush();
    clearWatchdog();
    rawLinesRef.current.clear();
    metaRef.current = { depth: 0, seldepth: 0, nodes: 0, nps: 0, timeMs: 0, complete: false };
    const history = currentFen ? buildEngineHistory(currentFen, historyRecordsRef.current) : null;
    currentKeyRef.current = currentFen ? cacheKey(currentFen, s, history?.signature ?? '') : null;

    if (!currentFen) {
      terminalRef.current = true;
      engineClient.stop();
      setSnapshot(null);
      setIsAnalyzing(false);
      return;
    }

    const info = inspectPosition(currentFen);
    terminalRef.current = !info.valid || info.isGameOver;
    if (terminalRef.current) {
      engineClient.stop();
      setSnapshot(null);
      setIsAnalyzing(false);
      return;
    }

    // Respuesta percibida inmediata: si ya analizamos esta posición, muéstrala al
    // instante mientras el motor la recalcula en segundo plano.
    const cached = currentKeyRef.current ? cacheGet(currentKeyRef.current) : null;
    setSnapshot(cached && cached.fen === currentFen ? cached : null);

    const cfgKey = `${s.threads}/${s.hashMb}/${s.multiPv}`;
    if (lastConfigRef.current !== cfgKey) {
      engineClient.configure(s.threads, s.hashMb, s.multiPv);
      lastConfigRef.current = cfgKey;
    }

    setEngineError(null);
    setIsAnalyzing(true);
    // El historial permite a Stockfish evitar tablas por repetición y respetar la regla de 50 jugadas.
    engineClient.analyze(currentFen, s.multiPv, budget.depth, budget.movetimeMs, history);
    // Primera respuesta esperada en milisegundos; si no llega, se reintenta solo.
    armWatchdog(currentFen, FIRST_RESPONSE_WATCHDOG_MS);
  }, [armWatchdog, clearFlush, clearWatchdog]);

  useEffect(() => {
    mountedRef.current = true;

    const unsubs = [
      engineClient.on('status', (next: EngineStatus) => {
        if (!mountedRef.current) return;
        setStatus(next);
        if (next.state !== 'ready') {
          readyRef.current = false;
          setIsAnalyzing(false);
          clearWatchdog();
        }
      }),
      engineClient.on('ready', (_msg: ReadyMessage) => {
        if (!mountedRef.current) return;
        // El servidor también responde «ready» como acuse de cada «configure».
        // Solo el primer ready tras conectar (o reconectar) inicia el análisis.
        if (readyRef.current) return;
        readyRef.current = true;
        lastConfigRef.current = '';
        setEngineError(null);
        startAnalysis();
      }),
      engineClient.on('info', (msg: AnalysisMessage) => {
        if (!mountedRef.current) return;
        if (!fenRef.current || msg.fen !== fenRef.current || terminalRef.current) return;
        if (!Number.isFinite(msg.depth)) return;
        const multipv = msg.multipv > 0 ? msg.multipv : 1;
        const record: EngineInfo = {
          fen: msg.fen,
          depth: msg.depth,
          seldepth: msg.seldepth ?? 0,
          multipv,
          score: msg.score,
          nodes: msg.nodes ?? 0,
          nps: msg.nps ?? 0,
          timeMs: msg.timeMs ?? 0,
          pv: msg.pv,
        };
        const wdl = msg.wdl;
        if (
          wdl &&
          Number.isFinite(wdl.win) &&
          Number.isFinite(wdl.draw) &&
          Number.isFinite(wdl.loss) &&
          wdl.win >= 0 &&
          wdl.draw >= 0 &&
          wdl.loss >= 0
        ) {
          record.wdl = { win: wdl.win, draw: wdl.draw, loss: wdl.loss };
        }
        rawLinesRef.current.set(multipv, record);
        const meta = metaRef.current;
        meta.depth = Math.max(meta.depth, msg.depth);
        meta.seldepth = Math.max(meta.seldepth, msg.seldepth ?? 0);
        meta.nodes = Math.max(meta.nodes, msg.nodes ?? 0);
        meta.nps = msg.nps || meta.nps;
        meta.timeMs = Math.max(meta.timeMs, msg.timeMs ?? 0);
        const activeBudget = ANALYSIS_BUDGETS[settingsRef.current.analysisMode] ?? ANALYSIS_BUDGETS.balanced;
        armWatchdog(msg.fen, stallWatchdogFor(activeBudget));
        scheduleFlush();
      }),
      engineClient.on('bestmove', (msg: BestMoveMessage) => {
        if (!mountedRef.current) return;
        if (!fenRef.current || msg.fen !== fenRef.current || terminalRef.current) return;
        clearWatchdog();
        metaRef.current.complete = true;
        clearFlush();
        flush();
        setIsAnalyzing(false);
      }),
      engineClient.on('stopped', (_msg: StoppedMessage) => {
        // El servidor detuvo la búsqueda anterior; no afecta a la posición activa.
      }),
      engineClient.on('error', (msg: ErrorMessage) => {
        if (!mountedRef.current) return;
        setEngineError(msg.message);
      }),
    ];

    engineClient.connect();

    const onVisibility = () => {
      if (document.hidden) {
        // Si el overlay está activo, la ventana puede quedar tapada por el juego:
        // seguimos analizando para que la flecha sobre la pantalla no se congele.
        if (overlayKeepAlive) return;
        clearWatchdog();
        if (fenRef.current) engineClient.stop();
        setIsAnalyzing(false);
      } else {
        startAnalysis();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    const onClearCache = () => {
      clearAnalysisCache();
      sanCacheRef.current.clear();
    };
    const onTrimCache = () => {
      trimAnalysisCache(AUTO_TRIM_CACHE, currentKeyRef.current);
      if (sanCacheRef.current.size > 180) sanCacheRef.current.clear();
    };
    window.addEventListener('jaque:clear-cache', onClearCache);
    window.addEventListener('jaque:trim-cache', onTrimCache);

    return () => {
      mountedRef.current = false;
      clearFlush();
      clearWatchdog();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('jaque:clear-cache', onClearCache);
      window.removeEventListener('jaque:trim-cache', onTrimCache);
      for (const unsub of unsubs) unsub();
    };
  }, [armWatchdog, clearFlush, clearWatchdog, flush, scheduleFlush, startAnalysis]);

  useEffect(() => {
    fenRef.current = fen;
    startAnalysis();
  }, [
    fen,
    settings.multiPv,
    settings.analysisMode,
    settings.threads,
    settings.hashMb,
    settings.fastWin,
    startAnalysis,
  ]);

  const reconnect = useCallback(() => {
    readyRef.current = false;
    engineClient.reconnectNow();
  }, []);

  return useMemo(
    () => ({ snapshot, status, isAnalyzing, engineError, reconnect }),
    [snapshot, status, isAnalyzing, engineError, reconnect],
  );
}
