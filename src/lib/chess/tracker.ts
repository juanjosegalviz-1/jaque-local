/* Seguimiento de partida en vivo para Jaque Local.
 *
 * Convierte una secuencia de lecturas ruidosas de reconocimiento (placement
 * canónico con blancas abajo + orientación) en una partida real de chess.js:
 * valida cada lectura, descarta fotogramas poco fiables o imposibles, exige
 * confirmaciones consecutivas antes de aceptar un tablero distinto, resuelve
 * el cambio observado como una o dos jugadas legales (conservando turno,
 * enroque y al paso) y reconstruye desde cero cuando el salto es mayor.
 *
 * TypeScript puro: sin DOM, sin temporizadores, sin E/S.
 */

import { Chess } from 'chess.js';
import type { Move } from 'chess.js';
import { START_FEN, START_PLACEMENT } from '../../types';
import type { BoardOrientation, Color, MoveRecord, SideMode } from '../../types';
import { expandPlacement, flipPlacement180 } from './position';

export interface TrackerRead {
  /** Placement canónico (blancas abajo, ranks 8..1). */
  placement: string;
  /** Orientación física del tablero: qué color está abajo. */
  orientation: BoardOrientation;
  reliable: boolean;
  plausible: boolean;
  /**
   * Confianza global 0..1. Opcional para que un `CaptureRead` del módulo de
   * visión (que expone `meanConfidence`/`minConfidence` en su lugar) sea
   * estructuralmente asignable a `TrackerRead` sin adaptadores.
   */
  confidence?: number;
  /** Respaldo de confianza si no llega `confidence` (p. ej. desde CaptureRead). */
  meanConfidence?: number;
  minConfidence?: number;
  timestamp?: number;
}

export type TrackerIgnoreReason = 'unreliable' | 'implausible' | 'unstable' | 'same';

export interface TrackerState {
  fen: string;
  placement: string;
  orientation: BoardOrientation;
  sideMode: SideMode;
  playerSide: Color;
  turn: Color;
  history: MoveRecord[];
  lastMove: { from: string; to: string } | null;
  /** false hasta la primera sincronización o carga manual. */
  synced: boolean;
  confidence: number;
  status: 'idle' | 'searching' | 'synced' | 'unstable' | 'resynced';
  /** Mensaje en español listo para la UI. */
  statusMessage: string;
  updatedAt: number;
}

export interface TrackerUpdate {
  state: TrackerState;
  /** El fen, el historial, el lado del jugador o el turno cambiaron (reiniciar análisis). */
  changed: boolean;
  /** Se aceptó una nueva posición estable en esta llamada. */
  committed: boolean;
  ignoredReason?: TrackerIgnoreReason;
  pendingPlacement?: string | null;
  /** Confirmaciones acumuladas para el candidato pendiente actual. */
  confirmations: number;
  requiredConfirmations: number;
}

export interface LiveGameTrackerOptions {
  /** Por defecto 'auto'. */
  sideMode?: SideMode;
  /** Por defecto 'w'. En modo 'auto' se deriva de la orientación. */
  playerSide?: Color;
  /** Por defecto 'white'. */
  orientation?: BoardOrientation;
  /** Confirmaciones necesarias para cambios de posición (por defecto 2). */
  stableFrames?: number;
  /**
   * Confianza media mínima (0..1) para aceptar una jugada legal en el primer
   * fotograma sin esperar la segunda confirmación. 0 o ausente = siempre 2 fotogramas.
   */
  instantMoveConfidence?: number;
  /** FEN inicial (por defecto START_FEN). */
  initialFen?: string;
  /** Por defecto false. */
  synced?: boolean;
}

export interface LoadFenOptions {
  playerSide?: Color;
  sideMode?: SideMode;
  orientation?: BoardOrientation;
  keepOrientation?: boolean;
}

export interface ManualMoveInput {
  from: string;
  to: string;
  promotion?: 'q' | 'r' | 'b' | 'n';
}

/* -------------------------------------------------------------------------- */
/* Mensajes de estado (español)                                                */
/* -------------------------------------------------------------------------- */

const MSG = {
  searching: 'Buscando tablero…',
  waitingReliable: 'Esperando una lectura fiable…',
  synced: 'Sincronizado',
  reading: 'Leyendo jugada…',
  unreliable: 'Lectura poco fiable, mantengo la última posición',
  implausible: 'No reconozco un tablero válido',
  resynced: 'Posición resincronizada',
} as const;

/* -------------------------------------------------------------------------- */
/* Utilidades de placement / FEN                                               */
/* -------------------------------------------------------------------------- */

const PIECE_CHAR = /^[prnbqkPRNBQK]$/;

