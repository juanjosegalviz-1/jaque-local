import { describe, expect, it } from 'vitest';
import type { EngineLine, EngineScore, EngineWdl } from '../../types';
import {
  PRACTICAL_WIN_GAIN_PERMILLE,
  PRACTICAL_WIN_MARGIN_CP,
  applyPracticalWinOrdering,
  choosePracticalIndex,
  expectedPoints,
  orderEngineLines,
  winChanceForPlayer,
  winProbability,
} from './verdugo';

const wdl = (win: number, draw = 1000 - win, loss = 0): EngineWdl => ({ win, draw, loss });
const cp = (value: number): EngineScore => ({ type: 'cp', value });
const mate = (value: number): EngineScore => ({ type: 'mate', value });

function line(multipv: number, score: EngineScore, w?: EngineWdl, pv = ['e2e4']): EngineLine {
  return {
    fen: 'fen',
    depth: 25,
    seldepth: 30,
    multipv,
    score,
    ...(w ? { wdl: w } : {}),
    nodes: 1,
    nps: 1,
    timeMs: 1,
    pv,
    pvSan: pv,
  };
}

describe('verdugo · utilidades WDL', () => {
  it('convierte WDL a probabilidad de victoria y puntos esperados', () => {
    expect(winProbability(wdl(600, 350, 50))).toBeCloseTo(0.6);
    expect(winProbability(null)).toBe(0);
    expect(expectedPoints(wdl(600, 350, 50))).toBeCloseTo(0.775);
    expect(expectedPoints(undefined)).toBe(0);
  });

  it('da la probabilidad de victoria desde la perspectiva del jugador', () => {
    const fromMover = wdl(700, 250, 50);
    expect(winChanceForPlayer(fromMover, 'w', 'w')).toBeCloseTo(0.7);
    expect(winChanceForPlayer(fromMover, 'w', 'b')).toBeCloseTo(0.05);
    expect(winChanceForPlayer(null, 'w', 'w')).toBeNull();
    expect(winChanceForPlayer({ win: Number.NaN, draw: 0, loss: 0 }, 'w', 'w')).toBeNull();
  });
});

describe('verdugo · elección práctica', () => {
  it('sin activar mantiene el orden del motor y renumera', () => {
    const lines = [line(2, cp(0)), line(1, cp(20))];
    const ordered = applyPracticalWinOrdering(lines, false);
    expect(ordered.map((l) => l.multipv)).toEqual([1, 2]);
    expect(ordered[0]!.score.value).toBe(20);
  });

  it('con mate a favor elige siempre el mate más corto', () => {
    const lines = [
      line(1, mate(5), wdl(1000, 0, 0), ['a2a4']),
      line(2, mate(3), wdl(1000, 0, 0), ['d1h5']),
      line(3, mate(7), wdl(1000, 0, 0), ['b1c3']),
    ];
    expect(choosePracticalIndex(lines)).toBe(1);
    const ordered = orderEngineLines(lines, true);
    expect(ordered[0]!.score).toEqual(mate(3));
    expect(ordered.map((l) => l.multipv)).toEqual([1, 2, 3]);
    expect(ordered[1]!.score).toEqual(mate(5));
  });

  it('no cambia el mate por una línea cp aunque tenga otra probabilidad', () => {
    const lines = [
      line(1, mate(2), wdl(1000, 0, 0)),
      line(2, cp(900), wdl(1000, 0, 0)),
    ];
    expect(choosePracticalIndex(lines)).toBe(0);
  });

  it('entre líneas casi iguales elige la de mayor probabilidad de victoria', () => {
    const lines = [
      line(1, cp(45), wdl(600, 380, 20), ['g1f3']),
      line(2, cp(36), wdl(680, 310, 10), ['e2e4']), // diff 9 ≤ 12, +80 ganancia
      line(3, cp(44), wdl(610, 380, 10), ['d2d4']), // +10 < +80
    ];
    expect(bestAndOrder(lines)).toEqual([2, 1, 3].map((n) => lines[n - 1]!.pv[0]));
    const ordered = orderEngineLines(lines, true);
    expect(ordered[0]!.pv[0]).toBe('e2e4');
    expect(ordered[0]!.multipv).toBe(1);
    expect(ordered[1]!.pv[0]).toBe('g1f3');
    expect(ordered[2]!.pv[0]).toBe('d2d4');
  });

  it('respeta el margen de evaluación: no elige una línea claramente peor aunque su WDL sea mayor', () => {
    const lines = [
      line(1, cp(50), wdl(500, 400, 100)),
      line(2, cp(50 - PRACTICAL_WIN_MARGIN_CP - 1), wdl(900, 90, 10)),
    ];
    expect(choosePracticalIndex(lines)).toBe(0);
    const justInside = [
      line(1, cp(50), wdl(500, 400, 100)),
      line(2, cp(50 - PRACTICAL_WIN_MARGIN_CP), wdl(500 + PRACTICAL_WIN_GAIN_PERMILLE, 400, 95)),
    ];
    expect(choosePracticalIndex(justInside)).toBe(1);
  });

  it('ignora ganancias de WDL demasiado pequeñas', () => {
    const lines = [
      line(1, cp(20), wdl(600, 350, 50)),
      line(2, cp(20), wdl(600 + PRACTICAL_WIN_GAIN_PERMILLE - 1, 355, 40)),
    ];
    expect(choosePracticalIndex(lines)).toBe(0);
  });

  it('sin WDL o con una sola línea se queda con la primera del motor', () => {
    expect(choosePracticalIndex([line(1, cp(20)), line(2, cp(19))])).toBe(0);
    expect(choosePracticalIndex([line(1, cp(20), wdl(600))])).toBe(0);
    expect(choosePracticalIndex([])).toBe(0);
  });

  it('en posición perdedora no empeora la evaluación por perseguir un WDL dudoso', () => {
    const lines = [
      line(1, cp(-100), wdl(20, 200, 780)),
      line(2, cp(-150), wdl(80, 250, 670)), // 50 cp peor: fuera de margen
    ];
    expect(choosePracticalIndex(lines)).toBe(0);
  });

  it('tolera líneas desordenadas y no muta las originales', () => {
    const lines = [
      line(3, cp(10), wdl(500), ['g1f3']),
      line(1, cp(20), wdl(600), ['e2e4']),
      line(2, cp(19), wdl(610), ['d2d4']),
    ];
    const snapshot = JSON.stringify(lines);
    const ordered = applyPracticalWinOrdering(lines, true);
    expect(ordered.map((l) => l.pv[0])).toEqual(['d2d4', 'e2e4', 'g1f3']);
    expect(ordered.map((l) => l.score.value)).toEqual([19, 20, 10]);
    expect(ordered.map((l) => l.multipv)).toEqual([1, 2, 3]);
    expect(JSON.stringify(lines)).toBe(snapshot);
  });
});

function bestAndOrder(lines: EngineLine[]): string[] {
  return applyPracticalWinOrdering(lines, true).map((l) => l.pv[0]);
}
