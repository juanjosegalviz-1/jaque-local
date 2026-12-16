/* Historial de jugadas para Stockfish (repeticiones y regla de 50 jugadas).
 *
 * Un FEN aislado no contiene la historia de la partida: sin ella Stockfish no
 * sabe que una posición ya se repitió dos veces (tablas por triple repetición)
 * ni cuántas jugadas lleva el contador de 50 movimientos. Este módulo toma los
 * registros del tracker y devuelve el sufijo continuo más largo que termina en
 * el FEN actual, listo para `position fen <base> moves <...>`.
 */

import type { MoveRecord } from '../../types';
import { sanitizeFen } from './pv';

export interface EngineHistory {
  /** FEN desde el que arranca la secuencia de jugadas. */
  baseFen: string;
  /** Jugadas UCI legales y consecutivas hasta el FEN actual. */
  moves: string[];
  /** Huella corta y estable para la clave de caché. */
  signature: string;
}

const UCI_MOVE_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
const MAX_HISTORY_MOVES = 1000;

function normFen(fen: string | null | undefined): string {
  return typeof fen === 'string' ? fen.trim().replace(/\s+/g, ' ') : '';
}

function isUciMove(move: unknown): move is string {
  return typeof move === 'string' && UCI_MOVE_RE.test(move);
}

/** FNV-1a de 32 bits: suficiente para distinguir historiales en la caché. */
function hashText(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/**
 * Construye la historia continua que termina en `fen`. Devuelve null si no hay
 * historial utilizable o si el último registro no corresponde a la posición.
 */
export function buildEngineHistory(
  fen: string,
  records: readonly MoveRecord[] | null | undefined,
): EngineHistory | null {
  const current = normFen(fen);
  const cleanCurrent = sanitizeFen(current);
  if (!cleanCurrent || !Array.isArray(records) || records.length === 0) return null;

  // Último registro cuyo resultado coincide con la posición actual.
  let end = records.length - 1;
  while (end >= 0) {
    const rec = records[end];
    if (rec && normFen(rec.fenAfter) === cleanCurrent) break;
    end -= 1;
  }
  if (end < 0) return null;

  const last = records[end];
  if (!last || last.rebuilt || !isUciMove(last.uci)) return null;

  // Extender hacia atrás mientras la cadena fenAfter → fenBefore sea continua.
  let start = end;
  while (start > 0) {
    const prev = records[start - 1];
    const cur = records[start];
    if (!prev || !cur) break;
    if (prev.rebuilt || cur.rebuilt) break;
    if (!isUciMove(prev.uci)) break;
    if (normFen(prev.fenAfter) !== normFen(cur.fenBefore)) break;
    if (!sanitizeFen(normFen(prev.fenBefore))) break;
    start -= 1;
  }

  // Un historial desmesurado se recorta por el principio; el sufijo sigue siendo legal.
  let from = start;
  if (end - from + 1 > MAX_HISTORY_MOVES) from = end - MAX_HISTORY_MOVES + 1;
  const suffix = records.slice(from, end + 1);
  const baseFen = sanitizeFen(normFen(suffix[0]?.fenBefore));
  if (!baseFen) return null;

  const moves: string[] = [];
  for (const rec of suffix) {
    if (!rec || rec.rebuilt || !isUciMove(rec.uci)) return null;
    moves.push(rec.uci);
  }
  if (moves.length === 0) return null;

  return {
    baseFen,
    moves,
    signature: hashText(`${baseFen}|${moves.join(' ')}`),
  };
}
