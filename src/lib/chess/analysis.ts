/* Utilidades puras de evaluación y clasificación de jugadas.
 * Los EngineScore del motor llegan siempre desde la perspectiva del lado que mueve. */

import type { Color, EngineScore, MoveClass } from '../../types';

/** Equivalente en peones de una evaluación de mate (para ordenar y dibujar la barra). */
export const MATE_PAWN = 100;
/** Equivalente en centipeones de una evaluación de mate. */
export const MATE_CP = 10000;

/** Pendiente de la logística de la barra: +1 → ~65 %, +3 → ~86 %, +5 → ~95 %. */
export const EVAL_LOGISTIC_K = 0.6;
/** A partir de este valor en peones se considera evaluación de mate (|x| ≥ 50). */
const MATE_BAR_THRESHOLD = 50;

const MINUS = '−'; // signo menos tipográfico (U+2212)

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function finiteOr(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

/** Convierte un EngineScore (perspectiva del lado que mueve) a peones desde la perspectiva de las blancas. */
export function scoreToWhitePawns(score: EngineScore, turn: Color): number {
  const value = finiteOr(score?.value, 0);
  if (score?.type === 'mate') {
    // Un mate más corto debe valer más: M1 = 100, M2 = 99.9, M3 = 99.8, ... con suelo en 50.
    const moves = Math.max(1, Math.abs(value));
    const magnitude = Math.max(MATE_BAR_THRESHOLD, MATE_PAWN - (moves - 1) * 0.1);
    // value > 0: el lado que mueve da mate. value <= 0 (incluido 0): lo recibe.
    const sideToMoveSign = value > 0 ? 1 : -1;
    const whiteSign = turn === 'w' ? 1 : -1;
    return whiteSign * sideToMoveSign * magnitude;
  }
  const whitePawns = (turn === 'w' ? value : -value) / 100;
  return whitePawns === 0 ? 0 : whitePawns; // evita -0
}

/** Convierte un EngineScore a peones desde la perspectiva indicada (MATE_PAWN para mates). */
export function scoreForPerspective(score: EngineScore, sideToMove: Color, perspective: Color): number {
  const whitePawns = scoreToWhitePawns(score, sideToMove);
  return perspective === 'w' ? whitePawns : -whitePawns;
}

/**
 * Formatea una evaluación en peones: `+0.35`, `−0.20`, `+1.40`, `+10.5`, `0.00`.
 * Dos decimales por debajo de 9.95; un decimal por encima. Cero siempre como `0.00`.
 */
export function formatPawns(pawns: number): string {
  if (!Number.isFinite(pawns)) return '0.00';
  const abs = Math.abs(pawns);
  const body = abs > 9.95 ? abs.toFixed(1) : abs.toFixed(2);
  if (Number(body) === 0) return '0.00';
  return `${pawns > 0 ? '+' : MINUS}${body}`;
}

/** `+Mn` si la perspectiva da mate; `−Mn` si la recibe. */
export function formatMateShort(mateIn: number, perspectiveDelivers: boolean): string {
  const n = Math.max(1, Math.abs(Math.trunc(finiteOr(mateIn, 0))) || 1);
  return `${perspectiveDelivers ? '+' : MINUS}M${n}`;
}

/** true si la perspectiva es la que recibe el mate. */
function perspectiveGetsMated(value: number, sideToMove: Color, perspective: Color): boolean {
  const sideToMoveDelivers = value > 0;
  const perspectiveIsSideToMove = perspective === sideToMove;
  return sideToMoveDelivers ? !perspectiveIsSideToMove : perspectiveIsSideToMove;
}

/**
 * Formatea un EngineScore para mostrar: cp → `+0.35` / `−0.20` / `0.00`; mate → `+M3` / `−M3`.
 * `+M` indica que la perspectiva da mate; `−M` que lo recibe.
 */
export function formatScore(score: EngineScore, sideToMove: Color, perspective: Color): string {
  const value = finiteOr(score?.value, 0);
  if (score?.type === 'mate') {
    const delivers = !perspectiveGetsMated(value, sideToMove, perspective);
    return formatMateShort(value, delivers);
  }
  return formatPawns(scoreForPerspective(score, sideToMove, perspective));
}

/**
 * Expectativa de victoria de las blancas (0..1) según los peones blancos.
 * Logística con EVAL_LOGISTIC_K; para |x| ≥ 50 (mate) devuelve 1 o 0. Para posiciones
 * normales se acota a 0.03..0.97 para que la barra nunca quede completamente llena.
 */
export function expectedScore(whitePawns: number): number {
  const x = finiteOr(whitePawns, 0);
  if (x >= MATE_BAR_THRESHOLD) return 1;
  if (x <= -MATE_BAR_THRESHOLD) return 0;
  return clamp(1 / (1 + Math.exp(-EVAL_LOGISTIC_K * x)), 0.03, 0.97);
}

/** Porcentaje (0..100) de la barra de evaluación ocupado por las blancas. Monótono en whitePawns. */
export function evalBarPercent(whitePawns: number): number {
  return expectedScore(whitePawns) * 100;
}

export type AdvantageLevel = 'equal' | 'slight' | 'clear' | 'decisive' | 'winning';
export type AdvantageSide = 'white' | 'black' | 'equal';

export interface AdvantageDescription {
  side: AdvantageSide;
  label: string;
  short: string;
}

/** Escalón de ventaja según los peones blancos: <0.3 igualada, <1 ligera, <3 clara, <6 decisiva, ≥6 ganadora. */
export function advantageLevel(whitePawns: number): AdvantageLevel {
  const x = Math.abs(finiteOr(whitePawns, 0));
  if (x >= 6) return 'winning';
  if (x >= 3) return 'decisive';
  if (x >= 1) return 'clear';
  if (x >= 0.3) return 'slight';
  return 'equal';
}

/** Describe la ventaja en español a partir de los peones blancos. `short` usa el signo desde blancas. */
export function describeAdvantage(whitePawns: number): AdvantageDescription {
  const x = finiteOr(whitePawns, 0);
  const level = advantageLevel(x);
  if (level === 'equal') {
    return { side: 'equal', label: 'Posición igualada', short: 'Igualada' };
  }
  const isWhite = x > 0;
  const side: AdvantageSide = isWhite ? 'white' : 'black';
  const plural = isWhite ? 'blancas' : 'negras';
  let label: string;
  switch (level) {
    case 'slight':
      label = `Ligera ventaja de las ${plural}`;
      break;
    case 'clear':
      label = `Ventaja de las ${plural}`;
      break;
    case 'decisive':
      label = `Ventaja decisiva de las ${plural}`;
      break;
    case 'winning':
      label = `Posición ganadora para las ${plural}`;
      break;
  }
  return { side, label, short: formatPawns(x) };
}

export type MoveClassTone = 'accent' | 'good' | 'neutral' | 'warn' | 'danger' | 'gold';

export interface MoveClassMeta {
  label: string;
  symbol: string;
  tone: MoveClassTone;
}

export const MOVE_CLASS_META: Record<MoveClass, MoveClassMeta> = {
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

export interface ClassifyMoveInput {
  /** Pérdida estimada en peones (0 = óptima). Negativa o NaN se tratan como 0. */
  lossP: number;
  playedUci?: string;
  bestUci?: string;
  /** Informativo: no existe clase "book"; la UI muestra la apertura por separado. */
  isBook?: boolean;
  /** Única jugada legal: prevalece sobre cualquier otro criterio. */
  isForced?: boolean;
  /** Sacrificio explícito declarado por el llamador; solo entonces puede salir "brilliant". */
  isSacrifice?: boolean;
  /** Informativo: no altera la clasificación. */
  isOnlyMove?: boolean;
}

/** Normaliza una jugada UCI: minúsculas, sin espacios ni "=" (p. ej. `E7E8=Q` → `e7e8q`). */
export function normalizeUci(uci: string): string {
  if (typeof uci !== 'string') return '';
  return uci.trim().toLowerCase().replace(/=+/g, '').replace(/\s+/g, '');
}

interface LooseUci {
  from: string;
  to: string;
  promotion?: string;
}

function parseLooseUci(uci: string): LooseUci | null {
  const match = /^([a-h][1-8])([a-h][1-8])([qrbn])?$/.exec(uci);
  if (!match) return null;
  return match[3] ? { from: match[1], to: match[2], promotion: match[3] } : { from: match[1], to: match[2] };
}

/**
 * true si la jugada jugada coincide con la mejor del motor.
 * Misma casilla de origen/destino y, si una de las dos omite la pieza de coronación,
 * se consideran equivalentes (`e7e8` ≡ `e7e8q`). Promociones distintas no coinciden.
 */
export function isBestMove(playedUci: string, bestUci: string): boolean {
  const played = normalizeUci(playedUci);
  const best = normalizeUci(bestUci);
  if (!played || !best) return false;
  if (played === best) return true;
  const a = parseLooseUci(played);
  const b = parseLooseUci(best);
  if (!a || !b) return false;
  return a.from === b.from && a.to === b.to && (!a.promotion || !b.promotion);
}

/**
 * Pérdida en peones de una jugada: max(0, antes − después), acotada a [0, 50].
 * `evalBeforeMoverPawns`: mejor evaluación para el que mueve ANTES de la jugada (su perspectiva).
 * `evalAfterMoverPawns`: evaluación de la posición DESPUÉS de la jugada desde la perspectiva
 * del MISMO que movió (es decir, el negativo de la mejor evaluación del rival).
 */
export function moveLossP(evalBeforeMoverPawns: number, evalAfterMoverPawns: number): number {
  if (Number.isNaN(evalBeforeMoverPawns) || Number.isNaN(evalAfterMoverPawns)) return 0;
  const before = clamp(evalBeforeMoverPawns, -MATE_BAR_THRESHOLD, MATE_BAR_THRESHOLD);
  const after = clamp(evalAfterMoverPawns, -MATE_BAR_THRESHOLD, MATE_BAR_THRESHOLD);
  return clamp(before - after, 0, MATE_BAR_THRESHOLD);
}

/** Evalúa un EngineScore en peones desde la perspectiva de `mover`. */
export function evalFromMoverPerspective(score: EngineScore, sideToMove: Color, mover: Color): number {
  return scoreForPerspective(score, sideToMove, mover);
}

/**
 * Clasifica una jugada a partir de su pérdida en peones y metadatos.
 * Umbrales: ≤0.03 mejor; <0.15 excelente; <0.4 buena; <0.9 imprecisión; <2.0 error; ≥2.0 error grave.
 * `isForced` prevalece siempre. "Brillante" solo con `isSacrifice` explícito y pérdida ≤ 0.05.
 */
export function classifyMove(input: ClassifyMoveInput): MoveClass {
  const rawLoss = typeof input?.lossP === 'number' ? input.lossP : 0;
  const loss = Number.isNaN(rawLoss) ? 0 : Math.max(0, rawLoss);
  if (input?.isForced) return 'forced';
  const matchesBest =
    Boolean(input?.playedUci && input?.bestUci && isBestMove(input.playedUci, input.bestUci)) || loss <= 0.03;
  if (matchesBest) {
    return input?.isSacrifice && loss <= 0.05 ? 'brilliant' : 'best';
  }
  if (loss < 0.15) return 'excellent';
  if (loss < 0.4) return 'good';
  if (loss < 0.9) return 'inaccuracy';
  if (loss < 2.0) return 'mistake';
  return 'blunder';
}
