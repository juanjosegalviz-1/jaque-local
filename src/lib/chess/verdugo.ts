/* Remate Verdugo: orden práctico de las líneas del motor para ganar antes.
 *
 * Stockfish ordena por evaluación (o mate más corto cuando ya hay mate). En
 * posiciones ganadoras pero no forzadas, varias jugadas pueden valer casi lo
 * mismo en centipeones y no todas convierten igual de bien. Con MultiPV y WDL
 * (victoria/tablas/derrota calibrados por Stockfish) subimos al primer puesto
 * la candidata con más probabilidad de victoria siempre que su evaluación no
 * sea peor que la mejor por más de un margen pequeño. Nunca cambia el mate más
 * corto ni elige una jugada claramente inferior.
 */

import type { EngineLine, EngineScore, EngineWdl, Color } from '../../types';

/** Diferencia máxima en centipeones para considerarla "casi igual de buena". */
export const PRACTICAL_WIN_MARGIN_CP = 12;
/** Ganancia mínima de probabilidad de victoria (0..1000) para cambiar de línea. */
export const PRACTICAL_WIN_GAIN_PERMILLE = 5;

export interface PracticalCandidate {
  multipv: number;
  score: EngineScore;
  wdl?: EngineWdl;
}

/** Probabilidad de victoria (0..1) del lado que mueve según WDL. */
export function winProbability(wdl: EngineWdl | null | undefined): number {
  if (!wdl || !Number.isFinite(wdl.win)) return 0;
  return Math.max(0, Math.min(1, wdl.win / 1000));
}

/** Puntos esperados (victoria=1, tablas=0.5) del lado que mueve según WDL. */
export function expectedPoints(wdl: EngineWdl | null | undefined): number {
  if (!wdl) return 0;
  const win = Number.isFinite(wdl.win) ? wdl.win : 0;
  const draw = Number.isFinite(wdl.draw) ? wdl.draw : 0;
  return Math.max(0, Math.min(1, (win + draw * 0.5) / 1000));
}

/** Probabilidad de victoria (0..1) del jugador `perspective` a partir del WDL del lado que mueve. */
export function winChanceForPlayer(
  wdl: EngineWdl | null | undefined,
  sideToMove: Color,
  perspective: Color,
): number | null {
  if (!wdl || !Number.isFinite(wdl.win) || !Number.isFinite(wdl.loss)) return null;
  const value = sideToMove === perspective ? wdl.win : wdl.loss;
  return Math.max(0, Math.min(1, value / 1000));
}

function isPositiveMate(score: EngineScore | null | undefined): score is EngineScore {
  return Boolean(score && score.type === 'mate' && Number.isFinite(score.value) && score.value > 0);
}

function betterPositiveMate(a: EngineScore, b: EngineScore): boolean {
  return isPositiveMate(a) && isPositiveMate(b) && a.value < b.value;
}

/**
 * Elige el índice de la línea recomendada dentro de `lines` (ordenadas por multipv).
 * - Con mate a favor: el mate más corto (aunque otra línea tenga WDL distinto).
 * - Con líneas cp y WDL: otra línea dentro del margen de evaluación con una
 *   probabilidad de victoria mayor por al menos `PRACTICAL_WIN_GAIN_PERMILLE`.
 * - En cualquier otro caso: la primera línea del motor.
 */
export function choosePracticalIndex<T extends PracticalCandidate>(lines: readonly T[]): number {
  if (!Array.isArray(lines) || lines.length <= 1) return 0;
  const sorted = [...lines].sort((a, b) => a.multipv - b.multipv);
  const best = sorted[0];
  if (!best) return 0;

  // Mate a favor: el más corto posible (valor positivo menor).
  if (isPositiveMate(best.score)) {
    let pick = 0;
    for (let i = 1; i < sorted.length; i += 1) {
      const cand = sorted[i];
      if (cand && betterPositiveMate(cand.score, sorted[pick]!.score)) pick = i;
    }
    return pick;
  }

  if (best.score.type !== 'cp' || !best.wdl || !Number.isFinite(best.score.value)) return 0;
  let pick = 0;
  let pickWin = best.wdl.win;
  for (let i = 1; i < sorted.length; i += 1) {
    const cand = sorted[i];
    if (!cand || cand.score.type !== 'cp' || !cand.wdl) continue;
    if (!Number.isFinite(cand.score.value)) continue;
    // Evaluación desde el lado que mueve: nunca aceptar una línea peor por > margen.
    if (best.score.value - cand.score.value > PRACTICAL_WIN_MARGIN_CP) continue;
    // Solo desempatar cuando ambas siguen siendo comparables en evaluación.
    if (cand.wdl.win - pickWin >= PRACTICAL_WIN_GAIN_PERMILLE) {
      pick = i;
      pickWin = cand.wdl.win;
    }
  }
  return pick;
}

/**
 * Devuelve las líneas con la recomendada práctica primero y `multipv`
 * renumerado 1..n. Con `enabled=false` solo ordena por multipv sin tocar nada.
 */
export function applyPracticalWinOrdering<T extends PracticalCandidate>(
  lines: readonly T[],
  enabled: boolean,
): T[] {
  if (!Array.isArray(lines)) return [];
  const sorted = [...lines].sort((a, b) => a.multipv - b.multipv);
  if (!enabled || sorted.length <= 1) {
    return sorted.map((line, i) => ({ ...line, multipv: i + 1 }));
  }
  const pick = choosePracticalIndex(sorted);
  const chosen = sorted[pick];
  if (!chosen) return sorted.map((line, i) => ({ ...line, multipv: i + 1 }));
  const ordered = [chosen, ...sorted.filter((_, i) => i !== pick)];
  return ordered.map((line, i) => ({ ...line, multipv: i + 1 }));
}

/** Aplica el orden práctico a líneas completas del motor. */
export function orderEngineLines(lines: readonly EngineLine[], enabled: boolean): EngineLine[] {
  return applyPracticalWinOrdering(lines, enabled);
}
