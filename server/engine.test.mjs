import { describe, expect, it } from 'vitest';
import { parseInfoLine, validateHistoryMoves } from './engine.mjs';

describe('parseInfoLine · WDL', () => {
  it('extrae victoria/tablas/derrota del info UCI', () => {
    const info = parseInfoLine(
      'info depth 24 seldepth 31 multipv 1 score cp 35 wdl 612 351 37 nodes 12345 nps 9000 hashfull 12 tbhits 0 time 1234 pv e2e4 e7e5 g1f3',
    );
    expect(info).not.toBeNull();
    expect(info.depth).toBe(24);
    expect(info.seldepth).toBe(31);
    expect(info.score).toEqual({ type: 'cp', value: 35 });
    expect(info.wdl).toEqual({ win: 612, draw: 351, loss: 37 });
    expect(info.pv).toEqual(['e2e4', 'e7e5', 'g1f3']);
  });

  it('admite wdl con mate y lo omite si no viene o es inválido', () => {
    const mate = parseInfoLine('info depth 12 score mate 3 wdl 1000 0 0 nodes 100 nps 1000 time 50 pv d1h5 g8f6');
    expect(mate.wdl).toEqual({ win: 1000, draw: 0, loss: 0 });
    expect(mate.score).toEqual({ type: 'mate', value: 3 });

    const noWdl = parseInfoLine('info depth 10 score cp -20 nodes 100 nps 1000 time 50 pv e2e4');
    expect('wdl' in noWdl).toBe(false);

    const badWdl = parseInfoLine('info depth 10 score cp 0 wdl x y z pv e2e4');
    expect('wdl' in badWdl).toBe(false);
  });

  it('ignora líneas que no son análisis con profundidad y PV', () => {
    expect(parseInfoLine('info string NNUE evaluation using nn.nnue')).toBeNull();
    expect(parseInfoLine('info depth 5 currmove e2e4 currmovenumber 1')).toBeNull();
  });
});

describe('validateHistoryMoves', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';

  it('acepta un historial legal que llega a la posición actual', () => {
    expect(validateHistoryMoves(START, ['e2e4', 'e7e5'], AFTER_E4_E5)).toEqual({
      baseFen: START,
      moves: ['e2e4', 'e7e5'],
    });
  });

  it('rechaza historiales ilegales, incoherentes o con formato inválido', () => {
    expect(validateHistoryMoves(START, ['e2e5'], AFTER_E4_E5)).toBeNull(); // jugada ilegal
    expect(validateHistoryMoves(START, ['e2e4'], AFTER_E4_E5)).toBeNull(); // no llega a la posición
    expect(validateHistoryMoves(START, ['e2e4', 'e7e5'], START)).toBeNull(); // posición actual no coincide
    expect(validateHistoryMoves(START, [], AFTER_E4_E5)).toBeNull();
    expect(validateHistoryMoves(START, ['e2e4', 'e7e5', 'z9z9'], AFTER_E4_E5)).toBeNull();
    expect(validateHistoryMoves('fen malo', ['e2e4'], AFTER_E4_E5)).toBeNull();
    expect(validateHistoryMoves(null, ['e2e4'], AFTER_E4_E5)).toBeNull();
    expect(validateHistoryMoves(START, 'e2e4', AFTER_E4_E5)).toBeNull();
  });

  it('tolera espacios y mayúsculas normalizando la entrada', () => {
    expect(validateHistoryMoves(`  ${START}  `, [' E2E4 ', 'e7e5'], AFTER_E4_E5)).toEqual({
      baseFen: START,
      moves: ['e2e4', 'e7e5'],
    });
  });
});