function clamp01(value: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** Confianza efectiva de una lectura (admite TrackerRead y CaptureRead). */
function readConfidence(read: TrackerRead): number {
  if (typeof read.confidence === 'number') return clamp01(read.confidence);
  if (typeof read.meanConfidence === 'number') return clamp01(read.meanConfidence);
  if (typeof read.minConfidence === 'number') return clamp01(read.minConfidence);
  return 0;
}

function opposite(color: Color): Color {
  return color === 'w' ? 'b' : 'w';
}

/** Color del jugador humano según la orientación física del tablero. */
export function sideFromOrientation(orientation: BoardOrientation): Color {
  return orientation === 'black' ? 'b' : 'w';
}

/** Campo placement de un FEN (primer campo). */
export function placementOfFen(fen: string): string {
  return fen.trim().split(/\s+/)[0] ?? '';
}

function expandRank(rank: string): string {
  let out = '';
  for (const ch of rank) {
    if (ch >= '1' && ch <= '8') out += '.'.repeat(ch.charCodeAt(0) - 48);
    else out += ch;
  }
  return out;
}

/** Convierte un placement válido en 8 filas de 8 caracteres (rank 8 → rank 1). */
function expandBoard(placement: string): string[][] {
  return placement.split('/').map((rank) => {
    const expanded = expandRank(rank);
    return `${expanded}........`.slice(0, 8).split('');
  });
}

/**
 * Valida la forma de un placement (8 ranks, piezas legales, un rey por bando)
 * y lo devuelve recortado, o null si no es un tablero aceptable.
 */
export function normalizePlacement(raw: string): string | null {
  if (typeof raw !== 'string') return null;
  const placement = raw.trim();
  if (!placement || /\s/.test(placement)) return null;
  const rows = placement.split('/');
  if (rows.length !== 8) return null;
  let whiteKings = 0;
  let blackKings = 0;
  for (const row of rows) {
    if (!row) return null;
    let sum = 0;
    let prevWasDigit = false;
    for (const ch of row) {
      if (ch >= '1' && ch <= '8') {
        if (prevWasDigit) return null;
        sum += ch.charCodeAt(0) - 48;
        prevWasDigit = true;
      } else if (PIECE_CHAR.test(ch)) {
        sum += 1;
        prevWasDigit = false;
        if (ch === 'K') whiteKings += 1;
        else if (ch === 'k') blackKings += 1;
      } else {
        return null;
      }
    }
    if (sum !== 8) return null;
  }
  if (whiteKings !== 1 || blackKings !== 1) return null;
  // Un peón en la primera u octava fila no es una posición legal: suele ser un
  // fotograma transitorio del diálogo de coronación o una lectura errónea.
  // Rechazarlo evita resincronizar con un tablero corrupto y perder el turno.
  for (const ch of rows[0] ?? '') if (ch === 'P' || ch === 'p') return null;
  for (const ch of rows[7] ?? '') if (ch === 'P' || ch === 'p') return null;
  return placement;
}

/** true si el placement tiene forma válida y exactamente un rey por bando. */
export function isValidPlacement(placement: string): boolean {
  return normalizePlacement(placement) !== null;
}

/**
 * Deriva los derechos de enroque a partir del placement: solo si rey y torre
 * siguen en sus casillas de origen. Las capturas no distinguen torres movidas.
 */
export function inferCastling(placement: string): string {
  const rows = placement.split('/');
  if (rows.length !== 8) return '-';
  const white = expandRank(rows[7] ?? '');
  const black = expandRank(rows[0] ?? '');
  if (white.length !== 8 || black.length !== 8) return '-';
  let rights = '';
  if (white[4] === 'K') {
    if (white[7] === 'R') rights += 'K';
    if (white[0] === 'R') rights += 'Q';
  }
  if (black[4] === 'k') {
    if (black[7] === 'r') rights += 'k';
    if (black[0] === 'r') rights += 'q';
  }
  return rights || '-';
}

/** Construye un FEN completo desde un placement y el lado al que le toca mover. */
export function placementToFen(placement: string, turn: Color): string {
  return `${placement} ${turn} ${inferCastling(placement)} - 0 1`;
}

/* -------------------------------------------------------------------------- */
/* Construcción segura de instancias de chess.js                               */
/* -------------------------------------------------------------------------- */

function tryCreateChess(fen: string, lenient: boolean): Chess | null {
  try {
    return new Chess(fen);
  } catch {
    if (!lenient) return null;
    try {
      // Tableros con peones en la primera/octava fila pasan nuestra validación
      // mínima (reyes), pero chess.js los rechaza en validación estricta.
      return new Chess(fen, { skipValidation: true });
    } catch {
      return null;
    }
  }
}

function normalizeFenText(fen: string): string {
  return fen.trim().replace(/\s+/g, ' ');
}

function sameFen(a: string, b: string): boolean {
  const na = normalizeFenText(a);
  const nb = normalizeFenText(b);
  if (na === nb) return true;
  if (!na || !nb) return false;
  try {
    return new Chess(na).fen() === new Chess(nb).fen();
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/* Inferencia de turno tras una resincronización                               */
/* -------------------------------------------------------------------------- */

/** ¿Está en jaque el rey del bando al que se le asigna el turno en ese tablero? */
function sideToMoveIsInCheck(placement: string, turn: Color): boolean {
  const chess = tryCreateChess(placementToFen(placement, turn), true);
  if (!chess) return false;
  try {
    return chess.inCheck();
  } catch {
    return false;
  }
}

/**
 * Infiere qué bando acaba de mover entre `currentPlacement` (posición conocida,
 * con turno `currentTurn`) y `targetPlacement` (tablero observado tras un salto
 * que no se pudo explicar con 1–2 jugadas legales).
 *
 * 1. Restricción legal: si exactamente una asignación de turno deja al bando
 *    que mueve en jaque, esa es la posición legal (el rey en jaque es quien mueve),
 *    así que el último en mover fue el rival.
 * 2. Evidencia por casillas: cada pieza de color C que aparece donde antes no
 *    estaba (o desaparece de donde estaba) suma un punto para C.
 * 3. Empate o sin evidencia: se asume que movió el rival del turno actual.
 */
export function inferLastMover(currentPlacement: string, targetPlacement: string, currentTurn: Color): Color {
  const whiteInCheck = sideToMoveIsInCheck(targetPlacement, 'w');
  const blackInCheck = sideToMoveIsInCheck(targetPlacement, 'b');
  if (whiteInCheck && !blackInCheck) return 'b';
  if (blackInCheck && !whiteInCheck) return 'w';

  const current = expandBoard(currentPlacement);
  const target = expandBoard(targetPlacement);
  const evidence: Record<Color, number> = { w: 0, b: 0 };
  for (let r = 0; r < 8; r += 1) {
    for (let f = 0; f < 8; f += 1) {
      const before = current[r]?.[f] ?? '.';
      const after = target[r]?.[f] ?? '.';
      if (before === after) continue;
      if (after !== '.') evidence[after === after.toUpperCase() ? 'w' : 'b'] += 1;
      if (before !== '.') evidence[before === before.toUpperCase() ? 'w' : 'b'] += 1;
    }
  }
  if (evidence.w > evidence.b) return 'w';
  if (evidence.b > evidence.w) return 'b';
  return opposite(currentTurn);
}

/** Pieza (carácter FEN) en una casilla, o '' si está vacía / no es válida. */
function pieceAtPlacementSquare(placement: string, square: string): string {
  const cells = expandPlacement(placement);
  if (!cells) return '';
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]);
  if (file < 0 || file > 7 || !Number.isFinite(rank) || rank < 1 || rank > 8) return '';
  return cells[(8 - rank) * 8 + file] ?? '';
}

/**
 * Compara dos placements ignorando una casilla (la de coronación). Exige que
 * en el destino haya una pieza: sirve para reconocer una promoción cuando el
 * modelo confunde el color o el tipo de la pieza recién coronada.
 */
function placementsMatchExceptSquare(a: string, b: string, square: string): boolean {
  const ca = expandPlacement(a);
  const cb = expandPlacement(b);
  if (!ca || !cb) return false;
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]);
  if (file < 0 || file > 7 || !Number.isFinite(rank) || rank < 1 || rank > 8) return false;
  const except = (8 - rank) * 8 + file;
  if (!cb[except]) return false;
  for (let i = 0; i < 64; i += 1) {
    if (i !== except && ca[i] !== cb[i]) return false;
  }
  return true;
}

