import { Chess, type Move } from 'chess.js';
import type { Color, MoveRecord } from '../../types';
import { sanitizeFen } from './pv';

/** Envuelve la creación de una instancia de chess.js sin lanzar excepciones. */
export function safeChess(fen?: string): Chess | null {
  try {
    return fen ? new Chess(fen) : new Chess();
  } catch {
    return null;
  }
}

export interface PositionInfo {
  valid: boolean;
  turn: Color;
  inCheck: boolean;
  isCheckmate: boolean;
  isStalemate: boolean;
  isDraw: boolean;
  isGameOver: boolean;
  winner: Color | null;
  resultLabel: string;
  resultDetail: string;
  kingSquare: string | null;
  legalMovesCount: number;
  onlyMove: boolean;
}

export function inspectPosition(fen: string | null | undefined): PositionInfo {
  const chess = safeChess(fen ?? undefined);
  if (!chess) {
    return {
      valid: false,
      turn: 'w',
      inCheck: false,
      isCheckmate: false,
      isStalemate: false,
      isDraw: false,
      isGameOver: true,
      winner: null,
      resultLabel: 'Posición no válida',
      resultDetail: 'Revisa la notación FEN.',
      kingSquare: null,
      legalMovesCount: 0,
      onlyMove: false,
    };
  }

  const turn = chess.turn();
  const inCheck = chess.inCheck();
  const isCheckmate = chess.isCheckmate();
  const isStalemate = chess.isStalemate();
  const isDraw = chess.isDraw();
  const isGameOver = chess.isGameOver();
  const legalMoves = isGameOver ? [] : chess.moves({ verbose: true });

  let kingSquare: string | null = null;
  if (inCheck) {
    for (const row of chess.board()) {
      for (const piece of row) {
        if (piece && piece.type === 'k' && piece.color === turn) {
          kingSquare = piece.square;
        }
      }
    }
  }

  let winner: Color | null = null;
  let resultLabel = '';
  let resultDetail = '';
  if (isCheckmate) {
    winner = turn === 'w' ? 'b' : 'w';
    resultLabel = 'Jaque mate';
    resultDetail = winner === 'w' ? 'Ganan las blancas.' : 'Ganan las negras.';
  } else if (isStalemate) {
    resultLabel = 'Tablas por ahogado';
    resultDetail = 'El rey no está en jaque, pero no hay jugadas legales.';
  } else if (isDraw) {
    if (chess.isInsufficientMaterial()) {
      resultLabel = 'Tablas';
      resultDetail = 'Material insuficiente para dar mate.';
    } else if (chess.isThreefoldRepetition()) {
      resultLabel = 'Tablas';
      resultDetail = 'Repetición de posición.';
    } else {
      resultLabel = 'Tablas';
      resultDetail = 'Regla de los 50 movimientos.';
    }
  }

  return {
    valid: true,
    turn,
    inCheck,
    isCheckmate,
    isStalemate,
    isDraw,
    isGameOver,
    winner,
    resultLabel,
    resultDetail,
    kingSquare,
    legalMovesCount: legalMoves.length,
    onlyMove: legalMoves.length === 1,
  };
}

export interface CapturedSummary {
  /** Piezas capturadas por las blancas (piezas negras ausentes). */
  byWhite: string[];
  /** Piezas capturadas por las negras (piezas blancas ausentes). */
  byBlack: string[];
  /** Diferencia material positiva = ventaja blanca (en peones). */
  materialWhite: number;
}

const START_COUNTS: Record<string, number> = { p: 8, n: 2, b: 2, r: 2, q: 1 };
const PIECE_VALUES: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const CAPTURE_ORDER = ['q', 'r', 'b', 'n', 'p'];

export function summarizeCaptures(fen: string): CapturedSummary {
  const chess = safeChess(fen);
  const counts: Record<'w' | 'b', Record<string, number>> = {
    w: { p: 0, n: 0, b: 0, r: 0, q: 0 },
    b: { p: 0, n: 0, b: 0, r: 0, q: 0 },
  };
  if (chess) {
    for (const row of chess.board()) {
      for (const piece of row) {
        if (piece && piece.type !== 'k') counts[piece.color][piece.type] += 1;
      }
    }
  }
  const missing = (color: 'w' | 'b') => {
    const list: string[] = [];
    for (const type of CAPTURE_ORDER) {
      const absent = Math.max(0, (START_COUNTS[type] ?? 0) - counts[color][type]);
      for (let i = 0; i < absent; i++) list.push(type);
    }
    return list;
  };
  const missingWhite = missing('w');
  const missingBlack = missing('b');
  const sum = (list: string[]) => list.reduce((acc, p) => acc + (PIECE_VALUES[p] ?? 0), 0);
  return {
    byWhite: missingBlack,
    byBlack: missingWhite,
    materialWhite: sum(missingBlack) - sum(missingWhite),
  };
}

