import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings } from './storage';

describe('normalizeSettings', () => {
  it('usa valores por defecto seguros y rápidos', () => {
    expect(DEFAULT_SETTINGS.autoCleanup).toBe(true);
    expect(DEFAULT_SETTINGS.autoSync).toBe(true);
    expect(DEFAULT_SETTINGS.analysisMode).toBe('balanced');
    expect(DEFAULT_SETTINGS.captureIntervalMs).toBeLessThanOrEqual(450);
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
  });

  it('respeta la limpieza automática desactivada y valores válidos', () => {
    const s = normalizeSettings({ autoCleanup: false, multiPv: 4, threads: 6, hashMb: 512, captureIntervalMs: 350 });
    expect(s.autoCleanup).toBe(false);
    expect(s.multiPv).toBe(4);
    expect(s.threads).toBe(6);
    expect(s.hashMb).toBe(512);
    expect(s.captureIntervalMs).toBe(350);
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
    expect(s.analysisMode).toBe('balanced');
    expect(s.boardTheme).toBe('tournament');
    expect(s.pieceSet).toBe('maestro');
  });
});
