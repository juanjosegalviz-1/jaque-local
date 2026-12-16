import { useEffect, useRef } from 'react';
import { START_FEN, type MoveRecord, type SavedSession } from '../types';
import { boardTracker, liveTracker, sessionTitle, useAppStore } from '../state/useAppStore';
import { lookupOpening } from '../lib/chess/openings';
import { formatOpeningLabel } from '../lib/openingNamesEs';

function historySignature(history: MoveRecord[]): string {
  return history
    .map(
      (m) =>
        `${m.fenAfter}|${m.san}|${m.classification ?? ''}|${typeof m.lossP === 'number' ? m.lossP.toFixed(2) : ''}|${
          typeof m.evalAfterWhite === 'number' ? m.evalAfterWhite.toFixed(2) : ''
        }|${m.opening ?? ''}`,
    )
    .join(';');
}

function safeInitialFen(tracker: { getInitialFen?: () => string }): string {
  try {
    return typeof tracker.getInitialFen === 'function' ? tracker.getInitialFen() : START_FEN;
  } catch {
    return START_FEN;
  }
}

/**
 * Guarda automáticamente en localStorage las sesiones de "En vivo" y "Tablero"
 * cuando cambian de forma relevante (nueva jugada, clasificación, etc.).
 */
export function useSessionPersistence(): void {
  const live = useAppStore((s) => s.live);
  const board = useAppStore((s) => s.board);

  const lastSigRef = useRef<{ live: string; board: string }>({ live: '', board: '' });
  const timersRef = useRef<{ live: ReturnType<typeof setTimeout> | null; board: ReturnType<typeof setTimeout> | null }>({
    live: null,
    board: null,
  });

  useEffect(() => {
    const scopes: Array<{
      scope: 'live' | 'board';
      state: typeof live;
      tracker: typeof liveTracker;
    }> = [
      { scope: 'live', state: live, tracker: liveTracker },
      { scope: 'board', state: board, tracker: boardTracker },
    ];

    for (const { scope, state, tracker } of scopes) {
      const moves = state.history.filter((m) => !m.rebuilt);
      const worthSaving = state.synced && (moves.length > 0 || state.fen !== START_FEN);
      const sig = `${state.synced ? '1' : '0'}|${state.fen}|${state.playerSide}|${historySignature(moves)}`;
      if (!worthSaving) {
        lastSigRef.current[scope] = sig;
        if (timersRef.current[scope]) {
          clearTimeout(timersRef.current[scope] as ReturnType<typeof setTimeout>);
          timersRef.current[scope] = null;
        }
        continue;
      }
      if (lastSigRef.current[scope] === sig) continue;
      lastSigRef.current[scope] = sig;

      if (timersRef.current[scope]) clearTimeout(timersRef.current[scope] as ReturnType<typeof setTimeout>);
      timersRef.current[scope] = setTimeout(() => {
        timersRef.current[scope] = null;
        const st = useAppStore.getState();
        const current = scope === 'live' ? st.live : st.board;
        const currentMoves = current.history.filter((m) => !m.rebuilt);
        const currentSig = `${current.synced ? '1' : '0'}|${current.fen}|${current.playerSide}|${historySignature(currentMoves)}`;
        if (currentSig !== sig || !current.synced) return;
        if (currentMoves.length === 0 && current.fen === START_FEN) return;

        const id = scope === 'live' ? st.liveSessionId : st.boardSessionId;
        const existing = st.sessions.find((s) => s.id === id);
        const openingEntry = lookupOpening(current.fen);
        const opening = openingEntry ? formatOpeningLabel(openingEntry.eco, openingEntry.name) : undefined;
        const session: SavedSession = {
          id,
          createdAt: existing?.createdAt ?? Date.now(),
          updatedAt: Date.now(),
          title: sessionTitle(scope, current.fen),
          opening,
          startFen: safeInitialFen(tracker),
          finalFen: current.fen,
          playerSide: current.playerSide,
          moves: currentMoves,
          source: existing?.source ?? scope,
        };
        st.upsertSession(session);
      }, 650);
    }
  }, [live, board]);

  useEffect(() => {
    return () => {
      if (timersRef.current.live) clearTimeout(timersRef.current.live as ReturnType<typeof setTimeout>);
      if (timersRef.current.board) clearTimeout(timersRef.current.board as ReturnType<typeof setTimeout>);
    };
  }, []);
}
