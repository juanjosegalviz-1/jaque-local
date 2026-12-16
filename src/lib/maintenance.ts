import { analysisCacheSize, purgeAnalysisCache } from '../hooks/useEngineAnalysis';
import { loadSessions } from './storage';

/** Claves temporales que se pueden borrar sin perder partidas ni ajustes. */
const TEMP_PREFIXES = ['jaque.tmp.', 'jaque.cache.', 'jaque.analysis.', 'jaque.scan.'];
/** Claves que NUNCA se tocan en una limpieza. */
export const PROTECTED_LOCAL_KEYS = ['jaque.settings.v1', 'jaque.sessions.v1'];

export interface StorageStats {
  sessions: number;
  usedBytes: number;
  tempKeys: number;
  cacheEntries: number;
}

export interface CleanupResult {
  removedKeys: number;
  cacheEntries: number;
}

function safeStorage(kind: 'local' | 'session'): Storage | null {
  try {
    if (typeof window === 'undefined') return null;
    const storage = kind === 'local' ? window.localStorage : window.sessionStorage;
    const probe = '__jaque_probe__';
    storage.setItem(probe, '1');
    storage.removeItem(probe);
    return storage;
  } catch {
    return null;
  }
}

function isTemporaryKey(key: string, kind: 'local' | 'session'): boolean {
  if (kind === 'local' && PROTECTED_LOCAL_KEYS.includes(key)) return false;
  if (TEMP_PREFIXES.some((prefix) => key.startsWith(prefix))) return true;
  // En sessionStorage no guardamos nada permanente: cualquier clave propia es temporal.
  return kind === 'session' && key.startsWith('jaque.');
}

function byteLength(text: string): number {
  try {
    return new TextEncoder().encode(text).length;
  } catch {
    return text.length * 2;
  }
}

/**
 * Limpia solo datos temporales: caché de análisis en memoria y claves
 * `jaque.tmp.*` / `jaque.cache.*`. Nunca borra el historial de partidas ni los ajustes.
 */
export function runTemporaryCleanup(options?: { includeCache?: boolean }): CleanupResult {
  let removedKeys = 0;
  for (const kind of ['local', 'session'] as const) {
    const storage = safeStorage(kind);
    if (!storage) continue;
    const keys: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key) keys.push(key);
    }
    for (const key of keys) {
      if (isTemporaryKey(key, kind)) {
        storage.removeItem(key);
        removedKeys += 1;
      }
    }
  }
  let cacheEntries = 0;
  if (options?.includeCache !== false) {
    cacheEntries = purgeAnalysisCache();
  }
  return { removedKeys, cacheEntries };
}

/**
 * Mantenimiento automático ligero: borra claves temporales y recorta la caché
 * de análisis en memoria sin interrumpir el análisis de la posición activa.
 */
export function runAutomaticMaintenance(): void {
  runTemporaryCleanup({ includeCache: false });
  try {
    window.dispatchEvent(new CustomEvent('jaque:trim-cache'));
  } catch {
    /* noop */
  }
}

export function getStorageStats(): StorageStats {
  let usedBytes = 0;
  let tempKeys = 0;
  const local = safeStorage('local');
  if (local) {
    for (let i = 0; i < local.length; i++) {
      const key = local.key(i);
      if (!key) continue;
      const value = local.getItem(key) ?? '';
      usedBytes += byteLength(key) + byteLength(value);
      if (isTemporaryKey(key, 'local')) tempKeys += 1;
    }
  }
  const session = safeStorage('session');
  if (session) {
    for (let i = 0; i < session.length; i++) {
      const key = session.key(i);
      if (!key) continue;
      usedBytes += byteLength(key) + byteLength(session.getItem(key) ?? '');
      if (isTemporaryKey(key, 'session')) tempKeys += 1;
    }
  }
  return {
    sessions: loadSessions().length,
    usedBytes,
    tempKeys,
    cacheEntries: analysisCacheSize(),
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}