/**
 * Construye un FEN analizable a partir de un campo de colocación (placement)
 * infiriendo los derechos de enroque a partir de reyes y torres en sus casillas
 * iniciales. El turno y el resto de contadores se fijan con valores neutros.
 */
export function fenFromPlacement(placement: string, turn: Color = 'w'): string {
  const rows = placement.split('/');
  if (rows.length !== 8) return `${placement} ${turn} - - 0 1`;
  const rank8 = rows[0] ?? '';
  const rank1 = rows[7] ?? '';
  const expand = (row: string) => row.replace(/[1-8]/g, (n) => '.'.repeat(Number(n)));
  const r8 = expand(rank8);
  const r1 = expand(rank1);
  let rights = '';
  if (r1[4] === 'K') {
    if (r1[7] === 'R') rights += 'K';
    if (r1[0] === 'R') rights += 'Q';
  }
  if (r8[4] === 'k') {
    if (r8[7] === 'r') rights += 'k';
    if (r8[0] === 'r') rights += 'q';
  }
  return `${placement} ${turn} ${rights || '-'} - 0 1`;
}

/** Devuelve una copia del FEN con el turno cambiado. */
export function withTurn(fen: string, turn: Color): string {
  const parts = fen.trim().split(/\s+/);
  if (parts.length < 2) return fen;
  parts[1] = turn;
  return parts.join(' ');
}

const PIECE_CHARS = 'KQRBNPkqrbnp';

/**
 * Expande un campo de colocación FEN (ranks 8..1) a 64 casillas en orden
 * fila por fila: índice 0 = a8, índice 7 = h8, índice 56 = a1, índice 63 = h1.
 * Cadena vacía = casilla vacía. Devuelve null si la estructura no es 8×8.
 */
export function expandPlacement(placement: string): string[] | null {
  const rows = placement.trim().split('/');
  if (rows.length !== 8) return null;
  const cells: string[] = [];
  for (const row of rows) {
    let count = 0;
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') {
        const n = Number(ch);
        for (let i = 0; i < n; i++) {
          cells.push('');
          count += 1;
        }
      } else if (PIECE_CHARS.includes(ch)) {
        cells.push(ch);
        count += 1;
      } else {
        return null;
      }
    }
    if (count !== 8) return null;
  }
  return cells.length === 64 ? cells : null;
}

/** Gira un campo de colocación 180° (la misma posición vista desde el otro lado). */
export function flipPlacement180(placement: string): string {
  return placement
    .trim()
    .split('/')
    .reverse()
    .map((rank) => rank.split('').reverse().join(''))
    .join('/');
}

/** Comprime 64 casillas (orden de expandPlacement) en un campo de colocación FEN. */
export function compressPlacement(cells: string[]): string {
  if (cells.length !== 64) throw new Error('Se esperaban 64 casillas.');
  const rows: string[] = [];
  for (let row = 0; row < 8; row++) {
    let out = '';
    let empty = 0;
    for (let col = 0; col < 8; col++) {
      const piece = cells[row * 8 + col] ?? '';
      if (!piece) {
        empty += 1;
      } else {
        if (empty > 0) {
          out += String(empty);
          empty = 0;
        }
        out += piece;
      }
    }
    if (empty > 0) out += String(empty);
    rows.push(out);
  }
  return rows.join('/');
}

export interface FenValidation {
  ok: boolean;
  fen?: string;
  error?: string;
}

/**
 * Valida una colocación editable y construye un FEN analizable con enroques
 * inferidos. Rechaza posiciones que Stockfish abortaría (reyes ausentes, peones
 * en primera/octava fila, rey rival en jaque cuando no le toca mover, etc.).
 */
