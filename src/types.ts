/* Dominio compartido de Jaque Local. */

export type Color = 'w' | 'b';
export type BoardOrientation = 'white' | 'black';
export type SideMode = 'auto' | 'manual';
export type AppTab = 'live' | 'board' | 'import' | 'history';
export type BoardThemeId = 'tournament' | 'midnight' | 'paper' | 'ocean';
export type PieceSetId = 'maestro' | 'cburnett';
export type AnalysisMode = 'fast' | 'balanced' | 'max' | 'ultra';

export interface EngineScore {
  type: 'cp' | 'mate';
  /** Centipeones o jugadas para mate, desde el punto de vista del lado que mueve. */
  value: number;
}

/**
 * Probabilidades WDL de Stockfish (0..1000, suman 1000) desde el punto de vista
 * del lado que mueve. Stockfish las calcula con su modelo calibrado de victoria,
 * tablas y derrota; sirven para preferir la jugada que más acerca a ganar.
 */
export interface EngineWdl {
  win: number;
  draw: number;
  loss: number;
}

export interface EngineInfo {
  fen: string;
  depth: number;
  seldepth: number;
  multipv: number;
  score: EngineScore;
  wdl?: EngineWdl;
  nodes: number;
  nps: number;
  timeMs: number;
  pv: string[];
}

export interface EngineLine extends EngineInfo {
  /** Continuación principal convertida a SAN. */
  pvSan: string[];
}

export interface EngineSnapshot {
  fen: string;
  depth: number;
  seldepth: number;
  nodes: number;
  nps: number;
  timeMs: number;
  lines: EngineLine[];
  complete: boolean;
  updatedAt: number;
}

export interface AppSettings {
  multiPv: number;
  threads: number;
  hashMb: number;
  analysisMode: AnalysisMode;
  boardTheme: BoardThemeId;
  pieceSet: PieceSetId;
  showBestArrow: boolean;
  showSecondArrow: boolean;
  showCoordinates: boolean;
  showEvalBar: boolean;
  sound: boolean;
  autoSync: boolean;
  /** Limpia caché temporal y recorta la caché de análisis sin tocar partidas ni historial. */
  autoCleanup: boolean;
  captureIntervalMs: number;
  /**
   * Remate Verdugo: entre jugadas casi igual de buenas prefiere la que tiene
   * mayor probabilidad de victoria (WDL de Stockfish) y los mates más cortos.
   */
  fastWin: boolean;
  /** Versión del perfil de ajustes; permite migrar clones antiguos a Verdugo. */
  settingsVersion: number;
}

export type MoveClass =
  | 'brilliant'
  | 'best'
  | 'excellent'
  | 'good'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder'
  | 'forced'
  | 'neutral';

export interface MoveRecord {
  ply: number;
  san: string;
  uci: string;
  color: Color;
  fenBefore: string;
  fenAfter: string;
  from: string;
  to: string;
  piece: string;
  captured?: string;
  promotion?: string;
  classification?: MoveClass;
  /** Pérdida estimada en peones (0 = jugada óptima). */
  lossP?: number;
  bestSan?: string;
  evalBeforeWhite?: number;
  evalAfterWhite?: number;
  opening?: string;
  timestamp: number;
  /** true cuando la jugada se reconstruyó tras una resincronización. */
  rebuilt?: boolean;
}

export interface SavedSession {
  id: string;
  createdAt: number;
  updatedAt: number;
  title: string;
  opening?: string;
  startFen: string;
  finalFen: string;
  playerSide: Color;
  moves: MoveRecord[];
  source: 'live' | 'board' | 'import';
}

export interface EngineStatus {
  state: 'connecting' | 'ready' | 'offline' | 'error';
  name?: string;
  threads?: number;
  hashMb?: number;
  error?: string;
}

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
export const START_PLACEMENT = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
