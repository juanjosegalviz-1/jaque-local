import type { BoardOrientation } from '../types';

export type OverlayStatus = 'searching' | 'reading' | 'ready' | 'no_move' | 'engine_offline';
export type OverlayEvalTone = 'good' | 'bad' | 'neutral';

export interface OverlayBoard {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface OverlayMove {
  from: string;
  to: string;
  tone: 'user' | 'rival';
  title: string;
  evalText: string;
  evalTone: OverlayEvalTone;
}

export interface OverlayStatePayload {
  active: boolean;
  board: OverlayBoard | null;
  orientation: BoardOrientation;
  move: OverlayMove | null;
  status: OverlayStatus;
  title: string;
  updatedAt: number;
}

export interface OverlayStatusResponse {
  running: boolean;
  pid: number | null;
  error: string | null;
  ageMs: number | null;
  scriptAvailable: boolean;
}

async function readJson(res: Response): Promise<Record<string, unknown>> {
  try {
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return {};
  }
}

export async function startOverlayProcess(): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch('/api/overlay/start', { method: 'POST' });
    const data = await readJson(res);
    if (!res.ok || data.ok !== true) {
      return { ok: false, error: typeof data.error === 'string' ? data.error : 'No se pudo iniciar el overlay.' };
    }
    return { ok: true };
  } catch {
    return { ok: false, error: 'No se pudo contactar con el servidor local para iniciar el overlay.' };
  }
}

export async function stopOverlayProcess(): Promise<void> {
  try {
    await fetch('/api/overlay/stop', { method: 'POST' });
  } catch {
    /* el overlay también se cierra solo si dejamos de enviar latidos */
  }
}

export async function sendOverlayState(payload: OverlayStatePayload): Promise<boolean> {
  try {
    const res = await fetch('/api/overlay/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function fetchOverlayStatus(): Promise<OverlayStatusResponse | null> {
  try {
    const res = await fetch('/api/overlay/status', { cache: 'no-store' });
    if (!res.ok) return null;
    return (await res.json()) as OverlayStatusResponse;
  } catch {
    return null;
  }
}
