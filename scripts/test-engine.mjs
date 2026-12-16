#!/usr/bin/env node
/* scripts/test-engine.mjs — Prueba de integración del servidor de Jaque Local + Stockfish 19.
 *
 * Arranca `server/index.mjs --api-only --no-open` en un puerto poco común, se conecta por
 * WebSocket y verifica: /api/health, /api/info, ready, ping, analyze (multiPv 3, depth 14),
 * ráfaga "último gana" (sin análisis obsoletos), stop, configure en frío y en caliente,
 * FEN inválido, JSON inválido, conexiones WS independientes y rechazo de rutas WS desconocidas.
 *
 * Uso: node scripts/test-engine.mjs   (código de salida 0 si todo pasa; 1 si algo falla)
 */

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import WebSocket from 'ws';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER_ENTRY = path.join(ROOT, 'server', 'index.mjs');

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const E4_E5_FEN = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
const UCI_MOVE_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;
/** Margen para mensajes que ya estaban en vuelo cuando el cliente envió una orden nueva. */
const INFLIGHT_GRACE_MS = 100;
const BASE_PORT = 4310;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/* -------------------------------------------------------------------------- */
/* Utilidades                                                                 */
/* -------------------------------------------------------------------------- */

function check(detail) {
  console.log(`  \u2713 ${detail}`);
}

function validateAnalysis(msg, expectedFen, maxMultiPv) {
  assert.equal(msg.type, 'analysis');
  assert.equal(msg.fen, expectedFen, 'fen de analysis no coincide con la búsqueda');
  assert.ok(Number.isInteger(msg.depth) && msg.depth >= 1, `depth inválido: ${msg.depth}`);
  assert.ok(Number.isInteger(msg.seldepth) && msg.seldepth >= 1, `seldepth inválido: ${msg.seldepth}`);
  assert.ok(Number.isInteger(msg.multipv) && msg.multipv >= 1 && msg.multipv <= maxMultiPv, `multipv inválido: ${msg.multipv}`);
  assert.ok(msg.score && (msg.score.type === 'cp' || msg.score.type === 'mate'), `score.type inválido: ${JSON.stringify(msg.score)}`);
  assert.ok(typeof msg.score.value === 'number' && Number.isFinite(msg.score.value), `score.value inválido: ${msg.score.value}`);
  if (msg.wdl !== undefined) {
    assert.ok(msg.wdl && typeof msg.wdl === 'object', 'wdl inválido');
    for (const key of ['win', 'draw', 'loss']) {
      assert.ok(Number.isInteger(msg.wdl[key]) && msg.wdl[key] >= 0 && msg.wdl[key] <= 1000, `wdl.${key} inválido: ${msg.wdl[key]}`);
    }
    assert.equal(msg.wdl.win + msg.wdl.draw + msg.wdl.loss, 1000, 'wdl debe sumar 1000');
  }
  assert.ok(Number.isFinite(msg.nodes) && msg.nodes >= 0, `nodes inválido: ${msg.nodes}`);
  assert.ok(Number.isFinite(msg.nps) && msg.nps >= 0, `nps inválido: ${msg.nps}`);
  assert.ok(Number.isFinite(msg.timeMs) && msg.timeMs >= 0, `timeMs inválido: ${msg.timeMs}`);
  assert.ok(Array.isArray(msg.pv) && msg.pv.length >= 1, 'pv vacío');
  for (const move of msg.pv) {
    assert.match(move, UCI_MOVE_RE, `movimiento PV no es UCI: "${move}"`);
  }
}

function validateInfoShape(info, expectedHttpPort) {
  assert.ok(info && typeof info === 'object', '/api/info no devolvió un objeto');
  assert.equal(info.app, 'Jaque Local');
  assert.equal(info.version, '2.0.0');
  assert.ok(info.engine && typeof info.engine === 'object', 'engine ausente');
  assert.equal(typeof info.engine.available, 'boolean');
  assert.equal(info.engine.available, true, 'el motor debería estar disponible');
  assert.match(String(info.engine.name), /Stockfish 19/, `nombre de motor inesperado: ${info.engine.name}`);
  if ('path' in info.engine) assert.equal(typeof info.engine.path, 'string');
  assert.ok(info.ports && typeof info.ports === 'object', 'ports ausente');
  assert.equal(info.ports.http, expectedHttpPort);
  assert.equal(info.ports.https, null, 'en --api-only no debe haber puerto HTTPS');
  assert.ok(info.urls && Array.isArray(info.urls.local) && Array.isArray(info.urls.lan), 'urls inválidas');
  assert.ok(info.urls.local.includes(`http://localhost:${expectedHttpPort}`), `urls.local inesperado: ${JSON.stringify(info.urls.local)}`);
  assert.equal(info.urls.lan.length, 0, 'en --api-only no debe haber URLs LAN');
  assert.equal(info.httpsEnabled, false);
  assert.equal(info.apiOnly, true);
}

