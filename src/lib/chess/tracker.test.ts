import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { START_FEN, START_PLACEMENT } from '../../types';
import type { BoardOrientation, Color, MoveRecord } from '../../types';
import {
  LiveGameTracker,
  inferCastling,
  inferLastMover,
  isValidPlacement,
  normalizePlacement,
  placementOfFen,
  placementToFen,
  sideFromOrientation,
  type TrackerRead,
  type TrackerUpdate,
} from './tracker';

/* -------------------------------------------------------------------------- */
/* Utilidades de prueba                                                        */
/* -------------------------------------------------------------------------- */

const PROMO_FEN = '4k3/P7/8/8/8/8/8/4K3 w - - 0 1';
const PROMO_PLACEMENT = '4k3/P7/8/8/8/8/8/4K3';
const ITALIAN_FEN = 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3';

function fenAfter(sans: string[], startFen: string = START_FEN): string {
  const chess = new Chess(startFen);
  for (const san of sans) chess.move(san);
  return chess.fen();
}

function placementAfter(sans: string[], startFen: string = START_FEN): string {
  return placementOfFen(fenAfter(sans, startFen));
}

function key(fen: string): string {
  // placement + turn + castling
  return fen.split(' ').slice(0, 3).join(' ');
}

function makeRead(placement: string, overrides: Partial<TrackerRead> = {}): TrackerRead {
  return {
    placement,
    orientation: 'white',
    reliable: true,
    plausible: true,
    confidence: 0.94,
    ...overrides,
  };
}

/** Primera lectura de un tracker nuevo: debe sincronizar de inmediato. */
function firstSync(
  tracker: LiveGameTracker,
  placement: string = START_PLACEMENT,
  orientation: BoardOrientation = 'white',
): TrackerUpdate {
  const update = tracker.ingest(makeRead(placement, { orientation }));
  expect(update.committed).toBe(true);
  expect(update.state.synced).toBe(true);
  return update;
}

/** Envía dos lecturas idénticas: la primera queda pendiente y la segunda confirma. */
function syncChange(
  tracker: LiveGameTracker,
  placement: string,
  orientation: BoardOrientation = 'white',
  timestamp?: number,
): { pending: TrackerUpdate; committed: TrackerUpdate } {
  const extra = timestamp === undefined ? {} : { timestamp };
  const pending = tracker.ingest(makeRead(placement, { orientation, ...extra }));
  expect(pending.committed).toBe(false);
  expect(pending.ignoredReason).toBe('unstable');
  expect(pending.pendingPlacement).toBe(placement);
  const committed = tracker.ingest(makeRead(placement, { orientation, ...extra }));
  expect(committed.committed).toBe(true);
  return { pending, committed };
}

function playSequence(tracker: LiveGameTracker, sans: string[], orientation: BoardOrientation = 'white'): void {
  sans.forEach((_san, index) => {
    const prefix = sans.slice(0, index + 1);
    syncChange(tracker, placementAfter(prefix), orientation);
  });
}

/* -------------------------------------------------------------------------- */
/* 1. Sincronización inicial                                                   */
/* -------------------------------------------------------------------------- */

describe('LiveGameTracker — sincronización inicial', () => {
  it('estado inicial antes de cualquier lectura', () => {
    const tracker = new LiveGameTracker();
    const state = tracker.state;
    expect(state.fen).toBe(START_FEN);
    expect(state.placement).toBe(START_PLACEMENT);
    expect(state.orientation).toBe('white');
    expect(state.sideMode).toBe('auto');
    expect(state.playerSide).toBe('w');
    expect(state.turn).toBe('w');
    expect(state.history).toEqual([]);
    expect(state.lastMove).toBeNull();
    expect(state.synced).toBe(false);
    expect(state.confidence).toBe(0);
    expect(state.status).toBe('idle');
    expect(state.statusMessage).toBe('Buscando tablero…');
    expect(typeof state.updatedAt).toBe('number');
    expect(tracker.getInitialFen()).toBe(START_FEN);
  });

  it('primer ingest desde la posición inicial con orientación negra en modo auto', () => {
    const tracker = new LiveGameTracker();
    const update = tracker.ingest(makeRead(START_PLACEMENT, { orientation: 'black', confidence: 0.88 }));

    expect(update.committed).toBe(true);
    expect(update.changed).toBe(true);
    expect(update.ignoredReason).toBeUndefined();
    expect(update.pendingPlacement).toBeNull();
    expect(update.confirmations).toBe(0);
    expect(update.requiredConfirmations).toBe(2);

    const state = update.state;
    expect(state.synced).toBe(true);
    expect(state.playerSide).toBe('b');
    expect(state.sideMode).toBe('auto');
    expect(state.orientation).toBe('black');
    expect(state.turn).toBe('w');
    expect(state.fen).toBe(START_FEN);
    expect(state.placement).toBe(START_PLACEMENT);
    expect(state.history).toEqual([]);
    expect(state.lastMove).toBeNull();
    expect(state.confidence).toBe(0.88);
    expect(state.status).toBe('synced');
    expect(state.statusMessage).toBe('Sincronizado');
    expect(tracker.getInitialFen()).toBe(START_FEN);
  });

  it('primera sincronización con placement no inicial usa playerSide como turno (auto, negras)', () => {
    const tracker = new LiveGameTracker({ orientation: 'black' });
    expect(tracker.state.playerSide).toBe('b');

    const target = placementAfter(['e4']);
    const update = firstSync(tracker, target, 'black');
    expect(update.committed).toBe(true);
    expect(update.changed).toBe(true);
    expect(update.state.turn).toBe('b');
    expect(update.state.playerSide).toBe('b');
    expect(update.state.fen).toBe(placementToFen(target, 'b'));
    expect(placementOfFen(update.state.fen)).toBe(target);
    expect(update.state.history).toEqual([]);
    expect(update.state.status).toBe('synced');
    expect(update.state.statusMessage).toBe('Sincronizado');
    expect(tracker.getInitialFen()).toBe(placementToFen(target, 'b'));
  });

  it('primera sincronización con placement no inicial en modo manual usa el lado manual', () => {
    const tracker = new LiveGameTracker({ sideMode: 'manual', playerSide: 'w', orientation: 'black' });
    const target = placementAfter(['d4', 'd5', 'c4']);
    const update = firstSync(tracker, target, 'black');

    expect(update.committed).toBe(true);
    expect(update.state.playerSide).toBe('w');
    expect(update.state.turn).toBe('w');
    expect(update.state.orientation).toBe('black');
    expect(update.state.fen).toBe(placementToFen(target, 'w'));
  });

  it('acepta estructuralmente una lectura tipo CaptureRead (meanConfidence/minConfidence sin confidence)', () => {
    interface CaptureReadLike {
      rawPlacement: string;
      placement: string;
      orientation: BoardOrientation;
      reliable: boolean;
      plausible: boolean;
      minConfidence: number;
      meanConfidence: number;
      corners: null;
      frameWidth: number;
      frameHeight: number;
      elapsedMs: number;
      timestamp: number;
    }

    const tracker = new LiveGameTracker();
    const pE4 = placementAfter(['e4']);
    const capture: CaptureReadLike = {
      rawPlacement: pE4,
      placement: pE4,
      orientation: 'black',
      reliable: true,
      plausible: true,
      minConfidence: 0.72,
      meanConfidence: 0.91,
      corners: null,
      frameWidth: 1280,
      frameHeight: 720,
      elapsedMs: 40,
      timestamp: 4242,
    };

    // Asignabilidad estructural: CaptureRead (visión) → TrackerRead sin adaptador.
    const update = tracker.ingest(capture);
    expect(update.committed).toBe(true);
    expect(update.state.confidence).toBe(0.91);
    expect(update.state.playerSide).toBe('b');
    expect(update.state.turn).toBe('b');
    expect(update.state.orientation).toBe('black');
    expect(update.state.fen).toBe(placementToFen(pE4, 'b'));

    // Si solo llega minConfidence, se usa como respaldo.
    const pE5 = placementAfter(['e4', 'e5']);
    const pending = tracker.ingest({
      placement: pE5,
      orientation: 'black',
      reliable: true,
      plausible: true,
      minConfidence: 0.8,
    });
    expect(pending.committed).toBe(false);
    expect(pending.state.confidence).toBe(0.8);
    const done = tracker.ingest({
      placement: pE5,
      orientation: 'black',
      reliable: true,
      plausible: true,
      minConfidence: 0.8,
    });
    expect(done.committed).toBe(true);
    expect(done.state.confidence).toBe(0.8);
    expect(done.state.history.map((r) => r.san)).toEqual(['e5']);
    expect(done.state.turn).toBe('w');
  });

  it('lecturas no fiables o imposibles antes de sincronizar no sincronizan', () => {
    const tracker = new LiveGameTracker();

    const unreliable = tracker.ingest(
      makeRead(placementAfter(['e4']), { reliable: false, confidence: 0.3 }),
    );
    expect(unreliable.committed).toBe(false);
    expect(unreliable.changed).toBe(false);
    expect(unreliable.ignoredReason).toBe('unreliable');
    expect(unreliable.pendingPlacement).toBeNull();
    expect(unreliable.state.synced).toBe(false);
    expect(unreliable.state.status).toBe('idle');
    expect(unreliable.state.statusMessage).toBe('Esperando una lectura fiable…');
    expect(unreliable.state.fen).toBe(START_FEN);
    expect(unreliable.state.confidence).toBe(0.3);

    const implausible = tracker.ingest(makeRead('8/8/8/8/8/8/8/8', { confidence: 0.2 }));
    expect(implausible.committed).toBe(false);
    expect(implausible.ignoredReason).toBe('implausible');
    expect(implausible.state.synced).toBe(false);
    expect(implausible.state.status).toBe('idle');
    expect(implausible.state.statusMessage).toBe('No reconozco un tablero válido');
    expect(implausible.state.confidence).toBe(0.2);

    // Una lectura buena después sí sincroniza de inmediato.
    const ok = tracker.ingest(makeRead(START_PLACEMENT, { orientation: 'black' }));
    expect(ok.committed).toBe(true);
    expect(ok.state.playerSide).toBe('b');
    expect(ok.state.status).toBe('synced');
  });

  it('opciones del constructor: lado manual, orientación, initialFen, synced y stableFrames', () => {
    const manual = new LiveGameTracker({ sideMode: 'manual', playerSide: 'b', orientation: 'white' });
    expect(manual.state.sideMode).toBe('manual');
    expect(manual.state.playerSide).toBe('b');
    expect(manual.state.orientation).toBe('white');
    expect(manual.state.status).toBe('idle');

    // En modo auto, playerSide SIEMPRE se deriva de la orientación.
    const auto = new LiveGameTracker({ sideMode: 'auto', playerSide: 'w', orientation: 'black' });
    expect(auto.state.playerSide).toBe('b');

    const custom = new LiveGameTracker({ initialFen: ITALIAN_FEN, synced: true });
    expect(custom.state.fen).toBe(ITALIAN_FEN);
    expect(custom.state.turn).toBe('b');
    expect(custom.state.synced).toBe(true);
    expect(custom.state.status).toBe('synced');
    expect(custom.state.statusMessage).toBe('Sincronizado');
    expect(custom.getInitialFen()).toBe(ITALIAN_FEN);
    expect(custom.state.placement).toBe(placementOfFen(ITALIAN_FEN));

    const fallback = new LiveGameTracker({ initialFen: 'esto no es un fen' });
    expect(fallback.state.fen).toBe(START_FEN);

    const patient = new LiveGameTracker({ stableFrames: 3 });
    const first = firstSync(patient);
    expect(first.requiredConfirmations).toBe(3);
    const p = placementAfter(['e4']);
    const f1 = patient.ingest(makeRead(p));
    const f2 = patient.ingest(makeRead(p));
    expect(f1.confirmations).toBe(1);
    expect(f2.confirmations).toBe(2);
    expect(f2.committed).toBe(false);
    expect(f2.ignoredReason).toBe('unstable');
    expect(f2.state.status).toBe('searching');
    expect(f2.state.statusMessage).toBe('Leyendo jugada…');
    const f3 = patient.ingest(makeRead(p));
    expect(f3.committed).toBe(true);
    expect(f3.state.history).toHaveLength(1);

    const instant = new LiveGameTracker({ stableFrames: 1 });
    firstSync(instant);
    const one = instant.ingest(makeRead(p));
    expect(one.committed).toBe(true);
    expect(one.requiredConfirmations).toBe(1);
    expect(one.state.history).toHaveLength(1);
  });
});

/* -------------------------------------------------------------------------- */
/* 2. Detección de jugadas en vivo                                             */
/* -------------------------------------------------------------------------- */

