/* Explicación en español de la jugada recomendada por el motor.
 * Solo hechos verificables con chess.js y heurísticas conservadoras; nunca lanza errores. */

import { Chess, type Move } from 'chess.js';
import type { Color, EngineScore } from '../../types';
import { advantageLevel, formatPawns, scoreToWhitePawns } from './analysis';
import { formatPv, parseUci, sanitizeFen } from './pv';

export interface ExplainLine {
  multipv: number;
  pvSan: string[];
  score: EngineScore;
}

export interface ExplainInput {
  /** Posición ANTES de la jugada recomendada; el turno del FEN es el del motor. */
  fen: string;
  bestSan: string;
  bestUci: string;
  /** Evaluación desde la perspectiva del lado que mueve, para la mejor jugada. */
  score: EngineScore;
  /** Evaluación en peones desde la perspectiva de las blancas. */
  whitePawns: number;
  /** Líneas ya en SAN, ordenadas; multipv 1 = mejor. */
  lines?: ExplainLine[];
  playerSide: Color;
  isBook?: boolean;
  openingName?: string;
  sideToMove: Color;
}

export interface Explanation {
  headline: string;
  bullets: string[];
  plan?: string;
}

const MAX_BULLETS = 4;
const PLAN_MAX_PLIES = 10;
/** Hasta este número de jugada completa se considera apertura. */
const OPENING_MAX_FULLMOVE = 10;
const PRECISION_BULLET = 'Es la jugada más precisa de la posición.';
const LOST_BULLET = 'La posición está claramente desfavorable; prioriza la defensa y la resistencia.';

interface PieceInfo {
  name: string;
  article: 'un' | 'una';
}

const PIECES: Record<string, PieceInfo> = {
  p: { name: 'peón', article: 'un' },
  n: { name: 'caballo', article: 'un' },
  b: { name: 'alfil', article: 'un' },
  r: { name: 'torre', article: 'una' },
  q: { name: 'dama', article: 'una' },
  k: { name: 'rey', article: 'un' },
};

const PROMOTION_TEXT: Record<string, string> = {
  q: 'Corona peón; gana una dama.',
  r: 'Corona a torre.',
  b: 'Corona a alfil.',
  n: 'Corona a caballo.',
};

function fallbackExplanation(): Explanation {
  return {
    headline: 'Análisis disponible.',
    bullets: ['Consulta las líneas del motor.'],
    plan: undefined,
  };
}

function normalizeScore(score: EngineScore | null | undefined): EngineScore | null {
  if (!score || typeof score !== 'object') return null;
  if (score.type !== 'cp' && score.type !== 'mate') return null;
  if (typeof score.value !== 'number' || !Number.isFinite(score.value)) return null;
  return { type: score.type, value: score.value };
}

function matePlies(score: EngineScore): number {
  return Math.max(1, Math.abs(Math.trunc(score.value)) || 1);
}

function buildHeadline(score: EngineScore, whitePawns: number): string {
  if (score.type === 'mate') {
    const n = matePlies(score);
    if (score.value > 0) {
      return `Hay mate forzado en ${n} ${n === 1 ? 'jugada' : 'jugadas'}.`;
    }
    return `El rival tiene mate forzado en ${n}; busca la defensa más resistente.`;
  }
  const level = advantageLevel(whitePawns);
  const sideName = whitePawns > 0 ? 'blancas' : 'negras';
  switch (level) {
    case 'slight':
      return `Las ${sideName} tienen una ligera ventaja.`;
    case 'clear':
      return `Las ${sideName} tienen una ventaja clara.`;
    case 'decisive':
      return `Las ${sideName} tienen una ventaja decisiva.`;
    case 'winning':
      return `Las ${sideName} tienen una posición ganadora.`;
    case 'equal':
    default:
      return 'Posición equilibrada, sin ventaja clara.';
  }
}