async function findFreePort(start, attempts = 80) {
  for (let port = start; port < start + attempts; port++) {
    const free = await new Promise((resolve) => {
      const srv = net.createServer();
      srv.once('error', () => resolve(false));
      srv.once('listening', () => srv.close(() => resolve(true)));
      srv.listen(port, '127.0.0.1');
    });
    if (free) return port;
  }
  throw new Error(`No se encontró un puerto libre desde ${start}`);
}

/* -------------------------------------------------------------------------- */
/* Servidor hijo                                                              */
/* -------------------------------------------------------------------------- */

function startServerProcess(port) {
  const child = spawn(
    process.execPath,
    [SERVER_ENTRY, '--api-only', '--no-open', '--port', String(port), '--https-port', String(port + 1)],
    { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true },
  );
  const output = { stdout: '', stderr: '' };
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    output.stdout = (output.stdout + chunk).slice(-8000);
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    output.stderr = (output.stderr + chunk).slice(-8000);
  });
  return { child, output };
}

async function waitForHealth(port, child, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = null;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`El servidor terminó antes de estar listo (código ${child.exitCode}).`);
    }
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`);
      if (res.ok) return { body: await res.json(), headers: res.headers };
      lastError = new Error(`HTTP ${res.status}`);
    } catch (err) {
      lastError = err;
    }
    await sleep(120);
  }
  throw new Error(`El servidor no respondió en ${timeoutMs} ms: ${lastError?.message || 'sin respuesta'}`);
}

async function stopServer(child) {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  if (process.platform === 'win32') {
    // /T mata también a los hijos (Stockfish) por si quedara alguno; /F fuerza la terminación.
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    await Promise.race([exited, sleep(3000)]);
    return;
  }
  try {
    child.kill('SIGTERM');
  } catch {
    /* ya salió */
  }
  const result = await Promise.race([exited.then(() => 'exited'), sleep(3000).then(() => 'timeout')]);
  if (result === 'timeout') {
    try {
      child.kill('SIGKILL');
    } catch {
      /* ignorar */
    }
    await Promise.race([exited, sleep(1500)]);
  }
}

/* -------------------------------------------------------------------------- */
/* Cliente WebSocket de prueba                                                */
/* -------------------------------------------------------------------------- */

class EngineClient {
  constructor(ws) {
    this.ws = ws;
    this.log = [];
    this.waiters = new Set();
    ws.on('message', (data) => {
      let msg;
      const text = data.toString('utf8');
      try {
        msg = JSON.parse(text);
      } catch {
        msg = { type: '__invalid__', raw: text };
      }
      this.log.push({ index: this.log.length, msg, at: Date.now() });
      for (const waiter of [...this.waiters]) waiter();
    });
    ws.on('close', () => {
      for (const waiter of [...this.waiters]) waiter();
    });
    ws.on('error', () => {});
  }

  static connect(url, timeoutMs = 10_000) {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const timer = setTimeout(() => {
        try {
          ws.terminate();
        } catch {
          /* ignorar */
        }
        reject(new Error(`Timeout conectando a ${url}`));
      }, timeoutMs);
      ws.once('open', () => {
        clearTimeout(timer);
        resolve(new EngineClient(ws));
      });
      ws.once('error', (err) => {
        clearTimeout(timer);
        reject(new Error(`Error de conexión WS a ${url}: ${err.message}`));
      });
    });
  }

  get closed() {
    return this.ws.readyState === WebSocket.CLOSED || this.ws.readyState === WebSocket.CLOSING;
  }

  mark() {
    return this.log.length;
  }

  send(obj) {
    this.ws.send(JSON.stringify(obj));
  }

  sendRaw(text) {
    this.ws.send(text);
  }

  /** Espera el primer mensaje (a partir de `since`) que cumpla `predicate`. */
  waitFor(predicate, { timeoutMs = 15_000, since = 0, label = 'mensaje' } = {}) {
    return new Promise((resolve, reject) => {
      const checkNow = () => {
        for (let i = since; i < this.log.length; i++) {
          const record = this.log[i];
          if (predicate(record.msg, record)) {
            cleanup();
            resolve(record);
            return true;
          }
        }
        if (this.closed) {
          cleanup();
          reject(new Error(`WS cerrado mientras se esperaba ${label}`));
          return true;
        }
        return false;
      };
      const cleanup = () => {
        clearTimeout(timer);
        this.waiters.delete(checkNow);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`Timeout esperando ${label} (${timeoutMs} ms)`));
      }, timeoutMs);
      this.waiters.add(checkNow);
      checkNow();
    });
  }

  messagesSince(since, predicate = () => true) {
    return this.log.slice(since).filter((record) => predicate(record.msg));
  }

  close() {
    return new Promise((resolve) => {
      if (this.ws.readyState === WebSocket.CLOSED) {
        resolve();
        return;
      }
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      this.ws.once('close', finish);
      try {
        this.ws.close();
      } catch {
        finish();
      }
      setTimeout(finish, 1500);
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Prueba principal                                                           */
/* -------------------------------------------------------------------------- */

async function run() {
  const startedAt = Date.now();
  const httpPort = await findFreePort(BASE_PORT);
  console.log(`Puerto de prueba: ${httpPort} (--api-only --no-open)`);
  const { child, output } = startServerProcess(httpPort);
  let client = null;
  let client2 = null;

  try {
    /* 1. /api/health ------------------------------------------------------ */
    console.log('\n[1] /api/health');
    const health = await waitForHealth(httpPort, child);
    assert.deepEqual(health.body, { ok: true, engineAvailable: true });
    assert.match(health.headers.get('cache-control') || '', /no-store/);
    check('respuesta { ok: true, engineAvailable: true } sin caché');

    /* 2. /api/info y 404 JSON --------------------------------------------- */
    console.log('\n[2] /api/info y API desconocida');
    const infoRes = await fetch(`http://127.0.0.1:${httpPort}/api/info`);
    assert.equal(infoRes.status, 200);
    assert.match(infoRes.headers.get('content-type') || '', /application\/json/);
    assert.match(infoRes.headers.get('cache-control') || '', /no-store/);
    const info = await infoRes.json();
    validateInfoShape(info, httpPort);
    check(`forma correcta — motor "${info.engine.name}", http=${info.ports.http}, https=${info.ports.https}, apiOnly=${info.apiOnly}`);

    const notFoundRes = await fetch(`http://127.0.0.1:${httpPort}/api/no-existe`);
    assert.equal(notFoundRes.status, 404);
    assert.match(notFoundRes.headers.get('content-type') || '', /application\/json/);
    assert.match(notFoundRes.headers.get('cache-control') || '', /no-store/);
    const notFoundBody = await notFoundRes.json();
    assert.ok(notFoundBody && typeof notFoundBody === 'object' && 'error' in notFoundBody);
    check('GET /api/no-existe → 404 JSON sin caché');

    const rootRes = await fetch(`http://127.0.0.1:${httpPort}/`);
    assert.equal(rootRes.status, 404, 'en --api-only no se sirven estáticos');
    check('GET / en --api-only → 404 (sin estáticos)');

    /* 3. Conexión WS, ready, ping, JSON inválido --------------------------- */
    console.log('\n[3] WebSocket /ws/engine: ready, ping, JSON inválido');
    client = await EngineClient.connect(`ws://127.0.0.1:${httpPort}/ws/engine`);
    let mark = client.mark();
    const ready = await client.waitFor((m) => m.type === 'ready', { since: mark, timeoutMs: 15_000, label: 'ready' });
    assert.match(String(ready.msg.engine?.name), /Stockfish 19/, `motor inesperado: ${ready.msg.engine?.name}`);
    assert.equal(typeof ready.msg.engine.author, 'string');
    assert.ok(ready.msg.engine.author.length > 0);
    assert.ok(Number.isInteger(ready.msg.engine.threads) && ready.msg.engine.threads >= 1);
    assert.ok(Number.isInteger(ready.msg.engine.hashMb) && ready.msg.engine.hashMb >= 1);
    assert.ok(Number.isInteger(ready.msg.engine.multiPv) && ready.msg.engine.multiPv >= 1);
    check(`ready → ${ready.msg.engine.name} (threads=${ready.msg.engine.threads}, hashMb=${ready.msg.engine.hashMb}, multiPv=${ready.msg.engine.multiPv}, author="${ready.msg.engine.author}")`);

    mark = client.mark();
    client.send({ type: 'ping' });
    await client.waitFor((m) => m.type === 'pong', { since: mark, timeoutMs: 5000, label: 'pong' });
    check('ping → pong');

    mark = client.mark();
    client.sendRaw('{esto no es json');
    const badJson = await client.waitFor((m) => m.type === 'error', { since: mark, timeoutMs: 5000, label: 'error por JSON inválido' });
    assert.equal(typeof badJson.msg.message, 'string');
    assert.ok(!badJson.msg.fatal, 'el error por JSON inválido no debe ser fatal');
    check(`JSON inválido → error no fatal ("${badJson.msg.message}")`);

    /* 4. analyze inicial: multiPv 3, depth 14 ------------------------------ */
    console.log('\n[4] analyze inicial (multiPv 3, depth 14)');
    mark = client.mark();
    client.send({ type: 'analyze', fen: START_FEN, multiPv: 3, depth: 14 });
    const firstBest = await client.waitFor((m) => m.type === 'bestmove' && m.fen === START_FEN, {
      since: mark,
      timeoutMs: 30_000,
      label: 'bestmove inicial',
    });
    const firstWindow = client.messagesSince(mark, (m) => m.type === 'analysis' || m.type === 'bestmove');
    for (const { msg } of firstWindow) {
      if (msg.fen !== START_FEN) assert.fail(`mensaje con FEN ajeno durante el análisis inicial: ${msg.fen}`);
    }
    const firstAnalyses = firstWindow.filter((r) => r.msg.type === 'analysis');
    assert.ok(firstAnalyses.length >= 1, 'se esperaba al menos un mensaje analysis');
    for (const { msg } of firstAnalyses) validateAnalysis(msg, START_FEN, 3);
    const firstMultipv = new Set(firstAnalyses.map((r) => r.msg.multipv));
    assert.ok(firstMultipv.has(1), 'debe incluir multipv 1');
    assert.ok([...firstMultipv].every((n) => n >= 1 && n <= 3));
    const firstDepths = firstAnalyses.map((r) => r.msg.depth);
    assert.equal(Math.max(...firstDepths), 14, `profundidad máxima esperada 14, obtenida ${Math.max(...firstDepths)}`);
    const wdlInfos = firstAnalyses.filter((r) => r.msg.wdl !== undefined);
    assert.ok(wdlInfos.length >= 1, 'se esperaba WDL de Stockfish (UCI_ShowWDL) en el análisis');
    assert.equal(firstBest.msg.fen, START_FEN);
    assert.match(firstBest.msg.bestmove, UCI_MOVE_RE, `bestmove no UCI: ${firstBest.msg.bestmove}`);
    if (firstBest.msg.ponder !== undefined) assert.match(firstBest.msg.ponder, UCI_MOVE_RE);
    check(`${firstAnalyses.length} análisis (multipv ${[...firstMultipv].sort().join(',')}, profundidad máx. ${Math.max(...firstDepths)}), bestmove ${firstBest.msg.bestmove}${firstBest.msg.ponder ? ` ponder ${firstBest.msg.ponder}` : ''}`);

    /* 5. Ráfaga "último gana" ---------------------------------------------- */
    console.log('\n[5] ráfaga de dos analyze (último gana, sin análisis obsoletos)');
    const burstMark = client.mark();
    client.send({ type: 'analyze', fen: START_FEN, multiPv: 2 }); // go infinite
    const oldSearch = await client.waitFor((m) => m.type === 'analysis' && m.fen === START_FEN, {
      since: burstMark,
      timeoutMs: 10_000,
      label: 'análisis de la búsqueda antigua',
    });
    validateAnalysis(oldSearch.msg, START_FEN, 2);
    await sleep(30);

    const newSentAt = Date.now();
    const newMark = client.mark();
    client.send({ type: 'analyze', fen: E4_E5_FEN, multiPv: 2, depth: 12 });
    const finalBest = await client.waitFor((m) => m.type === 'bestmove' && m.fen === E4_E5_FEN, {
      since: newMark,
      timeoutMs: 30_000,
      label: 'bestmove del FEN nuevo',
    });
    await sleep(300); // margen para detectar mensajes obsoletos tardíos

    const burstRecords = client.messagesSince(newMark);
    const newSearch = burstRecords.filter(
      (r) => r.msg.fen === E4_E5_FEN && (r.msg.type === 'analysis' || r.msg.type === 'bestmove'),
    );
    const newAnalyses = newSearch.filter((r) => r.msg.type === 'analysis');
    const newBestmoves = newSearch.filter((r) => r.msg.type === 'bestmove');
    assert.ok(newAnalyses.length >= 1, 'faltan análisis del FEN nuevo');
    assert.equal(newBestmoves.length, 1, 'debe haber exactamente un bestmove del FEN nuevo');
    assert.equal(newBestmoves[0].index, finalBest.index);
    assert.equal(newSearch[newSearch.length - 1].msg.type, 'bestmove', 'el bestmove del FEN nuevo debe cerrar la búsqueda');
    for (const { msg } of newAnalyses) validateAnalysis(msg, E4_E5_FEN, 2);
    const newDepths = newAnalyses.map((r) => r.msg.depth);
    assert.equal(Math.max(...newDepths), 12, `profundidad máxima esperada 12, obtenida ${Math.max(...newDepths)}`);
    assert.match(finalBest.msg.bestmove, UCI_MOVE_RE);
    const firstNewIndex = newSearch[0].index;

    // La búsqueda antigua debe haberse detenido (stop + bestmove) antes de empezar la nueva.
    const oldBest = burstRecords.filter((r) => r.msg.type === 'bestmove' && r.msg.fen === START_FEN);
    assert.equal(oldBest.length, 1, 'se esperaba el bestmove de la búsqueda antigua detenida');
    assert.ok(oldBest[0].index < firstNewIndex, 'el bestmove antiguo debe llegar antes de los resultados del FEN nuevo');
    assert.match(oldBest[0].msg.bestmove, UCI_MOVE_RE);

    // Análisis obsoletos: solo se toleran los que ya estaban en vuelo al enviar el analyze nuevo.
    const staleAnalyses = burstRecords.filter((r) => r.msg.type === 'analysis' && r.msg.fen === START_FEN);
    for (const record of staleAnalyses) {
      const delta = record.at - newSentAt;
      assert.ok(delta <= INFLIGHT_GRACE_MS, `análisis obsoleto del FEN antiguo recibido ${delta} ms después de enviar el analyze nuevo`);
      assert.ok(record.index < oldBest[0].index, 'un análisis antiguo llegó después del bestmove de su propia búsqueda');
      assert.ok(record.index < firstNewIndex, 'un análisis antiguo llegó después de empezar la búsqueda nueva');
    }
    for (const record of burstRecords) {
      if (record.msg.type === 'analysis' || record.msg.type === 'bestmove') {
        assert.ok(
          record.msg.fen === START_FEN || record.msg.fen === E4_E5_FEN,
          `mensaje con FEN inesperado: ${record.msg.fen}`,
        );
      }
    }
    check(`búsqueda antigua detenida (bestmove ${oldBest[0].msg.bestmove}); nueva: ${newAnalyses.length} análisis hasta depth ${Math.max(...newDepths)}, bestmove ${finalBest.msg.bestmove}`);
    check(`0 análisis obsoletos tras el margen de ${INFLIGHT_GRACE_MS} ms (en vuelo antes del analyze nuevo: ${staleAnalyses.length})`);

    /* 6. stop --------------------------------------------------------------- */
    console.log('\n[6] stop de una búsqueda infinita');
    mark = client.mark();
    client.send({ type: 'analyze', fen: E4_E5_FEN, multiPv: 1 });
    await client.waitFor((m) => m.type === 'analysis' && m.fen === E4_E5_FEN, { since: mark, timeoutMs: 10_000, label: 'análisis antes de stop' });
    await sleep(20);
    const stopSentAt = Date.now();
    mark = client.mark();
    client.send({ type: 'stop' });
    const stopBest = await client.waitFor((m) => m.type === 'bestmove' && m.fen === E4_E5_FEN, { since: mark, timeoutMs: 10_000, label: 'bestmove tras stop' });
    const stopMsg = await client.waitFor((m) => m.type === 'stopped', { since: mark, timeoutMs: 5000, label: 'stopped' });
    await sleep(250);
    const stopRecords = client.messagesSince(mark);
    const stoppedRecord = stopRecords.find((r) => r.msg.type === 'stopped');
    assert.equal(stoppedRecord.msg.fen, E4_E5_FEN);
    assert.ok(stopBest.index < stoppedRecord.index, 'bestmove debe llegar antes que stopped');
    assert.match(stopBest.msg.bestmove, UCI_MOVE_RE);
    for (const record of stopRecords.filter((r) => r.msg.type === 'analysis')) {
      const delta = record.at - stopSentAt;
      assert.ok(delta <= INFLIGHT_GRACE_MS, `análisis recibido ${delta} ms después de pedir stop`);
    }
    assert.ok(stopMsg.msg.type === 'stopped');
    check(`bestmove ${stopBest.msg.bestmove} + stopped {fen} y ningún análisis después de stop`);

    /* 7. configure en frío + analyze ---------------------------------------- */
    console.log('\n[7] configure en frío (threads 2, hashMb 64, multiPv 2) + analyze');
    mark = client.mark();
    client.send({ type: 'configure', threads: 2, hashMb: 64, multiPv: 2 });
    const readyCold = await client.waitFor((m) => m.type === 'ready', { since: mark, timeoutMs: 5000, label: 'ready tras configure' });
    assert.equal(readyCold.msg.engine.threads, 2);
    assert.equal(readyCold.msg.engine.hashMb, 64);
    assert.equal(readyCold.msg.engine.multiPv, 2);
    assert.match(String(readyCold.msg.engine.name), /Stockfish 19/);

    mark = client.mark();
    client.send({ type: 'analyze', fen: E4_E5_FEN, multiPv: 2, depth: 10 });
    const coldBest = await client.waitFor((m) => m.type === 'bestmove' && m.fen === E4_E5_FEN, {
      since: mark,
      timeoutMs: 20_000,
      label: 'bestmove tras configure en frío',
    });
    const coldAnalyses = client.messagesSince(mark, (m) => m.type === 'analysis');
    assert.ok(coldAnalyses.length >= 1);
    for (const { msg } of coldAnalyses) validateAnalysis(msg, E4_E5_FEN, 2);
    assert.equal(Math.max(...coldAnalyses.map((r) => r.msg.depth)), 10);
    assert.match(coldBest.msg.bestmove, UCI_MOVE_RE);
    check(`ready con threads=2, hashMb=64, multiPv=2; analyze posterior → ${coldAnalyses.length} análisis (depth 10), bestmove ${coldBest.msg.bestmove}`);

    /* 8. configure en caliente + analyze que reemplaza ----------------------- */
    console.log('\n[8] configure durante búsqueda activa + analyze que reemplaza');
    mark = client.mark();
    client.send({ type: 'analyze', fen: START_FEN, multiPv: 3 }); // go infinite
    await client.waitFor((m) => m.type === 'analysis' && m.fen === START_FEN, { since: mark, timeoutMs: 10_000, label: 'análisis antes de configure en caliente' });
    const hotMark = client.mark();
    const hotSentAt = Date.now();
    client.send({ type: 'configure', threads: 3, hashMb: 96, multiPv: 3 });
    const readyHot = await client.waitFor(
      (m) => m.type === 'ready' && m.engine?.threads === 3 && m.engine?.hashMb === 96 && m.engine?.multiPv === 3,
      { since: hotMark, timeoutMs: 5000, label: 'ready de configure en caliente' },
    );
    assert.ok(readyHot.at - hotSentAt < 1500, 'configure en caliente debe responder con prontitud');
    // Un analyze nuevo reemplaza la búsqueda infinita y debe usar la configuración nueva.
    client.send({ type: 'analyze', fen: E4_E5_FEN, multiPv: 2, depth: 10 });
    const hotBest = await client.waitFor((m) => m.type === 'bestmove' && m.fen === E4_E5_FEN, {
      since: hotMark,
      timeoutMs: 25_000,
      label: 'bestmove tras configure en caliente',
    });
    const hotAnalyses = client.messagesSince(hotMark, (m) => m.type === 'analysis' && m.fen === E4_E5_FEN);
    assert.ok(hotAnalyses.length >= 1, 'faltan análisis del FEN nuevo tras configure en caliente');
    for (const { msg } of hotAnalyses) validateAnalysis(msg, E4_E5_FEN, 2);
    assert.equal(Math.max(...hotAnalyses.map((r) => r.msg.depth)), 10);
    assert.match(hotBest.msg.bestmove, UCI_MOVE_RE);
    await sleep(150);
    // Un segundo analyze sin configure debe seguir funcionando con la configuración aplicada.
    const afterHotMark = client.mark();
    client.send({ type: 'analyze', fen: START_FEN, multiPv: 1, depth: 8 });
    const afterHotBest = await client.waitFor((m) => m.type === 'bestmove' && m.fen === START_FEN, {
      since: afterHotMark,
      timeoutMs: 20_000,
      label: 'bestmove posterior al configure en caliente',
    });
    assert.match(afterHotBest.msg.bestmove, UCI_MOVE_RE);
    check(`ready en caliente en ${readyHot.at - hotSentAt} ms; analyze nuevo → ${hotAnalyses.length} análisis (depth 10), bestmove ${hotBest.msg.bestmove}; analyze posterior OK (${afterHotBest.msg.bestmove})`);

    /* 9. FEN inválido → error no fatal y recuperación ----------------------- */
    console.log('\n[9] FEN inválido y recuperación');
    mark = client.mark();
    client.send({ type: 'analyze', fen: 'esto no es un fen', multiPv: 1, depth: 5 });
    const fenError = await client.waitFor((m) => m.type === 'error', { since: mark, timeoutMs: 5000, label: 'error por FEN inválido' });
    assert.equal(typeof fenError.msg.message, 'string');
    assert.match(fenError.msg.message, /FEN/i);
    assert.ok(!fenError.msg.fatal, 'un FEN inválido no debe ser un error fatal');
    mark = client.mark();
    client.send({ type: 'ping' });
    await client.waitFor((m) => m.type === 'pong', { since: mark, timeoutMs: 5000, label: 'pong tras FEN inválido' });
    client.send({ type: 'analyze', fen: E4_E5_FEN, multiPv: 1, depth: 6 });
    const recoverBest = await client.waitFor((m) => m.type === 'bestmove' && m.fen === E4_E5_FEN, {
      since: mark,
      timeoutMs: 15_000,
      label: 'bestmove tras FEN inválido',
    });
    assert.match(recoverBest.msg.bestmove, UCI_MOVE_RE);
    check(`error no fatal ("${fenError.msg.message}"); el motor sigue respondiendo (bestmove ${recoverBest.msg.bestmove})`);

    /* 10. Segunda conexión WS independiente + ruta WS desconocida ----------- */
    console.log('\n[10] conexiones WS independientes y ruta WS desconocida');
    const badPathResult = await new Promise((resolve) => {
      const ws = new WebSocket(`ws://127.0.0.1:${httpPort}/ws/otra-ruta`);
      let done = false;
      const finish = (value) => {
        if (done) return;
        done = true;
        resolve(value);
      };
      ws.once('open', () => {
        try {
          ws.terminate();
        } catch {
          /* ignorar */
        }
        finish('open');
      });
      ws.once('error', () => finish('rejected'));
      ws.once('close', () => finish('rejected'));
      setTimeout(() => finish('timeout'), 2500);
    });
    assert.equal(badPathResult, 'rejected', 'una ruta WS desconocida debe ser rechazada');
    check('WS a /ws/otra-ruta → socket destruido');

    client2 = await EngineClient.connect(`ws://127.0.0.1:${httpPort}/ws/engine`);
    let mark2 = client2.mark();
    const ready2 = await client2.waitFor((m) => m.type === 'ready', { since: mark2, timeoutMs: 15_000, label: 'ready de la segunda conexión' });
    assert.match(String(ready2.msg.engine?.name), /Stockfish 19/);
    mark2 = client2.mark();
    client2.send({ type: 'analyze', fen: START_FEN, multiPv: 1, depth: 6 });
    const best2 = await client2.waitFor((m) => m.type === 'bestmove' && m.fen === START_FEN, { since: mark2, timeoutMs: 15_000, label: 'bestmove de la segunda conexión' });
    assert.match(best2.msg.bestmove, UCI_MOVE_RE);
    await client2.close();
    client2 = null;
    // La primera conexión sigue viva y con su propio motor.
    mark = client.mark();
    client.send({ type: 'ping' });
    await client.waitFor((m) => m.type === 'pong', { since: mark, timeoutMs: 5000, label: 'pong en la primera conexión' });
    check(`segunda conexión con motor propio (bestmove ${best2.msg.bestmove}); la primera sigue respondiendo`);

    /* 11. Presupuesto de tiempo y cancelación rápida -------------------------- */
    console.log('\n[11] presupuesto de tiempo (movetimeMs) y cancelación rápida');
    mark = client.mark();
    const budgetFen = 'r1bq1rk1/2p1bppp/p1np1n2/1p2p3/4P3/1BP2N2/PP1P1PPP/RNBQR1K1 w - - 1 9';
    const budgetStart = Date.now();
    client.send({ type: 'analyze', fen: budgetFen, multiPv: 2, depth: 36, movetimeMs: 450 });
    const budgetBest = await client.waitFor((m) => m.type === 'bestmove' && m.fen === budgetFen, {
      since: mark,
      timeoutMs: 8000,
      label: 'bestmove con presupuesto de 450 ms',
    });
    const budgetElapsed = Date.now() - budgetStart;
    assert.match(budgetBest.msg.bestmove, UCI_MOVE_RE);
    assert.ok(budgetElapsed >= 350, `el presupuesto debe respetarse (fue ${budgetElapsed} ms)`);
    assert.ok(budgetElapsed <= 3500, `el presupuesto debe cerrar la búsqueda a tiempo (fue ${budgetElapsed} ms)`);
    const budgetInfos = client.messagesSince(mark, (msg) => msg.type === 'analysis' && msg.fen === budgetFen);
    assert.ok(budgetInfos.length >= 1, 'debe emitir líneas antes del bestmove');
    check(`movetimeMs=450 → bestmove ${budgetBest.msg.bestmove} en ${budgetElapsed} ms con ${budgetInfos.length} líneas`);

    // Una búsqueda larga reemplazada por otra corta debe cancelarse casi al instante.
    mark = client.mark();
    client.send({ type: 'analyze', fen: START_FEN, multiPv: 2, depth: 36, movetimeMs: 4200 });
    await new Promise((r) => setTimeout(r, 140));
    const cancelFen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const cancelStart = Date.now();
    client.send({ type: 'analyze', fen: cancelFen, multiPv: 2, depth: 20, movetimeMs: 220 });
    const cancelBest = await client.waitFor((m) => m.type === 'bestmove' && m.fen === cancelFen, {
      since: mark,
      timeoutMs: 5000,
      label: 'bestmove de la búsqueda final tras cancelar una larga',
    });
    const cancelElapsed = Date.now() - cancelStart;
    assert.match(cancelBest.msg.bestmove, UCI_MOVE_RE);
    assert.ok(cancelElapsed <= 2200, `la cancelación debe ser rápida (fue ${cancelElapsed} ms)`);
    check(`búsqueda de 4,2 s reemplazada por otra de 0,22 s → bestmove ${cancelBest.msg.bestmove} en ${cancelElapsed} ms`);

    /* 12. Historial de jugadas (repeticiones / 50 jugadas) ---------------- */
    console.log('\n[12] historial baseFen + moves (y historial incoherente ignorado)');
    mark = client.mark();
    client.send({
      type: 'analyze',
      fen: E4_E5_FEN,
      multiPv: 2,
      depth: 10,
      movesBaseFen: START_FEN,
      moves: ['e2e4', 'e7e5'],
    });
    const histBest = await client.waitFor((m) => m.type === 'bestmove' && m.fen === E4_E5_FEN, {
      since: mark,
      timeoutMs: 20_000,
      label: 'bestmove con historial válido',
    });
    const histInfos = client.messagesSince(mark, (m) => m.type === 'analysis' && m.fen === E4_E5_FEN);
    assert.ok(histInfos.length >= 1, 'faltan análisis con historial');
    for (const { msg } of histInfos) validateAnalysis(msg, E4_E5_FEN, 2);
    assert.match(histBest.msg.bestmove, UCI_MOVE_RE);
    check(`historial válido (1.e4 e5) → ${histInfos.length} análisis (d${Math.max(...histInfos.map((r) => r.msg.depth))}), bestmove ${histBest.msg.bestmove}`);

    // Historial que no llega a la posición actual: se ignora y se analiza el FEN.
    mark = client.mark();
    client.send({
      type: 'analyze',
      fen: E4_E5_FEN,
      multiPv: 1,
      depth: 8,
      movesBaseFen: START_FEN,
      moves: ['e2e4'],
    });
    const fallbackBest = await client.waitFor((m) => m.type === 'bestmove' && m.fen === E4_E5_FEN, {
      since: mark,
      timeoutMs: 20_000,
      label: 'bestmove con historial incoherente',
    });
    assert.match(fallbackBest.msg.bestmove, UCI_MOVE_RE);
    const fallbackErrors = client.messagesSince(mark, (m) => m.type === 'error');
    assert.equal(fallbackErrors.length, 0, 'un historial incoherente no debe emitir error');
    check(`historial incoherente ignorado sin error → bestmove ${fallbackBest.msg.bestmove}`);

    /* Resumen ---------------------------------------------------------------- */
    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
    console.log(`\n${'='.repeat(64)}\n  TODO OK - 12 bloques de pruebas superados en ${elapsed} s\n${'='.repeat(64)}\n`);
  } catch (err) {
    console.error('\nFALLÓ LA PRUEBA:');
    console.error(err?.stack || err);
    if (output.stdout.trim() || output.stderr.trim()) {
      console.error('\n--- salida del servidor (últimas líneas) ---');
      if (output.stdout.trim()) console.error(`[stdout]\n${output.stdout.trim()}`);
      if (output.stderr.trim()) console.error(`[stderr]\n${output.stderr.trim()}`);
    }
    process.exitCode = 1;
  } finally {
    try {
      if (client) await client.close();
      if (client2) await client2.close();
    } catch {
      /* ignorar */
    }
    await sleep(200); // dar tiempo a que el servidor libere sus Stockfish al cerrar los WS
    await stopServer(child);
  }
}

run().catch((err) => {
  console.error('Error inesperado en la prueba:', err);
  process.exitCode = 1;
});