describe('LiveGameTracker — detección de jugadas en vivo', () => {
  it('1.e4 y 1...e5 con stableFrames 2: la primera lectura no confirma, la segunda sí', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);

    const pE4 = placementAfter(['e4']);
    const pending = tracker.ingest(makeRead(pE4, { timestamp: 1000 }));
    expect(pending.committed).toBe(false);
    expect(pending.changed).toBe(false);
    expect(pending.ignoredReason).toBe('unstable');
    expect(pending.pendingPlacement).toBe(pE4);
    expect(pending.confirmations).toBe(1);
    expect(pending.requiredConfirmations).toBe(2);
    expect(pending.state.fen).toBe(START_FEN);
    expect(pending.state.history).toEqual([]);
    expect(pending.state.status).toBe('searching');
    expect(pending.state.statusMessage).toBe('Leyendo jugada…');
    expect(pending.state.lastMove).toBeNull();

    const committedE4 = tracker.ingest(makeRead(pE4, { timestamp: 1000 }));
    expect(committedE4.committed).toBe(true);
    expect(committedE4.changed).toBe(true);
    expect(committedE4.ignoredReason).toBeUndefined();
    expect(committedE4.pendingPlacement).toBeNull();
    expect(committedE4.confirmations).toBe(0);

    const s1 = committedE4.state;
    expect(s1.fen).toBe(fenAfter(['e4']));
    expect(s1.placement).toBe(pE4);
    expect(s1.turn).toBe('b');
    expect(s1.lastMove).toEqual({ from: 'e2', to: 'e4' });
    expect(s1.status).toBe('synced');
    expect(s1.statusMessage).toBe('Sincronizado');
    expect(s1.history).toHaveLength(1);
    expect(s1.history[0]).toMatchObject({
      ply: 0,
      san: 'e4',
      uci: 'e2e4',
      color: 'w',
      fenBefore: START_FEN,
      fenAfter: fenAfter(['e4']),
      from: 'e2',
      to: 'e4',
      piece: 'p',
      timestamp: 1000,
    });
    expect(s1.history[0]!.captured).toBeUndefined();
    expect(s1.history[0]!.promotion).toBeUndefined();

    const pE5 = placementAfter(['e4', 'e5']);
    const pendingE5 = tracker.ingest(makeRead(pE5, { timestamp: 2000 }));
    expect(pendingE5.committed).toBe(false);
    expect(pendingE5.ignoredReason).toBe('unstable');
    expect(pendingE5.state.fen).toBe(fenAfter(['e4']));
    expect(pendingE5.state.history).toHaveLength(1);

    const committedE5 = tracker.ingest(makeRead(pE5, { timestamp: 2000 }));
    expect(committedE5.committed).toBe(true);
    expect(committedE5.changed).toBe(true);
    const s2 = committedE5.state;
    expect(s2.fen).toBe(fenAfter(['e4', 'e5']));
    expect(s2.placement).toBe(pE5);
    expect(s2.turn).toBe('w');
    expect(s2.lastMove).toEqual({ from: 'e7', to: 'e5' });
    expect(s2.history).toHaveLength(2);
    expect(s2.history[1]).toMatchObject({
      ply: 1,
      san: 'e5',
      uci: 'e7e5',
      color: 'b',
      fenBefore: fenAfter(['e4']),
      fenAfter: fenAfter(['e4', 'e5']),
      from: 'e7',
      to: 'e5',
      piece: 'p',
      timestamp: 2000,
    });
    expect(s2.history.map((r) => r.san)).toEqual(['e4', 'e5']);
  });

  it('enroque: 1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.O-O conserva derechos y SAN correctos', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);
    const sans = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O'];

    for (let i = 0; i < sans.length; i += 1) {
      const prefix = sans.slice(0, i + 1);
      const target = placementAfter(prefix);
      const { committed } = syncChange(tracker, target, 'white', 5000 + i);
      expect(committed.committed).toBe(true);
      expect(committed.changed).toBe(true);
      expect(committed.state.placement).toBe(target);
      expect(committed.state.fen).toBe(fenAfter(prefix));
      expect(committed.state.history.map((r) => r.san)).toEqual(prefix);
    }

    const state = tracker.state;
    expect(state.fen).toBe('r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 5 4');
    expect(state.fen).toBe(fenAfter(sans));
    expect(state.fen.split(' ')[2]).toBe('kq');
    expect(state.turn).toBe('b');
    expect(state.history).toHaveLength(7);
    expect(state.history.map((r) => r.ply)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(state.history.map((r) => r.color)).toEqual(['w', 'b', 'w', 'b', 'w', 'b', 'w']);
    expect(state.lastMove).toEqual({ from: 'e1', to: 'g1' });
    expect(state.history[6]).toMatchObject({
      ply: 6,
      san: 'O-O',
      uci: 'e1g1',
      color: 'w',
      from: 'e1',
      to: 'g1',
      piece: 'k',
      timestamp: 5006,
    });
    // Cada registro enlaza con el siguiente.
    for (let i = 1; i < state.history.length; i += 1) {
      expect(state.history[i]!.fenBefore).toBe(state.history[i - 1]!.fenAfter);
    }
    expect(state.history[0]!.fenBefore).toBe(START_FEN);
    expect(state.history[6]!.fenAfter).toBe(state.fen);

    // La captura de alfil en c5 no otorga derechos de enroque a las blancas.
    expect(state.fen.split(' ')[2]).not.toContain('K');
    expect(state.fen.split(' ')[2]).toContain('k');
    expect(state.fen.split(' ')[2]).toContain('q');
  });

  it('en passant: 1.e4 a6 2.e5 d5 3.exd6 es una transición legal', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);
    playSequence(tracker, ['e4', 'a6', 'e5', 'd5']);

    const beforeCapture = tracker.state;
    expect(beforeCapture.fen.split(' ')[3]).toBe('d6');
    expect(beforeCapture.turn).toBe('w');

    const target = placementAfter(['e4', 'a6', 'e5', 'd5', 'exd6']);
    const { committed } = syncChange(tracker, target);
    const state = committed.state;
    expect(state.fen).toBe(fenAfter(['e4', 'a6', 'e5', 'd5', 'exd6']));
    expect(state.placement).toBe(target);
    expect(state.turn).toBe('b');
    expect(state.lastMove).toEqual({ from: 'e5', to: 'd6' });
    expect(state.history.map((r) => r.san)).toEqual(['e4', 'a6', 'e5', 'd5', 'exd6']);
    const last = state.history[4]!;
    expect(last).toMatchObject({ san: 'exd6', uci: 'e5d6', color: 'w', piece: 'p', captured: 'p', from: 'e5', to: 'd6' });
    // El peón negro de d5 desapareció y el blanco está en d6.
    const chess = new Chess(state.fen);
    expect(chess.get('d6')).toMatchObject({ color: 'w', type: 'p' });
    expect(chess.get('d5')).toBeUndefined();
  });

  it('promoción: a7-a8=Q+ en una sola jugada', () => {
    const tracker = new LiveGameTracker({ initialFen: PROMO_FEN });
    firstSync(tracker, PROMO_PLACEMENT);
    expect(tracker.state.turn).toBe('w');
    expect(tracker.state.fen).toBe(PROMO_FEN);

    const target = placementAfter(['a8=Q+'], PROMO_FEN);
    const { committed } = syncChange(tracker, target);
    const state = committed.state;
    expect(state.fen).toBe(fenAfter(['a8=Q+'], PROMO_FEN));
    expect(state.turn).toBe('b');
    expect(state.lastMove).toEqual({ from: 'a7', to: 'a8' });
    expect(state.history).toHaveLength(1);
    expect(state.history[0]).toMatchObject({
      ply: 0,
      san: 'a8=Q+',
      uci: 'a7a8q',
      color: 'w',
      piece: 'p',
      promotion: 'q',
      from: 'a7',
      to: 'a8',
    });
    expect(state.history[0]!.captured).toBeUndefined();
  });

  it('orientación negra en modo auto mantiene playerSide b tras las jugadas', () => {
    const tracker = new LiveGameTracker({ orientation: 'black' });
    firstSync(tracker, START_PLACEMENT, 'black');
    expect(tracker.state.playerSide).toBe('b');
    expect(tracker.state.turn).toBe('w');

    const first = tracker.ingest(makeRead(placementAfter(['e4']), { orientation: 'black' }));
    expect(first.committed).toBe(false);
    const second = tracker.ingest(makeRead(placementAfter(['e4']), { orientation: 'black' }));
    expect(second.committed).toBe(true);
    expect(second.state.playerSide).toBe('b');
    expect(second.state.orientation).toBe('black');
    expect(second.state.turn).toBe('b');
    expect(second.state.history[0]!.san).toBe('e4');

    const third = tracker.ingest(makeRead(placementAfter(['e4', 'e5']), { orientation: 'black' }));
    expect(third.committed).toBe(false);
    const fourth = tracker.ingest(makeRead(placementAfter(['e4', 'e5']), { orientation: 'black' }));
    expect(fourth.committed).toBe(true);
    expect(fourth.state.playerSide).toBe('b');
    expect(fourth.state.orientation).toBe('black');
    expect(fourth.state.turn).toBe('w');
    expect(fourth.state.fen).toBe(fenAfter(['e4', 'e5']));
    expect(fourth.state.history.map((r) => r.san)).toEqual(['e4', 'e5']);
  });

  it('salto de dos jugadas desde la posición inicial: BFS de 2 plies', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);

    const p = placementAfter(['e4', 'e5']);
    const pending = tracker.ingest(makeRead(p));
    expect(pending.committed).toBe(false);
    expect(pending.state.fen).toBe(START_FEN);

    const committed = tracker.ingest(makeRead(p));
    expect(committed.committed).toBe(true);
    expect(committed.changed).toBe(true);
    const state = committed.state;
    expect(state.fen).toBe(fenAfter(['e4', 'e5']));
    expect(state.placement).toBe(p);
    expect(state.turn).toBe('w');
    expect(state.history.map((r) => r.san)).toEqual(['e4', 'e5']);
    expect(state.history.map((r) => r.ply)).toEqual([0, 1]);
    expect(state.history.map((r) => r.color)).toEqual(['w', 'b']);
    expect(state.history[0]!.fenBefore).toBe(START_FEN);
    expect(state.history[1]!.fenBefore).toBe(state.history[0]!.fenAfter);
    expect(state.lastMove).toEqual({ from: 'e7', to: 'e5' });
    expect(state.status).toBe('synced');
    expect(state.statusMessage).toBe('Sincronizado');
  });

  it('salto de dos jugadas con enroque incluido (desde una posición ya sincronizada)', () => {
    const prefix = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'];
    const tracker = new LiveGameTracker();
    firstSync(tracker, placementAfter(prefix));
    expect(tracker.state.turn).toBe('w');

    const withCastle = [...prefix, 'O-O'];
    const target = placementAfter([...withCastle, 'Nf6']);
    const { pending, committed } = syncChange(tracker, target);
    expect(pending.state.history).toEqual([]);

    const state = committed.state;
    expect(state.history.map((r) => r.san)).toEqual(['O-O', 'Nf6']);
    expect(state.history.map((r) => r.ply)).toEqual([0, 1]);
    expect(state.history[0]).toMatchObject({ color: 'w', from: 'e1', to: 'g1', piece: 'k', uci: 'e1g1' });
    expect(state.history[1]).toMatchObject({ color: 'b', from: 'g8', to: 'f6', piece: 'n' });
    expect(key(state.fen)).toBe(key(fenAfter([...prefix, 'O-O', 'Nf6'])));
    expect(state.fen.split(' ')[2]).toBe('kq');
    expect(state.placement).toBe(target);
    // 6 plies + O-O (blancas) + Nf6 (negras) → vuelven a mover las blancas.
    expect(state.turn).toBe('w');
    expect(state.lastMove).toEqual({ from: 'g8', to: 'f6' });
    expect(state.status).toBe('synced');
  });

  it('tres plies de salto ya no son alcanzables en 2: resincroniza con turno inferido', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);

    const sans = ['e4', 'e5', 'Nf3'];
    const target = placementAfter(sans);
    const { committed } = syncChange(tracker, target);
    const state = committed.state;

    expect(state.status).toBe('resynced');
    expect(state.statusMessage).toBe('Posición resincronizada');
    expect(state.synced).toBe(true);
    expect(state.history).toEqual([]);
    expect(state.lastMove).toBeNull();
    expect(state.turn).toBe('b');
    expect(key(state.fen)).toBe(key(fenAfter(sans)));
    expect(state.fen).toBe(placementToFen(target, 'b'));
    expect(tracker.getInitialFen()).toBe(state.fen);

    // La siguiente lectura idéntica restaura el estado a 'synced'.
    const repeat = tracker.ingest(makeRead(target));
    expect(repeat.committed).toBe(false);
    expect(repeat.ignoredReason).toBe('same');
    expect(repeat.changed).toBe(false);
    expect(repeat.state.status).toBe('synced');
    expect(repeat.state.statusMessage).toBe('Sincronizado');
    expect(repeat.state.fen).toBe(state.fen);
  });

  it('salto complejo a medio juego: resincronización, historial limpio y turno correcto', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);

    // 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 4.Ba4 Nf6 → 8 plies, mueven las negras, turno blancas.
    const ruy = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6'];
    const target = placementAfter(ruy);
    const { pending, committed } = syncChange(tracker, target);
    expect(pending.state.fen).toBe(START_FEN);
    expect(pending.state.status).toBe('searching');

    const state = committed.state;
    expect(committed.committed).toBe(true);
    expect(committed.changed).toBe(true);
    expect(state.status).toBe('resynced');
    expect(state.statusMessage).toBe('Posición resincronizada');
    expect(state.synced).toBe(true);
    expect(state.history).toEqual([]);
    expect(state.lastMove).toBeNull();
    expect(state.placement).toBe(target);
    expect(state.turn).toBe('w');
    expect(state.fen).toBe(placementToFen(target, 'w'));
    expect(key(state.fen)).toBe(key(fenAfter(ruy)));
    expect(tracker.getInitialFen()).toBe(state.fen);

    // Después de resincronizar, las jugadas legales se vuelven a detectar.
    const pCastled = placementAfter([...ruy, 'O-O']);
    const { committed: castled } = syncChange(tracker, pCastled);
    expect(castled.state.status).toBe('synced');
    expect(castled.state.history.map((r) => r.san)).toEqual(['O-O']);
    expect(castled.state.turn).toBe('b');
    expect(castled.state.placement).toBe(pCastled);
    expect(castled.state.lastMove).toEqual({ from: 'e1', to: 'g1' });
  });

  it('resincronización infiere el turno cuando el último en mover fue el rival del turno actual', () => {
    // 1.e4 e5 2.Nf3 Nc6 3.Bb5: 5 plies desde el inicio, mueven las blancas → turno negras.
    const tracker = new LiveGameTracker();
    firstSync(tracker);
    const sans = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'];
    const target = placementAfter(sans);
    const { committed } = syncChange(tracker, target);
    const state = committed.state;
    expect(state.status).toBe('resynced');
    expect(state.turn).toBe('b');
    expect(state.fen).toBe(placementToFen(target, 'b'));
    expect(key(state.fen)).toBe(key(fenAfter(sans)));
    expect(inferLastMover(START_PLACEMENT, target, 'w')).toBe('w');
  });

  it('resincronización prioriza la restricción de jaque sobre la evidencia de piezas', () => {
    // 1.e4 d5 2.exd5 Qxd5 3.Nc3 Qe5+: las blancas están en jaque, luego deben mover ellas.
    const sans = ['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qe5+'];
    const target = placementAfter(sans);
    const realFen = fenAfter(sans);
    expect(realFen.split(' ')[1]).toBe('w');

    // La evidencia por casillas favorece a las blancas (6 cambios frente a 2),
    // pero el rey blanco está atacado: el turno legal es 'w' y el último en mover fue 'b'.
    expect(inferLastMover(START_PLACEMENT, target, 'w')).toBe('b');

    const tracker = new LiveGameTracker();
    firstSync(tracker);
    const { committed } = syncChange(tracker, target);
    const state = committed.state;
    expect(state.status).toBe('resynced');
    expect(state.turn).toBe('w');
    expect(state.fen).toBe(placementToFen(target, 'w'));
    expect(key(state.fen)).toBe(key(realFen));
    expect(new Chess(state.fen).inCheck()).toBe(true);
    expect(state.history).toEqual([]);
  });

  it('resincronización desde una posición intermedia usa la posición actual como referencia', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);
    playSequence(tracker, ['e4', 'e5']);

    // 1.e4 e5 2.Nf3 Nc6 3.Bb5 a6 (4 plies más): inalcanzable en 2 desde 1...e5.
    // La evidencia está empatada (4 y 4) → por defecto mueve el rival del turno
    // actual ('w'), es decir, las negras; tras 3...a6 vuelven a mover las blancas.
    const target = placementAfter(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']);
    const { committed } = syncChange(tracker, target);
    const state = committed.state;
    expect(state.status).toBe('resynced');
    expect(state.turn).toBe('w');
    expect(state.fen).toBe(placementToFen(target, 'w'));
    expect(key(state.fen)).toBe(key(fenAfter(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6'])));
    expect(state.history).toEqual([]);
    expect(tracker.getInitialFen()).toBe(state.fen);
  });

  it('partida nueva: volver a START_PLACEMENT reinicia la partida', () => {
    const tracker = new LiveGameTracker({ orientation: 'black' });
    firstSync(tracker, START_PLACEMENT, 'black');
    syncChange(tracker, placementAfter(['e4']), 'black');
    syncChange(tracker, placementAfter(['e4', 'e5']), 'black');
    expect(tracker.state.history).toHaveLength(2);
    expect(tracker.state.fen).toBe(fenAfter(['e4', 'e5']));

    const pending = tracker.ingest(makeRead(START_PLACEMENT, { orientation: 'black' }));
    expect(pending.committed).toBe(false);
    expect(pending.ignoredReason).toBe('unstable');
    expect(pending.state.history).toHaveLength(2);

    const committed = tracker.ingest(makeRead(START_PLACEMENT, { orientation: 'black' }));
    expect(committed.committed).toBe(true);
    expect(committed.changed).toBe(true);
    expect(committed.ignoredReason).toBeUndefined();
    const state = committed.state;
    expect(state.fen).toBe(START_FEN);
    expect(state.placement).toBe(START_PLACEMENT);
    expect(state.turn).toBe('w');
    expect(state.history).toEqual([]);
    expect(state.lastMove).toBeNull();
    expect(state.synced).toBe(true);
    expect(state.orientation).toBe('black');
    expect(state.sideMode).toBe('auto');
    expect(state.playerSide).toBe('b');
    expect(state.status).toBe('synced');
    expect(state.statusMessage).toBe('Sincronizado');
    expect(tracker.getInitialFen()).toBe(START_FEN);

    // La partida nueva vuelve a detectar jugadas desde cero.
    syncChange(tracker, placementAfter(['d4']), 'black');
    expect(tracker.state.history.map((r) => r.san)).toEqual(['d4']);
    expect(tracker.state.fen).toBe(fenAfter(['d4']));
  });

  it('primera sincronización en medio juego con negras: turno del jugador y luego transiciones legales', () => {
    const tracker = new LiveGameTracker(); // auto
    const pE4 = placementAfter(['e4']);
    const first = firstSync(tracker, pE4, 'black');
    expect(first.state.playerSide).toBe('b');
    expect(first.state.turn).toBe('b');
    expect(first.state.fen).toBe(placementToFen(pE4, 'b'));
    expect(first.state.history).toEqual([]);

    // 1...e5 se reconoce como transición legal de 1 ply.
    const pE5 = placementAfter(['e4', 'e5']);
    const { committed } = syncChange(tracker, pE5, 'black');
    const state = committed.state;
    expect(state.history.map((r) => r.san)).toEqual(['e5']);
    expect(state.history[0]).toMatchObject({ ply: 0, color: 'b', from: 'e7', to: 'e5', piece: 'p' });
    expect(state.turn).toBe('w');
    expect(state.placement).toBe(pE5);
    expect(state.status).toBe('synced');

    // 2.Nf3 también.
    const pNf3 = placementAfter(['e4', 'e5', 'Nf3']);
    const { committed: next } = syncChange(tracker, pNf3, 'black');
    expect(next.state.history.map((r) => r.san)).toEqual(['e5', 'Nf3']);
    expect(next.state.turn).toBe('b');
    expect(next.state.fen.split(' ')[2]).toBe('KQkq');
  });

  it('si el turno asumido en la primera sincronización no era el real, se autocorrige', () => {
    const tracker = new LiveGameTracker(); // auto, orientación blanca → playerSide 'w'
    const pE4 = placementAfter(['e4']);
    const first = firstSync(tracker, pE4);
    expect(first.state.turn).toBe('w'); // suposición: es turno del jugador
    expect(first.state.history).toEqual([]);

    // En realidad jugaron las negras: 1...e5 no es alcanzable desde el turno 'w'.
    const pE5 = placementAfter(['e4', 'e5']);
    const { committed } = syncChange(tracker, pE5);
    const state = committed.state;
    expect(state.status).toBe('resynced');
    expect(state.turn).toBe('w'); // tras 1...e5 mueven las blancas
    expect(state.fen).toBe(placementToFen(pE5, 'w'));
    expect(state.history).toEqual([]);

    // Y la siguiente jugada de las blancas vuelve a entrar por transición legal.
    const pNf3 = placementAfter(['e4', 'e5', 'Nf3']);
    const { committed: next } = syncChange(tracker, pNf3);
    expect(next.state.status).toBe('synced');
    expect(next.state.history.map((r) => r.san)).toEqual(['Nf3']);
    expect(next.state.turn).toBe('b');
  });
});