function promotionChoiceFromChar(ch: string): 'q' | 'r' | 'b' | 'n' {
  const type = (ch || '').toLowerCase();
  return type === 'r' || type === 'b' || type === 'n' ? type : 'q';
}

/** true si dos placements solo difieren en una casilla (nunca es una jugada legal). */
function placementsDifferAtOneSquare(a: string, b: string): boolean {
  const ca = expandPlacement(a);
  const cb = expandPlacement(b);
  if (!ca || !cb) return false;
  let diffs = 0;
  for (let i = 0; i < 64; i += 1) {
    if (ca[i] !== cb[i]) {
      diffs += 1;
      if (diffs > 1) return false;
    }
  }
  return diffs === 1;
}

/* -------------------------------------------------------------------------- */
/* Internos                                                                    */
/* -------------------------------------------------------------------------- */

interface CoreSnapshot {
  fen: string;
  turn: Color;
  playerSide: Color;
  history: MoveRecord[];
  historyLength: number;
}

interface PendingCandidate {
  placement: string;
  confirmations: number;
}

/* -------------------------------------------------------------------------- */
/* LiveGameTracker                                                             */
/* -------------------------------------------------------------------------- */

export class LiveGameTracker {
  private chess: Chess;
  /** FEN desde el que se reproduce `history` (para deshacer). */
  private initialFen: string;
  private placement: string;
  private orientation: BoardOrientation;
  private sideMode: SideMode;
  private playerSide: Color;
  private history: MoveRecord[] = [];
  private lastMove: { from: string; to: string } | null = null;
  private synced: boolean;
  private confidence = 0;
  private status: TrackerState['status'];
  private statusMessage: string;
  private updatedAt: number;
  private pending: PendingCandidate | null = null;
  private readonly requiredConfirmations: number;
  private readonly instantMoveConfidence: number;

  constructor(options: LiveGameTrackerOptions = {}) {
    this.sideMode = options.sideMode === 'manual' ? 'manual' : 'auto';
    this.orientation = options.orientation === 'black' ? 'black' : 'white';
    this.playerSide = options.playerSide === 'b' ? 'b' : 'w';
    if (this.sideMode === 'auto') this.playerSide = sideFromOrientation(this.orientation);

    const rawFrames = options.stableFrames;
    const frames = typeof rawFrames === 'number' && Number.isFinite(rawFrames) ? Math.floor(rawFrames) : 2;
    this.requiredConfirmations = Math.max(1, frames);
    const rawInstant = options.instantMoveConfidence;
    this.instantMoveConfidence =
      typeof rawInstant === 'number' && Number.isFinite(rawInstant) && rawInstant > 0 ? rawInstant : 0;

    let chess: Chess | null = null;
    if (typeof options.initialFen === 'string' && options.initialFen.trim()) {
      chess = tryCreateChess(options.initialFen.trim(), false);
    }
    if (!chess) chess = new Chess(START_FEN);
    this.chess = chess;
    this.initialFen = chess.fen();
    this.placement = placementOfFen(this.initialFen);

    this.synced = options.synced ?? false;
    this.status = this.synced ? 'synced' : 'idle';
    this.statusMessage = this.synced ? MSG.synced : MSG.searching;
    this.updatedAt = Date.now();
  }

  /* ------------------------------ Lectura ------------------------------- */