export function validatePlacementToFen(placement: string, turn: Color): FenValidation {
  const cells = expandPlacement(placement);
  if (!cells) return { ok: false, error: 'La posición debe tener 8 filas de 8 casillas.' };

  const counts: Record<string, number> = {};
  const pawns: Record<string, number> = { K: 0, Q: 0, R: 0, B: 0, N: 0, P: 0, k: 0, q: 0, r: 0, b: 0, n: 0, p: 0 };
  for (const ch of cells) {
    if (!ch) continue;
    counts[ch] = (counts[ch] ?? 0) + 1;
    pawns[ch] += 1;
  }
  if (counts.K !== 1 || counts.k !== 1) {
    return { ok: false, error: 'Debe haber exactamente un rey blanco y un rey negro.' };
  }
  for (let col = 0; col < 8; col++) {
    if (cells[col] === 'P' || cells[col] === 'p' || cells[56 + col] === 'P' || cells[56 + col] === 'p') {
      return { ok: false, error: 'Los peones no pueden estar en la primera ni en la octava fila.' };
    }
  }
  const whitePieces = cells.filter((c) => c && c === c.toUpperCase()).length;
  const blackPieces = cells.filter((c) => c && c === c.toLowerCase()).length;
  const whitePawns = cells.filter((c) => c === 'P').length;
  const blackPawns = cells.filter((c) => c === 'p').length;
  if (whitePieces > 16 || blackPieces > 16) {
    return { ok: false, error: 'Cada bando puede tener como máximo 16 piezas.' };
  }
  if (whitePawns > 8 || blackPawns > 8) {
    return { ok: false, error: 'Cada bando puede tener como máximo 8 peones.' };
  }

  const placementValue = compressPlacement(cells);
  const fen = fenFromPlacement(placementValue, turn);
  const chess = safeChess(fen);
  if (!chess) return { ok: false, error: 'La posición resultante no es válida.' };

  // El bando que NO mueve no puede estar en jaque (sería una posición ilegal).
  const other: Color = turn === 'w' ? 'b' : 'w';
  const flipped = safeChess(withTurn(fen, other));
  if (flipped?.inCheck()) {
    return { ok: false, error: `El rey de las ${other === 'w' ? 'blancas' : 'negras'} está en jaque cuando no le toca mover.` };
  }
  return { ok: true, fen };
}

/** Valida un FEN completo (conserva todos sus campos) y rechaza posiciones ilegales. */
export function validateFenStrict(fen: string): FenValidation {
  const clean = sanitizeFen(fen);
  if (!clean) return { ok: false, error: 'Esa notación FEN no es válida. Debe describir las 8 filas del tablero y el turno (w/b).' };
  const parts = clean.split(' ');
  const placement = parts[0] ?? '';
  const turn: Color = parts[1] === 'b' ? 'b' : 'w';
  const cells = expandPlacement(placement);
  if (!cells) return { ok: false, error: 'La colocación de piezas del FEN no es válida.' };

  const kings = cells.filter((c) => c === 'K').length;
  const blackKings = cells.filter((c) => c === 'k').length;
  if (kings !== 1 || blackKings !== 1) {
    return { ok: false, error: 'El FEN debe tener exactamente un rey blanco y un rey negro.' };
  }
  for (let col = 0; col < 8; col++) {
    if (cells[col] === 'P' || cells[col] === 'p' || cells[56 + col] === 'P' || cells[56 + col] === 'p') {
      return { ok: false, error: 'Los peones no pueden estar en la primera ni en la octava fila.' };
    }
  }
  const whitePieces = cells.filter((c) => c && c === c.toUpperCase()).length;
  const blackPieces = cells.filter((c) => c && c === c.toLowerCase()).length;
  if (whitePieces > 16 || blackPieces > 16) {
    return { ok: false, error: 'Cada bando puede tener como máximo 16 piezas.' };
  }
  if (cells.filter((c) => c === 'P').length > 8 || cells.filter((c) => c === 'p').length > 8) {
    return { ok: false, error: 'Cada bando puede tener como máximo 8 peones.' };
  }
  const chess = safeChess(clean);
  if (!chess) return { ok: false, error: 'La posición del FEN no es válida.' };

  const other: Color = turn === 'w' ? 'b' : 'w';
  const flipped = safeChess(withTurn(clean, other));
  if (flipped?.inCheck()) {
    return { ok: false, error: `El rey de las ${other === 'w' ? 'blancas' : 'negras'} está en jaque cuando no le toca mover.` };
  }
  return { ok: true, fen: clean };
}

/** Devuelve la pieza (color+tipo) que hay en una casilla según el FEN. */
export function pieceAt(fen: string, square: string): { color: Color; type: string } | null {
  const chess = safeChess(fen);
  if (!chess) return null;
  const piece = chess.get(square as Parameters<Chess['get']>[0]);
  return piece ? { color: piece.color, type: piece.type } : null;
}

/** Convierte una lista de jugadas verbosas de chess.js en MoveRecord. */
export function recordsFromMoves(moves: Move[], initialFen: string, startPly = 0, now = Date.now()): MoveRecord[] {
  const records: MoveRecord[] = [];
  let before = initialFen;
  moves.forEach((move, index) => {
    records.push({
      ply: startPly + index,
      san: move.san,
      uci: `${move.from}${move.to}${move.promotion ?? ''}`,
      color: move.color,
      fenBefore: before,
      fenAfter: move.after,
      from: move.from,
      to: move.to,
      piece: move.piece,
      captured: move.captured,
      promotion: move.promotion,
      timestamp: now + index,
    });
    before = move.after;
  });
  return records;
}