/* -------------------------------------------------------------------------- */
/* 3. Ruido, filtrado y estabilidad                                            */
/* -------------------------------------------------------------------------- */

describe('LiveGameTracker — ruido y filtrado', () => {
  it('un fotograma no fiable entre dos válidos reinicia la confirmación', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);
    const pE4 = placementAfter(['e4']);

    const first = tracker.ingest(makeRead(pE4));
    expect(first.confirmations).toBe(1);
    expect(first.pendingPlacement).toBe(pE4);

    const noise = tracker.ingest(makeRead(pE4, { reliable: false, confidence: 0.35 }));
    expect(noise.committed).toBe(false);
    expect(noise.changed).toBe(false);
    expect(noise.ignoredReason).toBe('unreliable');
    expect(noise.pendingPlacement).toBeNull();
    expect(noise.confirmations).toBe(0);
    expect(noise.state.fen).toBe(START_FEN);
    expect(noise.state.status).toBe('unstable');
    expect(noise.state.statusMessage).toBe('Lectura poco fiable, mantengo la última posición');
    expect(noise.state.confidence).toBe(0.35);

    const again = tracker.ingest(makeRead(pE4));
    expect(again.committed).toBe(false);
    expect(again.ignoredReason).toBe('unstable');
    expect(again.confirmations).toBe(1);
    expect(again.pendingPlacement).toBe(pE4);
    expect(again.state.fen).toBe(START_FEN);
    expect(again.state.status).toBe('searching');
    expect(again.state.history).toEqual([]);

    const confirm = tracker.ingest(makeRead(pE4));
    expect(confirm.committed).toBe(true);
    expect(confirm.state.history.map((r) => r.san)).toEqual(['e4']);
    expect(confirm.state.fen).toBe(fenAfter(['e4']));
  });

  it('un candidato distinto reinicia las confirmaciones (no acumula entre placements)', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);
    const pE4 = placementAfter(['e4']);
    const pE4E5 = placementAfter(['e4', 'e5']);

    const c1 = tracker.ingest(makeRead(pE4));
    expect(c1.pendingPlacement).toBe(pE4);
    expect(c1.confirmations).toBe(1);

    const c2 = tracker.ingest(makeRead(pE4E5));
    expect(c2.committed).toBe(false);
    expect(c2.ignoredReason).toBe('unstable');
    expect(c2.pendingPlacement).toBe(pE4E5);
    expect(c2.confirmations).toBe(1);
    expect(c2.state.fen).toBe(START_FEN);

    const backToE4 = tracker.ingest(makeRead(pE4));
    expect(backToE4.committed).toBe(false);
    expect(backToE4.ignoredReason).toBe('unstable');
    expect(backToE4.pendingPlacement).toBe(pE4);
    expect(backToE4.confirmations).toBe(1);
    expect(backToE4.state.fen).toBe(START_FEN);
    expect(backToE4.state.history).toEqual([]);

    const confirmed = tracker.ingest(makeRead(pE4));
    expect(confirmed.committed).toBe(true);
    expect(confirmed.state.history.map((r) => r.san)).toEqual(['e4']);
    expect(confirmed.state.fen).toBe(fenAfter(['e4']));
  });

  it('un fotograma no fiable se ignora sin cambiar el fen y se recupera con el siguiente bueno', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);
    playSequence(tracker, ['e4', 'e5']);
    const before = tracker.state;

    const noisePlacement = placementAfter(['d4', 'd5', 'c4']);
    const noise = tracker.ingest(
      makeRead(noisePlacement, { reliable: false, orientation: 'black', confidence: 0.25 }),
    );
    expect(noise.committed).toBe(false);
    expect(noise.changed).toBe(false);
    expect(noise.ignoredReason).toBe('unreliable');
    expect(noise.pendingPlacement).toBeNull();
    expect(noise.confirmations).toBe(0);
    expect(noise.state.fen).toBe(before.fen);
    expect(noise.state.placement).toBe(before.placement);
    expect(noise.state.turn).toBe('w');
    expect(noise.state.history).toEqual(before.history);
    expect(noise.state.lastMove).toEqual(before.lastMove);
    expect(noise.state.confidence).toBe(0.25);
    expect(noise.state.status).toBe('unstable');
    expect(noise.state.statusMessage).toBe('Lectura poco fiable, mantengo la última posición');
    // Una lectura no fiable no cambia la orientación ni el lado.
    expect(noise.state.orientation).toBe('white');
    expect(noise.state.playerSide).toBe('w');

    const good = tracker.ingest(makeRead(before.placement, { confidence: 0.97 }));
    expect(good.committed).toBe(false);
    expect(good.changed).toBe(false);
    expect(good.ignoredReason).toBe('same');
    expect(good.state.fen).toBe(before.fen);
    expect(good.state.confidence).toBe(0.97);
    expect(good.state.status).toBe('synced');
    expect(good.state.statusMessage).toBe('Sincronizado');
    expect(good.pendingPlacement).toBeNull();
    expect(good.confirmations).toBe(0);
  });

  it('un placement duplicado devuelve same y no cambia la posición', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker, START_PLACEMENT, 'black');
    expect(tracker.state.playerSide).toBe('b');

    const dup = tracker.ingest(makeRead(START_PLACEMENT, { orientation: 'black', confidence: 0.91 }));
    expect(dup.committed).toBe(false);
    expect(dup.changed).toBe(false);
    expect(dup.ignoredReason).toBe('same');
    expect(dup.pendingPlacement).toBeNull();
    expect(dup.confirmations).toBe(0);
    expect(dup.state.fen).toBe(START_FEN);
    expect(dup.state.history).toEqual([]);
    expect(dup.state.confidence).toBe(0.91);
    expect(dup.state.status).toBe('synced');
    expect(dup.state.statusMessage).toBe('Sincronizado');
  });

  it('un fotograma igual a la posición actual cancela el candidato pendiente', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);
    const pE4 = placementAfter(['e4']);

    expect(tracker.ingest(makeRead(pE4)).confirmations).toBe(1);
    const back = tracker.ingest(makeRead(START_PLACEMENT));
    expect(back.ignoredReason).toBe('same');
    expect(back.pendingPlacement).toBeNull();
    expect(back.confirmations).toBe(0);
    expect(back.state.status).toBe('synced');

    // El candidato vuelve a empezar desde 1.
    const again = tracker.ingest(makeRead(pE4));
    expect(again.committed).toBe(false);
    expect(again.confirmations).toBe(1);
    const done = tracker.ingest(makeRead(pE4));
    expect(done.committed).toBe(true);
    expect(done.state.history.map((r) => r.san)).toEqual(['e4']);
  });

  it('placements inválidos o poco plausibles se rechazan como implausible', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);
    const pE4 = placementAfter(['e4']);
    expect(tracker.ingest(makeRead(pE4)).confirmations).toBe(1);
    const baseFen = START_FEN;

    const badReads: Array<Partial<TrackerRead> & { placement: string }> = [
      { placement: '8/8/8/8/8/8/8/8' }, // sin reyes
      { placement: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKKNR' }, // dos reyes blancos
      { placement: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBN' }, // 7 filas... (falta una)
      { placement: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNX' }, // pieza inválida
      { placement: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQ1BNR' }, // fila incompleta
      { placement: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR/8' }, // 9 filas
      { placement: 'rnbqkbnr/pppppppp/44/8/8/8/PPPPPPPP/RNBQKBNR' }, // dígitos consecutivos
      { placement: '' },
      { placement: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR', plausible: false }, // fenshot lo considera imposible
    ];

    for (const bad of badReads) {
      const update = tracker.ingest(makeRead(bad.placement, { confidence: 0.4, ...bad }));
      expect(update.committed).toBe(false);
      expect(update.changed).toBe(false);
      expect(update.ignoredReason).toBe('implausible');
      expect(update.pendingPlacement).toBeNull();
      expect(update.confirmations).toBe(0);
      expect(update.state.fen).toBe(baseFen);
      expect(update.state.history).toEqual([]);
      expect(update.state.status).toBe('unstable');
      expect(update.state.statusMessage).toBe('No reconozco un tablero válido');
      expect(update.state.confidence).toBe(0.4);
    }

    // El candidato pendiente quedó cancelado: hacen falta dos lecturas nuevas.
    const again = tracker.ingest(makeRead(pE4));
    expect(again.committed).toBe(false);
    expect(again.confirmations).toBe(1);
    const confirmed = tracker.ingest(makeRead(pE4));
    expect(confirmed.committed).toBe(true);
    expect(confirmed.state.history.map((r) => r.san)).toEqual(['e4']);
  });

  it('un cambio de orientación con el mismo placement devuelve same pero changed en modo auto', () => {
    const tracker = new LiveGameTracker(); // auto, orientación blanca
    firstSync(tracker, START_PLACEMENT, 'white');
    expect(tracker.state.playerSide).toBe('w');

    const flipped = tracker.ingest(makeRead(START_PLACEMENT, { orientation: 'black' }));
    expect(flipped.committed).toBe(false);
    expect(flipped.changed).toBe(true); // playerSide pasó de 'w' a 'b'
    expect(flipped.ignoredReason).toBe('same');
    expect(flipped.state.orientation).toBe('black');
    expect(flipped.state.playerSide).toBe('b');
    expect(flipped.state.fen).toBe(START_FEN);
    expect(flipped.state.turn).toBe('w');
    expect(flipped.state.history).toEqual([]);

    // En modo manual la orientación también cambia con los fotogramas,
    // pero playerSide no: changed debe ser false.
    tracker.setPlayerSide('w');
    const manualFlip = tracker.ingest(makeRead(START_FEN.split(' ')[0]!, { orientation: 'white' }));
    expect(manualFlip.ignoredReason).toBe('same');
    expect(manualFlip.changed).toBe(false);
    expect(manualFlip.state.orientation).toBe('white');
    expect(manualFlip.state.playerSide).toBe('w');
    expect(manualFlip.state.sideMode).toBe('manual');
  });
});

/* -------------------------------------------------------------------------- */
/* 4. forceSync                                                                */
/* -------------------------------------------------------------------------- */

describe('LiveGameTracker — forceSync', () => {
  it('acepta una lectura no fiable con reyes válidos, aplica orientación y fija el turno', () => {
    const tracker = new LiveGameTracker(); // auto, sin sincronizar
    const target = placementAfter(['e4', 'e5', 'Nf3', 'Nc6']);
    const update = tracker.forceSync(
      makeRead(target, { orientation: 'black', reliable: false, plausible: false, confidence: 0.2 }),
    );

    expect(update.committed).toBe(true);
    expect(update.changed).toBe(true);
    expect(update.ignoredReason).toBeUndefined();
    expect(update.pendingPlacement).toBeNull();
    expect(update.confirmations).toBe(0);
    const state = update.state;
    expect(state.synced).toBe(true);
    expect(state.orientation).toBe('black');
    expect(state.playerSide).toBe('b');
    expect(state.sideMode).toBe('auto');
    // Placement no inicial → primer turno para el jugador (negras).
    expect(state.turn).toBe('b');
    expect(state.fen).toBe(placementToFen(target, 'b'));
    expect(state.history).toEqual([]);
    expect(state.status).toBe('synced');
    expect(state.statusMessage).toBe('Sincronizado');
    expect(state.confidence).toBe(0.2);
    expect(tracker.getInitialFen()).toBe(state.fen);

    // A partir de aquí, las jugadas legales se detectan con normalidad:
    // con el turno en negras, ...Bc5 es una transición legal de 1 ply.
    const baseFen = placementToFen(target, 'b');
    const target2 = placementOfFen(fenAfter(['Bc5'], baseFen));
    const pending = tracker.ingest(makeRead(target2, { orientation: 'black' }));
    expect(pending.committed).toBe(false);
    const committed = tracker.ingest(makeRead(target2, { orientation: 'black' }));
    expect(committed.committed).toBe(true);
    expect(committed.state.history.map((r) => r.san)).toEqual(['Bc5']);
    expect(committed.state.fen).toBe(fenAfter(['Bc5'], baseFen));
    expect(committed.state.turn).toBe('w');
    expect(committed.state.playerSide).toBe('b');
    expect(committed.state.status).toBe('synced');
  });

  it('forceSync con placement inválido no cambia nada', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);
    const before = tracker.state;

    const bad = tracker.forceSync(makeRead('8/8/8/8/8/8/8/8', { reliable: false, confidence: 0.1 }));
    expect(bad.committed).toBe(false);
    expect(bad.changed).toBe(false);
    expect(bad.ignoredReason).toBe('implausible');
    expect(bad.state.fen).toBe(before.fen);
    expect(bad.state.history).toEqual(before.history);
    expect(bad.state.status).toBe('unstable');
    expect(bad.state.statusMessage).toBe('No reconozco un tablero válido');
    expect(bad.state.confidence).toBe(0.1);
  });

  it('forceSync ya sincronizado: una jugada legal se acepta como transición', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);
    const pE4 = placementAfter(['e4']);

    const update = tracker.forceSync(makeRead(pE4, { reliable: false, confidence: 0.4, timestamp: 777 }));
    expect(update.committed).toBe(true);
    expect(update.changed).toBe(true);
    expect(update.state.fen).toBe(fenAfter(['e4']));
    expect(update.state.turn).toBe('b');
    expect(update.state.status).toBe('synced');
    expect(update.state.statusMessage).toBe('Sincronizado');
    expect(update.state.history).toHaveLength(1);
    expect(update.state.history[0]).toMatchObject({ san: 'e4', timestamp: 777, ply: 0 });
  });

  it('forceSync ya sincronizado con salto grande resincroniza y respeta orientación/lado', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker, START_PLACEMENT, 'white');

    const sans = ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Bg5', 'Be7', 'e3', 'O-O'];
    const target = placementAfter(sans);
    const update = tracker.forceSync(makeRead(target, { orientation: 'black', reliable: false }));
    const state = update.state;

    expect(update.committed).toBe(true);
    expect(update.changed).toBe(true);
    expect(state.status).toBe('resynced');
    expect(state.statusMessage).toBe('Posición resincronizada');
    expect(state.orientation).toBe('black');
    expect(state.playerSide).toBe('b');
    expect(state.history).toEqual([]);
    expect(state.lastMove).toBeNull();
    // Tras ...O-O (negras) mueven las blancas.
    expect(state.turn).toBe('w');
    expect(state.fen).toBe(placementToFen(target, 'w'));
    expect(key(state.fen)).toBe(key(fenAfter(sans)));
    expect(tracker.getInitialFen()).toBe(state.fen);
  });

  it('forceSync con el mismo placement ya sincronizado devuelve same', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);
    const update = tracker.forceSync(makeRead(START_PLACEMENT, { reliable: false, confidence: 0.5 }));
    expect(update.committed).toBe(false);
    expect(update.changed).toBe(false);
    expect(update.ignoredReason).toBe('same');
    expect(update.state.fen).toBe(START_FEN);
    expect(update.state.status).toBe('synced');
  });
});