  get state(): TrackerState {
    return {
      fen: this.chess.fen(),
      placement: this.placement,
      orientation: this.orientation,
      sideMode: this.sideMode,
      playerSide: this.playerSide,
      turn: this.chess.turn(),
      history: this.history.map((record) => ({ ...record })),
      lastMove: this.lastMove ? { ...this.lastMove } : null,
      synced: this.synced,
      confidence: this.confidence,
      status: this.status,
      statusMessage: this.statusMessage,
      updatedAt: this.updatedAt,
    };
  }

  /** FEN desde el que arranca el historial actual (para deshacer / reproducir). */
  getInitialFen(): string {
    return this.initialFen;
  }

  /* ------------------------------ Ingesta ------------------------------- */

  ingest(read: TrackerRead): TrackerUpdate {
    const prev = this.coreSnapshot();
    const timestamp = this.readTimestamp(read);
    this.updatedAt = Date.now();
    this.confidence = readConfidence(read);

    // 1. Forma del placement (8 ranks, piezas válidas, un rey por bando).
    const placement = normalizePlacement(read.placement);
    if (!placement) return this.rejectRead('implausible', prev);

    // 2. Plausibilidad y fiabilidad del reconocedor.
    if (!read.plausible) return this.rejectRead('implausible', prev);
    if (!read.reliable) return this.rejectRead('unreliable', prev);

    // Fotograma bueno: resolver la orientación con continuidad (la heurística de
    // la visión puede voltearse en finales con peones muy avanzados o tras coronar).
    const resolved = this.resolveObservedPlacement(placement, read.orientation === 'black' ? 'black' : 'white');
    const observedPlacement = resolved.placement;
    this.orientation = resolved.orientation;
    this.applyAutoSide();

    // 3. Ya sincronizado y el tablero no cambió.
    if (this.synced && observedPlacement === this.placement) {
      this.pending = null;
      this.status = 'synced';
      this.statusMessage = MSG.synced;
      return this.buildUpdate(false, this.coreChanged(prev), 'same');
    }

    // 4. Primera sincronización: se acepta de inmediato.
    if (!this.synced) {
      if (!this.commitFirstSync(observedPlacement)) return this.rejectRead('implausible', prev);
      return this.buildUpdate(true, true);
    }

    // 5a. Vía rápida: si la lectura es muy segura y corresponde a una jugada legal
    // inmediata, se acepta en el primer fotograma (menos latencia en vivo).
    // Incluye promociones (dama, torre, alfil o caballo), capturas y enroques.
    if (
      this.instantMoveConfidence > 0 &&
      readConfidence(read) >= this.instantMoveConfidence &&
      (typeof read.minConfidence !== 'number' || read.minConfidence >= 0.85) &&
      observedPlacement !== START_PLACEMENT
    ) {
      const legalNow = this.chess.moves({ verbose: true }).some((m) => placementOfFen(m.after) === observedPlacement);
      if (legalNow) {
        this.pending = null;
        this.commitChange(observedPlacement, timestamp);
        return this.buildUpdate(true, true);
      }
    }

    // 5b. Cambio de posición: exige `stableFrames` lecturas idénticas seguidas.
    if (this.pending && this.pending.placement === observedPlacement) {
      this.pending = { placement: observedPlacement, confirmations: this.pending.confirmations + 1 };
    } else {
      this.pending = { placement: observedPlacement, confirmations: 1 };
    }
    if (this.pending.confirmations < this.requiredConfirmations) {
      this.status = 'searching';
      this.statusMessage = MSG.reading;
      return this.buildUpdate(false, this.coreChanged(prev), 'unstable');
    }

    // 6. Candidato estable: buscar la transición legal o resincronizar.
    this.commitChange(observedPlacement, timestamp);
    return this.buildUpdate(true, true);
  }

  /**
   * Fuerza la sincronización con una lectura: ignora fiabilidad, plausibilidad
   * y estabilidad, pero sigue exigiendo un placement válido (un rey por bando).
   */
  forceSync(read: TrackerRead): TrackerUpdate {
    const prev = this.coreSnapshot();
    const timestamp = this.readTimestamp(read);
    this.updatedAt = Date.now();
    this.confidence = readConfidence(read);

    const rawPlacement = normalizePlacement(read.placement);
    if (!rawPlacement) return this.rejectRead('implausible', prev);

    // forceSync acepta explícitamente la posición leída (no ignora diferencias de una casilla),
    // pero sí corrige la orientación usando la continuidad de la partida.
    const resolved = this.resolveObservedPlacement(
      rawPlacement,
      read.orientation === 'black' ? 'black' : 'white',
      false,
    );
    const placement = resolved.placement;
    this.orientation = resolved.orientation;
    this.applyAutoSide();

    if (this.synced && placement === this.placement) {
      this.pending = null;
      this.status = 'synced';
      this.statusMessage = MSG.synced;
      return this.buildUpdate(false, this.coreChanged(prev), 'same');
    }

    if (!this.synced) {
      if (!this.commitFirstSync(placement)) return this.rejectRead('implausible', prev);
      return this.buildUpdate(true, true);
    }

    this.commitChange(placement, timestamp);
    return this.buildUpdate(true, true);
  }

