import { describe, expect, it } from 'vitest';
import type { MoveClass } from '../../types';
import {
  EVAL_LOGISTIC_K,
  MATE_CP,
  MATE_PAWN,
  MOVE_CLASS_META,
  advantageLevel,
  classifyMove,
  describeAdvantage,
  evalBarPercent,
  evalFromMoverPerspective,
  expectedScore,
  formatMateShort,
  formatPawns,
  formatScore,
  isBestMove,
  moveLossP,
  normalizeUci,
  scoreForPerspective,
  scoreToWhitePawns,
} from './analysis';

describe('constantes', () => {
  it('exporta MATE_PAWN y MATE_CP', () => {
    expect(MATE_PAWN).toBe(100);
    expect(MATE_CP).toBe(10000);
    expect(EVAL_LOGISTIC_K).toBeGreaterThan(0);
  });
});

describe('scoreToWhitePawns', () => {
  it('convierte centipeones según el turno', () => {
    expect(scoreToWhitePawns({ type: 'cp', value: 35 }, 'w')).toBeCloseTo(0.35);
    expect(scoreToWhitePawns({ type: 'cp', value: -20 }, 'w')).toBeCloseTo(-0.2);
    expect(scoreToWhitePawns({ type: 'cp', value: 140 }, 'b')).toBeCloseTo(-1.4);
    expect(scoreToWhitePawns({ type: 'cp', value: -50 }, 'b')).toBeCloseTo(0.5);
    expect(scoreToWhitePawns({ type: 'cp', value: 0 }, 'w')).toBe(0);
    expect(scoreToWhitePawns({ type: 'cp', value: 0 }, 'b')).toBe(0);
  });

  it('da mate más alto cuanto más corto y conserva el signo desde blancas', () => {
    expect(scoreToWhitePawns({ type: 'mate', value: 1 }, 'w')).toBe(100);
    expect(scoreToWhitePawns({ type: 'mate', value: 2 }, 'w')).toBeCloseTo(99.9);
    expect(scoreToWhitePawns({ type: 'mate', value: 3 }, 'w')).toBeCloseTo(99.8);
    expect(scoreToWhitePawns({ type: 'mate', value: 1 }, 'w')).toBeGreaterThan(
      scoreToWhitePawns({ type: 'mate', value: 2 }, 'w'),
    );
    expect(scoreToWhitePawns({ type: 'mate', value: 2 }, 'w')).toBeGreaterThan(
      scoreToWhitePawns({ type: 'mate', value: 10 }, 'w'),
    );

    // Blancas reciben mate: negativo, y demorar el mate puntúa más alto.
    expect(scoreToWhitePawns({ type: 'mate', value: -1 }, 'w')).toBe(-100);
    expect(scoreToWhitePawns({ type: 'mate', value: -2 }, 'w')).toBeCloseTo(-99.9);
    expect(scoreToWhitePawns({ type: 'mate', value: -2 }, 'w')).toBeGreaterThan(
      scoreToWhitePawns({ type: 'mate', value: -1 }, 'w'),
    );

    // Negro mueve: signo invertido respecto de blancas.
    expect(scoreToWhitePawns({ type: 'mate', value: 2 }, 'b')).toBeCloseTo(-99.9);
    expect(scoreToWhitePawns({ type: 'mate', value: -2 }, 'b')).toBeCloseTo(99.9);
    // mate 0 = el lado que mueve ya está mate.
    expect(scoreToWhitePawns({ type: 'mate', value: 0 }, 'w')).toBe(-100);
    expect(scoreToWhitePawns({ type: 'mate', value: 0 }, 'b')).toBe(100);
  });

  it('acota la magnitud de mate en un mínimo de 50', () => {
    expect(scoreToWhitePawns({ type: 'mate', value: 100 }, 'w')).toBeCloseTo(90.1);
    expect(scoreToWhitePawns({ type: 'mate', value: 501 }, 'w')).toBeCloseTo(50);
    expect(scoreToWhitePawns({ type: 'mate', value: 9999 }, 'w')).toBe(50);
    expect(scoreToWhitePawns({ type: 'mate', value: -9999 }, 'w')).toBe(-50);
  });

  it('tolera valores no finitos', () => {
    expect(scoreToWhitePawns({ type: 'cp', value: Number.NaN }, 'w')).toBe(0);
    expect(scoreToWhitePawns({ type: 'cp', value: Number.POSITIVE_INFINITY }, 'w')).toBe(0);
  });
});