/* -------------------------------------------------------------------------- */
/* 5. Uso manual                                                               */
/* -------------------------------------------------------------------------- */

describe('LiveGameTracker — uso manual', () => {
  it('loadFen válido e inválido', () => {
    const tracker = new LiveGameTracker();
    expect(tracker.loadFen(ITALIAN_FEN)).toBe(true);
    const state = tracker.state;
    expect(state.synced).toBe(true);
    expect(state.fen).toBe(ITALIAN_FEN);
    expect(state.placement).toBe(placementOfFen(ITALIAN_FEN));
    expect(state.turn).toBe('b');
    expect(state.history).toEqual([]);
    expect(state.lastMove).toBeNull();
    expect(state.status).toBe('synced');
    expect(state.statusMessage).toBe('Sincronizado');
    expect(tracker.getInitialFen()).toBe(ITALIAN_FEN);
    // En modo auto con orientación blanca, playerSide sigue siendo 'w'.
    expect(state.playerSide).toBe('w');
    expect(state.sideMode).toBe('auto');

    // FEN inválido: false y estado intacto (incluido updatedAt).
    const before = tracker.state;
    expect(tracker.loadFen('no es un fen')).toBe(false);
    expect(tracker.loadFen('')).toBe(false);
    expect(tracker.loadFen('8/8/8/8/8/8/8/8 w - - 0 1')).toBe(false); // sin reyes
    expect(tracker.loadFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 0')).toBe(false); // fullmove 0
    expect(tracker.loadFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x KQkq - 0 1')).toBe(false); // turno inválido
    expect(tracker.state).toEqual(before);
  });

  it('loadFen aplica opciones de lado, modo y orientación', () => {
    const custom = '4k3/8/8/8/8/8/8/4K3 w - - 0 1';

    const t1 = new LiveGameTracker();
    expect(t1.loadFen(custom, { playerSide: 'b', orientation: 'black', sideMode: 'manual' })).toBe(true);
    expect(t1.state.sideMode).toBe('manual');
    expect(t1.state.playerSide).toBe('b');
    expect(t1.state.orientation).toBe('black');

    // playerSide explícito sin sideMode implica modo manual.
    const t2 = new LiveGameTracker();
    expect(t2.loadFen(custom, { playerSide: 'b' })).toBe(true);
    expect(t2.state.sideMode).toBe('manual');
    expect(t2.state.playerSide).toBe('b');
    expect(t2.state.orientation).toBe('white');

    // Modo auto: playerSide se deriva de la orientación.
    const t3 = new LiveGameTracker();
    expect(t3.loadFen(custom, { orientation: 'black', sideMode: 'auto', playerSide: 'w' })).toBe(true);
    expect(t3.state.sideMode).toBe('auto');
    expect(t3.state.orientation).toBe('black');
    expect(t3.state.playerSide).toBe('b');

    // keepOrientation conserva la orientación actual e ignora la indicada.
    const t4 = new LiveGameTracker({ orientation: 'black' });
    expect(t4.loadFen(custom, { keepOrientation: true, orientation: 'white' })).toBe(true);
    expect(t4.state.orientation).toBe('black');
    expect(t4.state.playerSide).toBe('b');
    expect(t4.state.sideMode).toBe('auto');

    // sideMode manual sin playerSide conserva el lado actual.
    const t5 = new LiveGameTracker({ orientation: 'black' });
    expect(t5.loadFen(custom, { sideMode: 'manual' })).toBe(true);
    expect(t5.state.sideMode).toBe('manual');
    expect(t5.state.playerSide).toBe('b');

    // Cambiar de orientación con keepOrientation: false y modo manual no toca el lado.
    const t6 = new LiveGameTracker({ sideMode: 'manual', playerSide: 'b', orientation: 'black' });
    expect(t6.loadFen(custom, { orientation: 'white' })).toBe(true);
    expect(t6.state.orientation).toBe('white');
    expect(t6.state.playerSide).toBe('b');
    expect(t6.state.sideMode).toBe('manual');
  });

  it('loadFen limpia historial, pendientes y lastMove', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);
    playSequence(tracker, ['e4', 'e5']);
    const pNf3 = placementAfter(['e4', 'e5', 'Nf3']);
    expect(tracker.ingest(makeRead(pNf3)).confirmations).toBe(1);

    // Volver a cargar la posición inicial también cancela el candidato pendiente.
    expect(tracker.loadFen(START_FEN)).toBe(true);
    expect(tracker.state.history).toEqual([]);
    expect(tracker.state.lastMove).toBeNull();
    expect(tracker.state.fen).toBe(START_FEN);
    expect(tracker.state.status).toBe('synced');
    expect(tracker.getInitialFen()).toBe(START_FEN);

    const pE4 = placementAfter(['e4']);
    const candidate = tracker.ingest(makeRead(pE4));
    expect(candidate.committed).toBe(false);
    expect(candidate.confirmations).toBe(1);
    expect(candidate.pendingPlacement).toBe(pE4);
  });

  it('makeMove acepta SAN y objeto from/to, y rechaza jugadas ilegales con null', () => {
    const tracker = new LiveGameTracker();
    expect(tracker.loadFen(START_FEN)).toBe(true);

    const e4 = tracker.makeMove('e4');
    expect(e4).not.toBeNull();
    expect(e4).toMatchObject({
      ply: 0,
      san: 'e4',
      uci: 'e2e4',
      color: 'w',
      fenBefore: START_FEN,
      fenAfter: fenAfter(['e4']),
      from: 'e2',
      to: 'e4',
      piece: 'p',
    });
    expect(e4!.captured).toBeUndefined();
    expect(e4!.promotion).toBeUndefined();
    expect(typeof e4!.timestamp).toBe('number');

    let state = tracker.state;
    expect(state.fen).toBe(fenAfter(['e4']));
    expect(state.turn).toBe('b');
    expect(state.placement).toBe(placementAfter(['e4']));
    expect(state.lastMove).toEqual({ from: 'e2', to: 'e4' });
    expect(state.history).toHaveLength(1);
    expect(state.synced).toBe(true);
    expect(state.status).toBe('synced');
    expect(state.statusMessage).toBe('Sincronizado');
    expect(tracker.getInitialFen()).toBe(START_FEN);

    const e5 = tracker.makeMove({ from: 'e7', to: 'e5' });
    expect(e5).toMatchObject({
      ply: 1,
      san: 'e5',
      uci: 'e7e5',
      color: 'b',
      fenBefore: fenAfter(['e4']),
      fenAfter: fenAfter(['e4', 'e5']),
      from: 'e7',
      to: 'e5',
      piece: 'p',
    });

    const nf3 = tracker.makeMove('Nf3');
    expect(nf3).toMatchObject({ ply: 2, san: 'Nf3', uci: 'g1f3', color: 'w', piece: 'n', from: 'g1', to: 'f3' });

    state = tracker.state;
    expect(state.fen).toBe(fenAfter(['e4', 'e5', 'Nf3']));
    expect(state.history.map((r) => r.san)).toEqual(['e4', 'e5', 'Nf3']);
    expect(state.lastMove).toEqual({ from: 'g1', to: 'f3' });

    // Ilegales: null y estado intacto.
    const snapshot = tracker.state;
    expect(tracker.makeMove('e4')).toBeNull(); // casilla ocupada / SAN ilegal
    expect(tracker.makeMove({ from: 'a1', to: 'a8' })).toBeNull();
    expect(tracker.makeMove({ from: 'e8', to: 'e6' })).toBeNull(); // el rey no salta dos casillas
    expect(tracker.makeMove('')).toBeNull();
    expect(tracker.makeMove('  ')).toBeNull();
    expect(tracker.makeMove('D4')).toBeNull(); // pieza inexistente
    expect(tracker.state).toEqual(snapshot);

    // Turno de las negras: una captura inexistente es ilegal; Nc6 sí es legal.
    expect(tracker.makeMove('Nxe5')).toBeNull();
    expect(tracker.state).toEqual(snapshot);
    expect(tracker.makeMove('Nc6')).toMatchObject({ ply: 3, san: 'Nc6', uci: 'b8c6', piece: 'n', color: 'b' });
    expect(tracker.state.turn).toBe('w');
    expect(tracker.state.lastMove).toEqual({ from: 'b8', to: 'c6' });
  });

  it('makeMove con promoción por SAN y por objeto', () => {
    const bySan = new LiveGameTracker();
    bySan.loadFen(PROMO_FEN);
    const q = bySan.makeMove('a8=Q+');
    expect(q).toMatchObject({
      ply: 0,
      san: 'a8=Q+',
      uci: 'a7a8q',
      color: 'w',
      piece: 'p',
      promotion: 'q',
      from: 'a7',
      to: 'a8',
      fenBefore: PROMO_FEN,
      fenAfter: fenAfter(['a8=Q+'], PROMO_FEN),
    });
    expect(bySan.state.fen).toBe(fenAfter(['a8=Q+'], PROMO_FEN));
    expect(bySan.state.turn).toBe('b');

    const byObject = new LiveGameTracker();
    byObject.loadFen(PROMO_FEN);
    const n = byObject.makeMove({ from: 'a7', to: 'a8', promotion: 'n' });
    expect(n).toMatchObject({ san: 'a8=N', uci: 'a7a8n', promotion: 'n', piece: 'p', color: 'w' });
    expect(byObject.state.fen).toBe(fenAfter(['a8=N'], PROMO_FEN));

    // Promoción sin indicar pieza: ilegal.
    const missing = new LiveGameTracker();
    missing.loadFen(PROMO_FEN);
    expect(missing.makeMove({ from: 'a7', to: 'a8' })).toBeNull();
    expect(missing.state.fen).toBe(PROMO_FEN);
  });

  it('makeMove marca el tracker como sincronizado aunque no lo estuviera', () => {
    const tracker = new LiveGameTracker();
    expect(tracker.state.synced).toBe(false);
    const move = tracker.makeMove('d4');
    expect(move).not.toBeNull();
    expect(tracker.state.synced).toBe(true);
    expect(tracker.state.status).toBe('synced');
    expect(tracker.state.statusMessage).toBe('Sincronizado');
    expect(tracker.state.fen).toBe(fenAfter(['d4']));
    expect(tracker.getInitialFen()).toBe(START_FEN);
  });

  it('undo deshace jugadas manuales y restaura fen, turno, lastMove e historial', () => {
    const tracker = new LiveGameTracker();
    tracker.loadFen(START_FEN);
    tracker.makeMove('e4');
    tracker.makeMove('e5');
    tracker.makeMove('Nf3');

    const removed1 = tracker.undo();
    expect(removed1).toMatchObject({ san: 'Nf3', ply: 2, uci: 'g1f3' });
    let state = tracker.state;
    expect(state.fen).toBe(fenAfter(['e4', 'e5']));
    expect(state.turn).toBe('w');
    expect(state.history.map((r) => r.san)).toEqual(['e4', 'e5']);
    expect(state.lastMove).toEqual({ from: 'e7', to: 'e5' });
    expect(state.placement).toBe(placementAfter(['e4', 'e5']));
    expect(tracker.getInitialFen()).toBe(START_FEN);

    const removed2 = tracker.undo();
    expect(removed2).toMatchObject({ san: 'e5', ply: 1 });
    state = tracker.state;
    expect(state.fen).toBe(fenAfter(['e4']));
    expect(state.turn).toBe('b');
    expect(state.history.map((r) => r.san)).toEqual(['e4']);
    expect(state.lastMove).toEqual({ from: 'e2', to: 'e4' });

    const removed3 = tracker.undo();
    expect(removed3).toMatchObject({ san: 'e4', ply: 0 });
    state = tracker.state;
    expect(state.fen).toBe(START_FEN);
    expect(state.turn).toBe('w');
    expect(state.history).toEqual([]);
    expect(state.lastMove).toBeNull();
    expect(state.status).toBe('synced');
    expect(state.statusMessage).toBe('Sincronizado');

    // Sin historial no hay nada que deshacer.
    expect(tracker.undo()).toBeNull();
    expect(tracker.state).toEqual(state);
  });

  it('undo funciona con jugadas detectadas en vivo y devuelve el registro eliminado', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);
    playSequence(tracker, ['e4', 'e5', 'Nf3']);

    const removed = tracker.undo();
    expect(removed).toMatchObject({ san: 'Nf3', color: 'w', ply: 2, from: 'g1', to: 'f3' });
    const state = tracker.state;
    expect(state.fen).toBe(fenAfter(['e4', 'e5']));
    expect(state.placement).toBe(placementAfter(['e4', 'e5']));
    expect(state.history.map((r) => r.san)).toEqual(['e4', 'e5']);
    expect(state.lastMove).toEqual({ from: 'e7', to: 'e5' });
    expect(state.turn).toBe('w');

    // El estado vivo sigue siendo utilizable tras deshacer: 2.Nc3 de nuevo.
    const pNc3 = placementAfter(['e4', 'e5', 'Nc3']);
    const { committed } = syncChange(tracker, pNc3);
    expect(committed.state.history.map((r) => r.san)).toEqual(['e4', 'e5', 'Nc3']);
    expect(committed.state.history[2]!.ply).toBe(2);
    expect(committed.state.fen).toBe(fenAfter(['e4', 'e5', 'Nc3']));
  });

  it('undo devuelve null si el historial está vacío (posición cargada o resincronizada)', () => {
    const manual = new LiveGameTracker();
    manual.loadFen(ITALIAN_FEN);
    expect(manual.undo()).toBeNull();
    expect(manual.state.fen).toBe(ITALIAN_FEN);

    const live = new LiveGameTracker();
    firstSync(live);
    syncChange(live, placementAfter(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6']));
    expect(live.state.status).toBe('resynced');
    expect(live.state.history).toEqual([]);
    const before = live.state;
    expect(live.undo()).toBeNull();
    expect(live.state).toEqual(before);
  });

  it('undo parte del FEN inicial cargado (no de START_FEN) y conserva enriquecimientos', () => {
    const tracker = new LiveGameTracker();
    tracker.loadFen(ITALIAN_FEN);
    tracker.makeMove('Bc5');
    tracker.makeMove('c3');
    expect(tracker.state.fen).toBe(fenAfter(['Bc5', 'c3'], ITALIAN_FEN));

    // El store enriquece clasificaciones y las sincroniza con setHistory.
    const enriched = tracker.state.history;
    enriched[0]!.classification = 'best';
    enriched[0]!.opening = 'Apertura Italiana';
    enriched[1]!.classification = 'inaccuracy';
    enriched[1]!.lossP = 0.4;
    tracker.setHistory(enriched, tracker.state.fen);

    const removed = tracker.undo();
    expect(removed).toMatchObject({ san: 'c3', ply: 1, classification: 'inaccuracy', lossP: 0.4 });
    const state = tracker.state;
    expect(state.fen).toBe(fenAfter(['Bc5'], ITALIAN_FEN));
    expect(state.turn).toBe('w');
    expect(state.history).toHaveLength(1);
    expect(state.history[0]).toMatchObject({ san: 'Bc5', classification: 'best', opening: 'Apertura Italiana' });
    expect(state.lastMove).toEqual({ from: 'f8', to: 'c5' });
    expect(tracker.getInitialFen()).toBe(ITALIAN_FEN);

    const last = tracker.undo();
    expect(last).toMatchObject({ san: 'Bc5', ply: 0, classification: 'best' });
    expect(tracker.state.fen).toBe(ITALIAN_FEN);
    expect(tracker.state.history).toEqual([]);
    expect(tracker.state.lastMove).toBeNull();
    expect(tracker.undo()).toBeNull();
  });

  it('undo limpia el candidato pendiente', () => {
    const tracker = new LiveGameTracker();
    tracker.loadFen(START_FEN);
    tracker.makeMove('e4');
    const pE4E5 = placementAfter(['e4', 'e5']);
    expect(tracker.ingest(makeRead(pE4E5)).confirmations).toBe(1);

    expect(tracker.undo()).toMatchObject({ san: 'e4' });
    expect(tracker.state.fen).toBe(START_FEN);

    // Si el candidato pendiente (e4 e5) hubiera sobrevivido, esta lectura confirmaría
    // y aceptaría las dos jugadas; como se limpió, solo cuenta como primera confirmación.
    const candidate = tracker.ingest(makeRead(pE4E5));
    expect(candidate.committed).toBe(false);
    expect(candidate.confirmations).toBe(1);
    expect(candidate.pendingPlacement).toBe(pE4E5);
    expect(candidate.state.history).toEqual([]);
  });

  it('undo maneja registros rebuilt: los usa como reinicio de cadena', () => {
    const tracker = new LiveGameTracker();
    const mid = fenAfter(['e4', 'e5', 'Nf3', 'Nc6']);
    tracker.loadFen(mid);
    const bc4 = tracker.makeMove('Bc4')!;
    expect(bc4).not.toBeNull();
    const afterBc4 = tracker.state.fen;

    const rebuiltRecord: MoveRecord = {
      ply: 0,
      san: '…',
      uci: '',
      color: 'w',
      fenBefore: START_FEN,
      fenAfter: mid,
      from: '',
      to: '',
      piece: '',
      timestamp: 123,
      rebuilt: true,
    };
    const second: MoveRecord = { ...bc4, ply: 1, fenBefore: mid, fenAfter: afterBc4 };
    tracker.setHistory([rebuiltRecord, second], afterBc4);
    expect(tracker.state.history).toHaveLength(2);

    const removed = tracker.undo();
    expect(removed).toMatchObject({ san: 'Bc4', ply: 1 });
    const state = tracker.state;
    expect(state.fen).toBe(mid);
    expect(state.history).toHaveLength(1);
    expect(state.history[0]!.rebuilt).toBe(true);
    expect(state.lastMove).toBeNull();

    // Ahora la cadena restante es solo el marcador rebuilt: al deshacerlo se usa
    // su fenBefore (la posición previa a la reconstrucción).
    const removedRebuilt = tracker.undo();
    expect(removedRebuilt).toMatchObject({ san: '…', rebuilt: true });
    expect(tracker.state.history).toEqual([]);
    expect(tracker.state.fen).toBe(START_FEN);
    expect(tracker.getInitialFen()).toBe(START_FEN);
    expect(tracker.undo()).toBeNull();
  });

  it('undo se recupera de un SAN corrupto usando fenBefore mientras la cadena coincida', () => {
    const tracker = new LiveGameTracker();
    tracker.loadFen(START_FEN);
    tracker.makeMove('e4');
    tracker.makeMove('e5');
    const afterE5 = tracker.state.fen;

    const corrupted = tracker.state.history;
    corrupted[0]!.san = 'Qi9';
    tracker.setHistory(corrupted, afterE5);

    // No se puede reproducir [e4 corrupto] desde START_FEN, pero el registro de e5
    // trae fenBefore válido y su fenAfter coincide con la posición actual.
    const first = tracker.undo();
    expect(first).toMatchObject({ san: 'e5', ply: 1 });
    expect(tracker.state.fen).toBe(fenAfter(['e4']));
    expect(tracker.state.turn).toBe('b');
    expect(tracker.state.lastMove).toEqual({ from: 'e2', to: 'e4' });
    expect(tracker.state.history).toHaveLength(1);

    // Al quedar sin jugadas se usa el fenBefore de la primera jugada.
    const second = tracker.undo();
    expect(second).toMatchObject({ ply: 0 });
    expect(tracker.state.fen).toBe(START_FEN);
    expect(tracker.state.history).toEqual([]);
    expect(tracker.state.lastMove).toBeNull();
    expect(tracker.getInitialFen()).toBe(START_FEN);
    expect(tracker.undo()).toBeNull();
  });

  it('undo limpia el historial si no puede reproducirlo ni usar fenBefore', () => {
    const tracker = new LiveGameTracker();
    tracker.loadFen(START_FEN);
    tracker.makeMove('e4');
    tracker.makeMove('e5');
    const afterE5 = tracker.state.fen;

    const corrupted = tracker.state.history;
    corrupted[0]!.san = 'Qi9'; // primer registro irreproducible
    corrupted[1]!.fenBefore = 'basura'; // y el segundo sin un FEN previo válido
    tracker.setHistory(corrupted, afterE5);

    const result = tracker.undo();
    expect(result).toBeNull();
    const state = tracker.state;
    expect(state.fen).toBe(afterE5); // la posición no se toca
    expect(state.history).toEqual([]);
    expect(tracker.undo()).toBeNull();
  });

  it('undo funciona con historial cargado vía setHistory (initialFen = posición final)', () => {
    const chess = new Chess();
    const records: MoveRecord[] = [];
    let before = chess.fen();
    (['e4', 'e5', 'Nf3'] as const).forEach((san, index) => {
      const mv = chess.move(san);
      records.push({
        ply: index,
        san: mv.san,
        uci: `${mv.from}${mv.to}`,
        color: mv.color,
        fenBefore: before,
        fenAfter: mv.after,
        from: mv.from,
        to: mv.to,
        piece: mv.piece,
        timestamp: 100 + index,
      });
      before = mv.after;
    });
    const finalFen = before;

    const tracker = new LiveGameTracker();
    expect(tracker.loadFen(finalFen)).toBe(true);
    tracker.setHistory(records, finalFen);
    expect(tracker.state.history).toHaveLength(3);
    expect(tracker.getInitialFen()).toBe(finalFen);

    expect(tracker.undo()).toMatchObject({ san: 'Nf3', ply: 2 });
    expect(tracker.state.fen).toBe(fenAfter(['e4', 'e5']));
    expect(tracker.state.turn).toBe('w');
    expect(tracker.state.lastMove).toEqual({ from: 'e7', to: 'e5' });
    expect(tracker.state.history.map((r) => r.san)).toEqual(['e4', 'e5']);

    expect(tracker.undo()).toMatchObject({ san: 'e5', ply: 1 });
    expect(tracker.state.fen).toBe(fenAfter(['e4']));
    expect(tracker.state.turn).toBe('b');
    expect(tracker.state.lastMove).toEqual({ from: 'e2', to: 'e4' });
    expect(tracker.state.history.map((r) => r.san)).toEqual(['e4']);

    expect(tracker.undo()).toMatchObject({ san: 'e4', ply: 0 });
    expect(tracker.state.fen).toBe(START_FEN);
    expect(tracker.state.turn).toBe('w');
    expect(tracker.state.history).toEqual([]);
    expect(tracker.state.lastMove).toBeNull();
    expect(tracker.getInitialFen()).toBe(START_FEN);
    expect(tracker.undo()).toBeNull();

    // Tras vaciar el historial, las nuevas jugadas se reproducen desde START_FEN.
    expect(tracker.makeMove('d4')).not.toBeNull();
    expect(tracker.undo()).toMatchObject({ san: 'd4' });
    expect(tracker.state.fen).toBe(START_FEN);
    expect(tracker.state.history).toEqual([]);
  });

  it('undo con un rebuilt sin fenAfter válido se apoya en los fenBefore de los registros', () => {
    const tracker = new LiveGameTracker();
    const mid = fenAfter(['e4', 'e5', 'Nf3', 'Nc6']);
    tracker.loadFen(mid);
    tracker.makeMove('Bc4');
    const fen = tracker.state.fen;
    const broken: MoveRecord = {
      ply: 0,
      san: '…',
      uci: '',
      color: 'w',
      fenBefore: START_FEN,
      fenAfter: '',
      from: '',
      to: '',
      piece: '',
      timestamp: 1,
      rebuilt: true,
    };
    tracker.setHistory([broken, { ...tracker.state.history[0]!, ply: 1, fenBefore: mid, fenAfter: fen }], fen);

    // La reproducción desde initialFen (mid) falla por el marcador sin fenAfter,
    // pero Bc4 trae fenBefore válido y su fenAfter coincide con la posición actual.
    const removed = tracker.undo();
    expect(removed).toMatchObject({ san: 'Bc4', ply: 1 });
    expect(tracker.state.fen).toBe(mid);
    expect(tracker.state.history).toHaveLength(1);
    expect(tracker.state.history[0]!.rebuilt).toBe(true);
    expect(tracker.state.lastMove).toBeNull();

    // Al quedar solo el marcador, se usa su fenBefore.
    const removedMarker = tracker.undo();
    expect(removedMarker).toMatchObject({ rebuilt: true });
    expect(tracker.state.fen).toBe(START_FEN);
    expect(tracker.state.history).toEqual([]);
    expect(tracker.undo()).toBeNull();
  });

  it('setHistory reemplaza el historial solo si el FEN coincide', () => {
    const tracker = new LiveGameTracker();
    tracker.loadFen(START_FEN);
    tracker.makeMove('e4');
    tracker.makeMove('e5');
    const currentFen = tracker.state.fen;

    // FEN distinto → se ignora.
    const bogus = tracker.state.history.map((r) => ({ ...r, classification: 'blunder' as const }));
    tracker.setHistory(bogus, START_FEN);
    expect(tracker.state.history.map((r) => r.classification)).toEqual([undefined, undefined]);

    // FEN con espacios extra (equivalente) → se acepta.
    const padded = tracker.state.history;
    padded[0]!.classification = 'best';
    padded[0]!.opening = 'Apertura de Peón Rey';
    padded[1]!.classification = 'good';
    padded[1]!.evalBeforeWhite = 0.3;
    tracker.setHistory(padded, `  ${currentFen.replace(/ /g, '   ')}  `);
    const history = tracker.state.history;
    expect(history.map((r) => r.classification)).toEqual(['best', 'good']);
    expect(history[0]!.opening).toBe('Apertura de Peón Rey');
    expect(history[1]!.evalBeforeWhite).toBe(0.3);
    expect(tracker.state.fen).toBe(currentFen);

    // Los snapshots son copias: mutarlos no altera el estado interno.
    history[0]!.classification = 'blunder';
    history.push({ ...history[0]!, ply: 99 });
    expect(tracker.state.history).toHaveLength(2);
    expect(tracker.state.history[0]!.classification).toBe('best');

    // Un FEN no válido o un historial no-array se ignoran sin lanzar.
    tracker.setHistory(bogus, 'fen inválido');
    tracker.setHistory(null as unknown as MoveRecord[], currentFen);
    expect(tracker.state.history.map((r) => r.classification)).toEqual(['best', 'good']);
  });

  it('setTurn reescribe el turno del FEN sin validar legalidad y limpia pendientes', () => {
    const tracker = new LiveGameTracker();
    tracker.loadFen(START_FEN);

    const toBlack = tracker.setTurn('b');
    expect(toBlack.committed).toBe(false);
    expect(toBlack.changed).toBe(true);
    expect(toBlack.pendingPlacement).toBeNull();
    expect(toBlack.state.turn).toBe('b');
    expect(toBlack.state.fen).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1');
    expect(toBlack.state.placement).toBe(START_PLACEMENT);
    expect(toBlack.state.history).toEqual([]);
    expect(toBlack.state.status).toBe('synced');
    expect(toBlack.state.statusMessage).toBe('Sincronizado');
    expect(tracker.getInitialFen()).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1');

    // Mismo turno otra vez: sin cambios.
    const again = tracker.setTurn('b');
    expect(again.changed).toBe(false);
    expect(again.state.fen).toBe(toBlack.state.fen);

    // Con el turno en negras, una jugada negra es legal y undo vuelve al FEN con turno negras.
    const e5 = tracker.makeMove('e5');
    expect(e5).toMatchObject({ san: 'e5', color: 'b', ply: 0, fenBefore: toBlack.state.fen });
    expect(tracker.state.turn).toBe('w');
    expect(tracker.undo()).toMatchObject({ san: 'e5' });
    expect(tracker.state.fen).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1');
    expect(tracker.state.turn).toBe('b');

    // En una posición con historial: cambia el turno sin tocar historial ni derechos.
    const tracker2 = new LiveGameTracker();
    firstSync(tracker2);
    syncChange(tracker2, placementAfter(['e4']));
    expect(tracker2.state.turn).toBe('b');
    const forced = tracker2.setTurn('w');
    expect(forced.changed).toBe(true);
    expect(forced.state.turn).toBe('w');
    expect(forced.state.fen.split(' ')[1]).toBe('w');
    expect(forced.state.fen.split(' ')[2]).toBe('KQkq');
    expect(forced.state.history.map((r) => r.san)).toEqual(['e4']);
    expect(forced.state.placement).toBe(placementAfter(['e4']));

    // Limpia candidato pendiente y restaura el estado a synced.
    const pE5 = placementAfter(['e4', 'e5']);
    const pending = tracker2.ingest(makeRead(pE5));
    expect(pending.pendingPlacement).toBe(pE5);
    expect(pending.state.status).toBe('searching');
    const cleared = tracker2.setTurn('b');
    expect(cleared.pendingPlacement).toBeNull();
    expect(cleared.confirmations).toBe(0);
    expect(cleared.state.status).toBe('synced');
    expect(cleared.state.statusMessage).toBe('Sincronizado');
    expect(cleared.state.turn).toBe('b');

    // Sobre un tracker sin sincronizar: no sincroniza, pero fija el turno.
    const fresh = new LiveGameTracker();
    const forcedFresh = fresh.setTurn('b');
    expect(forcedFresh.changed).toBe(true);
    expect(forcedFresh.state.turn).toBe('b');
    expect(forcedFresh.state.synced).toBe(false);
    expect(forcedFresh.state.status).toBe('idle');
    expect(forcedFresh.state.statusMessage).toBe('Buscando tablero…');
    expect(forcedFresh.state.fen).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1');
  });

  it('setPlayerSide, setSideMode y setOrientation', () => {
    const tracker = new LiveGameTracker(); // auto, blanca
    tracker.loadFen(ITALIAN_FEN);
    const fenBefore = tracker.state.fen;

    // setOrientation en auto: voltea y actualiza playerSide, sin tocar el FEN.
    const flip = tracker.setOrientation('black');
    expect(flip.changed).toBe(true);
    expect(flip.committed).toBe(false);
    expect(flip.ignoredReason).toBeUndefined();
    expect(flip.state.orientation).toBe('black');
    expect(flip.state.playerSide).toBe('b');
    expect(flip.state.sideMode).toBe('auto');
    expect(flip.state.fen).toBe(fenBefore);

    const flipBack = tracker.setOrientation('white');
    expect(flipBack.changed).toBe(true);
    expect(flipBack.state.orientation).toBe('white');
    expect(flipBack.state.playerSide).toBe('w');
    expect(flipBack.state.fen).toBe(fenBefore);

    // setPlayerSide fuerza modo manual.
    const toBlack = tracker.setPlayerSide('b');
    expect(toBlack.changed).toBe(true);
    expect(toBlack.state.sideMode).toBe('manual');
    expect(toBlack.state.playerSide).toBe('b');
    expect(toBlack.state.orientation).toBe('white');
    expect(toBlack.state.fen).toBe(fenBefore);
    expect(tracker.setPlayerSide('b').changed).toBe(false);

    // En manual, setOrientation no cambia playerSide ni marca changed.
    const manualFlip = tracker.setOrientation('black');
    expect(manualFlip.changed).toBe(false);
    expect(manualFlip.state.orientation).toBe('black');
    expect(manualFlip.state.playerSide).toBe('b');
    expect(manualFlip.state.sideMode).toBe('manual');
    expect(manualFlip.state.fen).toBe(fenBefore);

    // setSideMode('auto') recalcula desde la orientación (negras → b).
    tracker.setPlayerSide('w');
    expect(tracker.state.playerSide).toBe('w');
    const toAuto = tracker.setSideMode('auto');
    expect(toAuto.changed).toBe(true);
    expect(toAuto.state.sideMode).toBe('auto');
    expect(toAuto.state.playerSide).toBe('b');
    expect(toAuto.state.orientation).toBe('black');
    expect(toAuto.state.fen).toBe(fenBefore);

    // setSideMode('manual') sin lado conserva el lado actual.
    const toManual = tracker.setSideMode('manual');
    expect(toManual.changed).toBe(false);
    expect(toManual.state.sideMode).toBe('manual');
    expect(toManual.state.playerSide).toBe('b');

    // setSideMode('manual', 'w') fija el lado.
    const manualWhite = tracker.setSideMode('manual', 'w');
    expect(manualWhite.changed).toBe(true);
    expect(manualWhite.state.playerSide).toBe('w');
    expect(manualWhite.state.sideMode).toBe('manual');

    // setSideMode('auto', 'w') ignora el lado y recalcula desde la orientación.
    const autoAgain = tracker.setSideMode('auto', 'w');
    expect(autoAgain.changed).toBe(true);
    expect(autoAgain.state.sideMode).toBe('auto');
    expect(autoAgain.state.playerSide).toBe('b');
    expect(autoAgain.state.fen).toBe(fenBefore);

    // En modo manual los fotogramas del reconocedor no pisan playerSide.
    const pE4 = placementAfter(['e4']);
    tracker.ingest(makeRead(pE4, { orientation: 'black' }));
    const committed = tracker.ingest(makeRead(pE4, { orientation: 'black' }));
    expect(committed.committed).toBe(true);
    expect(committed.state.playerSide).toBe('b'); // auto, orientación negra
    const sideFlips = tracker.ingest(makeRead(pE4, { orientation: 'white' }));
    expect(sideFlips.ignoredReason).toBe('same');
    expect(sideFlips.changed).toBe(true); // auto: playerSide vuelve a 'w'
    expect(sideFlips.state.playerSide).toBe('w');
  });

  it('reset reinicia a START_FEN o al FEN indicado, conservando lado y orientación', () => {
    const tracker = new LiveGameTracker({ orientation: 'black' });
    firstSync(tracker, START_PLACEMENT, 'black');
    syncChange(tracker, placementAfter(['e4']), 'black');
    syncChange(tracker, placementAfter(['e4', 'e5']), 'black');
    const pendingNf3 = placementAfter(['e4', 'e5', 'Nf3']);
    expect(tracker.ingest(makeRead(pendingNf3, { orientation: 'black' })).confirmations).toBe(1);

    const resetUpdate = tracker.reset();
    expect(resetUpdate.committed).toBe(false);
    expect(resetUpdate.changed).toBe(true);
    expect(resetUpdate.pendingPlacement).toBeNull();
    expect(resetUpdate.confirmations).toBe(0);
    const state = resetUpdate.state;
    expect(state.fen).toBe(START_FEN);
    expect(state.placement).toBe(START_PLACEMENT);
    expect(state.turn).toBe('w');
    expect(state.history).toEqual([]);
    expect(state.lastMove).toBeNull();
    expect(state.synced).toBe(true);
    expect(state.status).toBe('synced');
    expect(state.statusMessage).toBe('Sincronizado');
    expect(state.playerSide).toBe('b');
    expect(state.orientation).toBe('black');
    expect(state.sideMode).toBe('auto');
    expect(tracker.getInitialFen()).toBe(START_FEN);

    // Reiniciar otra vez en el mismo estado no cambia nada.
    const again = tracker.reset();
    expect(again.changed).toBe(false);
    expect(again.state.fen).toBe(START_FEN);

    // reset(fen) válido: usa ese FEN y conserva lado/orientación.
    const customReset = tracker.reset(ITALIAN_FEN);
    expect(customReset.changed).toBe(true);
    expect(customReset.state.fen).toBe(ITALIAN_FEN);
    expect(customReset.state.turn).toBe('b');
    expect(customReset.state.playerSide).toBe('b');
    expect(customReset.state.orientation).toBe('black');
    expect(tracker.getInitialFen()).toBe(ITALIAN_FEN);

    // reset(fen inválido): cae a START_FEN.
    const fallback = tracker.reset('fen roto');
    expect(fallback.state.fen).toBe(START_FEN);
    expect(fallback.state.turn).toBe('w');
    expect(fallback.state.playerSide).toBe('b');
    expect(tracker.getInitialFen()).toBe(START_FEN);

    // reset en manual conserva el lado manual.
    const manual = new LiveGameTracker({ sideMode: 'manual', playerSide: 'w', orientation: 'black' });
    manual.loadFen(ITALIAN_FEN);
    manual.makeMove('Bc5');
    const manualReset = manual.reset();
    expect(manualReset.state.sideMode).toBe('manual');
    expect(manualReset.state.playerSide).toBe('w');
    expect(manualReset.state.orientation).toBe('black');
    expect(manualReset.state.history).toEqual([]);
    expect(manualReset.state.synced).toBe(true);
  });

  it('los snapshots de estado son copias independientes', () => {
    const tracker = new LiveGameTracker();
    firstSync(tracker);
    syncChange(tracker, placementAfter(['e4']));

    const a = tracker.state;
    const b = tracker.state;
    expect(a).not.toBe(b);
    expect(a.history).not.toBe(b.history);
    expect(a.history[0]).not.toBe(b.history[0]);
    expect(a.lastMove).not.toBe(b.lastMove);

    a.history[0]!.san = 'MODIFICADO';
    a.history.push({ ...a.history[0]!, ply: 10 });
    a.lastMove!.from = 'zz';
    a.fen = 'basura';
    (a as { playerSide: Color }).playerSide = 'b';

    const fresh = tracker.state;
    expect(fresh.fen).toBe(fenAfter(['e4']));
    expect(fresh.history).toHaveLength(1);
    expect(fresh.history[0]!.san).toBe('e4');
    expect(fresh.lastMove).toEqual({ from: 'e2', to: 'e4' });
    expect(fresh.playerSide).toBe('w');

    // El registro devuelto por makeMove también es una copia.
    const record = tracker.makeMove('e5')!;
    record.san = 'OTRO';
    expect(tracker.state.history[1]!.san).toBe('e5');

    // El update conserva el snapshot del momento en que se produjo.
    const u = tracker.ingest(makeRead(placementAfter(['e4', 'e5', 'Nf3'])));
    tracker.ingest(makeRead(placementAfter(['e4', 'e5', 'Nf3'])));
    expect(u.state.history.map((r) => r.san)).toEqual(['e4', 'e5']);
    expect(tracker.state.history.map((r) => r.san)).toEqual(['e4', 'e5', 'Nf3']);
  });
});