  /**
   * La orientación que devuelve la visión se basa en la dirección media de los
   * peones y puede invertirse en finales (peones muy avanzados / coronaciones).
   * Con la partida ya sincronizada probamos las dos hipótesis (lectura canónica
   * y su giro de 180°) y nos quedamos con la que coincide con la posición actual
   * o con la que produce una jugada legal (1 o 2 plies). Así una coronación o un
   * tablero volteado nunca hacen creer que el turno es del rival.
   */
  private resolveObservedPlacement(
    rawPlacement: string,
    rawOrientation: BoardOrientation,
    ignoreSingleSquareMisread = true,
  ): { placement: string; orientation: BoardOrientation } {
    const canonical = { placement: rawPlacement, orientation: rawOrientation };
    if (!this.synced) return canonical;

    const flipped = {
      placement: flipPlacement180(rawPlacement),
      orientation: (rawOrientation === 'black' ? 'white' : 'black') as BoardOrientation,
    };

    if (rawPlacement === this.placement) return canonical;
    if (flipped.placement === this.placement) return flipped;

    // Una diferencia en una sola casilla nunca es una jugada legal (una jugada
    // cambia al menos origen y destino): es una pieza mal leída, por ejemplo la
    // dama recién coronada confundida de color o tipo en fotogramas sucesivos.
    // Mantener la posición actual evita resincronizaciones y turnos falsos.
    if (ignoreSingleSquareMisread) {
      if (placementsDifferAtOneSquare(this.placement, rawPlacement)) {
        return { placement: this.placement, orientation: rawOrientation };
      }
      if (placementsDifferAtOneSquare(this.placement, flipped.placement)) {
        return { placement: this.placement, orientation: flipped.orientation };
      }
    }

    const savedFen = this.chess.fen();
    const moves1 = this.chess.moves({ verbose: true });

    const reach = (target: string): 1 | 2 | null => {
      if (moves1.some((m) => placementOfFen(m.after) === target)) return 1;
      // Promoción con la pieza recién coronada mal leída (color o tipo).
      if (this.findLenientPromotion(target, moves1)) return 1;
      for (const m1 of moves1) {
        let applied: Move | null = null;
        let found = false;
        try {
          applied = this.playMove(m1.from, m1.to, m1.promotion);
          if (applied) {
            const moves2 = this.chess.moves({ verbose: true });
            found = moves2.some((m2) => placementOfFen(m2.after) === target);
          }
        } catch {
          found = false;
        } finally {
          if (applied) {
            try {
              this.chess.undo();
            } catch {
              /* se restaura abajo */
            }
          }
          if (this.chess.fen() !== savedFen) this.restoreFromFen(savedFen);
        }
        if (found) return 2;
      }
      return null;
    };

    const depthCanonical = reach(rawPlacement);
    const depthFlipped = reach(flipped.placement);

    if (depthCanonical !== null && depthFlipped === null) return canonical;
    if (depthFlipped !== null && depthCanonical === null) return flipped;
    if (depthCanonical !== null && depthFlipped !== null) {
      if (depthCanonical !== depthFlipped) return depthCanonical < depthFlipped ? canonical : flipped;
      if (rawOrientation === this.orientation) return canonical;
      if (flipped.orientation === this.orientation) return flipped;
      return canonical;
    }
    return canonical;
  }

  /* ------------------------ Ajustes de lado/orientación ---------------- */

  setSideMode(mode: SideMode, side?: Color): TrackerUpdate {
    const prev = this.coreSnapshot();
    this.sideMode = mode === 'manual' ? 'manual' : 'auto';
    if (this.sideMode === 'auto') {
      this.playerSide = sideFromOrientation(this.orientation);
    } else if (side === 'w' || side === 'b') {
      this.playerSide = side;
    }
    this.updatedAt = Date.now();
    return this.buildUpdate(false, this.coreChanged(prev));
  }

  setPlayerSide(side: Color): TrackerUpdate {
    const prev = this.coreSnapshot();
    this.sideMode = 'manual';
    if (side === 'w' || side === 'b') this.playerSide = side;
    this.updatedAt = Date.now();
    return this.buildUpdate(false, this.coreChanged(prev));
  }

  /** Volteo visual del tablero; en modo auto también actualiza playerSide. No toca el FEN. */
  setOrientation(orientation: BoardOrientation): TrackerUpdate {
    const prev = this.coreSnapshot();
    this.orientation = orientation === 'black' ? 'black' : 'white';
    this.applyAutoSide();
    this.updatedAt = Date.now();
    return this.buildUpdate(false, this.coreChanged(prev));
  }

  /** "Es mi turno / es turno del rival": reescribe el turno del FEN sin validar legalidad. */
  setTurn(turn: Color): TrackerUpdate {
    const prev = this.coreSnapshot();
    const nextTurn: Color = turn === 'b' ? 'b' : 'w';
    this.pending = null;
    this.updatedAt = Date.now();

    if (this.chess.turn() !== nextTurn) {
      const parts = this.chess.fen().split(' ');
      parts[1] = nextTurn;
      parts[3] = '-';
      const rebuilt = tryCreateChess(parts.join(' '), true);
      if (rebuilt) {
        const canonical = rebuilt.fen();
        this.chess = rebuilt;
        this.placement = placementOfFen(canonical);
        // Sin jugadas registradas, la posición inicial del historial es esta.
        if (this.history.length === 0) this.initialFen = canonical;
      }
    }

    if (this.synced) {
      this.status = 'synced';
      this.statusMessage = MSG.synced;
    } else {
      this.status = 'idle';
      this.statusMessage = MSG.searching;
    }
    return this.buildUpdate(false, this.coreChanged(prev));
  }

  /* ------------------------------ Carga manual -------------------------- */

