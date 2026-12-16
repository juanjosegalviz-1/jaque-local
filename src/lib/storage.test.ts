import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SETTINGS,
  SETTINGS_VERSION,
  loadSettings,
  normalizeSettings,
  recommendedHashMb,
  recommendedThreads,
} from './storage';

afterEach(() => {
  vi.unstubAllGlobals();
});

function fakeLocalStorage(initial: Record<string, string> = {}) {
  const store = new Map<string, string>(Object.entries(initial));
  const localStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => {
      store.set(key, String(value));
    },
    removeItem: (key: string) => {
      store.delete(key);
    },
  };
  vi.stubGlobal('localStorage', localStorage);
  return store;
}

describe('normalizeSettings', () => {
  it('usa el perfil Verdugo por defecto: ultra, WDL, 3 líneas y captura a 0,30 s', () => {
    expect(DEFAULT_SETTINGS.autoCleanup).toBe(true);
    expect(DEFAULT_SETTINGS.autoSync).toBe(true);
    expect(DEFAULT_SETTINGS.analysisMode).toBe('ultra');
    expect(DEFAULT_SETTINGS.fastWin).toBe(true);
    expect(DEFAULT_SETTINGS.multiPv).toBe(3);
    expect(DEFAULT_SETTINGS.captureIntervalMs).toBe(300);
    expect(DEFAULT_SETTINGS.settingsVersion).toBe(SETTINGS_VERSION);
    expect(DEFAULT_SETTINGS.threads).toBe(recommendedThreads());
    expect(DEFAULT_SETTINGS.hashMb).toBe(recommendedHashMb());
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });

  it('respeta la limpieza automática desactivada y valores válidos', () => {
    const s = normalizeSettings({
      autoCleanup: false,
      multiPv: 4,
      threads: 6,
      hashMb: 512,
      captureIntervalMs: 350,
      fastWin: false,
    });
    expect(s.autoCleanup).toBe(false);
    expect(s.multiPv).toBe(4);
    expect(s.threads).toBe(6);
    expect(s.hashMb).toBe(512);
    expect(s.captureIntervalMs).toBe(350);
    expect(s.fastWin).toBe(false);
  });

  it('corrige valores fuera de rango o inválidos', () => {
    const s = normalizeSettings({
      multiPv: 99,
      threads: 0,
      hashMb: 8,
      captureIntervalMs: 50,
      analysisMode: 'turbo' as never,
      boardTheme: 'neon' as never,
      pieceSet: 'custom' as never,
    });
    expect(s.multiPv).toBe(5);
    expect(s.threads).toBe(1);
    expect(s.hashMb).toBe(32);
    expect(s.captureIntervalMs).toBe(300);
    expect(s.analysisMode).toBe('ultra');
    expect(s.boardTheme).toBe('tournament');
    expect(s.pieceSet).toBe('maestro');
  });
});

describe('recomendaciones de hardware', () => {
  it('reserva hilos para la captura y escala con los lógicos', () => {
    expect(recommendedThreads(16)).toBe(14);
    expect(recommendedThreads(32)).toBe(30);
    expect(recommendedThreads(8)).toBe(7);
    expect(recommendedThreads(4)).toBe(3);
    expect(recommendedThreads(2)).toBe(2);
    expect(recommendedThreads(1)).toBe(1);
    expect(recommendedThreads(64)).toBe(32);
  });

  it('recomienda 1 GB de hash en equipos de 8+ hilos y 512 MB en pequeños', () => {
    expect(recommendedHashMb(16)).toBe(1024);
    expect(recommendedHashMb(8)).toBe(1024);
    expect(recommendedHashMb(4)).toBe(512);
    expect(recommendedHashMb(1)).toBe(512);
  });
});

describe('loadSettings · migración a Verdugo', () => {
  it('migra una instalación antigua (sin versión) una sola vez y conserva las preferencias', () => {
    const store = fakeLocalStorage({
      'jaque.settings.v1': JSON.stringify({
        multiPv: 2,
        threads: 8,
        hashMb: 256,
        analysisMode: 'balanced',
        boardTheme: 'ocean',
        pieceSet: 'cburnett',
        showBestArrow: false,
        showSecondArrow: true,
        showCoordinates: false,
        showEvalBar: false,
        sound: true,
        autoSync: false,
        autoCleanup: false,
        captureIntervalMs: 450,
      }),
    });

    const loaded = loadSettings();
    expect(loaded.analysisMode).toBe('ultra');
    expect(loaded.fastWin).toBe(true);
    expect(loaded.multiPv).toBe(3);
    expect(loaded.threads).toBe(recommendedThreads());
    expect(loaded.hashMb).toBe(recommendedHashMb());
    expect(loaded.captureIntervalMs).toBe(300);
    expect(loaded.settingsVersion).toBe(SETTINGS_VERSION);
    // Preferencias personales intactas.
    expect(loaded.boardTheme).toBe('ocean');
    expect(loaded.pieceSet).toBe('cburnett');
    expect(loaded.showBestArrow).toBe(false);
    expect(loaded.showSecondArrow).toBe(true);
    expect(loaded.showCoordinates).toBe(false);
    expect(loaded.showEvalBar).toBe(false);
    expect(loaded.sound).toBe(true);
    expect(loaded.autoSync).toBe(false);
    expect(loaded.autoCleanup).toBe(false);

    // La migración se guarda para no repetirse.
    const saved = JSON.parse(store.get('jaque.settings.v1') ?? '{}');
    expect(saved.settingsVersion).toBe(SETTINGS_VERSION);
    expect(saved.analysisMode).toBe('ultra');
  });

  it('no vuelve a tocar los ajustes si el usuario ya eligió otro perfil en la versión actual', () => {
    fakeLocalStorage({
      'jaque.settings.v1': JSON.stringify({
        analysisMode: 'balanced',
        fastWin: false,
        threads: 4,
        hashMb: 256,
        multiPv: 1,
        captureIntervalMs: 750,
        settingsVersion: SETTINGS_VERSION,
      }),
    });
    const loaded = loadSettings();
    expect(loaded.analysisMode).toBe('balanced');
    expect(loaded.fastWin).toBe(false);
    expect(loaded.threads).toBe(4);
    expect(loaded.hashMb).toBe(256);
    expect(loaded.multiPv).toBe(1);
    expect(loaded.captureIntervalMs).toBe(750);
  });

  it('devuelve los valores por defecto si no hay ajustes guardados o están corruptos', () => {
    fakeLocalStorage();
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
    fakeLocalStorage({ 'jaque.settings.v1': '{no es json' });
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });
});