/* -------------------------------------------------------------------------- */
/* 6. Utilidades exportadas                                                    */
/* -------------------------------------------------------------------------- */

describe('LiveGameTracker — utilidades de placement', () => {
  it('placementToFen e inferCastling', () => {
    expect(placementToFen(START_PLACEMENT, 'w')).toBe(START_FEN);
    expect(placementToFen(START_PLACEMENT, 'b')).toBe(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1',
    );
    expect(inferCastling(START_PLACEMENT)).toBe('KQkq');

    // Tras 1.e4 los derechos siguen intactos.
    expect(inferCastling(placementAfter(['e4']))).toBe('KQkq');

    // Torre de h1 movida (aunque vuelva a casa por otra vía, aquí fuera): solo queda Q.
    const rookMoved = placementAfter(['h4', 'h5', 'Rh3']);
    expect(inferCastling(rookMoved)).toBe('Qkq');
    expect(placementToFen(rookMoved, 'b')).toBe(`${rookMoved} b Qkq - 0 1`);

    // Tras 1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5 4.O-O: solo negras conservan enroques.
    expect(inferCastling(placementAfter(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'O-O']))).toBe('kq');

    // Reyes fuera de su casilla: sin derechos.
    const bare = '4k3/8/8/8/8/8/8/4K3';
    expect(inferCastling(bare)).toBe('-');

    // Torre en a1 sin rey en e1: sin derecho de dama.
    const noKing = '4k3/8/8/8/8/8/8/R3K2R';
    expect(inferCastling(noKing)).toBe('KQ');
    expect(inferCastling('4k3/8/8/8/8/8/8/R6R')).toBe('-');
    expect(inferCastling('r3k2r/8/8/8/8/8/8/4K3')).toBe('kq');
  });

  it('normalizePlacement / isValidPlacement', () => {
    expect(normalizePlacement(START_PLACEMENT)).toBe(START_PLACEMENT);
    expect(normalizePlacement(`  ${START_PLACEMENT}  `)).toBe(START_PLACEMENT);
    expect(isValidPlacement(PROMO_PLACEMENT)).toBe(true);
    expect(isValidPlacement('4k3/8/8/8/8/8/8/4K2R')).toBe(true);

    expect(isValidPlacement('')).toBe(false);
    expect(isValidPlacement('8/8/8/8/8/8/8/8')).toBe(false);
    expect(isValidPlacement('4k3/8/8/8/8/8/8/4K3/8')).toBe(false); // 9 filas
    expect(isValidPlacement('4k3/8/8/8/8/8/8')).toBe(false); // 7 filas
    expect(isValidPlacement('4k3/8/8/8/8/8/8/3K4K')).toBe(false); // dos reyes blancos / fila de 9
    expect(isValidPlacement('4k3/8/8/8/8/8/8/3KK3')).toBe(false); // dos reyes blancos, 9 casillas
    expect(isValidPlacement('4k3/8/8/8/8/8/8/4K3X')).toBe(false); // fila de 9
    expect(isValidPlacement('4k3/8/8/8/8/8/8/3K')).toBe(false); // fila de 4
    expect(isValidPlacement('4k3/8/8/8/8/8/8/44')).toBe(false); // dígitos consecutivos
    expect(isValidPlacement('4k3/8/8/8/8/8/8/3K1')).toBe(false); // 4+... 3+1+1 = falta
    expect(isValidPlacement('4k3/8/8/8/8/8/8/9K2')).toBe(false); // dígito 9 inválido
    expect(isValidPlacement('4k3/8/8/8/8/8/8/4K3 w')).toBe(false); // con espacios
  });

  it('sideFromOrientation', () => {
    expect(sideFromOrientation('white')).toBe('w');
    expect(sideFromOrientation('black')).toBe('b');
  });

  it('inferLastMover: evidencia de piezas, empate y jaque', () => {
    // 1.e4: aparece un peón blanco en e4 y desaparece de e2 → mueven blancas.
    expect(inferLastMover(START_PLACEMENT, placementAfter(['e4']), 'w')).toBe('w');

    // 1.e4 e5 desde el inicio: evidencia empatada (2 y 2) → por defecto mueve el rival
    // del turno actual ('w'), es decir, las negras.
    expect(inferLastMover(START_PLACEMENT, placementAfter(['e4', 'e5']), 'w')).toBe('b');

    // 1.e4 e5 2.Nf3 Nc6 3.Bb5: evidencia 6 (blancas) frente a 4 (negras).
    expect(inferLastMover(START_PLACEMENT, placementAfter(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']), 'w')).toBe('w');

    // 1.e4 d5 2.exd5 Qxd5 3.Nc3 Qe5+: la evidencia favorece a las blancas, pero
    // el rey blanco está en jaque → el turno legal es 'w' y el último en mover fue 'b'.
    const checkTarget = placementAfter(['e4', 'd5', 'exd5', 'Qxd5', 'Nc3', 'Qe5+']);
    expect(inferLastMover(START_PLACEMENT, checkTarget, 'w')).toBe('b');

    // Mate del pastor (4.Qxf7#): rey negro en jaque → mueven blancas.
    const scholar = placementAfter(['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#']);
    expect(inferLastMover(START_PLACEMENT, scholar, 'w')).toBe('w');

    // Captura de peón: 1.e4 d5 2.exd5 → evidencia blancas 5, negras 1.
    expect(inferLastMover(START_PLACEMENT, placementAfter(['e4', 'd5', 'exd5']), 'w')).toBe('w');
  });

  it('placementOfFen extrae el primer campo', () => {
    expect(placementOfFen(START_FEN)).toBe(START_PLACEMENT);
    expect(placementOfFen(`  ${ITALIAN_FEN}  `)).toBe(placementOfFen(ITALIAN_FEN));
  });
});

/* -------------------------------------------------------------------------- */
/* 7. Integración: flujo completo                                              */
/* -------------------------------------------------------------------------- */

describe('LiveGameTracker — flujo completo', () => {
  it('partida en vivo con negras: sincroniza, sigue jugadas, resincroniza y vuelve a empezar', () => {
    const tracker = new LiveGameTracker({ orientation: 'black' });
    // Primer fotograma: tablero inicial visto desde las negras.
    const first = tracker.ingest(makeRead(START_PLACEMENT, { orientation: 'black', confidence: 0.9 }));
    expect(first.committed).toBe(true);
    expect(first.state.playerSide).toBe('b');
    expect(first.state.turn).toBe('w');

    // 1.e4 (lectura con ruido de por medio), 1...e5.
    const pE4 = placementAfter(['e4']);
    tracker.ingest(makeRead(pE4, { orientation: 'black' }));
    tracker.ingest(makeRead(placementAfter(['e4', 'd5']), { orientation: 'black', reliable: false }));
    tracker.ingest(makeRead(pE4, { orientation: 'black' }));
    const afterE4 = tracker.ingest(makeRead(pE4, { orientation: 'black' }));
    expect(afterE4.committed).toBe(true);
    expect(afterE4.state.playerSide).toBe('b');
    expect(afterE4.state.turn).toBe('b');
    expect(afterE4.state.history.map((r) => r.san)).toEqual(['e4']);

    syncChange(tracker, placementAfter(['e4', 'e5']), 'black');
    expect(tracker.state.turn).toBe('w');
    expect(tracker.state.history.map((r) => r.san)).toEqual(['e4', 'e5']);

    // Se pierden dos jugadas: 2.Nf3 Nc6 (BFS de 2 plies).
    const pNf3Nc6 = placementAfter(['e4', 'e5', 'Nf3', 'Nc6']);
    syncChange(tracker, pNf3Nc6, 'black');
    expect(tracker.state.history.map((r) => r.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
    expect(tracker.state.fen).toBe(fenAfter(['e4', 'e5', 'Nf3', 'Nc6']));
    expect(tracker.state.turn).toBe('w');

    // Se pierde un bloque grande: 3.Bb5 a6 4.Ba4 Nf6 5.O-O → resincronización.
    const ruy = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O'];
    syncChange(tracker, placementAfter(ruy), 'black');
    expect(tracker.state.status).toBe('resynced');
    expect(tracker.state.history).toEqual([]);
    expect(tracker.state.turn).toBe('b');
    expect(tracker.state.playerSide).toBe('b');
    expect(tracker.state.fen.split(' ')[2]).toBe('kq');
    expect(key(tracker.state.fen)).toBe(key(fenAfter(ruy)));

    // Se recupera: 5...Be7 6.Re1 b5 reconocidas como jugadas legales.
    const cont = ['Be7', 'Re1', 'b5'];
    cont.forEach((_san, index) => {
      const prefix = [...ruy, ...cont.slice(0, index + 1)];
      syncChange(tracker, placementAfter(prefix), 'black');
    });
    expect(tracker.state.history.map((r) => r.san)).toEqual(['Be7', 'Re1', 'b5']);
    expect(tracker.state.status).toBe('synced');
    expect(tracker.state.turn).toBe('w');

    // Deshacer manualmente la última jugada detectada.
    const undone = tracker.undo();
    expect(undone).toMatchObject({ san: 'b5', color: 'b' });
    expect(tracker.state.placement).toBe(placementAfter([...ruy, 'Be7', 'Re1']));
    // Tras 6.Re1 (blancas) mueven las negras.
    expect(tracker.state.turn).toBe('b');
    expect(tracker.state.lastMove).toEqual({ from: 'f1', to: 'e1' });
    expect(tracker.state.history.map((r) => r.san)).toEqual(['Be7', 'Re1']);

    // Nueva partida: el tablero vuelve a la posición inicial.
    syncChange(tracker, START_PLACEMENT, 'black');
    expect(tracker.state.fen).toBe(START_FEN);
    expect(tracker.state.history).toEqual([]);
    expect(tracker.state.turn).toBe('w');
    expect(tracker.state.playerSide).toBe('b');
    expect(tracker.state.orientation).toBe('black');
    expect(tracker.state.status).toBe('synced');
    expect(tracker.state.statusMessage).toBe('Sincronizado');
    expect(tracker.getInitialFen()).toBe(START_FEN);
  });

  it('modo manual completo: cargar FEN, jugar, deshacer, reiniciar y cambiar de lado', () => {
    const tracker = new LiveGameTracker({ sideMode: 'auto', orientation: 'white' });
    expect(tracker.loadFen(START_FEN)).toBe(true);

    expect(tracker.makeMove('e4')?.san).toBe('e4');
    expect(tracker.makeMove({ from: 'c7', to: 'c5' })?.san).toBe('c5');
    expect(tracker.makeMove('Nf3')?.san).toBe('Nf3');
    expect(tracker.state.fen).toBe(fenAfter(['e4', 'c5', 'Nf3']));
    expect(tracker.state.turn).toBe('b');

    // El jugador decide que juega con negras: modo manual.
    const side = tracker.setPlayerSide('b');
    expect(side.state.sideMode).toBe('manual');
    expect(side.state.playerSide).toBe('b');
    expect(side.changed).toBe(true);
    expect(tracker.state.fen).toBe(fenAfter(['e4', 'c5', 'Nf3'])); // el FEN no cambia

    // Ajuste manual de turno: forzar turno de las blancas y luego "es mi turno" (negras).
    const toWhite = tracker.setTurn('w');
    expect(toWhite.state.turn).toBe('w');
    expect(toWhite.changed).toBe(true);
    expect(toWhite.state.history.map((r) => r.san)).toEqual(['e4', 'c5', 'Nf3']);
    const toBlack = tracker.setTurn('b');
    expect(toBlack.state.turn).toBe('b');
    expect(toBlack.changed).toBe(true);
    expect(toBlack.state.history.map((r) => r.san)).toEqual(['e4', 'c5', 'Nf3']);
    // Ya es turno de las negras: repetirlo no cambia nada.
    expect(tracker.setTurn('b').changed).toBe(false);

    // Cargar otra posición conserva lado manual y orientación.
    expect(tracker.loadFen(ITALIAN_FEN, { keepOrientation: true })).toBe(true);
    expect(tracker.state.sideMode).toBe('manual');
    expect(tracker.state.playerSide).toBe('b');
    expect(tracker.state.orientation).toBe('white');
    expect(tracker.state.history).toEqual([]);

    expect(tracker.makeMove('Bc5')).not.toBeNull();
    expect(tracker.makeMove('c3')).not.toBeNull();
    expect(tracker.undo()).toMatchObject({ san: 'c3' });
    expect(tracker.state.fen).toBe(fenAfter(['Bc5'], ITALIAN_FEN));
    expect(tracker.undo()).toMatchObject({ san: 'Bc5' });
    expect(tracker.state.fen).toBe(ITALIAN_FEN);
    expect(tracker.undo()).toBeNull();

    const reset = tracker.reset();
    expect(reset.state.fen).toBe(START_FEN);
    expect(reset.state.sideMode).toBe('manual');
    expect(reset.state.playerSide).toBe('b');
    expect(reset.state.orientation).toBe('white');
    expect(tracker.getInitialFen()).toBe(START_FEN);
  });
});