  loadFen(fen: string, opts: LoadFenOptions = {}): boolean {
    if (typeof fen !== 'string') return false;
    const trimmed = fen.trim();
    if (!trimmed) return false;
    const chess = tryCreateChess(trimmed, false);
    if (!chess) return false;

    const explicitSide = opts.playerSide === 'w' || opts.playerSide === 'b' ? opts.playerSide : undefined;
    // Un playerSide explícito sin sideMode implica modo manual; con sideMode
    // explícito manda sideMode (en 'auto' el lado se deriva de la orientación).
    const nextSideMode: SideMode =
      opts.sideMode === 'auto' || opts.sideMode === 'manual'
        ? opts.sideMode
        : explicitSide
          ? 'manual'
          : this.sideMode;
    const nextOrientation: BoardOrientation = opts.keepOrientation
      ? this.orientation
      : opts.orientation === 'white' || opts.orientation === 'black'
        ? opts.orientation
        : this.orientation;
    let nextPlayerSide: Color;
    if (nextSideMode === 'auto') nextPlayerSide = sideFromOrientation(nextOrientation);
    else nextPlayerSide = explicitSide ?? this.playerSide;

    const canonical = chess.fen();
    this.chess = chess;
    this.initialFen = canonical;
    this.placement = placementOfFen(canonical);
    this.orientation = nextOrientation;
    this.sideMode = nextSideMode;
    this.playerSide = nextPlayerSide;
    if (this.sideMode === 'auto') this.playerSide = sideFromOrientation(this.orientation);
    this.history = [];
    this.lastMove = null;
    this.pending = null;
    this.synced = true;
    this.status = 'synced';
    this.statusMessage = MSG.synced;
    this.updatedAt = Date.now();
    return true;
  }

  /** Reinicia a START_FEN (o al FEN indicado si es válido) para uso manual. */
  reset(fen?: string): TrackerUpdate {
    const prev = this.coreSnapshot();
    let chess: Chess | null = null;
    if (typeof fen === 'string' && fen.trim()) chess = tryCreateChess(fen.trim(), false);
    if (!chess) chess = new Chess(START_FEN);

    const canonical = chess.fen();
    this.chess = chess;
    this.initialFen = canonical;
    this.placement = placementOfFen(canonical);
    this.history = [];
    this.lastMove = null;
    this.pending = null;
    this.synced = true;
    this.applyAutoSide();
    this.status = 'synced';
    this.statusMessage = MSG.synced;
    this.updatedAt = Date.now();
    return this.buildUpdate(false, this.coreChanged(prev));
  }

  /** Jugada manual (SAN u objeto from/to/promotion) sobre la posición actual. */
  makeMove(move: ManualMoveInput | string): MoveRecord | null {
    const before = this.chess.fen();
    let mv: Move | null = null;
    try {
      if (typeof move === 'string') {
        const san = move.trim();
        if (!san) return null;
        mv = this.chess.move(san);
      } else if (move && typeof move === 'object' && typeof move.from === 'string' && typeof move.to === 'string') {
        const descriptor: { from: string; to: string; promotion?: string } = { from: move.from, to: move.to };
        if (move.promotion) descriptor.promotion = move.promotion;
        mv = this.chess.move(descriptor);
      }
    } catch {
      mv = null;
    }
    if (!mv) {
      if (this.chess.fen() !== before) this.restoreFromFen(before);
      return null;
    }

    const record = this.recordFromMove(mv, this.history.length, Date.now());
    this.history = [...this.history, record];
    this.placement = placementOfFen(mv.after);
    this.lastMove = { from: mv.from, to: mv.to };
    this.pending = null;
    this.synced = true;
    this.applyAutoSide();
    this.status = 'synced';
    this.statusMessage = MSG.synced;
    this.updatedAt = Date.now();
    return { ...record };
  }

  /**
   * Deshace la última jugada del historial reproduciendo las restantes desde
   * `initialFen`. Si el historial se instaló con `setHistory` (p. ej. una
   * partida PGN/sesión cargada, donde `initialFen` es la posición final), usa
   * el `fenBefore` del registro eliminado siempre que su `fenAfter` coincida
   * con la posición actual. Devuelve la jugada eliminada; si no hay historial
   * o la cadena es irrecuperable, devuelve null (y limpia el historial sin
   * mover la posición actual).
   */
  undo(): MoveRecord | null {
    if (this.history.length === 0) return null;
    const removed = this.history[this.history.length - 1]!;
    const remaining = this.history.slice(0, -1);

    let next: Chess | null = null;
    if (remaining.length === 0) {
      // Última jugada: la posición previa es la que trae el registro (si es un
      // FEN válido) o, si no, el FEN inicial del historial.
      next =
        (removed.fenBefore ? tryCreateChess(removed.fenBefore, false) : null) ??
        tryCreateChess(this.initialFen, false);
    } else {
      next = this.replayHistory(this.initialFen, remaining);
      if (!next) {
        const chainMatches = !!removed.fenAfter && sameFen(removed.fenAfter, this.chess.fen());
        if (chainMatches && removed.fenBefore) {
          next = tryCreateChess(removed.fenBefore, false);
        }
      }
    }

    if (!next) {
      this.history = [];
      this.pending = null;
      this.updatedAt = Date.now();
      return null;
    }

    this.chess = next;
    this.placement = placementOfFen(next.fen());
    this.history = remaining;
    // Sin jugadas restantes, la posición alcanzada pasa a ser la base del historial.
    if (remaining.length === 0) this.initialFen = next.fen();
    const last = remaining.length > 0 ? remaining[remaining.length - 1]! : null;
    this.lastMove = last && !last.rebuilt && last.from && last.to ? { from: last.from, to: last.to } : null;
    this.pending = null;
    this.synced = true;
    this.status = 'synced';
    this.statusMessage = MSG.synced;
    this.updatedAt = Date.now();
    return { ...removed };
  }

