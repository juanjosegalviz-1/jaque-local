/* Conversión y formato de líneas principales (PV) y utilidades de FEN/UCI. */

import { Chess, validateFen, type Square } from 'chess.js';
import type { Color } from '../../types';

export type PromotionPiece = 'q' | 'r' | 'b' | 'n';

export interface UciMove {
  from: Square;
  to: Square;
  promotion?: PromotionPiece;
}

const UCI_RE = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/;
const DEFAULT_MAX_PLIES = 14;

function normalizeMaxPlies(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (value === Infinity) return Number.MAX_SAFE_INTEGER;
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.floor(value));
}

/** Parsea una jugada UCI (`e2e4`, `e7e8q`). Lanza un error si está mal formada. */
export function parseUci(uci: string): UciMove {
  if (typeof uci !== 'string') {
    throw new Error(`Jugada UCI inválida: ${String(uci)}`);
  }
  const match = UCI_RE.exec(uci.trim().toLowerCase());
  if (!match) {
    throw new Error(`Jugada UCI inválida: "${uci}"`);
  }
  const from = match[1] as Square;
  const to = match[2] as Square;
  const promotion = match[3] as PromotionPiece | undefined;
  return promotion ? { from, to, promotion } : { from, to };
}

/** Convierte {from,to,promotion?} a UCI (`e7e8q`). La promoción ausente no agrega sufijo. */
export function moveToUci(move: { from: string; to: string; promotion?: string | null }): string {
  const promotion = move.promotion ? String(move.promotion).toLowerCase() : '';
  return `${move.from}${move.to}${promotion}`;
}

/** Recorta, colapsa espacios y valida con chess.js. Devuelve el FEN normalizado o null. */
export function sanitizeFen(fen: string): string | null {
  if (typeof fen !== 'string') return null;
  const cleaned = fen.trim().replace(/\s+/g, ' ');
  if (!cleaned) return null;
  try {
    return validateFen(cleaned).ok ? cleaned : null;
  } catch {
    return null;
  }
}

/** Devuelve solo la colocación de piezas (primer campo) de un FEN válido, o null. */
export function boardPlacementFromFen(fen: string): string | null {
  const clean = sanitizeFen(fen);
  return clean ? clean.split(' ')[0] : null;
}

/**
 * Convierte una PV en UCI a SAN desde `fen`, hasta `maxPlies` jugadas.
 * Se detiene ante FEN inválido, UCI mal formada, jugada ilegal o fin de partida.
 * No modifica los arreglos del llamador.
 */
export function pvToSan(fen: string, pvUci: string[], maxPlies = DEFAULT_MAX_PLIES): string[] {
  const clean = sanitizeFen(fen);
  if (!clean || !Array.isArray(pvUci) || pvUci.length === 0) return [];
  const limit = normalizeMaxPlies(maxPlies, DEFAULT_MAX_PLIES);
  if (limit === 0) return [];

  let chess: Chess;
  try {
    chess = new Chess(clean);
  } catch {
    return [];
  }

  const san: string[] = [];
  const total = Math.min(pvUci.length, limit);
  for (let i = 0; i < total; i++) {
    let uci: UciMove;
    try {
      uci = parseUci(pvUci[i]);
    } catch {
      break;
    }
    try {
      const applied = chess.move(uci.promotion ? { from: uci.from, to: uci.to, promotion: uci.promotion } : { from: uci.from, to: uci.to });
      san.push(applied.san);
    } catch {
      break;
    }
    if (chess.isGameOver()) break;
  }
  return san;
}

/** Turno y número de jugada siguientes según el FEN; tolera FEN incompletos con valores por defecto. */
function moveContextFromFen(fen: string): { turn: Color; moveNumber: number } {
  const parts = typeof fen === 'string' ? fen.trim().split(/\s+/) : [];
  const turn: Color = parts[1] === 'b' ? 'b' : 'w';
  const parsed = Number.parseInt(parts[5] ?? '', 10);
  const moveNumber = Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  return { turn, moveNumber };
}

/** Etiqueta del número de jugada que le toca mover según el FEN: `12.` (blancas) o `12...` (negras). */
export function moveNumberLabel(fen: string): string {
  const { turn, moveNumber } = moveContextFromFen(fen);
  return `${moveNumber}${turn === 'w' ? '.' : '...'}`;
}

/**
 * Formatea una secuencia SAN ya numerada según el FEN:
 * blancas en la jugada 1 → `1. e4 e5 2. Nf3`; negras tras 1.e4 → `1... e5 2. Nf3 Nc6`.
 * Si se supera `maxPlies` (por defecto 14), trunca y agrega `…`.
 */
export function formatPv(fen: string, pvSan: string[], opts: { maxPlies?: number } = {}): string {
  if (!Array.isArray(pvSan) || pvSan.length === 0) return '';
  const moves = pvSan
    .filter((m): m is string => typeof m === 'string')
    .map((m) => m.trim())
    .filter((m) => m.length > 0);
  const maxPlies = normalizeMaxPlies(opts.maxPlies, DEFAULT_MAX_PLIES);
  if (moves.length === 0 || maxPlies === 0) return '';

  const truncated = moves.length > maxPlies;
  const shown = truncated ? moves.slice(0, maxPlies) : moves;
  const { turn, moveNumber } = moveContextFromFen(fen);
  const parts: string[] = [];
  let currentTurn: Color = turn;
  let currentNumber = moveNumber;

  for (let i = 0; i < shown.length; i++) {
    const san = shown[i];
    if (currentTurn === 'w') {
      parts.push(`${currentNumber}. ${san}`);
      currentTurn = 'b';
    } else {
      parts.push(i === 0 ? `${currentNumber}... ${san}` : san);
      currentTurn = 'w';
      currentNumber += 1;
    }
  }
  if (truncated) parts.push('…');
  return parts.join(' ');
}

/** Primera jugada de la PV en SAN, o null si no se puede aplicar. */
export function firstMoveSan(fen: string, pvUci: string[]): string | null {
  if (!Array.isArray(pvUci) || pvUci.length === 0) return null;
  const san = pvToSan(fen, pvUci, 1);
  return san.length > 0 ? san[0] : null;
}
