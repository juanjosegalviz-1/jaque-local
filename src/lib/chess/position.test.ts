import { describe, expect, it } from 'vitest';
import {
  compressPlacement,
  expandPlacement,
  fenFromPlacement,
  inspectPosition,
  recordsFromMoves,
  summarizeCaptures,
  validateFenStrict,
  validatePlacementToFen,
  withTurn,
} from './position';
import { START_FEN, START_PLACEMENT } from '../../types';
import { Chess } from 'chess.js';

describe('expandPlacement / compressPlacement', () => {
  it('expande y recomprime la posición inicial sin pérdida', () => {
    const cells = expandPlacement(START_PLACEMENT);
    expect(cells).not.toBeNull();
    expect(cells).toHaveLength(64);
    expect(cells?.[0]).toBe('r'); // a8
    expect(cells?.[63]).toBe('R'); // h1
    expect(compressPlacement(cells!)).toBe(START_PLACEMENT);
  });

  it('rechaza filas que no suman 8 o caracteres inválidos', () => {
    expect(expandPlacement('8/8/8/8/8/8/8')).toBeNull();
    expect(expandPlacement('9/8/8/8/8/8/8/8')).toBeNull();
    expect(expandPlacement('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNX')).toBeNull();
  });
});

describe('validatePlacementToFen', () => {
  it('acepta la posición inicial e infiere todos los enroques', () => {
    const res = validatePlacementToFen(START_PLACEMENT, 'w');
    expect(res.ok).toBe(true);
    expect(res.fen).toBe(START_FEN);
  });

  it('rechaza reyes ausentes o duplicados', () => {
    expect(validatePlacementToFen('8/8/8/8/8/8/8/4K3', 'w').error).toMatch(/exactamente un rey/);
    expect(validatePlacementToFen('4k3/8/8/8/8/8/8/4KK2', 'w').error).toMatch(/exactamente un rey/);
  });

  it('rechaza peones en primera u octava fila', () => {
    expect(validatePlacementToFen('P3k3/8/8/8/8/8/8/4K3', 'w').error).toMatch(/peones/);
    expect(validatePlacementToFen('4k3/8/8/8/8/8/8/p3K3', 'w').error).toMatch(/peones/);
  });

  it('rechaza que el rey rival esté en jaque cuando no le toca mover', () => {
    const res = validatePlacementToFen('4k3/8/8/8/8/8/4R3/4K3', 'w');
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/negras.*jaque/);
  });

  it('acepta que el rey que mueve esté en jaque', () => {
    const res = validatePlacementToFen('4k3/8/8/8/8/8/4r3/4K3', 'w');
    expect(res.ok).toBe(true);
  });

  it('infiere solo los derechos de enroque compatibles con rey y torre', () => {
    const res = validatePlacementToFen('r3k2r/8/8/8/8/8/8/4K2R', 'w');
    expect(res.ok).toBe(true);
    expect(res.fen?.split(' ')[2]).toBe('Kkq');
  });

  it('limita piezas y peones por bando', () => {
    expect(validatePlacementToFen('4k3/8/8/8/8/8/PPPPPPPP/RNBQKBNR', 'w').ok).toBe(true);
    // 17 piezas blancas (16 + caballo extra en a4).
    expect(validatePlacementToFen('4k3/8/8/8/N7/8/PPPPPPPP/RNBQKBNR', 'w').ok).toBe(false);
  });
});

describe('validateFenStrict', () => {
  it('acepta FEN válidos y conserva todos los campos', () => {
    const res = validateFenStrict(START_FEN);
    expect(res.ok).toBe(true);
    expect(res.fen).toBe(START_FEN);
  });

  it('rechaza texto inválido y posiciones ilegales', () => {
    expect(validateFenStrict('no es un fen').ok).toBe(false);
    // El rey negro está en jaque con las blancas a mover.
    const illegal = validateFenStrict('4k3/8/8/8/8/8/4R3/4K3 w - - 0 1');
    expect(illegal.ok).toBe(false);
    expect(illegal.error).toMatch(/jaque/);
    // Peón en la octava fila.
    expect(validateFenStrict('P3k3/8/8/8/8/8/8/4K3 w - - 0 1').ok).toBe(false);
  });

  it('acepta posiciones de mate y de ahogado', () => {
    // Mate del pasillo: Ra8# con los peones negros bloqueando la escapatoria.
    expect(validateFenStrict('R5k1/5ppp/8/8/8/8/8/4K3 b - - 0 1').ok).toBe(true);
    // Ahogado: rey negro en a8, dama blanca en c7, rey blanco en c6.
    expect(validateFenStrict('k7/2Q5/2K5/8/8/8/8/8 b - - 0 1').ok).toBe(true);
  });
});

describe('inspectPosition', () => {
  it('detecta jaque mate y ganador', () => {
    const info = inspectPosition('R5k1/5ppp/8/8/8/8/8/4K3 b - - 0 1');
    expect(info.isCheckmate).toBe(true);
    expect(info.winner).toBe('w');
    expect(info.resultLabel).toBe('Jaque mate');
    expect(info.kingSquare).toBe('g8');
  });

  it('detecta ahogado y tablas', () => {
    const stale = inspectPosition('k7/2Q5/2K5/8/8/8/8/8 b - - 0 1');
    expect(stale.isStalemate).toBe(true);
    expect(stale.isDraw).toBe(true);
    expect(stale.isCheckmate).toBe(false);
    const draw = inspectPosition('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
    expect(draw.isDraw).toBe(true);
    expect(draw.isGameOver).toBe(true);
  });

  it('marca FEN inválido sin lanzar', () => {
    const info = inspectPosition('basura');
    expect(info.valid).toBe(false);
    expect(info.isGameOver).toBe(true);
  });
});

describe('utilidades varias', () => {
  it('withTurn cambia solo el turno', () => {
    expect(withTurn(START_FEN, 'b')).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1');
  });

  it('fenFromPlacement usa valores neutros y enroques inferidos', () => {
    expect(fenFromPlacement(START_PLACEMENT, 'w')).toBe(START_FEN);
    const noCastling = fenFromPlacement('4k3/8/8/8/8/8/8/4K3', 'b');
    expect(noCastling).toBe('4k3/8/8/8/8/8/8/4K3 b - - 0 1');
  });

  it('summarizeCaptures cuenta piezas ausentes y material', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    expect(summarizeCaptures(fen)).toEqual({ byWhite: [], byBlack: [], materialWhite: 0 });
    // Blancas con una dama y un peón de más (negras sin dama ni un peón).
    const adv = 'rnb1kbnr/ppppppp1/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const cap = summarizeCaptures(adv);
    expect(cap.byWhite).toEqual(['q', 'p']);
    expect(cap.materialWhite).toBe(10);
    expect(cap.byBlack).toEqual([]);
  });

  it('recordsFromMoves reconstruye la secuencia con FEN antes/después', () => {
    const chess = new Chess();
    chess.move('e4');
    chess.move('e5');
    const moves = chess.history({ verbose: true });
    const records = recordsFromMoves(moves, START_FEN, 0, 1000);
    expect(records).toHaveLength(2);
    const afterE4 = new Chess();
    afterE4.move('e4');
    expect(records[0].san).toBe('e4');
    expect(records[0].fenBefore).toBe(START_FEN);
    expect(records[0].fenAfter).toBe(afterE4.fen());
    expect(records[1].color).toBe('b');
    expect(records[1].fenAfter).toBe(chess.fen());
    expect(records[1].timestamp).toBe(1001);
  });
});