  /**
   * Sustituye el historial (p. ej. al enriquecer clasificaciones desde el store)
   * solo si `fen` coincide con la posición actual; si no, se ignora.
   */
  setHistory(history: MoveRecord[], fen: string): void {
    if (!Array.isArray(history) || typeof fen !== 'string') return;
    if (!sameFen(fen, this.chess.fen())) return;
    this.history = history.map((record) => ({ ...record }));
    this.updatedAt = Date.now();
  }

  /* ------------------------------ Internos ------------------------------ */

  private readTimestamp(read: TrackerRead): number {
    return typeof read.timestamp === 'number' && Number.isFinite(read.timestamp) ? read.timestamp : Date.now();
  }

  private applyAutoSide(): boolean {
    if (this.sideMode !== 'auto') return false;
    const derived = sideFromOrientation(this.orientation);
    if (this.playerSide === derived) return false;
    this.playerSide = derived;
    return true;
  }

  private coreSnapshot(): CoreSnapshot {
    return {
      fen: this.chess.fen(),
      turn: this.chess.turn(),
      playerSide: this.playerSide,
      history: this.history,
      historyLength: this.history.length,
    };
  }

  private coreChanged(prev: CoreSnapshot): boolean {
    if (
      prev.fen !== this.chess.fen() ||
      prev.turn !== this.chess.turn() ||
      prev.playerSide !== this.playerSide
    ) {
      return true;
    }
    // El historial se compara por contenido lógico (longitud + registros),
    // no por identidad del array: reiniciar dos veces seguidas no es un cambio.
    if (prev.historyLength !== this.history.length) return true;
    for (let i = 0; i < this.history.length; i += 1) {
      if (prev.history[i] !== this.history[i]) return true;
    }
    return false;
  }

  private buildUpdate(committed: boolean, changed: boolean, ignoredReason?: TrackerIgnoreReason): TrackerUpdate {
    const pending = this.pending;
    const update: TrackerUpdate = {
      state: this.state,
      changed: committed || changed,
      committed,
      pendingPlacement: pending ? pending.placement : null,
      confirmations: pending ? pending.confirmations : 0,
      requiredConfirmations: this.requiredConfirmations,
    };
    if (ignoredReason) update.ignoredReason = ignoredReason;
    return update;
  }

  private rejectRead(reason: 'implausible' | 'unreliable', prev: CoreSnapshot): TrackerUpdate {
    this.pending = null;
    if (this.synced) {
      this.status = 'unstable';
      this.statusMessage = reason === 'implausible' ? MSG.implausible : MSG.unreliable;
    } else {
      this.status = 'idle';
      this.statusMessage = reason === 'implausible' ? MSG.implausible : MSG.waitingReliable;
    }
    return this.buildUpdate(false, this.coreChanged(prev), reason);
  }

  private restoreFromFen(fen: string): void {
    const chess = tryCreateChess(fen, true);
    if (!chess) return;
    this.chess = chess;
    this.placement = placementOfFen(chess.fen());
  }

  private playMove(from: string, to: string, promotion?: string): Move | null {
    const descriptor: { from: string; to: string; promotion?: string } = { from, to };
    if (promotion) descriptor.promotion = promotion;
    return this.chess.move(descriptor);
  }

  private recordFromMove(move: Move, ply: number, timestamp: number): MoveRecord {
    const record: MoveRecord = {
      ply,
      san: move.san,
      uci: `${move.from}${move.to}${move.promotion ?? ''}`,
      color: move.color,
      fenBefore: move.before,
      fenAfter: move.after,
      from: move.from,
      to: move.to,
      piece: move.piece,
      timestamp,
    };
    if (move.captured) record.captured = move.captured;
    if (move.promotion) record.promotion = move.promotion;
    return record;
  }

  /** Primera sincronización: resuelve el FEN completo y lo acepta al instante. */
  private commitFirstSync(placement: string): boolean {
    const turn: Color = placement === START_PLACEMENT ? 'w' : this.playerSide;
    const chess = tryCreateChess(placementToFen(placement, turn), true);
    if (!chess) return false;
    const canonical = chess.fen();
    this.chess = chess;
    this.initialFen = canonical;
    this.placement = placementOfFen(canonical);
    this.history = [];
    this.lastMove = null;
    this.pending = null;
    this.synced = true;
    this.applyAutoSide();
    this.status = 'synced';
    this.statusMessage = MSG.synced;
    return true;
  }

  private finishTransition(lastMove: { from: string; to: string }): void {
    this.placement = placementOfFen(this.chess.fen());
    this.lastMove = { from: lastMove.from, to: lastMove.to };
    this.pending = null;
    this.synced = true;
    this.applyAutoSide();
    this.status = 'synced';
    this.statusMessage = MSG.synced;
  }