describe('scoreForPerspective / evalFromMoverPerspective', () => {
  it('devuelve peones desde la perspectiva pedida', () => {
    const cp = { type: 'cp' as const, value: 50 };
    expect(scoreForPerspective(cp, 'w', 'w')).toBeCloseTo(0.5);
    expect(scoreForPerspective(cp, 'w', 'b')).toBeCloseTo(-0.5);
    expect(scoreForPerspective(cp, 'b', 'b')).toBeCloseTo(0.5);
    expect(scoreForPerspective(cp, 'b', 'w')).toBeCloseTo(-0.5);

    const mate = { type: 'mate' as const, value: 2 };
    expect(scoreForPerspective(mate, 'w', 'w')).toBeCloseTo(99.9);
    expect(scoreForPerspective(mate, 'w', 'b')).toBeCloseTo(-99.9);
    expect(scoreForPerspective(mate, 'b', 'b')).toBeCloseTo(99.9);
    expect(scoreForPerspective(mate, 'b', 'w')).toBeCloseTo(-99.9);
  });

  it('evalFromMoverPerspective usa la perspectiva del que mueve', () => {
    expect(evalFromMoverPerspective({ type: 'cp', value: 50 }, 'w', 'w')).toBeCloseTo(0.5);
    expect(evalFromMoverPerspective({ type: 'cp', value: 50 }, 'b', 'w')).toBeCloseTo(-0.5);
    expect(evalFromMoverPerspective({ type: 'cp', value: 50 }, 'b', 'b')).toBeCloseTo(0.5);
    expect(evalFromMoverPerspective({ type: 'mate', value: -2 }, 'w', 'b')).toBeCloseTo(99.9);
  });
});

describe('formatPawns', () => {
  it('formatea ceros y valores diminutos como 0.00', () => {
    expect(formatPawns(0)).toBe('0.00');
    expect(formatPawns(-0)).toBe('0.00');
    expect(formatPawns(0.004)).toBe('0.00');
    expect(formatPawns(-0.001)).toBe('0.00');
    expect(formatPawns(Number.NaN)).toBe('0.00');
  });

  it('usa signo + y menos tipográfico (U+2212), con dos decimales por debajo de 10', () => {
    expect(formatPawns(0.35)).toBe('+0.35');
    expect(formatPawns(-0.2)).toBe('−0.20');
    expect(formatPawns(1.4)).toBe('+1.40');
    expect(formatPawns(-1.4)).toBe('−1.40');
    expect(formatPawns(9.95)).toBe('+9.95');
    expect(formatPawns(-0.2).charCodeAt(0)).toBe(0x2212);
    expect(formatPawns(-0.2).includes('-')).toBe(false);
  });

  it('usa un decimal por encima de 9.95', () => {
    expect(formatPawns(9.96)).toBe('+10.0');
    expect(formatPawns(10)).toBe('+10.0');
    expect(formatPawns(12.34)).toBe('+12.3');
    expect(formatPawns(-12.34)).toBe('−12.3');
    expect(formatPawns(100)).toBe('+100.0');
    expect(formatPawns(-100)).toBe('−100.0');
  });
});

