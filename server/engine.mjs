/* server/engine.mjs — Envuelve un proceso Stockfish nativo (UCI) y lo traduce al protocolo
 * JSON de Jaque Local (src/lib/engine/protocol.ts). Un StockfishEngine = una conexión WS.
 *
 * Decisiones clave:
 *  - Último analyze gana: si hay una búsqueda activa se envía `stop` UNA vez, se descartan sus
 *    líneas `info` (para no emitir análisis obsoletos) y se espera su `bestmove` antes de lanzar
 *    la petición pendiente más reciente.
 *  - Las opciones UCI (setoption) se escriben antes de `position`/`go`; UCI las procesa en orden,
 *    así que no hace falta esperar `readyok` en cada configuración.
 *  - Threads/Hash se aplican de inmediato si el motor está libre o se difieren al siguiente
 *    `bestmove` si hay búsqueda en curso (nunca se interrumpe el análisis por un configure).
 *  - Si el proceso muere, se emite un error fatal, se limpian las búsquedas y el siguiente
 *    `analyze` vuelve a arrancar Stockfish automáticamente.
 */

import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const PROJECT_ROOT = path.resolve(__dirname, '..');
export const ENGINE_DIR = path.join(PROJECT_ROOT, 'engine');

const IS_WIN = process.platform === 'win32';
const HANDSHAKE_TIMEOUT_MS = 10_000;
const MAX_DEPTH = 245;
const MAX_PV_MOVES = 512;
// Presupuesto de tiempo por búsqueda y vigilancia de la parada.
const MIN_MOVETIME_MS = 40;
const MAX_MOVETIME_MS = 60_000;
const STOP_GRACE_MS = 900;
const AUTO_RESTART_LIMIT = 3;
const MAX_HISTORY_MOVES = 1000;

const CPU_COUNT = Math.max(1, typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length);

/**
 * Valores por defecto de alto rendimiento: casi todos los hilos lógicos
 * (reservando 1-2 para la captura y la interfaz), 1 GB de hash en equipos
 * normales y MultiPV 1 para dar toda la anchura a la mejor jugada.
 */
export const DEFAULT_THREADS = Math.max(
  1,
  CPU_COUNT <= 2 ? CPU_COUNT : Math.min(32, CPU_COUNT >= 12 ? CPU_COUNT - 2 : CPU_COUNT - 1),
);
export const DEFAULT_HASH_MB = CPU_COUNT >= 8 ? 1024 : 512;
export const DEFAULT_MULTI_PV = 1;

/** Límites de configuración [min, max]. */
export const LIMITS = {
  threads: [1, Math.max(1, CPU_COUNT)],
  hashMb: [1, 65536],
  multiPv: [1, 10],
  depth: [1, MAX_DEPTH],
};

/* -------------------------------------------------------------------------- */
/* Resolución del binario                                                     */
/* -------------------------------------------------------------------------- */

function isFile(filePath) {
  try {
    return fs.statSync(filePath).isFile();
  } catch {
    return false;
  }
}

function engineCandidates() {
  if (IS_WIN) {
    return [
      'stockfish.exe',
      'stockfish-windows-x86-64-universal.exe',
      'stockfish-windows-x86-64-avx2.exe',
      'stockfish-windows-x86-64-sse41-popcnt.exe',
      'stockfish-windows-x86-64-modern.exe',
      'stockfish-windows-x86-64-bmi2.exe',
    ];
  }
  if (process.platform === 'darwin') {
    return [
      'stockfish',
      'stockfish-macos-universal',
      'stockfish-macos-m1-apple-silicon',
      'stockfish-macos-x86-64-avx2',
    ];
  }
  return [
    'stockfish',
    'stockfish-linux-x86-64-universal',
    'stockfish-linux-x86-64-avx2',
    'stockfish-linux-x86-64-sse41-popcnt',
    'stockfish-linux-x86-64-modern',
  ];
}

function findOnPath(command) {
  const rawPath = process.env.PATH || process.env.Path || '';
  const dirs = rawPath
    .split(path.delimiter)
    .map((d) => d.trim().replace(/^"|"$/g, ''))
    .filter(Boolean);
  const names = [command];
  if (IS_WIN && !path.extname(command)) {
    const exts = (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean);
    names.length = 0;
    for (const ext of exts) names.push(command + ext.toLowerCase());
  }
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (isFile(candidate)) return path.resolve(candidate);
    }
  }
  return null;
}

