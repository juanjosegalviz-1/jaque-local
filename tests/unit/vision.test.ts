import { describe, expect, it, vi } from 'vitest';
import type { BoardScanResult } from '@scoriiu/fenshot';

// fenshot publica ESM con imports sin extensión (los resuelve el bundler, no
// Node ESM). En Vitest (entorno node) lo sustituimos por una réplica mínima de
// la lógica pura que usa recognizer.ts; el reconocimiento real se ejerce en
// navegador con scripts/vision-check.mjs.
vi.mock('@scoriiu/fenshot', () => {
  function flipPlacement(placement: string): string {
    return placement
      .split('/')
      .reverse()
      .map((rank) => rank.split('').reverse().join(''))
      .join('/');
  }
  function resolveOrientation(placement: string): {
    placement: string;
    orientation: 'white' | 'black';
  } {
    const meanPawnRanks = (p: string) => {
      const white: number[] = [];
      const black: number[] = [];
      p.split('/').forEach((row, i) => {
        const rank = 8 - i;
        for (const ch of row) {
          if (ch === 'P') white.push(rank);
          else if (ch === 'p') black.push(rank);
        }
      });
      const mean = (xs: number[]) =>
        xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
      return { white: mean(white), black: mean(black) };
    };
    const naturalness = (p: string) => {
      const { white, black } = meanPawnRanks(p);
      if (white == null || black == null) return null;
      return black - white;
    };
    const asRead = naturalness(placement);
    const rotated = flipPlacement(placement);
    const asRotated = naturalness(rotated);
    if (asRead != null && asRotated != null && asRotated > asRead) {
      return { placement: rotated, orientation: 'black' as const };
    }
    return { placement, orientation: 'white' as const };
  }
  return {
    createRecognizer: () => ({
      warmUp() {},
      async recognize() {
        return null;
      },
    }),
    resolveOrientation,
  };
});

import {
  clampRectToFrame,
  cornerScaleForFrame,
  fitDimensions,
  scaleCorners,
  toCaptureRead,
} from '../../src/lib/vision/recognizer';
import {
  isCameraSupported,
  isScreenCaptureSupported,
  isSecureCaptureContext,
  requestCameraStream,
  requestScreenStream,
  stopMediaStream,
} from '../../src/lib/vision/capture';

const STARTPOS = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
const STARTPOS_FLIPPED = 'RNBKQBNR/PPPPPPPP/8/8/8/8/pppppppp/rnbkqbnr';
const ITALIAN = 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R';
const ITALIAN_FLIPPED = 'R2KQBNR/PPP1PPPP/2N5/3P1B2/3p1b2/5n2/ppp1pppp/rn1kqb1r';

function fakeScan(overrides: Partial<BoardScanResult> = {}): BoardScanResult {
  return {
    placement: STARTPOS,
    confidences: new Array<number>(64).fill(0.99),
    minConfidence: 0.98,
    meanConfidence: 0.99,
    corners: { x0: 100, y0: 50, x1: 740, y1: 690 },
    reliable: true,
    plausible: true,
    frame: { width: 1600, height: 1000 },
    ...overrides,
  };
}

describe('scaleCorners', () => {
  it('multiplica las cuatro coordenadas por la escala', () => {
    expect(scaleCorners({ x0: 100, y0: 50, x1: 740, y1: 690 }, 2)).toEqual({
      x0: 200,
      y0: 100,
      x1: 1480,
      y1: 1380,
    });
  });

  it('propaga null/undefined', () => {
    expect(scaleCorners(null, 2)).toBeNull();
    expect(scaleCorners(undefined, 2)).toBeNull();
  });

  it('trata escalas inválidas como 1', () => {
    const rect = { x0: 1, y0: 2, x1: 3, y1: 4 };
    expect(scaleCorners(rect, 0)).toEqual(rect);
    expect(scaleCorners(rect, -2)).toEqual(rect);
    expect(scaleCorners(rect, Number.NaN)).toEqual(rect);
  });
});

describe('fitDimensions', () => {
  it('no cambia nada si cabe en maxDim o no hay límite', () => {
    expect(fitDimensions(1440, 900, 1600)).toEqual({ width: 1440, height: 900, scale: 1 });
    expect(fitDimensions(1440, 900)).toEqual({ width: 1440, height: 900, scale: 1 });
    expect(fitDimensions(1440, 900, null)).toEqual({ width: 1440, height: 900, scale: 1 });
    expect(fitDimensions(1440, 900, 0)).toEqual({ width: 1440, height: 900, scale: 1 });
  });

  it('reduce conservando la relación de aspecto', () => {
    expect(fitDimensions(3840, 2160, 1600)).toEqual({ width: 1600, height: 900, scale: 1600 / 3840 });
    expect(fitDimensions(2560, 1600, 1600)).toEqual({ width: 1600, height: 1000, scale: 0.625 });
    expect(fitDimensions(1920, 1080, 1000)).toEqual({ width: 1000, height: 563, scale: 1000 / 1920 });
  });
});