describe('formatMateShort y formatScore', () => {
  it('formatMateShort agrega signo según quién da mate', () => {
    expect(formatMateShort(3, true)).toBe('+M3');
    expect(formatMateShort(3, false)).toBe('−M3');
    expect(formatMateShort(-4, true)).toBe('+M4');
    expect(formatMateShort(0, true)).toBe('+M1');
    expect(formatMateShort(0, false)).toBe('−M1');
  });

  it('formatea cp desde la perspectiva pedida', () => {
    expect(formatScore({ type: 'cp', value: 35 }, 'w', 'w')).toBe('+0.35');
    expect(formatScore({ type: 'cp', value: -20 }, 'w', 'w')).toBe('−0.20');
    expect(formatScore({ type: 'cp', value: 140 }, 'b', 'b')).toBe('+1.40');
    expect(formatScore({ type: 'cp', value: 140 }, 'b', 'w')).toBe('−1.40');
    expect(formatScore({ type: 'cp', value: 0 }, 'w', 'w')).toBe('0.00');
    expect(formatScore({ type: 'cp', value: 0 }, 'w', 'b')).toBe('0.00');
    expect(formatScore({ type: 'cp', value: 25 }, 'w', 'b')).toBe('−0.25');
    expect(formatScore({ type: 'cp', value: 1200 }, 'w', 'w')).toBe('+12.0');
    expect(formatScore({ type: 'cp', value: -1200 }, 'w', 'w')).toBe('−12.0');
    expect(formatScore({ type: 'cp', value: 0.001 }, 'w', 'w')).toBe('0.00');
  });

  it('formatea mate según si la perspectiva lo da o lo recibe', () => {
    expect(formatScore({ type: 'mate', value: 3 }, 'w', 'w')).toBe('+M3');
    expect(formatScore({ type: 'mate', value: 3 }, 'w', 'b')).toBe('−M3');
    expect(formatScore({ type: 'mate', value: 2 }, 'b', 'b')).toBe('+M2');
    expect(formatScore({ type: 'mate', value: 2 }, 'b', 'w')).toBe('−M2');
    expect(formatScore({ type: 'mate', value: -4 }, 'w', 'w')).toBe('−M4');
    expect(formatScore({ type: 'mate', value: -4 }, 'w', 'b')).toBe('+M4');
    expect(formatScore({ type: 'mate', value: -1 }, 'b', 'w')).toBe('+M1');
    expect(formatScore({ type: 'mate', value: -1 }, 'b', 'b')).toBe('−M1');
  });
});

describe('expectedScore y evalBarPercent', () => {
  it('es simétrico y vale 50 % en igualdad', () => {
    expect(evalBarPercent(0)).toBe(50);
    expect(expectedScore(0)).toBe(0.5);
    for (const x of [0.2, 0.5, 1, 2, 3, 5, 8, 15, 49, 50, 80]) {
      expect(evalBarPercent(x) + evalBarPercent(-x)).toBeCloseTo(100, 10);
      expect(expectedScore(x) + expectedScore(-x)).toBeCloseTo(1, 10);
    }
  });

  it('calibra +1 ≈ 65 %, +3 ≈ 86 %, +5 ≈ 95 %', () => {
    expect(evalBarPercent(1)).toBeGreaterThan(63);
    expect(evalBarPercent(1)).toBeLessThan(68);
    expect(evalBarPercent(3)).toBeGreaterThan(84);
    expect(evalBarPercent(3)).toBeLessThan(88);
    expect(evalBarPercent(5)).toBeGreaterThan(93);
    expect(evalBarPercent(5)).toBeLessThan(96.5);
    expect(evalBarPercent(1)).toBeCloseTo(64.57, 1);
    expect(evalBarPercent(3)).toBeCloseTo(85.81, 1);
    expect(evalBarPercent(5)).toBeCloseTo(95.26, 1);
  });

  it('acota a 3..97 para posiciones normales y devuelve 0/100 para evaluaciones de mate', () => {
    expect(evalBarPercent(15)).toBe(97);
    expect(evalBarPercent(49.9)).toBe(97);
    expect(evalBarPercent(-15)).toBe(3);
    expect(evalBarPercent(-49.9)).toBe(3);
    expect(evalBarPercent(50)).toBe(100);
    expect(evalBarPercent(100)).toBe(100);
    expect(evalBarPercent(-50)).toBe(0);
    expect(evalBarPercent(-100)).toBe(0);
    expect(expectedScore(50)).toBe(1);
    expect(expectedScore(-50)).toBe(0);
    expect(expectedScore(20)).toBe(0.97);
    expect(expectedScore(-20)).toBe(0.03);
    expect(evalBarPercent(Number.NaN)).toBe(50);
  });

  it('es monótona no decreciente en todo el rango', () => {
    let prev = -Infinity;
    for (let x = -60; x <= 60; x += 0.25) {
      const p = evalBarPercent(x);
      expect(p).toBeGreaterThanOrEqual(prev);
      expect(p).toBeGreaterThanOrEqual(0);
      expect(p).toBeLessThanOrEqual(100);
      prev = p;
    }
  });
});

