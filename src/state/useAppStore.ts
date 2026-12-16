import { create } from 'zustand';
import { Chess } from 'chess.js';
import type {
  AppSettings,
  AppTab,
  Color,
  MoveRecord,
  SavedSession,
} from '../types';
import { START_FEN } from '../types';
import {
  LiveGameTracker,
  type TrackerRead,
  type TrackerState,
  type TrackerUpdate,
} from '../lib/chess/tracker';
import { recordsFromMoves, safeChess } from '../lib/chess/position';
import { sanitizeFen } from '../lib/chess/pv';
import { lookupOpening } from '../lib/chess/openings';
import { formatOpeningLabel } from '../lib/openingNamesEs';
import {
  loadSessions,
  loadSettings,
  normalizeSettings,
  saveSessions,
  saveSettings,
} from '../lib/storage';
import type { BoardMoveInput } from '../components/board/ChessBoard';

let idCounter = 0;
export function newId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

const liveTracker = new LiveGameTracker({
  sideMode: 'auto',
  synced: false,
  // Las jugadas legales con lectura muy nítida se aplican en el primer fotograma.
  instantMoveConfidence: 0.94,
});
const boardTracker = new LiveGameTracker({
  sideMode: 'manual',
  playerSide: 'w',
  orientation: 'white',
  synced: true,
  initialFen: START_FEN,
});

export interface LoadResult {
  ok: boolean;
  error?: string;
  moves?: number;
}

export type ToastTone = 'default' | 'accent' | 'danger';

export interface ToastState {
  id: number;
  message: string;
  tone: ToastTone;
}

interface AppStore {
  activeTab: AppTab;
  settings: AppSettings;
  live: TrackerState;
  board: TrackerState;
  importFen: string | null;
  sessions: SavedSession[];
  liveSessionId: string;
  boardSessionId: string;
  settingsOpen: boolean;
  shareOpen: boolean;
  toast: ToastState | null;

  setActiveTab: (tab: AppTab) => void;
  openSettings: () => void;
  closeSettings: () => void;
  openShare: () => void;
  closeShare: () => void;
  showToast: (message: string, tone?: ToastTone) => void;
  dismissToast: (id?: number) => void;

  updateSettings: (patch: Partial<AppSettings>) => void;
  resetSettings: () => void;

  // En vivo
  liveIngest: (read: TrackerRead) => TrackerUpdate;
  liveForceSync: (read: TrackerRead) => TrackerUpdate;
  liveSetSideMode: (mode: 'auto' | 'manual', side?: Color) => void;
  liveSetPlayerSide: (side: Color) => void;
  liveSetOrientation: (orientation: 'white' | 'black') => void;
  liveSetTurn: (turn: Color) => void;
  liveAddTime: (ms: number) => void;

  // Tablero manual
  boardLoadFen: (fen: string, opts?: { playerSide?: Color; keepOrientation?: boolean; silent?: boolean }) => boolean;
  boardReset: () => void;
  boardMakeMove: (move: BoardMoveInput | string) => MoveRecord | null;
  boardUndo: () => MoveRecord | null;
  boardSetPlayerSide: (side: Color) => void;
  boardFlip: () => void;
  boardSetTurn: (turn: Color) => void;
  boardLoadPgn: (pgn: string) => LoadResult;
  boardLoadSession: (sessionId: string) => boolean;
  boardLoadHistory: (records: MoveRecord[], finalFen: string, playerSide?: Color) => boolean;
  boardSetHistory: (records: MoveRecord[], fen: string) => void;
  annotateHistory: (scope: 'live' | 'board', history: MoveRecord[]) => void;

  // Importar
  setImportFen: (fen: string | null) => void;

  // Historial
  upsertSession: (session: SavedSession) => void;
  deleteSession: (id: string) => void;
}

function updateResult(update: TrackerUpdate): TrackerUpdate {
  return update;
}

function titleForSession(scope: 'live' | 'board', fen: string): string {
  try {
    const opening = lookupOpening(fen);
    if (opening) return formatOpeningLabel(opening.eco, opening.name);
  } catch {
    /* noop */
  }
  return scope === 'live' ? 'Sesión en vivo' : 'Análisis en tablero';
}