/**
 * Orden: variable de entorno STOCKFISH_PATH → candidatos en engine/ → `stockfish` en PATH.
 * @returns {string|null} ruta absoluta al binario o null si no se encuentra.
 */
export function resolveEnginePath() {
  const envPath = process.env.STOCKFISH_PATH;
  if (typeof envPath === 'string' && envPath.trim() !== '') {
    const cleaned = envPath.trim().replace(/^"|"$/g, '');
    const resolved = path.resolve(cleaned);
    if (isFile(resolved)) return resolved;
    // Si STOCKFISH_PATH es un nombre suelto también se busca en PATH.
    const onPath = findOnPath(cleaned);
    if (onPath) return onPath;
  }
  for (const name of engineCandidates()) {
    const candidate = path.join(ENGINE_DIR, name);
    if (isFile(candidate)) return candidate;
  }
  return findOnPath('stockfish');
}

/** @returns {boolean} true si hay un binario de Stockfish localizable. */
export function engineExists() {
  return resolveEnginePath() !== null;
}

/**
 * Arranca Stockfish brevemente para leer `id name` / `id author` (usado por /api/info).
 * Nunca lanza: si falla devuelve { name: null, author: null }.
 * @param {string|null} [enginePath]
 * @param {number} [timeoutMs]
 * @returns {Promise<{ name: string|null, author: string|null }>}
 */
export function probeEngine(enginePath = resolveEnginePath(), timeoutMs = 5000) {
  return new Promise((resolve) => {
    if (!enginePath || !isFile(enginePath)) {
      resolve({ name: null, author: null });
      return;
    }
    let child;
    try {
      child = spawn(enginePath, [], { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'ignore'] });
    } catch {
      resolve({ name: null, author: null });
      return;
    }
    let name = null;
    let author = null;
    let settled = false;
    let rl = null;
    let timer = null;

    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (rl) {
        try {
          rl.close();
        } catch {
          /* ignorar */
        }
      }
      try {
        child.stdin.write('quit\n');
        child.stdin.end();
      } catch {
        /* ignorar */
      }
      // Normalmente sale solo con `quit`/EOF; si no, se fuerza al cabo de un instante.
      const force = setTimeout(() => {
        try {
          if (child.exitCode === null && child.signalCode === null) child.kill();
        } catch {
          /* ignorar */
        }
      }, 300);
      if (typeof force.unref === 'function') force.unref();
      child.once('exit', () => clearTimeout(force));
      resolve({ name, author });
    };

    child.on('error', finish);
    child.on('exit', finish);
    child.stdin.on('error', () => {});
    rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    rl.on('line', (raw) => {
      const line = raw.trim();
      if (line.startsWith('id name ')) name = line.slice(8).trim();
      else if (line.startsWith('id author ')) author = line.slice(10).trim();
      else if (line === 'uciok') finish();
    });
    timer = setTimeout(finish, Math.max(100, timeoutMs));
    try {
      child.stdin.write('uci\n');
    } catch {
      finish();
    }
  });
}

/* -------------------------------------------------------------------------- */
/* Validación y parsing                                                       */
/* -------------------------------------------------------------------------- */