describe('clampRectToFrame', () => {
  it('recorta esquinas que sobresalen del frame', () => {
    expect(clampRectToFrame({ x0: -3, y0: 10, x1: 647, y1: 644 }, 640, 640)).toEqual({
      x0: 0,
      y0: 10,
      x1: 640,
      y1: 640,
    });
  });

  it('deja intactas las cajas dentro del frame', () => {
    const rect = { x0: 10, y0: 20, x1: 300, y1: 400 };
    expect(clampRectToFrame(rect, 640, 480)).toEqual(rect);
  });

  it('propaga null y tolera dimensiones inválidas', () => {
    expect(clampRectToFrame(null, 640, 480)).toBeNull();
    expect(clampRectToFrame({ x0: 1, y0: 2, x1: 3, y1: 4 }, 0, 0)).toEqual({
      x0: 1,
      y0: 2,
      x1: 3,
      y1: 4,
    });
  });

  it('toCaptureRead recorta las esquinas al frame de salida', () => {
    const scan = fakeScan({ corners: { x0: -5, y0: 0, x1: 410, y1: 395 } });
    const read = toCaptureRead(scan, {
      frameScale: 1,
      frameWidth: 400,
      frameHeight: 400,
      elapsedMs: 1,
      timestamp: 1,
    });
    expect(read.corners).toEqual({ x0: 0, y0: 0, x1: 400, y1: 395 });
  });
});

describe('cornerScaleForFrame', () => {
  it('usa el ancho del frame detectado por fenshot', () => {
    expect(cornerScaleForFrame({ frame: { width: 1600, height: 900 } }, 3200)).toBe(2);
    expect(cornerScaleForFrame({ frame: { width: 1600, height: 1000 } }, 2560)).toBe(1.6);
    expect(cornerScaleForFrame({ frame: { width: 800, height: 800 } }, 640)).toBe(0.8);
  });

  it('cae a 1 si no hay frame válido', () => {
    expect(cornerScaleForFrame({}, 1440)).toBe(1);
    expect(cornerScaleForFrame({ frame: { width: 0, height: 0 } }, 1440)).toBe(1);
  });
});

describe('toCaptureRead', () => {
  it('conserva la lectura blanca-abajo y escala las esquinas', () => {
    const scan = fakeScan();
    const read = toCaptureRead(scan, {
      frameScale: 2,
      frameWidth: 3200,
      frameHeight: 2000,
      sourceWidth: 3200,
      sourceHeight: 2000,
      elapsedMs: 123.4,
      timestamp: 1700000000000,
    });

    expect(read).toEqual({
      rawPlacement: STARTPOS,
      placement: STARTPOS,
      orientation: 'white',
      reliable: true,
      plausible: true,
      minConfidence: 0.98,
      meanConfidence: 0.99,
      corners: { x0: 200, y0: 100, x1: 1480, y1: 1380 },
      frameWidth: 3200,
      frameHeight: 2000,
      elapsedMs: 123.4,
      timestamp: 1700000000000,
      sourceWidth: 3200,
      sourceHeight: 2000,
    });
  });

  it('detecta tablero volteado (negras abajo) y devuelve el placement canónico', () => {
    const scan = fakeScan({ placement: STARTPOS_FLIPPED, reliable: false, minConfidence: 0.55 });
    const read = toCaptureRead(scan, {
      frameScale: 0.5,
      frameWidth: 800,
      frameHeight: 800,
      elapsedMs: 10,
      timestamp: 42,
    });

    expect(read.rawPlacement).toBe(STARTPOS_FLIPPED);
    expect(read.placement).toBe(STARTPOS);
    expect(read.orientation).toBe('black');
    expect(read.reliable).toBe(false);
    expect(read.minConfidence).toBe(0.55);
    expect(read.corners).toEqual({ x0: 50, y0: 25, x1: 370, y1: 345 });
    // Sin sourceWidth/sourceHeight no se añaden claves undefined.
    expect('sourceWidth' in read).toBe(false);
    expect('sourceHeight' in read).toBe(false);
  });

  it('resuelve la orientación en una posición no inicial', () => {
    const read = toCaptureRead(fakeScan({ placement: ITALIAN_FLIPPED }), {
      frameScale: 1,
      frameWidth: 1600,
      frameHeight: 1000,
      elapsedMs: 1,
      timestamp: 1,
    });
    expect(read.orientation).toBe('black');
    expect(read.placement).toBe(ITALIAN);
    expect(read.rawPlacement).toBe(ITALIAN_FLIPPED);

    const straight = toCaptureRead(fakeScan({ placement: ITALIAN }), {
      frameScale: 1,
      frameWidth: 1600,
      frameHeight: 1000,
      elapsedMs: 1,
      timestamp: 1,
    });
    expect(straight.orientation).toBe('white');
    expect(straight.placement).toBe(ITALIAN);
  });
});

describe('capture (guardas sin DOM)', () => {
  it('detecta ausencia de soporte y de contexto seguro en Node', () => {
    expect(isScreenCaptureSupported()).toBe(false);
    expect(isCameraSupported()).toBe(false);
    expect(isSecureCaptureContext()).toBe(false);
  });

  it('explica el requisito de HTTPS/localhost antes que la falta de API', async () => {
    await expect(requestScreenStream()).rejects.toThrow(/contexto seguro \(HTTPS o localhost\)/);
    await expect(requestCameraStream()).rejects.toThrow(/contexto seguro \(HTTPS o localhost\)/);
  });

  it('stopMediaStream detiene todas las pistas y tolera null', () => {
    const stopA = vi.fn();
    const stopB = vi.fn();
    const stream = {
      getTracks: () => [{ stop: stopA }, { stop: stopB }],
    } as unknown as MediaStream;
    stopMediaStream(stream);
    expect(stopA).toHaveBeenCalledTimes(1);
    expect(stopB).toHaveBeenCalledTimes(1);
    expect(() => stopMediaStream(null)).not.toThrow();
    expect(() => stopMediaStream(undefined)).not.toThrow();
  });
});
