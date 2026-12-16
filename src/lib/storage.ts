import type { AppSettings, SavedSession } from '../types';

const SETTINGS_KEY = 'jaque.settings.v1';
const SESSIONS_KEY = 'jaque.sessions.v1';

export const DEFAULT_SETTINGS: AppSettings = {
  multiPv: 3,
  threads: 8,
  hashMb: 256,
  analysisMode: 'balanced',
  boardTheme: 'tournament',
  pieceSet: 'maestro',
  showBestArrow: true,
  showSecondArrow: false,
  showCoordinates: true,
  showEvalBar: true,
  sound: false,
  autoSync: true,
  autoCleanup: true,
  captureIntervalMs: 450,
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
  if (!['fast', 'balanced', 'max'].includes(merged.analysisMode)) merged.analysisMode = base.analysisMode;
  if (!['tournament', 'midnight', 'paper', 'ocean'].includes(merged.boardTheme)) merged.boardTheme = base.boardTheme;
  if (!['maestro', 'cburnett'].includes(merged.pieceSet)) merged.pieceSet = base.pieceSet;
  merged.showBestArrow = Boolean(merged.showBestArrow);
  merged.showSecondArrow = Boolean(merged.showSecondArrow);
  merged.showCoordinates = Boolean(merged.showCoordinates);
  merged.showEvalBar = Boolean(merged.showEvalBar);
  merged.sound = Boolean(merged.sound);
  merged.autoSync = Boolean(merged.autoSync);
  merged.autoCleanup = merged.autoCleanup !== false;
  merged.captureIntervalMs = clampNumber(merged.captureIntervalMs, 250, 2000, base.captureIntervalMs);
  return merged;
}

export function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    return normalizeSettings(JSON.parse(raw) as Partial<AppSettings>);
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