/** Aplica la mejor jugada probando UCI y, si falla, SAN. Devuelve null sin lanzar. */
function applyBestMove(chess: Chess, bestUci: string, bestSan: string): Move | null {
  if (typeof bestUci === 'string' && bestUci.trim()) {
    try {
      const { from, to, promotion } = parseUci(bestUci);
      return chess.move(promotion ? { from, to, promotion } : { from, to });
    } catch {
      /* se intenta con SAN */
    }
  }
  if (typeof bestSan === 'string' && bestSan.trim()) {
    try {
      return chess.move(bestSan.trim());
    } catch {
      return null;
    }
  }
  return null;
}

function isCentralSquare(square: string): boolean {
  const file = square[0];
  const rank = Number(square[1]);
  return file >= 'c' && file <= 'f' && rank >= 3 && rank <= 6;
}

/** Rasgo posicional de una jugada sin táctica inmediata (captura, jaque, enroque, corona). */
function describePositional(move: Move, openingish: boolean): string {
  const to = move.to;
  const homeRank = move.color === 'w' ? '1' : '8';
  const fromBackRank = move.from[1] === homeRank;

  if (move.piece === 'p' && (to === 'd4' || to === 'e4' || to === 'd5' || to === 'e5')) {
    return 'Toma el centro con un peón.';
  }
  if (openingish && fromBackRank && move.piece === 'n') {
    return isCentralSquare(to) ? 'Desarrolla el caballo hacia el centro.' : 'Desarrolla el caballo.';
  }
  if (openingish && fromBackRank && move.piece === 'b') {
    return isCentralSquare(to) ? 'Desarrolla el alfil hacia el centro.' : 'Desarrolla el alfil y activa sus diagonales.';
  }
  if (!openingish && (move.piece === 'k' || move.piece === 'q')) {
    // En el medio juego no afirmamos que una jugada tranquila de rey o dama "mejore" la posición.
    return PRECISION_BULLET;
  }
  return `Mejora la posición de tu ${PIECES[move.piece]?.name ?? 'pieza'}.`;
}

/** Compara la mejor línea con la segunda usando peones desde la perspectiva del lado que mueve. */
function pushSecondLineBullet(first: ExplainLine, second: ExplainLine, push: (text: string) => void): void {
  const firstScore = first.score;
  const secondScore = second.score;
  if (!firstScore || !secondScore) return;
  if (firstScore.type !== 'cp' || secondScore.type !== 'cp') return;
  if (!Number.isFinite(firstScore.value) || !Number.isFinite(secondScore.value)) return;

  const firstPawns = firstScore.value / 100;
  const secondPawns = secondScore.value / 100;
  const gap = Math.round((firstPawns - secondPawns) * 100) / 100;
  const secondSan = Array.isArray(second.pvSan) && typeof second.pvSan[0] === 'string' ? second.pvSan[0].trim() : '';
  if (!secondSan) return;

  if (gap >= 0.6) {
    push(`Es claramente superior a la segunda opción (${secondSan}, ${formatPawns(gap)} mejor).`);
  } else if (gap >= 0 && gap < 0.12) {
    if (Math.abs(firstPawns) < 1) {
      push('Varias jugadas mantienen la igualdad; esta es la más precisa.');
    } else {
      push('Hay varias jugadas muy parecidas en evaluación; esta es la más precisa.');
    }
  }
}

