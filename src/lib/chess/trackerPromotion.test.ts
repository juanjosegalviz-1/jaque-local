import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import { LiveGameTracker } from './tracker';
import { flipPlacement180 } from './position';
import { START_FEN } from '../../types';
import type { BoardOrientation } from '../../types';

const placementAfter = (startFen: string, moves: string[]) => {
  const chess = new Chess(startFen);
  for (const move of moves) {
    const result = chess.move(move);
    if (!result) throw new Error(`Jugada de prueba ilegal: ${move}`);
  }
  return chess.fen().split(' ')[0];
};

const read = (
  placement: string,
  orientation: BoardOrientation = 'white',
  confidence = 0.96,
  minConfidence = 0.9,
) => ({
  placement,
  orientation,
  reliable: true,
  plausible: true,
  confidence,
  minConfidence,
  meanConfidence: confidence,
});

const makeTracker = (fen: string, instant = 0.94) =>
  new LiveGameTracker({ sideMode: 'auto', synced: true, initialFen: fen, instantMoveConfidence: instant });

const WHITE_PROMO_FEN = '7k/4P3/8/8/8/8/8/7K w - - 0 1';
const BLACK_PROMO_FEN = '7k/8/8/8/8/8/4p3/7K b - - 0 1';
const CAPTURE_PROMO_FEN = 'k6r/6P1/8/8/8/8/8/K7 w - - 0 1';
// Final con peones muy avanzados: la heurística de orientación por media de
// peones se equivoca (blancas b6/a7, negras c2/d2) y voltea el tablero.
const INVERTED_FEN = '7k/P7/1P6/8/8/8/2pp4/7K w - - 0 1';

