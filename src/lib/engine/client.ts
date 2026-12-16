import type { EngineStatus } from '../../types';
import {
  ENGINE_WS_PATH,
  type AnalysisMessage,
  type BestMoveMessage,
  type EngineClientMessage,
  type EngineServerMessage,
  type ErrorMessage,
  type ReadyMessage,
  type StoppedMessage,
} from './protocol';

export interface EngineEventMap {
  ready: ReadyMessage;
  info: AnalysisMessage;
  bestmove: BestMoveMessage;
  stopped: StoppedMessage;
  error: ErrorMessage;
  status: EngineStatus;
}

type Handler<T> = (payload: T) => void;

function wsUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}${ENGINE_WS_PATH}`;
}

/**
 * Cliente WebSocket único hacia el servidor local de Jaque.
 * Reconecta automáticamente y reparte los mensajes del motor a los suscriptores.
 */
export class EngineClient {
  private ws: WebSocket | null = null;
  private status: EngineStatus = { state: 'offline' };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private handlers: { [K in keyof EngineEventMap]: Set<(payload: any) => void> } = {
    ready: new Set(),
    info: new Set(),
    bestmove: new Set(),
    stopped: new Set(),
    error: new Set(),
    status: new Set(),
  };
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private shouldConnect = false;
  private attempts = 0;

  getStatus(): EngineStatus {
    return this.status;
  }

  on<K extends keyof EngineEventMap>(event: K, handler: Handler<EngineEventMap[K]>): () => void {
    const set = this.handlers[event];
    set.add(handler as (payload: unknown) => void);
    return () => {
      set.delete(handler as (payload: unknown) => void);
    };
  }

  private emit<K extends keyof EngineEventMap>(event: K, payload: EngineEventMap[K]): void {
    const set = this.handlers[event];
    for (const handler of [...set]) {
      try {
        handler(payload);
      } catch (err) {
        console.error('[engine] handler error', err);
      }
    }
  }

  private setStatus(next: EngineStatus): void {
    this.status = next;
    this.emit('status', next);
  }

  connect(): void {
    this.shouldConnect = true;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }
    this.open();
  }

  private open(): void {
    if (!this.shouldConnect) return;
    this.clearReconnect();
    this.setStatus({ state: 'connecting' });

    let socket: WebSocket;
    try {
      socket = new WebSocket(wsUrl());
    } catch (err) {
      this.setStatus({ state: 'error', error: err instanceof Error ? err.message : 'No se pudo abrir la conexión.' });
      this.scheduleReconnect();
      return;
    }
    this.ws = socket;

    socket.onopen = () => {
      if (this.ws !== socket) return;
      this.attempts = 0;
      this.startPing();
    };

    socket.onmessage = (event) => {
      if (this.ws !== socket) return;
      let message: EngineServerMessage;
      try {
        message = JSON.parse(String(event.data)) as EngineServerMessage;
      } catch {
        return;
      }
      this.handle(message);
    };

    socket.onerror = () => {
      // El evento close siempre llega después; allí se programa la reconexión.
    };

    socket.onclose = () => {
      if (this.ws !== socket) return;
      this.ws = null;
      this.stopPing();
      if (!this.shouldConnect) {
        this.setStatus({ state: 'offline' });
        return;
      }
      this.setStatus({ state: 'offline', error: 'Conexión perdida con el servidor local.' });
      this.scheduleReconnect();
    };
  }

  private handle(message: EngineServerMessage): void {
    switch (message.type) {
      case 'ready':
        this.setStatus({
          state: 'ready',
          name: message.engine.name,
          threads: message.engine.threads,
          hashMb: message.engine.hashMb,
        });
        this.emit('ready', message);
        break;
      case 'analysis':
        this.emit('info', message);
        break;
      case 'bestmove':
        this.emit('bestmove', message);
        break;
      case 'stopped':
        this.emit('stopped', message);
        break;
      case 'error':
        if (message.fatal) {
          this.setStatus({ state: 'error', error: message.message });
        }
        this.emit('error', message);
        break;
      case 'pong':
        break;
    }
  }

  private scheduleReconnect(): void {
    if (!this.shouldConnect || this.reconnectTimer) return;
    const delay = Math.min(3000, 350 + this.attempts * 450);
    this.attempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.open();
    }, delay);
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private startPing(): void {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      this.send({ type: 'ping' });
    }, 15000);
  }

  private stopPing(): void {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private send(message: EngineClientMessage): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return false;
    try {
      this.ws.send(JSON.stringify(message));
      return true;
    } catch {
      return false;
    }
  }

  configure(threads: number, hashMb: number, multiPv: number): void {
    this.send({ type: 'configure', threads, hashMb, multiPv });
  }

  analyze(
    fen: string,
    multiPv: number,
    depth: number | null,
    movetimeMs: number | null = null,
    history: { baseFen: string; moves: string[] } | null = null,
  ): void {
    const message: EngineClientMessage = { type: 'analyze', fen, multiPv, depth, movetimeMs };
    if (history && history.moves.length > 0) {
      message.movesBaseFen = history.baseFen;
      message.moves = history.moves;
    }
    this.send(message);
  }

  stop(): void {
    this.send({ type: 'stop' });
  }

  reconnectNow(): void {
    this.shouldConnect = true;
    this.attempts = 0;
    this.clearReconnect();
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        /* noop */
      }
      this.ws = null;
    }
    this.open();
  }

  close(): void {
    this.shouldConnect = false;
    this.clearReconnect();
    this.stopPing();
    if (this.ws) {
      const socket = this.ws;
      this.ws = null;
      try {
        socket.close();
      } catch {
        /* noop */
      }
    }
    this.setStatus({ state: 'offline' });
  }
}

export const engineClient = new EngineClient();
