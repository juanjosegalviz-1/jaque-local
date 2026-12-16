/* Protocolo WebSocket entre el navegador y el servidor local de Jaque.
 * El servidor (server/engine.mjs) implementa exactamente estos mensajes. */

import type { EngineScore, EngineWdl } from '../../types';

export interface ConfigureMessage {
  type: 'configure';
  threads?: number;
  hashMb?: number;
  multiPv?: number;
}

export interface AnalyzeMessage {
  type: 'analyze';
  fen: string;
  multiPv: number;
  /** null u omitido = sin límite de profundidad (go infinite). */
  depth?: number | null;
  /**
   * Presupuesto máximo de tiempo en milisegundos para esta búsqueda. El servidor
   * envía `stop` al agotarlo y vigila que Stockfish responda; garantiza que una
   * posición nunca deje el motor colgado. null u omitido = sin límite de tiempo.
   */
  movetimeMs?: number | null;
  /**
   * Historial opcional para que Stockfish conozca repeticiones y la regla de 50
   * jugadas: FEN base + jugadas UCI legales hasta `fen`. El servidor lo valida y,
   * si no cuadra con `fen`, analiza solo la posición actual.
   */
  movesBaseFen?: string | null;
  moves?: string[] | null;
}

export interface StopMessage {
  type: 'stop';
}

export interface PingMessage {
  type: 'ping';
}

export type EngineClientMessage =
  | ConfigureMessage
  | AnalyzeMessage
  | StopMessage
  | PingMessage;

export interface ReadyMessage {
  type: 'ready';
  engine: {
    name: string;
    author?: string;
    threads: number;
    hashMb: number;
    multiPv: number;
  };
}

export interface AnalysisMessage {
  type: 'analysis';
  fen: string;
  depth: number;
  seldepth: number;
  multipv: number;
  score: EngineScore;
  /** Probabilidades win/draw/loss (0..1000) desde el lado que mueve, si el motor las envía. */
  wdl?: EngineWdl;
  nodes: number;
  nps: number;
  timeMs: number;
  pv: string[];
}

export interface BestMoveMessage {
  type: 'bestmove';
  fen: string;
  bestmove: string;
  ponder?: string;
}

export interface StoppedMessage {
  type: 'stopped';
  fen?: string;
}

export interface ErrorMessage {
  type: 'error';
  message: string;
  fatal?: boolean;
}

export interface PongMessage {
  type: 'pong';
}

export type EngineServerMessage =
  | ReadyMessage
  | AnalysisMessage
  | BestMoveMessage
  | StoppedMessage
  | ErrorMessage
  | PongMessage;

export const ENGINE_WS_PATH = '/ws/engine';