describe('coronaciones en LiveGameTracker', () => {
  it('corona un peón blanco en dama, torre, alfil o caballo y pasa el turno a las negras', () => {
    for (const piece of ['q', 'r', 'b', 'n'] as const) {
      const tracker = makeTracker(WHITE_PROMO_FEN);
      const fenAfter = new Chess(WHITE_PROMO_FEN);
      fenAfter.move({ from: 'e7', to: 'e8', promotion: piece });
      const placement = fenAfter.fen().split(' ')[0];
      const update = tracker.ingest(read(placement));
      expect(update.committed).toBe(true);
      expect(update.state.turn).toBe('b');
      expect(update.state.playerSide).toBe('w');
      expect(update.state.orientation).toBe('white');
      expect(update.state.fen).toBe(fenAfter.fen());
      expect(update.state.status).toBe('synced');
      expect(update.state.history).toHaveLength(1);
      const record = update.state.history[0];
      expect(record.piece).toBe('p');
      expect(record.promotion).toBe(piece);
      expect(record.san).toMatch(/^e8=/);
      expect(record.uci).toBe(`e7e8${piece}`);
      expect(update.state.lastMove).toEqual({ from: 'e7', to: 'e8' });
    }
  });

  it('corona un peón negro (también con jaque) y pasa el turno a las blancas', () => {
    for (const piece of ['q', 'r', 'b', 'n'] as const) {
      const tracker = makeTracker(BLACK_PROMO_FEN);
      const fenAfter = new Chess(BLACK_PROMO_FEN);
      fenAfter.move({ from: 'e2', to: 'e1', promotion: piece });
      const update = tracker.ingest(read(fenAfter.fen().split(' ')[0]));
      expect(update.committed).toBe(true);
      expect(update.state.turn).toBe('w');
      expect(update.state.playerSide).toBe('w');
      expect(update.state.fen).toBe(fenAfter.fen());
      expect(update.state.status).toBe('synced');
      expect(update.state.history[0].color).toBe('b');
      expect(update.state.history[0].promotion).toBe(piece);
      expect(update.state.history[0].uci).toBe(`e2e1${piece}`);
    }
  });

  it('gestiona coronaciones capturando (con y sin jaque) en las cuatro piezas', () => {
    for (const piece of ['q', 'r', 'b', 'n'] as const) {
      const tracker = makeTracker(CAPTURE_PROMO_FEN);
      const fenAfter = new Chess(CAPTURE_PROMO_FEN);
      fenAfter.move({ from: 'g7', to: 'h8', promotion: piece });
      const update = tracker.ingest(read(fenAfter.fen().split(' ')[0]));
      expect(update.committed).toBe(true);
      expect(update.state.turn).toBe('b');
      expect(update.state.fen).toBe(fenAfter.fen());
      expect(update.state.history).toHaveLength(1);
      expect(update.state.history[0].captured).toBe('r');
      expect(update.state.history[0].promotion).toBe(piece);
      expect(update.state.history[0].san).toContain('xh8=');
      expect(update.state.history[0].uci).toBe(`g7h8${piece}`);
    }
  });

  it('detecta la coronación aunque la lectura llegue girada 180° por la heurística de peones', () => {
    const tracker = makeTracker(INVERTED_FEN);
    const trueFen = new Chess(INVERTED_FEN);
    trueFen.move({ from: 'a7', to: 'a8', promotion: 'q' });
    const truePlacement = trueFen.fen().split(' ')[0];
    // La orientación "física" sigue siendo blancas abajo, pero la lectura llega
    // como si el tablero estuviera volteado (placement girado + orientation black).
    const wrongPlacement = flipPlacement180(truePlacement);
    const update = tracker.ingest(read(wrongPlacement, 'black'));
    expect(update.committed).toBe(true);
    expect(update.state.orientation).toBe('white');
    expect(update.state.playerSide).toBe('w');
    expect(update.state.turn).toBe('b');
    expect(update.state.fen).toBe(trueFen.fen());
    expect(update.state.status).toBe('synced');
    expect(update.state.history[0].san).toMatch(/^a8=Q/);
    expect(update.state.history[0].uci).toBe('a7a8q');
  });

  it('corrige también la orientación en la vía lenta (lectura no tan fiable) durante una coronación', () => {
    const tracker = makeTracker(INVERTED_FEN);
    const trueFen = new Chess(INVERTED_FEN);
    trueFen.move({ from: 'a7', to: 'a8', promotion: 'q' });
    const wrongPlacement = flipPlacement180(trueFen.fen().split(' ')[0]);
    const low = read(wrongPlacement, 'black', 0.9, 0.82);
    const first = tracker.ingest(low);
    expect(first.committed).toBe(false);
    expect(first.ignoredReason).toBe('unstable');
    const second = tracker.ingest(low);
    expect(second.committed).toBe(true);
    expect(second.state.orientation).toBe('white');
    expect(second.state.turn).toBe('b');
    expect(second.state.history[0].uci).toBe('a7a8q');
    expect(second.state.fen).toBe(trueFen.fen());
  });

  it('no se confunde de orientación en una jugada normal con peones invertidos', () => {
    const tracker = makeTracker(INVERTED_FEN);
    const trueFen = new Chess(INVERTED_FEN);
    trueFen.move('Kg1');
    const wrongPlacement = flipPlacement180(trueFen.fen().split(' ')[0]);
    const update = tracker.ingest(read(wrongPlacement, 'black'));
    expect(update.committed).toBe(true);
    expect(update.state.orientation).toBe('white');
    expect(update.state.playerSide).toBe('w');
    expect(update.state.turn).toBe('b');
    expect(update.state.fen).toBe(trueFen.fen());
    expect(update.state.history[0].san).toBe('Kg1');
  });

  it('resuelve en dos plies una jugada intermedia perdida que termina en coronación', () => {
    const start = '7k/8/8/8/8/8/p1P5/2K5 w - - 0 1';
    const tracker = makeTracker(start);
    const trueFen = new Chess(start);
    trueFen.move('c3');
    trueFen.move({ from: 'a2', to: 'a1', promotion: 'q' });
    const target = trueFen.fen().split(' ')[0];
    // Llega girada 180° (peones blancos c3 vs negro a2 → la heurística puede dudar).
    // Al ser un salto de 2 plies necesita las dos confirmaciones habituales.
    const wrong = read(flipPlacement180(target), 'black');
    const first = tracker.ingest(wrong);
    expect(first.committed).toBe(false);
    expect(first.ignoredReason).toBe('unstable');
    const update = tracker.ingest(wrong);
    expect(update.committed).toBe(true);
    expect(update.state.orientation).toBe('white');
    expect(update.state.playerSide).toBe('w');
    expect(update.state.turn).toBe('w'); // tras c3 y ...a1=Q+ vuelven a mover blancas
    expect(update.state.fen).toBe(trueFen.fen());
    expect(update.state.history.map((m) => m.san)).toEqual(['c3', 'a1=Q+']);
    expect(update.state.history[1].promotion).toBe('q');
    expect(update.state.status).toBe('synced');
  });

  it('ignora fotogramas con el peón aún en la última fila (diálogo de coronación) y aplica la dama al aparecer', () => {
    const tracker = makeTracker(WHITE_PROMO_FEN);
    // Mientras el usuario elige en el diálogo, la UI puede mostrar el peón en e8.
    const intermediate = read('4P2k/8/8/8/8/8/8/7K');
    const first = tracker.ingest(intermediate);
    expect(first.committed).toBe(false);
    expect(first.ignoredReason).toBe('implausible');
    const second = tracker.ingest(intermediate);
    expect(second.committed).toBe(false);
    // El estado real permanece intacto: peón en e7, turno de las blancas.
    expect(second.state.fen).toBe(new Chess(WHITE_PROMO_FEN).fen());
    expect(second.state.turn).toBe('w');
    expect(second.state.playerSide).toBe('w');
    expect(second.state.history).toHaveLength(0);
    expect(second.state.status).not.toBe('resynced');

    // Aparece la dama: se aplica como la jugada legal de coronación, sin perder historial.
    const trueFen = new Chess(WHITE_PROMO_FEN);
    trueFen.move({ from: 'e7', to: 'e8', promotion: 'q' });
    const final = tracker.ingest(read(trueFen.fen().split(' ')[0]));
    expect(final.committed).toBe(true);
    expect(final.state.status).toBe('synced');
    expect(final.state.fen).toBe(trueFen.fen());
    expect(final.state.turn).toBe('b');
    expect(final.state.history).toHaveLength(1);
    expect(final.state.history[0].san).toMatch(/^e8=Q/);
    expect(final.state.history[0].uci).toBe('e7e8q');
    expect(final.state.orientation).toBe('white');
    expect(final.state.playerSide).toBe('w');
  });

  it('rechaza una lectura con peón en la última fila también en forceSync', () => {
    const tracker = makeTracker(WHITE_PROMO_FEN);
    const bad = tracker.forceSync({ ...read('4P2k/8/8/8/8/8/8/7K'), reliable: false });
    expect(bad.committed).toBe(false);
    expect(bad.state.fen).toBe(new Chess(WHITE_PROMO_FEN).fen());
    expect(bad.state.turn).toBe('w');
  });

  it('la vía rápida no acepta una coronación ilegal (pieza inventada) y mantiene el estado', () => {
    const tracker = makeTracker(WHITE_PROMO_FEN);
    // Dos damas blancas de golpe: no es una jugada legal; se ignora/espera.
    const bad = read('3QQ2k/8/8/8/8/8/8/7K');
    const first = tracker.ingest(bad);
    expect(first.committed).toBe(false);
    expect(first.state.fen).toBe(new Chess(WHITE_PROMO_FEN).fen());
    expect(first.state.turn).toBe('w');
  });

  it('tras coronar, una jugada legal del rival se aplica sobre el estado correcto', () => {
    const tracker = makeTracker(WHITE_PROMO_FEN);
    const chess = new Chess(WHITE_PROMO_FEN);
    chess.move({ from: 'e7', to: 'e8', promotion: 'q' });
    const promo = tracker.ingest(read(chess.fen().split(' ')[0]));
    expect(promo.state.turn).toBe('b');
    chess.move('Kh7'); // h8 → h7 (la dama de e8 no controla h7)
    const reply = tracker.ingest(read(chess.fen().split(' ')[0]));
    expect(reply.committed).toBe(true);
    expect(reply.state.turn).toBe('w');
    expect(reply.state.fen).toBe(chess.fen());
    expect(reply.state.history.map((m) => m.san)).toEqual([expect.stringMatching(/^e8=Q/), 'Kh7']);
  });

  it('si el modelo confunde el color de la dama coronada, aplica igualmente la promoción legal y mantiene el turno', () => {
    const tracker = makeTracker(WHITE_PROMO_FEN);
    const trueFen = new Chess(WHITE_PROMO_FEN);
    trueFen.move({ from: 'e7', to: 'e8', promotion: 'q' });
    // La lectura cree que en e8 hay una dama NEGRA (color equivocado).
    const misread = '4q2k/8/8/8/8/8/8/7K';
    const first = tracker.ingest(read(misread, 'white'));
    expect(first.committed).toBe(false);
    expect(first.state.fen).toBe(new Chess(WHITE_PROMO_FEN).fen());
    expect(first.state.turn).toBe('w');
    const second = tracker.ingest(read(misread, 'white'));
    expect(second.committed).toBe(true);
    expect(second.state.status).toBe('synced'); // no es una resincronización
    expect(second.state.fen).toBe(trueFen.fen()); // sale la dama BLANCA correcta
    expect(second.state.turn).toBe('b');
    expect(second.state.orientation).toBe('white');
    expect(second.state.playerSide).toBe('w');
    expect(second.state.history).toHaveLength(1);
    expect(second.state.history[0].san).toMatch(/^e8=Q/);
    expect(second.state.history[0].promotion).toBe('q');

    // Si el modelo sigue leyendo mal la dama en los fotogramas siguientes, el
    // tracker lo interpreta como la misma posición (no resincroniza ni cambia turno).
    const repeat1 = tracker.ingest(read(misread, 'white'));
    expect(repeat1.committed).toBe(false);
    expect(repeat1.ignoredReason).toBe('same');
    expect(repeat1.state.fen).toBe(trueFen.fen());
    expect(repeat1.state.turn).toBe('b');
    expect(repeat1.state.status).toBe('synced');
    expect(repeat1.state.history).toHaveLength(1);
    const repeat2 = tracker.ingest(read(misread, 'white'));
    expect(repeat2.state.fen).toBe(trueFen.fen());
    expect(repeat2.state.turn).toBe('b');
    expect(repeat2.state.playerSide).toBe('w');
    expect(repeat2.state.orientation).toBe('white');
    expect(repeat2.state.status).toBe('synced');

    // Y el rival puede responder normalmente sobre ese estado.
    const chess = new Chess(trueFen.fen());
    chess.move('Kh7');
    const reply = tracker.ingest(read(chess.fen().split(' ')[0]));
    expect(reply.committed).toBe(true);
    expect(reply.state.turn).toBe('w');
    expect(reply.state.history.map((m) => m.san)).toEqual([expect.stringMatching(/^e8=Q/), 'Kh7']);
  });

  it('corrige el color mal leído también en coronaciones negras y en capturas con coronación', () => {
    // Negras coronan en e1; la lectura lo confunde con una dama blanca.
    const blackTracker = makeTracker(BLACK_PROMO_FEN);
    const trueBlack = new Chess(BLACK_PROMO_FEN);
    trueBlack.move({ from: 'e2', to: 'e1', promotion: 'q' });
    const misreadBlack = '7k/8/8/8/8/8/8/4Q2K';
    blackTracker.ingest(read(misreadBlack, 'white'));
    const blackResult = blackTracker.ingest(read(misreadBlack, 'white'));
    expect(blackResult.committed).toBe(true);
    expect(blackResult.state.fen).toBe(trueBlack.fen()); // dama negra real
    expect(blackResult.state.turn).toBe('w');
    expect(blackResult.state.history[0].color).toBe('b');
    expect(blackResult.state.history[0].promotion).toBe('q');

    // Blancas capturan en h8 y coronan; la lectura cree que queda una pieza negra.
    const captureTracker = makeTracker(CAPTURE_PROMO_FEN);
    const trueCapture = new Chess(CAPTURE_PROMO_FEN);
    trueCapture.move({ from: 'g7', to: 'h8', promotion: 'q' });
    const misreadCapture = 'k6q/8/8/8/8/8/8/K7';
    captureTracker.ingest(read(misreadCapture, 'white'));
    const captureResult = captureTracker.ingest(read(misreadCapture, 'white'));
    expect(captureResult.committed).toBe(true);
    expect(captureResult.state.fen).toBe(trueCapture.fen());
    expect(captureResult.state.turn).toBe('b');
    expect(captureResult.state.history[0].captured).toBe('r');
    expect(captureResult.state.history[0].promotion).toBe('q');
    expect(captureResult.state.history[0].san).toMatch(/^gxh8=Q/);
  });

  it('combina lectura girada 180° y pieza coronada con color equivocado (dama blanca leída como negra)', () => {
    const tracker = makeTracker(INVERTED_FEN);
    const trueFen = new Chess(INVERTED_FEN);
    trueFen.move({ from: 'a7', to: 'a8', promotion: 'q' });
    // Dama blanca en a8 leída como dama negra, y además todo el tablero girado.
    const misreadTrue = 'q6k/8/1P6/8/8/8/2pp4/7K';
    const garbled = read(flipPlacement180(misreadTrue), 'black');
    const first = tracker.ingest(garbled);
    expect(first.committed).toBe(false);
    const second = tracker.ingest(garbled);
    expect(second.committed).toBe(true);
    expect(second.state.status).toBe('synced');
    expect(second.state.orientation).toBe('white');
    expect(second.state.playerSide).toBe('w');
    expect(second.state.turn).toBe('b');
    expect(second.state.fen).toBe(trueFen.fen());
    expect(second.state.history[0].uci).toBe('a7a8q');
    expect(second.state.history[0].san).toBe('a8=Q+');
  });

  it('si confunde el tipo de pieza coronada, aplica una promoción legal del tipo leído sin perder el turno', () => {
    const tracker = makeTracker(WHITE_PROMO_FEN);
    // Se leyó un alfil blanco en e8 (en vez de, por ejemplo, un caballo): es una
    // coronación legal, se acepta al instante y el turno pasa al rival.
    const readAsBishop = '4B2k/8/8/8/8/8/8/7K';
    const result = tracker.ingest(read(readAsBishop));
    expect(result.committed).toBe(true);
    expect(result.state.status).toBe('synced');
    expect(result.state.turn).toBe('b');
    expect(result.state.history[0].uci).toBe('e7e8b');
    expect(result.state.history[0].san).toBe('e8=B');
    expect(result.state.orientation).toBe('white');
    expect(result.state.playerSide).toBe('w');
    // El FEN resultante es el de la promoción a alfil, no una posición corrupta.
    const expected = new Chess(WHITE_PROMO_FEN);
    expected.move({ from: 'e7', to: 'e8', promotion: 'b' });
    expect(result.state.fen).toBe(expected.fen());
  });

  it('ignora una lectura que solo cambia una casilla (pieza mal leída) sin corromper posición ni turno', () => {
    const tracker = new LiveGameTracker({ sideMode: 'auto', synced: true, initialFen: START_FEN, instantMoveConfidence: 0.94 });
    const startFen = new Chess(START_FEN).fen();
    // Solo cambia d2: peón → caballo blanco. Ninguna jugada legal produce eso.
    const oneSquare = read('rnbqkbnr/pppppppp/8/8/8/8/PPPNPPPP/RNBQKBNR');
    const update = tracker.ingest(oneSquare);
    expect(update.committed).toBe(false);
    expect(update.ignoredReason).toBe('same');
    expect(update.state.fen).toBe(startFen);
    expect(update.state.turn).toBe('w');
    expect(update.state.status).toBe('synced');
    // Y una jugada legal real sigue funcionando después.
    const afterE4 = new Chess(START_FEN);
    afterE4.move('e4');
    const real = tracker.ingest(read(afterE4.fen().split(' ')[0]));
    expect(real.committed).toBe(true);
    expect(real.state.fen).toBe(afterE4.fen());
    expect(real.state.turn).toBe('b');
  });

  it('forceSync aplica también la corrección de orientación en promociones', () => {
    const tracker = makeTracker(INVERTED_FEN);
    const trueFen = new Chess(INVERTED_FEN);
    trueFen.move({ from: 'a7', to: 'a8', promotion: 'q' });
    const wrongPlacement = flipPlacement180(trueFen.fen().split(' ')[0]);
    const update = tracker.forceSync({ ...read(wrongPlacement, 'black'), reliable: false });
    expect(update.committed).toBe(true);
    expect(update.state.orientation).toBe('white');
    expect(update.state.turn).toBe('b');
    expect(update.state.fen).toBe(trueFen.fen());
    expect(update.state.history[0].uci).toBe('a7a8q');
  });

  it('sigue detectando el regreso a la posición inicial sin que le afecte la continuidad', () => {
    const tracker = makeTracker(WHITE_PROMO_FEN);
    const startFen = new Chess(START_FEN).fen();
    // La posición inicial no es alcanzable desde la actual: se acepta en dos lecturas.
    const startPlacement = START_FEN.split(' ')[0];
    const first = tracker.ingest(read(startPlacement));
    expect(first.committed).toBe(false);
    const second = tracker.ingest(read(startPlacement));
    expect(second.committed).toBe(true);
    expect(second.state.fen).toBe(startFen);
    expect(second.state.turn).toBe('w');
    expect(second.state.history).toHaveLength(0);
  });
});