describe('describeAdvantage / advantageLevel', () => {
  it('clasifica los escalones con sus umbrales', () => {
    expect(advantageLevel(0)).toBe('equal');
    expect(advantageLevel(0.29)).toBe('equal');
    expect(advantageLevel(0.3)).toBe('slight');
    expect(advantageLevel(0.99)).toBe('slight');
    expect(advantageLevel(1)).toBe('clear');
    expect(advantageLevel(2.99)).toBe('clear');
    expect(advantageLevel(3)).toBe('decisive');
    expect(advantageLevel(5.99)).toBe('decisive');
    expect(advantageLevel(6)).toBe('winning');
    expect(advantageLevel(100)).toBe('winning');
    expect(advantageLevel(-3.5)).toBe('decisive');
    expect(advantageLevel(Number.NaN)).toBe('equal');
  });

  it('devuelve etiquetas en español para blancas', () => {
    expect(describeAdvantage(0)).toEqual({ side: 'equal', label: 'Posición igualada', short: 'Igualada' });
    expect(describeAdvantage(0.2)).toEqual({ side: 'equal', label: 'Posición igualada', short: 'Igualada' });
    expect(describeAdvantage(0.4)).toEqual({
      side: 'white',
      label: 'Ligera ventaja de las blancas',
      short: '+0.40',
    });
    expect(describeAdvantage(1.2)).toEqual({
      side: 'white',
      label: 'Ventaja de las blancas',
      short: '+1.20',
    });
    expect(describeAdvantage(3.5)).toEqual({
      side: 'white',
      label: 'Ventaja decisiva de las blancas',
      short: '+3.50',
    });
    expect(describeAdvantage(6.1)).toEqual({
      side: 'white',
      label: 'Posición ganadora para las blancas',
      short: '+6.10',
    });
    expect(describeAdvantage(100).label).toBe('Posición ganadora para las blancas');
  });

  it('devuelve etiquetas en español para negras', () => {
    expect(describeAdvantage(-0.5)).toEqual({
      side: 'black',
      label: 'Ligera ventaja de las negras',
      short: '−0.50',
    });
    expect(describeAdvantage(-1.5)).toEqual({
      side: 'black',
      label: 'Ventaja de las negras',
      short: '−1.50',
    });
    expect(describeAdvantage(-3.5)).toEqual({
      side: 'black',
      label: 'Ventaja decisiva de las negras',
      short: '−3.50',
    });
    expect(describeAdvantage(-7)).toEqual({
      side: 'black',
      label: 'Posición ganadora para las negras',
      short: '−7.00',
    });
    expect(describeAdvantage(-99.9).label).toBe('Posición ganadora para las negras');
  });

  it('es determinista', () => {
    expect(describeAdvantage(1.234)).toEqual(describeAdvantage(1.234));
  });
});

describe('MOVE_CLASS_META', () => {
  it('define las nueve clases con etiqueta, símbolo y tono', () => {
    const expected: Record<MoveClass, { label: string; symbol: string; tone: string }> = {
      brilliant: { label: 'Brillante', symbol: '!!', tone: 'gold' },
      best: { label: 'Mejor', symbol: '★', tone: 'accent' },
      excellent: { label: 'Excelente', symbol: '!', tone: 'accent' },
      good: { label: 'Buena', symbol: '✓', tone: 'good' },
      inaccuracy: { label: 'Imprecisión', symbol: '?!', tone: 'warn' },
      mistake: { label: 'Error', symbol: '?', tone: 'danger' },
      blunder: { label: 'Error grave', symbol: '??', tone: 'danger' },
      forced: { label: 'Forzada', symbol: '→', tone: 'neutral' },
      neutral: { label: 'Neutral', symbol: '—', tone: 'neutral' },
    };
    expect(Object.keys(MOVE_CLASS_META).sort()).toEqual(Object.keys(expected).sort());
    for (const key of Object.keys(expected) as MoveClass[]) {
      expect(MOVE_CLASS_META[key]).toEqual(expected[key]);
    }
  });
});

