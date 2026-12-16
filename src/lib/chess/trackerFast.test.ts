import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { LiveGameTracker } from './tracker';
import { START_FEN, START_PLACEMENT } from '../../types';

const placementAfter = (moves: string[]) => {
  const chess = new Chess();
  for (const m of moves) chess.move(m);
  return chess.fen().split(' ')[0];
};

const read = (placement: string, confidence = 0.95, minConfidence = 0.9) => ({
  placement,
  orientation: 'white' as const,
  reliable: true,
  plausible: true,
  confidence,
  minConfidence,
  meanConfidence: confidence,
});

describe('LiveGameTracker · vía rápida de confirmación', () => {
  it('acepta en el primer fotograma una jugada legal con confianza muy alta', () => {
    const tracker = new LiveGameTracker({ sideMode: 'auto', synced: true, initialFen: START_FEN, instantMoveConfidence: 0.94 });
    const update = tracker.ingest(read(placementAfter(['e4'])));
    expect(update.committed).toBe(true);
    expect(update.state.history).toHaveLength(1);
    expect(update.state.history[0].san).toBe('e4');
    expect(update.state.turn).toBe('b');
    expect(update.state.fen.split(' ')[0]).toBe(placementAfter(['e4']));
  });

  it('con confianza menor exige las dos confirmaciones habituales', () => {
    const tracker = new LiveGameTracker({ sideMode: 'auto', synced: true, initialFen: START_FEN, instantMoveConfidence: 0.94 });
    const first = tracker.ingest(read(placementAfter(['e4']), 0.91, 0.86));
    expect(first.committed).toBe(false);
    expect(first.ignoredReason).toBe('unstable');
    expect(first.confirmations).toBe(1);
    const second = tracker.ingest(read(placementAfter(['e4']), 0.91, 0.86));
    expect(second.committed).toBe(true);
    expect(second.state.history).toHaveLength(1);
  });

  it('no acepta saltos ilegales aunque la confianza sea alta', () => {
    const tracker = new LiveGameTracker({ sideMode: 'auto', synced: true, initialFen: START_FEN, instantMoveConfidence: 0.94 });
    const jump = tracker.ingest(read(placementAfter(['e4', 'e5'])));
    expect(jump.committed).toBe(false);
    expect(jump.ignoredReason).toBe('unstable');
    // El tablero no se movió y una segunda lectura igual completa la transición de 2 plies.
    const second = tracker.ingest(read(placementAfter(['e4', 'e5'])));
    expect(second.committed).toBe(true);
    expect(second.state.history.map((m) => m.san)).toEqual(['e4', 'e5']);
  });

  it('sin la opción activada mantiene el comportamiento de dos fotogramas', () => {
    const tracker = new LiveGameTracker({ sideMode: 'auto', synced: true, initialFen: START_FEN });
    const first = tracker.ingest(read(placementAfter(['d4'])));
    expect(first.committed).toBe(false);
    expect(first.ignoredReason).toBe('unstable');
  });

  it('sigue detectando la posición inicial como partida nueva con el flujo normal', () => {
    const tracker = new LiveGameTracker({
      sideMode: 'auto',
      synced: true,
      initialFen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      instantMoveConfidence: 0.94,
    });
    // Volver a la posición inicial no es una jugada legal: se confirma en dos lecturas.
    const first = tracker.ingest(read(START_PLACEMENT));
    expect(first.committed).toBe(false);
    const second = tracker.ingest(read(START_PLACEMENT));
    expect(second.committed).toBe(true);
    expect(second.state.fen).toBe(START_FEN);
    expect(second.state.history).toHaveLength(0);
  });
});
