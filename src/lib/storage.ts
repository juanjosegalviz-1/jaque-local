import type { AppSettings, SavedSession } from '../types';

const SETTINGS_KEY = 'jaque.settings.v1';
const SESSIONS_KEY = 'jaque.sessions.v1';

/** Versión del perfil de rendimiento: al subirla, los ajustes antiguos se migran una vez. */
export const SETTINGS_VERSION = 2;

/** Hilos lógicos disponibles en este navegador (8 si no se puede saber). */
export function hardwareConcurrency(): number {
  const raw = typeof navigator !== 'undefined' ? Number(navigator.hardwareConcurrency) : Number.NaN;
  if (!Number.isFinite(raw) || raw < 1) return 8;
  return Math.min(64, Math.max(1, Math.floor(raw)));
}

/**
 * Hilos recomendados para Stockfish: casi todos los lógicos, reservando uno o
 * dos para la captura de pantalla, el reconocimiento y la interfaz.
 */
export function recommendedThreads(logical = hardwareConcurrency()): number {
  const hw = Math.max(1, Math.floor(Number.isFinite(logical) ? logical : 8));
  if (hw <= 2) return hw;
  return Math.max(1, Math.min(32, hw >= 12 ? hw - 2 : hw - 1));
}

/** Memoria hash recomendada según el equipo (1 GB en equipos normales). */
export function recommendedHashMb(logical = hardwareConcurrency()): number {
  const hw = Math.max(1, Math.floor(Number.isFinite(logical) ? logical : 8));
  return hw >= 8 ? 1024 : 512;
}

export const DEFAULT_SETTINGS: AppSettings = {
  multiPv: 3,
  threads: recommendedThreads(),
  hashMb: recommendedHashMb(),
  analysisMode: 'ultra',
  boardTheme: 'tournament',
  pieceSet: 'maestro',
  showBestArrow: true,
  showSecondArrow: false,
  showCoordinates: true,
  showEvalBar: true,
  sound: false,
  autoSync: true,
  autoCleanup: true,
  captureIntervalMs: 300,
  fastWin: true,
  settingsVersion: SETTINGS_VERSION,
};

function clampNumber(value: unknown, min: number, max: number, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

export function normalizeSettings(input: Partial<AppSettings> | null | undefined): AppSettings {
  const base = { ...DEFAULT_SETTINGS };
  if (!input || typeof input !== 'object') return base;
  const merged = { ...base, ...input };
  merged.multiPv = clampNumber(merged.multiPv, 1, 5, base.multiPv);
  merged.threads = clampNumber(merged.threads, 1, 32, base.threads);
  merged.hashMb = clampNumber(merged.hashMb, 32, 2048, base.hashMb);
  merged.captureIntervalMs = clampNumber(merged.captureIntervalMs, 300, 2000, base.captureIntervalMs);
  if (!['fast', 'balanced', 'max', 'ultra'].includes(merged.analysisMode)) merged.analysisMode = base.analysisMode;
  if (!['tournament', 'midnight', 'paper', 'ocean'].includes(merged.boardTheme)) merged.boardTheme = base.boardTheme;
  if (!['maestro', 'cburnett'].includes(merged.pieceSet)) merged.pieceSet = base.pieceSet;
  merged.showBestArrow = Boolean(merged.showBestArrow);
  merged.showSecondArrow = Boolean(merged.showSecondArrow);
  merged.showCoordinates = Boolean(merged.showCoordinates);
  merged.showEvalBar = Boolean(merged.showEvalBar);
  merged.sound = Boolean(merged.sound);
  merged.autoSync = Boolean(merged.autoSync);
  merged.autoCleanup = merged.autoCleanup !== false;
  merged.fastWin = merged.fastWin !== false;
  merged.settingsVersion = SETTINGS_VERSION;
  return merged;
}

/**
 * Migración única desde perfiles antiguos (v1): conserva tema, piezas, avisos
 * y preferencias, pero sube el motor al perfil Verdugo recomendado para este
 * equipo. Así quien ya tenía la app instalada nota la mejora al abrirla.
 */
function migrateSettings(input: Partial<AppSettings>): AppSettings {
  const base = { ...DEFAULT_SETTINGS };
  return normalizeSettings({
    ...input,
    analysisMode: 'ultra',
    fastWin: true,
    multiPv: 3,
    threads: base.threads,
    hashMb: base.hashMb,
    captureIntervalMs: 300,
    settingsVersion: SETTINGS_VERSION,
  });
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AppSettings>;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_SETTINGS };
    const version = typeof parsed.settingsVersion === 'number' ? parsed.settingsVersion : 1;
    const next = version < SETTINGS_VERSION ? migrateSettings(parsed) : normalizeSettings(parsed);
    if (version < SETTINGS_VERSION) saveSettings(next);
    return next;
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(settings: AppSettings): void {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* almacenamiento lleno o bloqueado: los ajustes siguen en memoria */
  }
}

export function loadSessions(): SavedSession[] {
  try {
    const raw = localStorage.getItem(SESSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is SavedSession => {
        if (!item || typeof item !== 'object') return false;
        const s = item as Partial<SavedSession>;
        return typeof s.id === 'string' && typeof s.finalFen === 'string' && Array.isArray(s.moves);
      })
      .map((s) => ({
        ...s,
        moves: s.moves.filter((m) => m && typeof m.san === 'string'),
        createdAt: Number.isFinite(s.createdAt) ? s.createdAt : Date.now(),
        updatedAt: Number.isFinite(s.updatedAt) ? s.updatedAt : Date.now(),
      }))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export function saveSessions(sessions: SavedSession[]): void {
  const write = (list: SavedSession[]) => localStorage.setItem(SESSIONS_KEY, JSON.stringify(list.slice(0, 60)));
  try {
    write(sessions);
  } catch {
    // Cuota llena: conservar siempre las sesiones más recientes (incluida la partida
    // activa) y descartar solo las más antiguas hasta que quepa.
    try {
      write(sessions.slice(0, 20));
    } catch {
      try {
        write(sessions.slice(0, 5));
      } catch {
        /* almacenamiento bloqueado o sin espacio: seguimos en memoria */
      }
    }
  }
}