describe('normalizeUci / isBestMove', () => {
  it('normaliza a minúsculas, sin espacios ni signo =', () => {
    expect(normalizeUci(' E7E8Q ')).toBe('e7e8q');
    expect(normalizeUci('e2e4')).toBe('e2e4');
    expect(normalizeUci('e7e8=Q')).toBe('e7e8q');
    expect(normalizeUci('e2 e4')).toBe('e2e4');
    expect(normalizeUci('')).toBe('');
  });

  it('compara jugadas UCI con promoción implícita equivalente', () => {
    expect(isBestMove('e2e4', 'e2e4')).toBe(true);
    expect(isBestMove('E2E4', 'e2e4')).toBe(true);
    expect(isBestMove('e7e8q', 'e7e8q')).toBe(true);
    expect(isBestMove('e7e8', 'e7e8q')).toBe(true);
    expect(isBestMove('e7e8q', 'e7e8')).toBe(true);
    expect(isBestMove('e7e8=Q', 'e7e8q')).toBe(true);
    expect(isBestMove('e7e8n', 'e7e8q')).toBe(false);
    expect(isBestMove('e7e8r', 'e7e8b')).toBe(false);
    expect(isBestMove('e2e4', 'd2d4')).toBe(false);
    expect(isBestMove('e2e4', 'e2e3')).toBe(false);
    expect(isBestMove('', '')).toBe(false);
    expect(isBestMove('', 'e2e4')).toBe(false);
    expect(isBestMove('e2e4', '')).toBe(false);
    expect(isBestMove('e1g1', 'e1g1')).toBe(true);
    expect(isBestMove('basura', 'basura')).toBe(true);
    expect(isBestMove('basura', 'otra')).toBe(false);
  });
});

