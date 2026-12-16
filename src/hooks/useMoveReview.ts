import { useEffect, useRef } from 'react';
import type { AppTab, EngineLine, EngineSnapshot, MoveRecord } from '../types';
import { useAppStore } from '../state/useAppStore';
import { inspectPosition } from '../lib/chess/position';
import {
  MATE_PAWN,
  classifyMove,
  moveLossP,
  scoreToWhitePawns,
} from '../lib/chess/analysis';
import { lookupOpening } from '../lib/chess/openings';
import { formatOpeningLabel } from '../lib/openingNamesEs';

type Scope = 'live' | 'board';

interface PrevState {
  scope: Scope;
  fen: string;
  snapshot: EngineSnapshot | null;
  historyLength: number;
}

interface PendingReview {
  scope: Scope;
  index: number;
  fenAfter: string;
  record: MoveRecord;
  beforeLine: EngineLine;
  onlyMove: boolean;
}

function stmPawns(score: EngineLine['score'], turn: 'w' | 'b'): number {
  const white = scoreToWhitePawns(score, turn);
  return turn === 'w' ? white : -white;
}

/**
 * Clasifica la última jugada (Mejor, Excelente, Imprecisión, Error…) comparando
 * la evaluación del motor antes y después del movimiento.
 */
export function useMoveReview(activeTab: AppTab, fen: string | null, snapshot: EngineSnapshot | null): void {
  const prevRef = useRef<PrevState | null>(null);
  const pendingRef = useRef<PendingReview | null>(null);

  useEffect(() => {
    const scope: Scope | null = activeTab === 'live' || activeTab === 'board' ? activeTab : null;
    if (!scope || !fen) {
      prevRef.current = null;
      pendingRef.current = null;
      return;
    }

    const store = useAppStore.getState();
    const state = scope === 'live' ? store.live : store.board;
    if (state.fen !== fen) return;
    const history = state.history;
    const prev = prevRef.current;
    const fresh = snapshot && snapshot.fen === fen ? snapshot : null;

    // 1) Detectar una jugada nueva (transición de FEN con un registro añadido).
    if (prev && prev.scope === scope && prev.fen !== fen) {
      pendingRef.current = null;
      const matches: Array<{ record: MoveRecord; index: number }> = [];
      history.forEach((record, index) => {
        if (!record.rebuilt && record.fenAfter === fen && record.fenBefore === prev.fen) {
          matches.push({ record, index });
        }
      });
      const hadAnalysis =
        prev.snapshot &&
        prev.snapshot.fen === prev.fen &&
        prev.snapshot.lines.length > 0 &&
        prev.snapshot.lines[0].pv.length > 0 &&
        prev.snapshot.depth >= 6;

      // Anotar apertura aunque no haya análisis previo suficiente.
      if (matches.length === 1 && history.length === prev.historyLength + 1) {
        const { record, index } = matches[0];
        if (hadAnalysis && prev.snapshot) {
          pendingRef.current = {
            scope,
            index,
            fenAfter: fen,
            record,
            beforeLine: prev.snapshot.lines[0],
            onlyMove: inspectPosition(record.fenBefore).onlyMove,
          };
        }
        const openingEntry = lookupOpening(fen);
        if (openingEntry && !record.opening) {
          const opening = formatOpeningLabel(openingEntry.eco, openingEntry.name);
          const nextHistory = history.map((m, i) => (i === index ? { ...m, opening } : m));
          useAppStore.getState().annotateHistory(scope, nextHistory);
        }
      }
    }

    // 2) Guardar la foto más reciente de la posición actual.
    prevRef.current = { scope, fen, snapshot: fresh, historyLength: history.length };

    // 3) Finalizar la clasificación pendiente cuando el análisis posterior madura.
    const pending = pendingRef.current;
    if (!pending || pending.scope !== scope || pending.fenAfter !== fen) return;

    const info = inspectPosition(fen);
    if (!info.valid) {
      pendingRef.current = null;
      return;
    }

    let ready = false;
    let afterWhite: number | null = null;
    let afterStm: number | null = null;

    if (info.isGameOver) {
      ready = true;
      if (info.isCheckmate) {
        afterWhite = info.winner === 'w' ? MATE_PAWN : -MATE_PAWN;
        // El lado que mueve está mateado, por lo que su evaluación es -MATE.
        afterStm = -MATE_PAWN;
      } else {
        afterWhite = 0;
        afterStm = 0;
      }
    } else if (fresh && fresh.lines.length > 0 && (fresh.depth >= 10 || fresh.complete)) {
      ready = true;
      afterWhite = scoreToWhitePawns(fresh.lines[0].score, info.turn);
      afterStm = stmPawns(fresh.lines[0].score, info.turn);
    }

    if (!ready || afterWhite === null || afterStm === null) return;

    const mover = pending.record.color;
    const beforeTurn: 'w' | 'b' = mover;
    const beforeMover = stmPawns(pending.beforeLine.score, beforeTurn);
    // Después de mover, el turno es del rival: la evaluación para el que movió es el negativo.
    const afterForMover = -afterStm;
    const loss = moveLossP(beforeMover, afterForMover);
    const classification = classifyMove({
      lossP: loss,
      playedUci: pending.record.uci,
      bestUci: pending.beforeLine.pv[0],
      isForced: pending.onlyMove,
    });
    const bestSan = pending.beforeLine.pvSan[0] ?? pending.record.bestSan;
    const openingEntry = lookupOpening(fen);
    const opening = openingEntry ? formatOpeningLabel(openingEntry.eco, openingEntry.name) : undefined;

    const nextHistory: MoveRecord[] = history.map((m, i) => {
      if (i !== pending.index) return m;
      return {
        ...m,
        classification,
        lossP: Number.isFinite(loss) ? Math.round(Math.max(0, loss) * 100) / 100 : 0,
        bestSan: bestSan ?? m.bestSan,
        evalBeforeWhite: Math.round(scoreToWhitePawns(pending.beforeLine.score, beforeTurn) * 100) / 100,
        evalAfterWhite: Math.round(afterWhite * 100) / 100,
        opening: opening ?? m.opening,
      };
    });

    useAppStore.getState().annotateHistory(scope, nextHistory);
    pendingRef.current = null;
  }, [activeTab, fen, snapshot]);
}