/** Construye la explicación en español de la jugada recomendada. Nunca lanza. */
export function buildExplanation(input: ExplainInput): Explanation {
  try {
    if (!input || typeof input !== 'object') return fallbackExplanation();
    const clean = sanitizeFen(input.fen);
    if (!clean) return fallbackExplanation();
    const score = normalizeScore(input.score);
    if (!score) return fallbackExplanation();

    let chess: Chess;
    try {
      chess = new Chess(clean);
    } catch {
      return fallbackExplanation();
    }

    const fenFields = clean.split(' ');
    const fenTurn: Color = fenFields[1] === 'b' ? 'b' : 'w';
    const turn: Color = input.sideToMove === 'w' || input.sideToMove === 'b' ? input.sideToMove : fenTurn;

    const move = applyBestMove(chess, input.bestUci, input.bestSan);
    if (!move) return fallbackExplanation();

    const whitePawns = Number.isFinite(input.whitePawns) ? input.whitePawns : scoreToWhitePawns(score, turn);
    const fullmoveField = Number.parseInt(fenFields[5] ?? '', 10);
    const fullmove = Number.isFinite(fullmoveField) && fullmoveField > 0 ? fullmoveField : 1;
    const openingish = fullmove <= OPENING_MAX_FULLMOVE;
    const headline = buildHeadline(score, whitePawns);

    const bullets: string[] = [];
    const pushBullet = (text: string): void => {
      const trimmed = text.trim();
      if (!trimmed || bullets.length >= MAX_BULLETS || bullets.includes(trimmed)) return;
      bullets.push(trimmed);
    };

    if (input.isBook && typeof input.openingName === 'string' && input.openingName.trim()) {
      pushBullet(`Estás en la apertura: ${input.openingName.trim()}.`);
    }

    const mateIn = score.type === 'mate' && score.value > 0 ? matePlies(score) : null;
    if (mateIn !== null) {
      pushBullet(`La línea principal fuerza el mate en ${mateIn} ${mateIn === 1 ? 'jugada' : 'jugadas'}.`);
    }

    // Rasgos objetivos de la jugada, ya aplicada sobre el tablero.
    const givesCheck = chess.isCheck();
    const givesCheckmate = chess.isCheckmate();
    const replies = chess.isGameOver() ? [] : chess.moves({ verbose: true });
    const canOpponentRecapture = replies.some((reply) => reply.to === move.to && reply.isCapture());

    const features: string[] = [];
    if (move.isPromotion() && move.promotion) {
      features.push(PROMOTION_TEXT[move.promotion] ?? 'Corona el peón.');
    }
    if (move.isKingsideCastle() || move.isQueensideCastle()) {
      features.push('Enroca para poner el rey a salvo y activar la torre.');
    }
    if (move.isCapture() && move.captured) {
      const captured = PIECES[move.captured];
      if (captured) {
        // Solo afirmamos "gana material" si el rival no puede recuperar en la casilla de destino.
        features.push(
          canOpponentRecapture
            ? `Captura ${captured.article} ${captured.name} con ${move.san}.`
            : `Gana material con ${move.san}.`,
        );
      }
    }
    if (givesCheckmate) features.push(`Da jaque mate con ${move.san}.`);
    else if (givesCheck) features.push('Da jaque y gana tiempo.');
    if (features.length === 0) features.push(describePositional(move, openingish));
    for (const text of features) pushBullet(text);

    const lines = Array.isArray(input.lines) ? input.lines.filter((line) => line && typeof line === 'object') : [];
    const sortedLines = [...lines].sort((a, b) => (Number(a.multipv) || 0) - (Number(b.multipv) || 0));
    const [firstLine, secondLine] = sortedLines;
    if (firstLine && secondLine) pushSecondLineBullet(firstLine, secondLine, pushBullet);

    // Posición perdida para el lado que mueve (solo evaluaciones cp; el mate ya lo dice el titular).
    const sideToMovePawns = turn === 'w' ? whitePawns : -whitePawns;
    if (score.type === 'cp' && sideToMovePawns <= -3) pushBullet(LOST_BULLET);

    // Si solo hay una observación y no es ya la genérica, agregamos la precisión de la jugada.
    if (bullets.length === 1 && bullets[0] !== PRECISION_BULLET) pushBullet(PRECISION_BULLET);

    let plan: string | undefined;
    const withPv = sortedLines.filter(
      (line) => Array.isArray(line.pvSan) && line.pvSan.some((m) => typeof m === 'string' && m.trim().length > 0),
    );
    const principal = withPv.find((line) => line.multipv === 1) ?? withPv[0];
    if (principal) {
      const pvText = formatPv(clean, principal.pvSan, { maxPlies: PLAN_MAX_PLIES });
      if (pvText) plan = `Plan principal: ${pvText}`;
    }

    return { headline, bullets, plan };
  } catch {
    return fallbackExplanation();
  }
}