describe('moveLossP', () => {
  it('calcula la pérdida como antes − después, acotada a [0, 50]', () => {
    expect(moveLossP(0.5, 0.2)).toBeCloseTo(0.3);
    expect(moveLossP(1.0, 1.0)).toBe(0);
    expect(moveLossP(0.2, 0.5)).toBe(0);
    expect(moveLossP(-0.3, 0.1)).toBe(0);
    expect(moveLossP(0.5, -1.5)).toBeCloseTo(2.0);
    expect(moveLossP(100, -100)).toBe(50);
    expect(moveLossP(120, 0)).toBe(50);
    expect(moveLossP(0, -120)).toBe(50);
    expect(moveLossP(Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY)).toBe(50);
    expect(moveLossP(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('devuelve 0 ante NaN', () => {
    expect(moveLossP(Number.NaN, 1)).toBe(0);
    expect(moveLossP(1, Number.NaN)).toBe(0);
    expect(moveLossP(Number.NaN, Number.NaN)).toBe(0);
  });

  it('funciona con la convención de perspectiva del que mueve (negras)', () => {
    // Negro mueve: antes +0.4 para negro; tras su jugada, +0.1 para negro (0.3 perdido).
    expect(moveLossP(0.4, 0.1)).toBeCloseTo(0.3);
    // Mover blanco: antes 0.0; después -0.9 desde blancas (el rival negro está +0.9).
    expect(moveLossP(0.0, -0.9)).toBeCloseTo(0.9);
  });
});

describe('classifyMove', () => {
  it('marca mejor jugada por pérdida mínima o por coincidencia con la UCI del motor', () => {
    expect(classifyMove({ lossP: 0 })).toBe('best');
    expect(classifyMove({ lossP: 0.03 })).toBe('best');
    expect(classifyMove({ lossP: 0.031 })).toBe('excellent');
    expect(classifyMove({ lossP: 0.8, playedUci: 'e2e4', bestUci: 'e2e4' })).toBe('best');
    expect(classifyMove({ lossP: 0.5, playedUci: 'e7e8', bestUci: 'e7e8q' })).toBe('best');
    expect(classifyMove({ lossP: 0.2, playedUci: 'e7e8n', bestUci: 'e7e8q' })).toBe('good');
    expect(classifyMove({ lossP: 0.5, playedUci: 'e7e8n', bestUci: 'e7e8q' })).toBe('inaccuracy');
  });

  it('solo concede brillante con sacrificio explícito y pérdida ≤ 0.05', () => {
    expect(classifyMove({ lossP: 0.02, isSacrifice: true })).toBe('brilliant');
    expect(classifyMove({ lossP: 0.05, isSacrifice: true, playedUci: 'e2e4', bestUci: 'e2e4' })).toBe('brilliant');
    expect(classifyMove({ lossP: 0.06, isSacrifice: true, playedUci: 'e2e4', bestUci: 'e2e4' })).toBe('best');
    expect(classifyMove({ lossP: 0.02, isSacrifice: true, playedUci: 'e2e4', bestUci: 'd2d4' })).toBe('brilliant');
    // Con UCI distinta y pérdida 0.04 no llega a "mejor": no puede ser brillante.
    expect(classifyMove({ lossP: 0.04, isSacrifice: true, playedUci: 'e2e4', bestUci: 'd2d4' })).toBe('excellent');
    // Sin flag de sacrificio nunca es brillante.
    expect(classifyMove({ lossP: 0, isSacrifice: false })).toBe('best');
    expect(classifyMove({ lossP: 0.01 })).toBe('best');
    expect(classifyMove({ lossP: 0.1, isSacrifice: true })).toBe('excellent');
  });

  it('respeta los umbrales de excelente, buena, imprecisión, error y error grave', () => {
    expect(classifyMove({ lossP: 0.149 })).toBe('excellent');
    expect(classifyMove({ lossP: 0.15 })).toBe('good');
    expect(classifyMove({ lossP: 0.399 })).toBe('good');
    expect(classifyMove({ lossP: 0.4 })).toBe('inaccuracy');
    expect(classifyMove({ lossP: 0.899 })).toBe('inaccuracy');
    expect(classifyMove({ lossP: 0.9 })).toBe('mistake');
    expect(classifyMove({ lossP: 1.999 })).toBe('mistake');
    expect(classifyMove({ lossP: 2.0 })).toBe('blunder');
    expect(classifyMove({ lossP: 5.5 })).toBe('blunder');
    expect(classifyMove({ lossP: Number.POSITIVE_INFINITY })).toBe('blunder');
  });

  it('prioriza forzada sobre todo lo demás', () => {
    expect(classifyMove({ lossP: 5, isForced: true })).toBe('forced');
    expect(classifyMove({ lossP: 0, isForced: true, playedUci: 'e2e4', bestUci: 'e2e4', isSacrifice: true })).toBe(
      'forced',
    );
    expect(classifyMove({ lossP: 3, isForced: true, isBook: true })).toBe('forced');
  });

  it('trata pérdidas negativas o NaN como 0', () => {
    expect(classifyMove({ lossP: -1 })).toBe('best');
    expect(classifyMove({ lossP: -0.5, playedUci: 'e2e4', bestUci: 'd2d4' })).toBe('best');
    expect(classifyMove({ lossP: Number.NaN })).toBe('best');
    expect(classifyMove({ lossP: -3, isForced: false })).toBe('best');
    expect(classifyMove({ lossP: -5, playedUci: 'a2a3', bestUci: 'e2e4', isSacrifice: true })).toBe('brilliant');
  });

  it('ignora isBook e isOnlyMove en la clasificación', () => {
    expect(classifyMove({ lossP: 0.6, isBook: true })).toBe('inaccuracy');
    expect(classifyMove({ lossP: 0, isBook: true })).toBe('best');
    expect(classifyMove({ lossP: 0.6, isBook: true, playedUci: 'e2e4', bestUci: 'e2e4' })).toBe('best');
    expect(classifyMove({ lossP: 0.2, isOnlyMove: true })).toBe('good');
    expect(classifyMove({ lossP: 0.2, isOnlyMove: true, isSacrifice: true })).toBe('good');
  });

  it('sin bestUci recurre solo a lossP', () => {
    expect(classifyMove({ lossP: 0 })).toBe('best');
    expect(classifyMove({ lossP: 0.03, playedUci: 'e2e4' })).toBe('best');
    expect(classifyMove({ lossP: 0.2, playedUci: 'e2e4' })).toBe('good');
    expect(classifyMove({ lossP: 0.2, bestUci: 'e2e4' })).toBe('good');
  });
});
