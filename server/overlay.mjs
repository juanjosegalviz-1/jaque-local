/* server/overlay.mjs - Puente entre el navegador y la ventana transparente de overlay.
 *
 * El navegador envía el estado (esquinas del tablero + jugada recomendada) por
 * POST /api/overlay/state; el proceso Python `overlay/overlay.py` lo consulta en
 * GET /api/overlay/state y dibuja una ventana click-through siempre encima.
 * Solo se acepta desde loopback (el equipo donde corre Jaque).
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const EMPTY_STATE = {
  active: false,
  board: null,
  orientation: 'white',
  move: null,
  status: 'searching',
  title: '',
  updatedAt: 0,
};

function isLocalRequest(req) {
  return LOOPBACK.has(req.socket?.remoteAddress || '');
}

function clamp01(n) {
  const v = Number(n);
  if (!Number.isFinite(v)) return 0;
  return Math.max(0, Math.min(1, v));
}

function sanitizeBoard(board) {
  if (!board || typeof board !== 'object') return null;
  const x0 = clamp01(board.x0);
  const y0 = clamp01(board.y0);
  const x1 = clamp01(board.x1);
  const y1 = clamp01(board.y1);
  if (x1 - x0 < 0.02 || y1 - y0 < 0.02) return null;
  return { x0, y0, x1, y1 };
}

function sanitizeMove(move) {
  if (!move || typeof move !== 'object') return null;
  const square = (v) => (typeof v === 'string' && /^[a-h][1-8]$/.test(v) ? v : null);
  const from = square(move.from);
  const to = square(move.to);
  if (!from || !to) return null;
  return {
    from,
    to,
    tone: move.tone === 'rival' ? 'rival' : 'user',
    title: String(move.title ?? '').slice(0, 72),
    evalText: String(move.evalText ?? '').slice(0, 20),
    evalTone: ['good', 'bad', 'neutral'].includes(move.evalTone) ? move.evalTone : 'neutral',
  };
}

function sanitizeState(input) {
  const status = ['searching', 'reading', 'ready', 'no_move', 'engine_offline'].includes(input?.status)
    ? input.status
    : 'searching';
  return {
    active: input?.active !== false,
    board: sanitizeBoard(input?.board),
    orientation: input?.orientation === 'black' ? 'black' : 'white',
    move: sanitizeMove(input?.move),
    status,
    title: String(input?.title ?? '').slice(0, 96),
    updatedAt: Number.isFinite(Number(input?.updatedAt)) ? Number(input.updatedAt) : Date.now(),
  };
}

export function createOverlayController({ projectRoot, getApiBaseUrl }) {
  const scriptPath = path.join(projectRoot, 'overlay', 'overlay.py');
  const logPath = path.join(os.tmpdir(), 'jaque-overlay.log');
  let proc = null;
  let current = { ...EMPTY_STATE };
  let receivedAt = 0;
  let lastError = '';
  let logFd = null;
  let shutdownRequested = false;
  let killTimer = null;

  const isRunning = () => Boolean(proc && proc.exitCode === null && !proc.killed);

  const closeLog = () => {
    if (logFd !== null) {
      try {
        fs.closeSync(logFd);
      } catch {
        /* noop */
      }
      logFd = null;
    }
  };

  const readLogTail = () => {
    try {
      return fs.readFileSync(logPath, 'utf8').trim().split(/\r?\n/).slice(-3).join(' | ').slice(0, 400);
    } catch {
      return '';
    }
  };

  const clearProcessRef = (child) => {
    if (proc === child) proc = null;
  };

  const start = async () => {
    if (isRunning() && !shutdownRequested) return { ok: true, already: true, pid: proc.pid };
    if (proc && shutdownRequested) {
      // Había un cierre en curso: terminar el proceso anterior antes de relanzar.
      const old = proc;
      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      proc = null;
      try {
        old.kill();
      } catch {
        /* noop */
      }
      await new Promise((resolve) => setTimeout(resolve, 90));
    }
    if (process.platform !== 'win32') {
      return { ok: false, error: 'El overlay de escritorio está disponible en Windows 10/11.' };
    }
    if (!fs.existsSync(scriptPath)) {
      return { ok: false, error: 'No se encontró el script del overlay (overlay/overlay.py).' };
    }
    lastError = '';
    shutdownRequested = false;
    if (logFd === null) {
      try {
        logFd = fs.openSync(logPath, 'w');
      } catch {
        logFd = null;
      }
    }
    const python = process.env.PYTHON_PATH || (process.platform === 'win32' ? 'python' : 'python3');
    const stateUrl = `${getApiBaseUrl()}/api/overlay/state`;
    const args = [scriptPath, '--url', stateUrl, '--fps', '25'];
    if (process.env.JAQUE_OVERLAY_SHOW_IN_CAPTURE === '1') args.push('--show-in-capture');

    let child;
    try {
      child = spawn(python, args, {
        cwd: projectRoot,
        windowsHide: true,
        stdio: ['ignore', logFd ?? 'ignore', logFd ?? 'ignore'],
      });
    } catch (err) {
      lastError = err?.message || 'No se pudo iniciar Python.';
      return { ok: false, error: `No se pudo iniciar el overlay: ${lastError}` };
    }
    proc = child;
    child.once('error', (err) => {
      lastError = err?.code === 'ENOENT' ? 'No se encontró Python en el sistema.' : err?.message || 'Error al iniciar el overlay.';
      clearProcessRef(child);
    });
    child.once('exit', (code) => {
      if (proc === child) {
        if (code !== 0 && code !== null && !shutdownRequested && !lastError) {
          lastError = readLogTail() || `El overlay se cerró (código ${code}).`;
        }
        proc = null;
        if (killTimer) {
          clearTimeout(killTimer);
          killTimer = null;
        }
      }
    });

    // Espera breve para detectar fallos inmediatos (Python ausente, Tkinter no disponible).
    await new Promise((resolve) => setTimeout(resolve, 320));
    if (proc !== child || child.exitCode !== null) {
      clearProcessRef(child);
      const detail = lastError || readLogTail();
      return {
        ok: false,
        error: detail
          ? `No se pudo iniciar el overlay: ${detail}`
          : 'No se pudo iniciar el overlay. Comprueba que Python con Tkinter esté instalado.',
      };
    }
    return { ok: true, pid: child.pid };
  };

  const stop = () => {
    shutdownRequested = true;
    current = { ...EMPTY_STATE };
    receivedAt = 0;
    if (proc) {
      const child = proc;
      // Cierre ordenado: el overlay ve `shutdown` en su siguiente consulta y sale
      // restaurando la exclusión de captura de la ventana de Jaque. Si no responde
      // en 900 ms, se termina el proceso.
      if (killTimer) clearTimeout(killTimer);
      killTimer = setTimeout(() => {
        killTimer = null;
        if (proc === child) {
          try {
            child.kill();
          } catch {
            /* noop */
          }
          if (proc === child) proc = null;
        }
      }, 900);
    }
    return { ok: true };
  };

  const status = () => ({
    running: isRunning(),
    pid: isRunning() ? proc.pid : null,
    error: lastError || null,
    ageMs: receivedAt ? Date.now() - receivedAt : null,
    scriptAvailable: fs.existsSync(scriptPath),
  });

  const registerRoutes = (app) => {
    const requireLocal = (req, res, next) => {
      if (isLocalRequest(req)) return next();
      return res.status(403).json({ error: 'El overlay solo está disponible desde este equipo.' });
    };
    const jsonParser = express.json({ limit: '64kb' });

    app.get('/api/overlay/state', requireLocal, (req, res) => {
      res.json({
        ...current,
        ageMs: receivedAt ? Date.now() - receivedAt : null,
        running: isRunning(),
        shutdown: shutdownRequested,
      });
    });

    app.post('/api/overlay/state', requireLocal, jsonParser, (req, res) => {
      current = sanitizeState(req.body);
      receivedAt = Date.now();
      res.json({ ok: true });
    });

    app.post('/api/overlay/start', requireLocal, async (req, res) => {
      const result = await start();
      res.status(result.ok ? 200 : 500).json(result);
    });

    app.post('/api/overlay/stop', requireLocal, (req, res) => {
      res.json(stop());
    });

    app.get('/api/overlay/status', requireLocal, (req, res) => {
      res.json(status());
    });
  };

  const close = () => {
    stop();
    closeLog();
  };

  return { registerRoutes, close, status, stop };
}