  /**
   * Busca una jugada legal de coronación cuyo resultado coincida con `target`
   * salvo en la casilla de destino (donde el modelo puede haber confundido el
   * color o el tipo de la pieza coronada). No modifica el tablero.
   */
  private findLenientPromotion(
    target: string,
    moves?: Move[],
  ): { from: string; to: string; promotion: 'q' | 'r' | 'b' | 'n' } | null {
    let list: Move[];
    try {
      list = moves ?? this.chess.moves({ verbose: true });
    } catch {
      return null;
    }
    for (const move of list) {
      if (!move.promotion) continue;
      const after = placementOfFen(move.after);
      if (!placementsMatchExceptSquare(after, target, move.to)) continue;
      const destinationPiece = pieceAtPlacementSquare(target, move.to);
      return { from: move.from, to: move.to, promotion: promotionChoiceFromChar(destinationPiece) };
    }
    return null;
  }

  /**
   * Cambio de posición con el tracker ya sincronizado (`target` distinto del
   * placement actual). Detecta partida nueva, busca transiciones legales de
   * 1 y 2 plies, y si no hay suerte reconstruye desde el placement.
   */
  private commitChange(target: string, timestamp: number): void {
    // A) Partida nueva: el tablero volvió a la posición inicial.
    if (target === START_PLACEMENT) {
      const chess = new Chess(START_FEN);
      const canonical = chess.fen();
      this.chess = chess;
      this.initialFen = canonical;
      this.placement = placementOfFen(canonical);
      this.history = [];
      this.lastMove = null;
      this.pending = null;
      this.synced = true;
      this.applyAutoSide();
      this.status = 'synced';
      this.statusMessage = MSG.synced;
      return;
    }

    const savedFen = this.chess.fen();
    const savedPlacement = placementOfFen(savedFen);
    const savedTurn = this.chess.turn();
    const moves1 = this.chess.moves({ verbose: true });

    // B) Búsqueda de transición: 1 ply.
    for (const m1 of moves1) {
      if (placementOfFen(m1.after) !== target) continue;
      try {
        const mv = this.playMove(m1.from, m1.to, m1.promotion);
        if (mv) {
          const record = this.recordFromMove(mv, this.history.length, timestamp);
          this.history = [...this.history, record];
          this.finishTransition({ from: mv.from, to: mv.to });
          return;
        }
      } catch {
        // Nunca debería fallar una jugada legal; se restaura y se sigue.
      }
      this.restoreFromFen(savedFen);
      break;
    }

    // B2) Coronación con la pieza recién coronada mal leída (color o tipo).
    // La jugada es legal; solo falla la identidad de la pieza en la casilla de
    // destino. Se aplica la promoción real (color correcto, tipo según lectura)
    // conservando historial y turno en lugar de resincronizar.
    const promoGuess = this.findLenientPromotion(target, moves1);
    if (promoGuess) {
      try {
        const mv = this.playMove(promoGuess.from, promoGuess.to, promoGuess.promotion);
        if (mv) {
          const record = this.recordFromMove(mv, this.history.length, timestamp);
          this.history = [...this.history, record];
          this.finishTransition({ from: mv.from, to: mv.to });
          return;
        }
      } catch {
        /* se restaura abajo */
      }
      this.restoreFromFen(savedFen);
    }

    // C) Búsqueda de transición: 2 plies (una jugada intermedia perdida).
    for (const m1 of moves1) {
      try {
        const applied1 = this.playMove(m1.from, m1.to, m1.promotion);
        if (!applied1) continue;
        const moves2 = this.chess.moves({ verbose: true });
        const match = moves2.find((m2) => placementOfFen(m2.after) === target);
        if (match) {
          const mv2 = this.playMove(match.from, match.to, match.promotion);
          if (mv2) {
            const basePly = this.history.length;
            const record1 = this.recordFromMove(applied1, basePly, timestamp);
            const record2 = this.recordFromMove(mv2, basePly + 1, timestamp);
            this.history = [...this.history, record1, record2];
            this.finishTransition({ from: mv2.from, to: mv2.to });
            return;
          }
        }
        this.chess.undo();
      } catch {
        this.restoreFromFen(savedFen);
      }
    }

    // La exploración debe dejar la posición intacta.
    if (this.chess.fen() !== savedFen) this.restoreFromFen(savedFen);

    // D) Resincronización: el salto no es explicable en <= 2 plies.
    const lastMover = inferLastMover(savedPlacement, target, savedTurn);
    const rebuilt = tryCreateChess(placementToFen(target, opposite(lastMover)), true);
    if (rebuilt) {
      const canonical = rebuilt.fen();
      this.chess = rebuilt;
      this.initialFen = canonical;
      this.placement = placementOfFen(canonical);
      this.history = [];
      this.lastMove = null;
      this.pending = null;
      this.synced = true;
      this.applyAutoSide();
      this.status = 'resynced';
      this.statusMessage = MSG.resynced;
      return;
    }

    // Respaldo defensivo: no se pudo construir nada, se mantiene lo anterior.
    this.restoreFromFen(savedFen);
    this.pending = null;
    this.status = 'synced';
    this.statusMessage = MSG.synced;
  }

  /**
   * Reproduce `records` desde `baseFen` usando SAN. Un registro `rebuilt` es un
   * reinicio de cadena: continúa desde su `fenAfter`.
   */
  private replayHistory(baseFen: string, records: MoveRecord[]): Chess | null {
    let chess = tryCreateChess(baseFen, false);
    if (!chess) return null;
    for (const record of records) {
      if (record.rebuilt) {
        if (!record.fenAfter) return null;
        const restarted = tryCreateChess(record.fenAfter, false);
        if (!restarted) return null;
        chess = restarted;
        continue;
      }
      const san = typeof record.san === 'string' ? record.san.trim() : '';
      if (!san) return null;
      try {
        chess.move(san);
      } catch {
        return null;
      }
    }
    return chess;
  }
}