function toFiniteNumber(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function clampInt(value, [min, max], fallback) {
  const n = toFiniteNumber(value);
  if (n === null) return fallback;
  return Math.min(max, Math.max(min, Math.round(n)));
}

const PIECE_RE = /^[prnbqkPRNBQK]$/;

/**
 * Valida un FEN de ajedrez estándar antes de enviarlo al motor (Stockfish puede abortar
 * con posiciones sin reyes). No comprueba legalidad profunda: solo estructura y cordura.
 * @param {unknown} fen
 * @returns {string|null} descripción del error o null si es válido.
 */
export function validateFen(fen) {
  if (typeof fen !== 'string' || fen.trim() === '') return 'la cadena FEN está vacía';
  const fields = fen.trim().split(/\s+/);
  if (fields.length < 4 || fields.length > 6) return 'se esperaban entre 4 y 6 campos separados por espacios';
  const [placement, turn, castling, ep, halfmove, fullmove] = fields;

  const ranks = placement.split('/');
  if (ranks.length !== 8) return 'la colocación debe tener 8 filas separadas por "/"';
  let whiteKings = 0;
  let blackKings = 0;
  for (let r = 0; r < 8; r++) {
    let squares = 0;
    for (const ch of ranks[r]) {
      if (ch >= '1' && ch <= '8') {
        squares += Number(ch);
      } else if (PIECE_RE.test(ch)) {
        squares += 1;
        if (ch === 'K') whiteKings++;
        else if (ch === 'k') blackKings++;
        else if (ch === 'P' && r === 0) return 'peón blanco en la primera fila';
        else if (ch === 'p' && r === 7) return 'peón negro en la octava fila';
      } else {
        return `carácter inválido "${ch}" en la fila ${8 - r}`;
      }
    }
    if (squares !== 8) return `la fila ${8 - r} no suma 8 casillas`;
  }
  if (whiteKings !== 1 || blackKings !== 1) return 'debe haber exactamente un rey blanco y un rey negro';
  if (turn !== 'w' && turn !== 'b') return 'el turno debe ser "w" o "b"';
  if (!/^(?:-|[KQkqA-Ha-h]{1,4})$/.test(castling)) return 'derechos de enroque inválidos';
  if (!/^(?:-|[a-h][1-8])$/.test(ep)) return 'casilla de paso al vuelo inválida';
  if (halfmove !== undefined && !/^\d+$/.test(halfmove)) return 'contador de medios movimientos inválido';
  if (fullmove !== undefined && !/^\d+$/.test(fullmove)) return 'número de jugada inválido';
  return null;
}

const UCI_MOVE_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

/**
 * Valida un historial baseFen + jugadas UCI y comprueba que al reproducirlo se
 * llega a la misma posición (placement, turno, enroque y al paso) que `fen`.
 * Devuelve { baseFen, moves } normalizados o null si no es utilizable; nunca lanza.
 * @param {unknown} baseFenRaw
 * @param {unknown} movesRaw
 * @param {string} fen FEN actual ya validado.
 * @returns {{ baseFen: string, moves: string[] }|null}
 */
export function validateHistoryMoves(baseFenRaw, movesRaw, fen) {
  if (typeof baseFenRaw !== 'string' || !Array.isArray(movesRaw) || movesRaw.length === 0) return null;
  if (movesRaw.length > MAX_HISTORY_MOVES) return null;
  if (validateFen(baseFenRaw) !== null || validateFen(fen) !== null) return null;
  const baseFen = baseFenRaw.trim().replace(/\s+/g, ' ');
  const moves = [];
  for (const raw of movesRaw) {
    if (typeof raw !== 'string') return null;
    const move = raw.trim().toLowerCase();
    if (!UCI_MOVE_RE.test(move)) return null;
    moves.push(move);
  }
  try {
    const chess = new Chess(baseFen);
    for (const move of moves) {
      const from = move.slice(0, 2);
      const to = move.slice(2, 4);
      const promotion = move.length > 4 ? move[4] : undefined;
      chess.move(promotion ? { from, to, promotion } : { from, to });
    }
    const positionOf = (value) => value.trim().replace(/\s+/g, ' ').split(' ').slice(0, 4).join(' ');
    if (positionOf(chess.fen()) !== positionOf(fen)) return null;
  } catch {
    return null;
  }
  return { baseFen, moves };
}

/**
 * Parsea una línea `info` UCI. Devuelve null si no trae depth + score + pv (p. ej. `info string`,
 * `info currmove`, etc.). multipv por defecto = 1; nodes/nps/time ausentes = 0.
 * @param {string} line
 */
export function parseInfoLine(line) {
  if (typeof line !== 'string') return null;
  const tokens = line.trim().split(/\s+/);
  if (tokens[0] !== 'info') return null;

  let depth = null;
  let seldepth = null;
  let multipv = 1;
  let score = null;
  let nodes = 0;
  let nps = 0;
  let timeMs = 0;
  let pv = null;
  let wdl = null;

  for (let i = 1; i < tokens.length; i++) {
    const tok = tokens[i];
    if (tok === 'pv') {
      pv = tokens.slice(i + 1).filter(Boolean);
      break; // `pv` siempre va al final de la línea
    }
    switch (tok) {
      case 'string':
        return null; // línea informativa, no es análisis
      case 'depth':
        depth = parseInt(tokens[++i], 10);
        break;
      case 'seldepth':
        seldepth = parseInt(tokens[++i], 10);
        break;
      case 'multipv':
        multipv = parseInt(tokens[++i], 10);
        break;
      case 'nodes':
        nodes = parseInt(tokens[++i], 10);
        break;
      case 'nps':
        nps = parseInt(tokens[++i], 10);
        break;
      case 'time':
        timeMs = parseInt(tokens[++i], 10);
        break;
      case 'score': {
        const kind = tokens[++i];
        const value = parseInt(tokens[++i], 10);
        if ((kind === 'cp' || kind === 'mate') && Number.isFinite(value)) {
          score = { type: kind, value };
        }
        // El token opcional `lowerbound` / `upperbound` se ignora en la siguiente iteración.
        break;
      }
      case 'wdl': {
        const win = parseInt(tokens[++i], 10);
        const draw = parseInt(tokens[++i], 10);
        const loss = parseInt(tokens[++i], 10);
        if (
          Number.isFinite(win) &&
          Number.isFinite(draw) &&
          Number.isFinite(loss) &&
          win >= 0 &&
          draw >= 0 &&
          loss >= 0
        ) {
          wdl = { win, draw, loss };
        }
        break;
      }
      default:
        // hashfull, tbhits, currmove, currmovenumber, refutation... se ignoran.
        break;
    }
  }

  if (!Number.isFinite(depth) || depth === null || depth < 0) return null;
  if (!score || !pv || pv.length === 0) return null;
  if (!Number.isFinite(multipv) || multipv < 1) multipv = 1;

  const info = {
    depth,
    seldepth: Number.isFinite(seldepth) && seldepth > 0 ? seldepth : depth,
    multipv,
    score,
    nodes: Number.isFinite(nodes) && nodes >= 0 ? nodes : 0,
    nps: Number.isFinite(nps) && nps >= 0 ? nps : 0,
    timeMs: Number.isFinite(timeMs) && timeMs >= 0 ? timeMs : 0,
    pv: pv.slice(0, MAX_PV_MOVES),
  };
  if (wdl) info.wdl = wdl;
  return info;
}

/* -------------------------------------------------------------------------- */
/* StockfishEngine                                                            */
/* -------------------------------------------------------------------------- */

/**
 * @typedef {object} SearchRequest
 * @property {string} fen           FEN original del cliente (se devuelve tal cual en las respuestas).
 * @property {string} fenForEngine  FEN normalizado (espacios simples) para UCI.
 * @property {string} positionCommand  Línea UCI `position ...` (con historial si es válido).
 * @property {number} multiPv
 * @property {number|null} depth   null = `go infinite`.
 */

export class StockfishEngine extends EventEmitter {
  /**
   * @param {object} [options]
   * @param {string|null} [options.enginePath]
   * @param {number} [options.threads]
   * @param {number} [options.hashMb]
   * @param {number} [options.multiPv]
   */
  constructor(options = {}) {
    super();
    this.enginePath = options.enginePath === undefined ? resolveEnginePath() : options.enginePath;

    /** Configuración deseada por el cliente (siempre válida y dentro de límites). */
    this.desired = {
      threads: clampInt(options.threads, LIMITS.threads, DEFAULT_THREADS),
      hashMb: clampInt(options.hashMb, LIMITS.hashMb, DEFAULT_HASH_MB),
      multiPv: clampInt(options.multiPv, LIMITS.multiPv, DEFAULT_MULTI_PV),
    };
    /** Opciones realmente enviadas al proceso actual. */
    this.applied = null;

    this.proc = null;
    this.rl = null;
    /** 'idle' (sin proceso) | 'init-uci' | 'init-ready' | 'run' | 'disposed' */
    this.phase = 'idle';
    this.ready = false;

    /** @type {(SearchRequest & { stopSent: boolean, superseded: boolean, clientStop: boolean })|null} */
    this.active = null;
    /** @type {SearchRequest|null} */
    this.pending = null;

    this.uciName = null;
    this.uciAuthor = null;
    this.stderrTail = '';
    this.initTimer = null;
    this.disposed = false;
    // Reinicios automáticos tras un cierre inesperado de Stockfish (p. ej. FEN ilegal).
    this.crashRestarts = 0;
  }

  /** Resumen del estado para /api/info, logs o depuración. */
  get info() {
    return {
      name: this.uciName,
      author: this.uciAuthor,
      threads: this.desired.threads,
      hashMb: this.desired.hashMb,
      multiPv: this.desired.multiPv,
      ready: this.ready && this.proc !== null,
      searching: this.active !== null,
      path: this.enginePath,
    };
  }

  /* ----------------------------- ciclo de vida ---------------------------- */

  /** Arranca el proceso e inicia el handshake UCI (idempotente). */
  start() {
    if (this.disposed || this.proc) return;
    if (!this.enginePath || !isFile(this.enginePath)) {
      this.pending = null;
      this._emit({
        type: 'error',
        message: 'Motor Stockfish no encontrado. Ejecuta "npm run setup:engine" o define STOCKFISH_PATH.',
        fatal: true,
      });
      return;
    }
    this._spawn();
  }

  _spawn() {
    const enginePath = this.enginePath;
    let child;
    try {
      child = spawn(enginePath, [], { windowsHide: true, shell: false, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      this.pending = null;
      this._emit({ type: 'error', message: `No se pudo iniciar Stockfish: ${err.message}`, fatal: true });
      return;
    }

    this.proc = child;
    this.ready = false;
    this.phase = 'init-uci';
    this.applied = null;
    this.uciName = null;
    this.uciAuthor = null;
    this.stderrTail = '';

    child.stdin.on('error', () => {
      /* EPIPE si el proceso muere: se gestiona en 'exit' / 'error' del proceso */
    });
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk) => {
      this.stderrTail = (this.stderrTail + chunk).slice(-600);
    });
    child.on('error', (err) => {
      if (this.proc !== child) return;
      this._handleProcessGone(child, `No se pudo iniciar Stockfish (${enginePath}): ${err.message}`);
    });
    child.on('exit', (code, signal) => {
      if (this.proc !== child) return;
      const detail = code !== null ? `código ${code}` : `señal ${signal}`;
      this._handleProcessGone(child, `Stockfish finalizó inesperadamente (${detail}).`);
    });

    const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    this.rl = rl;
    rl.on('line', (raw) => {
      if (this.proc !== child) return;
      this._handleLine(raw.trim());
    });

    this._write('uci');
    this.initTimer = setTimeout(() => {
      this.initTimer = null;
      if (this.proc === child && this.phase === 'init-uci') {
        this._handleProcessGone(child, `Stockfish no respondió a "uci" en ${HANDSHAKE_TIMEOUT_MS / 1000} s.`);
      }
    }, HANDSHAKE_TIMEOUT_MS);
  }

  /** Mata el proceso y libera recursos. No emite más mensajes después. */
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.phase = 'disposed';
    this.ready = false;
    this.active = null;
    this.pending = null;
    this._clearInitTimer();

    const rl = this.rl;
    this.rl = null;
    if (rl) {
      try {
        rl.close();
      } catch {
        /* ignorar */
      }
    }

    const child = this.proc;
    this.proc = null; // hace que los handlers de 'exit'/'error' ignoren el cierre
    if (!child) return;

    // Salida ordenada con `quit`; si no termina en 250 ms se fuerza.
    try {
      if (child.stdin && !child.stdin.destroyed && child.stdin.writable) child.stdin.write('quit\n');
      child.stdin?.end?.();
    } catch {
      /* ignorar */
    }
    const force = setTimeout(() => {
      try {
        if (child.exitCode === null && child.signalCode === null) child.kill();
      } catch {
        /* ignorar */
      }
    }, 250);
    if (typeof force.unref === 'function') force.unref();
    child.once('exit', () => clearTimeout(force));
  }

  _clearInitTimer() {
    if (this.initTimer) {
      clearTimeout(this.initTimer);
      this.initTimer = null;
    }
  }

  /** El proceso desapareció o no llegó a arrancar: limpiar estado y avisar. */
  _handleProcessGone(child, message) {
    if (this.proc !== child) return;
    const wasReady = this.ready;
    const restartPending = this.pending; // última petición pendiente (p. ej. tras un stop colgado)
    if (this.active) this._clearSearchTimers(this.active);
    this.proc = null;
    this.ready = false;
    this.phase = 'idle';
    this.applied = null;
    this.active = null;
    this.pending = null;
    this._clearInitTimer();

    const rl = this.rl;
    this.rl = null;
    if (rl) {
      try {
        rl.close();
      } catch {
        /* ignorar */
      }
    }
    try {
      child.stdin?.destroy();
    } catch {
      /* ignorar */
    }
    try {
      child.kill();
    } catch {
      /* ignorar */
    }
    if (this.disposed) return;

    // Añadir la última línea de stderr (si la hay) ayuda a diagnosticar.
    const stderrLine = this.stderrTail.trim().split(/\r?\n/).filter(Boolean).pop();
    const suffix = stderrLine ? ` [${stderrLine.slice(0, 200)}]` : '';
    this._emit({ type: 'error', message: `${message}${suffix}`, fatal: true });

    // Un fallo típico es que Stockfish aborte ante un FEN ilegal (código 1, sin stderr)
    // o que no responda a `stop` (watchdog). Reiniciamos el proceso automáticamente y
    // conservamos la última petición pendiente para reanudarla en cuanto esté listo.
    if (wasReady && this.crashRestarts < AUTO_RESTART_LIMIT) {
      this.crashRestarts += 1;
      this.pending = restartPending;
      setTimeout(() => {
        if (!this.disposed && !this.proc) this.start();
      }, 60);
    }
  }

  /* ------------------------------ mensajes WS ----------------------------- */

  /** Procesa `configure`: ajusta la configuración deseadada y confirma con `ready`. */
  configure(message) {
    if (this.disposed) return;
    const input = message && typeof message === 'object' ? message : {};
    if (toFiniteNumber(input.threads) !== null) {
      this.desired.threads = clampInt(input.threads, LIMITS.threads, this.desired.threads);
    }
    if (toFiniteNumber(input.hashMb) !== null) {
      this.desired.hashMb = clampInt(input.hashMb, LIMITS.hashMb, this.desired.hashMb);
    }
    if (toFiniteNumber(input.multiPv) !== null) {
      this.desired.multiPv = clampInt(input.multiPv, LIMITS.multiPv, this.desired.multiPv);
    }
    // Threads/Hash se aplican ya solo si el motor está libre; con búsqueda activa se difieren
    // hasta el próximo bestmove (antes de la siguiente búsqueda). MultiPV se fija por búsqueda.
    if (this.ready && this.proc && !this.active) this._applyIdleOptions();
    // Si el handshake sigue en curso, el `ready` real (con la config ya aplicada) llegará al terminar.
    if (this.ready) this._emitReady();
  }

  /** Procesa `analyze`: último gana. */
  analyze(message) {
    if (this.disposed) return;
    const input = message && typeof message === 'object' ? message : {};
    const rawFen = typeof input.fen === 'string' ? input.fen : '';
    const fenError = validateFen(rawFen);
    if (fenError) {
      this._emit({ type: 'error', message: `FEN inválido: ${fenError}.` });
      return;
    }

    const multiPv = clampInt(input.multiPv ?? this.desired.multiPv, LIMITS.multiPv, this.desired.multiPv);
    let depth = null; // null/omitido/0 → sin límite (`go infinite`)
    if (input.depth !== undefined && input.depth !== null && input.depth !== '') {
      const d = toFiniteNumber(input.depth);
      if (d !== null && d >= 1) depth = Math.min(LIMITS.depth[1], Math.floor(d));
    }

    let movetimeMs = null; // presupuesto máximo de tiempo (el servidor envía stop al agotarlo)
    if (input.movetimeMs !== undefined && input.movetimeMs !== null && input.movetimeMs !== '') {
      const mt = toFiniteNumber(input.movetimeMs);
      if (mt !== null && mt >= MIN_MOVETIME_MS) {
        movetimeMs = Math.min(MAX_MOVETIME_MS, Math.round(mt));
      }
    }

    // Historial opcional (repeticiones / regla de 50 jugadas). Si no es válido o no
    // coincide con el FEN actual, se ignora sin romper nada y se analiza solo el FEN.
    const history = validateHistoryMoves(input.movesBaseFen, input.moves, rawFen);
    const fenForEngine = rawFen.trim().replace(/\s+/g, ' ');
    const positionCommand = history
      ? `position fen ${history.baseFen} moves ${history.moves.join(' ')}`
      : `position fen ${fenForEngine}`;

    /** @type {SearchRequest} */
    const req = {
      fen: rawFen,
      fenForEngine,
      positionCommand,
      multiPv,
      depth,
      movetimeMs,
    };

    if (!this.proc) {
      // Nunca iniciado o caído: (re)arrancar bajo demanda; al estar listo se lanzará `pending`.
      this.pending = req;
      this.start();
      return;
    }
    if (!this.ready) {
      // Handshake en curso: guardar como pendiente (el último analyze gana).
      this.pending = req;
      return;
    }
    if (this.active) {
      // Búsqueda activa: pedir stop UNA vez, marcar la búsqueda como obsoleta (sus `info` se
      // descartan) y esperar su `bestmove` para lanzar la última petición pendiente.
      this.pending = req;
      this.active.superseded = true;
      if (!this.active.stopSent) {
        this.active.stopSent = true;
        this._write('stop');
      }
      // Si Stockfish no devuelve `bestmove` a tiempo, se reinicia y se reanuda `pending`.
      this._armStopGrace(this.active);
      return;
    }
    this._startSearch(req);
  }

  /** Procesa `stop`: detiene la búsqueda activa y cancela cualquier analyze pendiente. */
  stop() {
    if (this.disposed) return;
    const hadPending = this.pending;
    this.pending = null;

    const active = this.active;
    if (active) {
      active.superseded = true; // no emitir más análisis de esta búsqueda
      active.clientStop = true; // al llegar su bestmove se emite también `stopped`
      if (!active.stopSent) {
        active.stopSent = true;
        this._write('stop');
      }
      this._armStopGrace(active);
      return;
    }
    // Nada en marcha (motor libre o aún arrancando): confirmar de inmediato.
    if (hadPending) this._emit({ type: 'stopped', fen: hadPending.fen });
    else this._emit({ type: 'stopped' });
  }

  /* ------------------------------ UCI interno ----------------------------- */

  _emit(message) {
    if (this.disposed) return;
    this.emit('message', message);
  }

  _emitReady() {
    const engine = {
      name: this.uciName || 'Stockfish',
      threads: this.desired.threads,
      hashMb: this.desired.hashMb,
      multiPv: this.desired.multiPv,
    };
    if (this.uciAuthor) engine.author = this.uciAuthor;
    this._emit({ type: 'ready', engine });
  }

  _write(command) {
    const proc = this.proc;
    if (!proc || !proc.stdin || proc.stdin.destroyed || !proc.stdin.writable) return;
    try {
      proc.stdin.write(`${command}\n`);
    } catch {
      /* el handler de 'exit'/'error' del proceso se encarga del estado */
    }
  }

  _sendOption(name, value) {
    this._write(`setoption name ${name} value ${value}`);
  }

  /** Aplica Threads/Hash pendientes cuando el motor está libre (sin esperar readyok). */
  _applyIdleOptions() {
    if (!this.ready || !this.proc || this.active) return;
    if (!this.applied) this.applied = { ...this.desired };
    if (this.applied.threads !== this.desired.threads) {
      this._sendOption('Threads', this.desired.threads);
      this.applied.threads = this.desired.threads;
    }
    if (this.applied.hashMb !== this.desired.hashMb) {
      this._sendOption('Hash', this.desired.hashMb);
      this.applied.hashMb = this.desired.hashMb;
    }
  }

  /** Opciones a escribir justo antes de `position`/`go` (UCI las procesa en orden). */
  _applyOptionsForSearch(multiPv) {
    if (!this.applied) this.applied = { ...this.desired };
    if (this.applied.threads !== this.desired.threads) {
      this._sendOption('Threads', this.desired.threads);
      this.applied.threads = this.desired.threads;
    }
    if (this.applied.hashMb !== this.desired.hashMb) {
      this._sendOption('Hash', this.desired.hashMb);
      this.applied.hashMb = this.desired.hashMb;
    }
    if (this.applied.multiPv !== multiPv) {
      this._sendOption('MultiPV', multiPv);
      this.applied.multiPv = multiPv;
    }
  }

  /** @param {SearchRequest} req */
  _startSearch(req) {
    if (this.disposed || !this.ready || !this.proc || this.active) return;
    this._applyOptionsForSearch(req.multiPv);
    const active = {
      ...req,
      stopSent: false,
      superseded: false,
      clientStop: false,
      budgetTimer: null,
      graceTimer: null,
    };
    this.active = active;
    this._write(req.positionCommand ?? `position fen ${req.fenForEngine}`);
    this._write(req.depth !== null ? `go depth ${req.depth}` : 'go infinite');

    // Presupuesto de tiempo: al agotarse se pide `stop` y se vigila la respuesta.
    if (req.movetimeMs != null) {
      active.budgetTimer = setTimeout(() => {
        active.budgetTimer = null;
        if (this.active !== active || active.stopSent) return;
        active.stopSent = true;
        active.timeUp = true;
        this._write('stop');
        this._armStopGrace(active);
      }, req.movetimeMs);
    }
  }

  /** Programa el watchdog de parada: si no llega `bestmove`, se reinicia Stockfish. */
  _armStopGrace(active) {
    if (!active || active.graceTimer) return;
    active.graceTimer = setTimeout(() => {
      active.graceTimer = null;
      if (this.active !== active || this.disposed) return;
      if (this.proc) {
        this._handleProcessGone(this.proc, 'Stockfish no respondió a la orden de detención; se reinició el motor.');
      }
    }, STOP_GRACE_MS);
    if (typeof active.graceTimer.unref === 'function') active.graceTimer.unref();
  }

  /** Limpia los temporizadores asociados a una búsqueda. */
  _clearSearchTimers(active) {
    if (!active) return;
    if (active.budgetTimer) {
      clearTimeout(active.budgetTimer);
      active.budgetTimer = null;
    }
    if (active.graceTimer) {
      clearTimeout(active.graceTimer);
      active.graceTimer = null;
    }
  }

  _handleLine(line) {
    if (!line) return;
    switch (this.phase) {
      case 'init-uci':
        if (line.startsWith('id name ')) this.uciName = line.slice(8).trim();
        else if (line.startsWith('id author ')) this.uciAuthor = line.slice(10).trim();
        else if (line === 'uciok') this._onUciOk();
        return;
      case 'init-ready':
        if (line === 'readyok') this._onReadyOk();
        return;
      case 'run':
        if (line.startsWith('info')) this._onInfo(line);
        else if (line.startsWith('bestmove')) this._onBestmove(line);
        return;
      default:
        return;
    }
  }

  _onUciOk() {
    if (this.phase !== 'init-uci' || !this.proc) return;
    this._clearInitTimer();
    // Enviar opciones en orden; el `isready` posterior garantiza que se procesaron.
    this._sendOption('Threads', this.desired.threads);
    this._sendOption('Hash', this.desired.hashMb);
    this._sendOption('MultiPV', this.desired.multiPv);
    // WDL calibrado (victoria/tablas/derrota) para el Remate Verdugo y la UI.
    this._sendOption('UCI_ShowWDL', 'true');
    this.applied = { ...this.desired };
    this.phase = 'init-ready';
    this._write('isready');

    const child = this.proc;
    this.initTimer = setTimeout(() => {
      this.initTimer = null;
      if (this.proc === child && this.phase === 'init-ready') {
        this._handleProcessGone(child, `Stockfish no respondió a "isready" en ${HANDSHAKE_TIMEOUT_MS / 1000} s.`);
      }
    }, HANDSHAKE_TIMEOUT_MS);
  }

  _onReadyOk() {
    if (this.phase !== 'init-ready') return;
    this._clearInitTimer();
    this.ready = true;
    this.phase = 'run';
    this._emitReady();
    if (this.pending) {
      const next = this.pending;
      this.pending = null;
      this._startSearch(next);
    } else {
      // Opciones cambiadas durante el handshake.
      this._applyIdleOptions();
    }
  }

  _onInfo(line) {
    const active = this.active;
    // Sin búsqueda activa o búsqueda ya reemplazada por un analyze más nuevo: nunca emitir.
    if (!active || active.superseded) return;
    const info = parseInfoLine(line);
    if (!info) return;
    const { wdl, ...rest } = info;
    const message = {
      type: 'analysis',
      fen: active.fen,
      depth: rest.depth,
      seldepth: rest.seldepth,
      multipv: rest.multipv,
      score: rest.score,
      nodes: rest.nodes,
      nps: rest.nps,
      timeMs: rest.timeMs,
      pv: rest.pv,
    };
    if (wdl) message.wdl = wdl;
    this._emit(message);
  }

  _onBestmove(line) {
    const active = this.active;
    if (!active) return;
    const match = /^bestmove\s+(\S+)(?:\s+ponder\s+(\S+))?/.exec(line);
    if (!match) return;

    this._clearSearchTimers(active);
    this.active = null; // Stockfish queda libre tras bestmove
    this.crashRestarts = 0; // una búsqueda completada reinicia el contador de recuperación
    const message = { type: 'bestmove', fen: active.fen, bestmove: match[1] };
    if (match[2] && match[2] !== '(none)') message.ponder = match[2];
    this._emit(message);

    if (active.clientStop) this._emit({ type: 'stopped', fen: active.fen });
    if (this.disposed || this.phase !== 'run') return;

    if (this.pending) {
      const next = this.pending;
      this.pending = null;
      this._startSearch(next);
    } else {
      this._applyIdleOptions();
    }
  }
}

export default StockfishEngine;