export const useAppStore = create<AppStore>((set, get) => ({
  activeTab: 'live',
  settings: loadSettings(),
  live: liveTracker.state,
  board: boardTracker.state,
  importFen: null,
  sessions: loadSessions(),
  liveSessionId: newId('live'),
  boardSessionId: newId('board'),
  settingsOpen: false,
  shareOpen: false,
  toast: null,

  setActiveTab: (tab) => set({ activeTab: tab }),
  openSettings: () => set({ settingsOpen: true }),
  closeSettings: () => set({ settingsOpen: false }),
  openShare: () => set({ shareOpen: true }),
  closeShare: () => set({ shareOpen: false }),
  showToast: (message, tone = 'default') => set({ toast: { id: Date.now(), message, tone } }),
  dismissToast: (id) => {
    const current = get().toast;
    if (!current) return;
    if (id !== undefined && current.id !== id) return;
    set({ toast: null });
  },

  updateSettings: (patch) => {
    const next = normalizeSettings({ ...get().settings, ...patch });
    saveSettings(next);
    set({ settings: next });
  },
  resetSettings: () => {
    const next = normalizeSettings(null);
    saveSettings(next);
    set({ settings: next });
  },

  liveIngest: (read) => {
    const before = liveTracker.state;
    const update = liveTracker.ingest(read);
    let liveSessionId = get().liveSessionId;
    if (
      update.committed &&
      (update.state.status === 'resynced' ||
        (before.history.length > 0 && update.state.history.length === 0))
    ) {
      liveSessionId = newId('live');
    }
    set({ live: update.state, liveSessionId });
    return updateResult(update);
  },

  liveForceSync: (read) => {
    const before = liveTracker.state;
    const update = liveTracker.forceSync(read);
    let liveSessionId = get().liveSessionId;
    if (
      update.committed &&
      (update.state.status === 'resynced' ||
        (before.history.length > 0 && update.state.history.length === 0))
    ) {
      liveSessionId = newId('live');
    }
    set({ live: update.state, liveSessionId });
    return updateResult(update);
  },

  liveSetSideMode: (mode, side) => {
    const update = liveTracker.setSideMode(mode, side);
    set({ live: update.state });
  },
  liveSetPlayerSide: (side) => {
    const update = liveTracker.setPlayerSide(side);
    set({ live: update.state });
  },
  liveSetOrientation: (orientation) => {
    const update = liveTracker.setOrientation(orientation);
    set({ live: update.state });
  },
  liveSetTurn: (turn) => {
    const update = liveTracker.setTurn(turn);
    set({ live: update.state });
  },
  liveAddTime: (ms) => {
    // El timestamp de la sesión en vivo se actualiza cuando llegan lecturas;
    // esta acción solo fuerza un render ligero para el indicador de "en vivo".
    set({ live: { ...get().live, updatedAt: get().live.updatedAt + ms } });
  },

  boardLoadFen: (fen, opts) => {
    const clean = sanitizeFen(fen);
    if (!clean) {
      if (!opts?.silent) get().showToast('La notación FEN no es válida.', 'danger');
      return false;
    }
    const before = boardTracker.state;
    const ok = boardTracker.loadFen(clean, {
      sideMode: 'manual',
      playerSide: opts?.playerSide ?? before.playerSide,
      orientation: opts?.keepOrientation ? before.orientation : (opts?.playerSide ?? before.playerSide) === 'w' ? 'white' : 'black',
    });
    if (!ok) {
      if (!opts?.silent) get().showToast('No se pudo cargar la posición.', 'danger');
      return false;
    }
    set({ board: boardTracker.state, boardSessionId: newId('board') });
    return true;
  },

  boardReset: () => {
    boardTracker.reset(START_FEN);
    set({ board: boardTracker.state, boardSessionId: newId('board') });
  },

  boardMakeMove: (move) => {
    const record = boardTracker.makeMove(move);
    if (record) set({ board: boardTracker.state });
    return record;
  },

  boardUndo: () => {
    const record = boardTracker.undo();
    if (record) set({ board: boardTracker.state });
    return record;
  },

  boardSetPlayerSide: (side) => {
    boardTracker.setPlayerSide(side);
    const update = boardTracker.setOrientation(side === 'w' ? 'white' : 'black');
    set({ board: update.state });
  },

  boardFlip: () => {
    const current = boardTracker.state.orientation;
    const update = boardTracker.setOrientation(current === 'white' ? 'black' : 'white');
    set({ board: update.state });
  },

  boardSetTurn: (turn) => {
    const update = boardTracker.setTurn(turn);
    set({ board: update.state });
  },

  boardLoadPgn: (pgn) => {
    const text = pgn.trim();
    if (!text) return { ok: false, error: 'Pega un PGN para analizarlo.' };
    const chess = new Chess();
    try {
      chess.loadPgn(text);
    } catch {
      return { ok: false, error: 'No se pudo interpretar el PGN. Revisa que las jugadas sean válidas.' };
    }
    const verboseMoves = chess.history({ verbose: true });
    if (!verboseMoves.length) return { ok: false, error: 'El PGN no contiene jugadas.' };
    const finalFen = chess.fen();
    const records = recordsFromMoves(verboseMoves, START_FEN);
    const before = boardTracker.state;
    const loaded = boardTracker.loadFen(finalFen, {
      sideMode: 'manual',
      playerSide: before.playerSide,
      orientation: before.orientation,
    });
    if (!loaded) return { ok: false, error: 'La posición final del PGN no es válida.' };
    boardTracker.setHistory(records, finalFen);
    set({ board: boardTracker.state, boardSessionId: newId('board') });
    return { ok: true, moves: records.length };
  },

  boardLoadHistory: (records, finalFen, playerSide) => {
    const before = boardTracker.state;
    const side = playerSide ?? before.playerSide;
    const clean = sanitizeFen(finalFen);
    if (!clean) return false;
    const loaded = boardTracker.loadFen(clean, {
      sideMode: 'manual',
      playerSide: side,
      orientation: side === 'w' ? 'white' : 'black',
    });
    if (!loaded) return false;
    boardTracker.setHistory(records, clean);
    set({ board: boardTracker.state, boardSessionId: newId('board') });
    return true;
  },

  boardLoadSession: (sessionId) => {
    const session = get().sessions.find((s) => s.id === sessionId);
    if (!session) return false;
    const clean = sanitizeFen(session.finalFen);
    if (!clean) return false;
    const ok = boardTracker.loadFen(clean, {
      sideMode: 'manual',
      playerSide: session.playerSide,
      orientation: session.playerSide === 'w' ? 'white' : 'black',
    });
    if (!ok) return false;
    boardTracker.setHistory(session.moves, clean);
    set({
      board: boardTracker.state,
      boardSessionId: session.id,
      activeTab: 'board',
    });
    return true;
  },

  boardSetHistory: (records, fen) => {
    boardTracker.setHistory(records, fen);
    set({ board: boardTracker.state });
  },

  annotateHistory: (scope, history) => {
    if (scope === 'live') {
      if (history === get().live.history) return;
      try {
        liveTracker.setHistory(history, get().live.fen);
      } catch {
        /* la posición cambió mientras tanto */
      }
      set({ live: { ...get().live, history } });
    } else {
      if (history === get().board.history) return;
      try {
        boardTracker.setHistory(history, get().board.fen);
      } catch {
        /* noop */
      }
      set({ board: { ...get().board, history } });
    }
  },

  setImportFen: (fen) => set({ importFen: fen }),

  upsertSession: (session) => {
    const existing = get().sessions;
    const idx = existing.findIndex((s) => s.id === session.id);
    let next: SavedSession[];
    if (idx >= 0) {
      next = existing.map((s) => (s.id === session.id ? session : s));
    } else {
      next = [session, ...existing];
    }
    next.sort((a, b) => b.updatedAt - a.updatedAt);
    next = next.slice(0, 60);
    saveSessions(next);
    set({ sessions: next });
  },

  deleteSession: (id) => {
    const next = get().sessions.filter((s) => s.id !== id);
    saveSessions(next);
    const patch: Partial<AppStore> = { sessions: next };
    if (get().boardSessionId === id) patch.boardSessionId = newId('board');
    if (get().liveSessionId === id) patch.liveSessionId = newId('live');
    set(patch);
  },
}));

export function sessionTitle(scope: 'live' | 'board', fen: string): string {
  return titleForSession(scope, fen);
}

export { liveTracker, boardTracker };
