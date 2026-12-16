#!/usr/bin/env node
/* server/index.mjs — Servidor local de Jaque Local.
 *
 *  - Express 5: estáticos de dist/ (con fallback SPA), /api/info, /api/health.
 *  - HTTP en 0.0.0.0:PORT y HTTPS opcional en 0.0.0.0:HTTPS_PORT con certificado
 *    autofirmado (selfsigned) cacheado en .certs/ y regenerado si cambian las IPs LAN.
 *  - WebSocket en /ws/engine (ws y wss): un StockfishEngine por conexión.
 *  - Modo --api-only para desarrollo: solo 127.0.0.1, sin estáticos, sin HTTPS, sin abrir navegador.
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { StockfishEngine, resolveEnginePath, probeEngine } from './engine.mjs';
import { createOverlayController } from './overlay.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const APP_NAME = 'Jaque Local';
export const APP_VERSION = '2.0.0';
export const WS_PATH = '/ws/engine';

const PROJECT_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(PROJECT_ROOT, 'dist');
const INDEX_HTML = path.join(DIST_DIR, 'index.html');
const CERT_DIR = path.join(PROJECT_ROOT, '.certs');
const CERT_FILE = path.join(CERT_DIR, 'cert.pem');
const KEY_FILE = path.join(CERT_DIR, 'key.pem');
const META_FILE = path.join(CERT_DIR, 'meta.json');

const CERT_VALID_DAYS = 825;
const CERT_RENEW_BEFORE_MS = 7 * 24 * 60 * 60 * 1000;
const PORT_SCAN_TRIES = 10;
const MAX_WS_BUFFER_BYTES = 4 * 1024 * 1024;
const HEARTBEAT_MS = 30_000;

/* -------------------------------------------------------------------------- */
/* Argumentos                                                                 */
/* -------------------------------------------------------------------------- */

function parsePort(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0 || n > 65535) return fallback;
  return n;
}

/**
 * Parsea los flags de línea de comandos.
 * @param {string[]} [argv]
 * @param {NodeJS.ProcessEnv} [env]
 */
export function parseArgs(argv = process.argv.slice(2), env = process.env) {
  const options = {
    apiOnly: false,
    noOpen: false,
    noHttps: false,
    port: parsePort(env.PORT, 3000),
    httpsPort: parsePort(env.HTTPS_PORT, 3443),
  };
  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let inline = null;
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=');
      if (eq !== -1) {
        inline = arg.slice(eq + 1);
        arg = arg.slice(0, eq);
      }
    }
    switch (arg) {
      case '--api-only':
        options.apiOnly = true;
        break;
      case '--no-open':
        options.noOpen = true;
        break;
      case '--no-https':
        options.noHttps = true;
        break;
      case '--port':
        options.port = parsePort(inline ?? argv[++i], options.port);
        break;
      case '--https-port':
        options.httpsPort = parsePort(inline ?? argv[++i], options.httpsPort);
        break;
      default:
        // Flags desconocidos se ignoran para no romper el arranque.
        break;
    }
  }
  return options;
}

/* -------------------------------------------------------------------------- */
/* Utilidades de red                                                          */
/* -------------------------------------------------------------------------- */

/** IPv4 no internas (LAN) actuales, sin duplicados y sin link-local 169.254.x.x. */
export function getLanIPv4() {
  const result = [];
  let ifaces = {};
  try {
    ifaces = os.networkInterfaces();
  } catch {
    return result;
  }
  for (const entries of Object.values(ifaces)) {
    for (const entry of entries ?? []) {
      const isV4 = entry.family === 'IPv4' || entry.family === 4;
      if (!isV4 || entry.internal) continue;
      if (typeof entry.address !== 'string' || entry.address.startsWith('169.254.')) continue;
      if (!result.includes(entry.address)) result.push(entry.address);
    }
  }
  return result;
}

/**
 * Intenta escuchar en `desiredPort` y, si está ocupado, prueba +1..+10.
 * @param {() => import('node:http').Server} createServer
 * @param {number} desiredPort
 * @param {string} host
 * @returns {Promise<{ server: import('node:http').Server, port: number }>}
 */
export function listenWithFallback(createServer, desiredPort, host) {
  return new Promise((resolve, reject) => {
    const candidates = desiredPort === 0 ? [0] : [];
    if (desiredPort !== 0) {
      for (let i = 0; i <= PORT_SCAN_TRIES; i++) {
        const p = desiredPort + i;
        if (p <= 65535) candidates.push(p);
      }
    }

    let index = 0;
    const tryNext = (lastError) => {
      if (index >= candidates.length) {
        reject(lastError || new Error('No hay puertos disponibles.'));
        return;
      }
      const port = candidates[index++];
      let server;
      try {
        server = createServer();
      } catch (err) {
        reject(err);
        return;
      }
      server.once('error', (err) => {
        try {
          server.close();
        } catch {
          /* ignorar */
        }
        if (err && (err.code === 'EADDRINUSE' || err.code === 'EACCES')) {
          tryNext(err);
        } else {
          reject(err);
        }
      });
      server.listen(port, host, () => {
        const address = server.address();
        const actual = address && typeof address === 'object' ? address.port : port;
        resolve({ server, port: actual });
      });
    };
    tryNext(null);
  });
}

function closeServer(server) {
  return new Promise((resolve) => {
    if (!server || !server.listening) {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    try {
      server.close(finish);
    } catch {
      finish();
      return;
    }
    // No esperar indefinidamente a conexiones keep-alive abiertas.
    if (typeof server.closeAllConnections === 'function') {
      try {
        server.closeAllConnections();
      } catch {
        /* ignorar */
      }
    }
    const timer = setTimeout(finish, 1500);
    if (typeof timer.unref === 'function') timer.unref();
  });
}

/* -------------------------------------------------------------------------- */
/* Certificado autofirmado (selfsigned v5, API async)                         */
/* -------------------------------------------------------------------------- */

function normalizeIpList(ips) {
  return [...new Set(ips.map((ip) => String(ip).trim()).filter(Boolean))].sort();
}

function certIsUsable(certPem) {
  try {
    const x509 = new crypto.X509Certificate(certPem);
    const now = Date.now();
    const validFrom = new Date(x509.validFrom).getTime();
    const validTo = new Date(x509.validTo).getTime();
    return Number.isFinite(validTo) && Number.isFinite(validFrom) && now >= validFrom - 60_000 && validTo - now > CERT_RENEW_BEFORE_MS;
  } catch {
    return false;
  }
}

function credentialsMatch(keyPem, certPem) {
  try {
    const x509 = new crypto.X509Certificate(certPem);
    const fromCert = x509.publicKey.export({ type: 'spki', format: 'der' });
    const fromKey = crypto.createPublicKey(crypto.createPrivateKey(keyPem)).export({ type: 'spki', format: 'der' });
    return Buffer.compare(fromCert, fromKey) === 0;
  } catch {
    return false;
  }
}

async function generateCertificate(lanIps) {
  const { default: selfsigned } = await import('selfsigned');
  const altNames = [
    { type: 2, value: 'localhost' },
    { type: 7, ip: '127.0.0.1' },
    { type: 7, ip: '::1' },
  ];
  const hostname = os.hostname();
  if (hostname && hostname !== 'localhost') altNames.push({ type: 2, value: hostname });
  for (const ip of lanIps) altNames.push({ type: 7, ip });

  const now = Date.now();
  const pems = await selfsigned.generate([{ name: 'commonName', value: 'Jaque Local' }], {
    keyType: 'rsa',
    keySize: 2048,
    algorithm: 'sha256',
    notBeforeDate: new Date(now - 24 * 60 * 60 * 1000),
    notAfterDate: new Date(now + CERT_VALID_DAYS * 24 * 60 * 60 * 1000),
    extensions: [
      { name: 'basicConstraints', cA: false },
      { name: 'keyUsage', digitalSignature: true, keyEncipherment: true },
      { name: 'extKeyUsage', serverAuth: true },
      { name: 'subjectAltName', altNames },
    ],
  });
  if (!pems || !pems.cert || !pems.private) throw new Error('selfsigned no devolvió certificado y clave');
  return { key: pems.private, cert: pems.cert };
}

/**
 * Devuelve credenciales TLS reutilizando la caché de .certs/ si las IPs LAN y la validez
 * siguen siendo correctas; si no, genera un certificado nuevo con las SAN actuales.
 */
async function loadTlsCredentials(lanIps) {
  const wanted = normalizeIpList(lanIps);
  try {
    const [metaRaw, key, cert] = await Promise.all([
      fs.promises.readFile(META_FILE, 'utf8'),
      fs.promises.readFile(KEY_FILE, 'utf8'),
      fs.promises.readFile(CERT_FILE, 'utf8'),
    ]);
    const meta = JSON.parse(metaRaw);
    const stored = normalizeIpList(Array.isArray(meta?.ips) ? meta.ips : []);
    const sameIps = stored.length === wanted.length && stored.every((ip, i) => ip === wanted[i]);
    if (sameIps && certIsUsable(cert) && credentialsMatch(key, cert)) {
      return { key, cert, reused: true };
    }
    console.log('Certificado HTTPS desactualizado (cambiaron las IPs de la LAN o caducó); regenerando...');
  } catch {
    // Sin caché, caché incompleta o corrupta → se genera uno nuevo.
  }

  const fresh = await generateCertificate(wanted);
  try {
    await fs.promises.mkdir(CERT_DIR, { recursive: true });
    await fs.promises.writeFile(KEY_FILE, fresh.key, { mode: 0o600 });
    await fs.promises.writeFile(CERT_FILE, fresh.cert);
    await fs.promises.writeFile(
      META_FILE,
      JSON.stringify({ ips: wanted, subject: 'Jaque Local', createdAt: new Date().toISOString() }, null, 2),
    );
  } catch (err) {
    console.warn(`Aviso: no se pudo guardar el certificado en .certs/ (${err.message}).`);
  }
  return { ...fresh, reused: false };
}

/**
 * Arranca el servidor HTTPS. Si el certificado cacheado no carga, lo regenera una vez.
 * @returns {Promise<{ server: import('node:https').Server, port: number }>}
 */
async function startHttpsServer(app, desiredPort, lanIps) {
  let creds = await loadTlsCredentials(lanIps);
  const listen = (c) => listenWithFallback(() => https.createServer({ key: c.key, cert: c.cert }, app), desiredPort, '0.0.0.0');
  try {
    return await listen(creds);
  } catch (err) {
    if (!creds.reused) throw err;
    console.warn('El certificado cacheado no se pudo cargar; regenerando...');
    try {
      await fs.promises.rm(CERT_DIR, { recursive: true, force: true });
    } catch {
      /* ignorar */
    }
    creds = await loadTlsCredentials(lanIps);
    return await listen(creds);
  }
}

/* -------------------------------------------------------------------------- */
/* WebSocket                                                                  */
/* -------------------------------------------------------------------------- */

function sendJson(ws, message) {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(message), (err) => {
      if (err) {
        /* socket cerrándose: 'close' limpiará el motor */
      }
    });
  } catch {
    /* ignorar */
  }
}

const MISSING_ENGINE_MESSAGE =
  'Motor Stockfish no encontrado. Ejecuta "npm run setup:engine" o define STOCKFISH_PATH y reinicia el servidor.';

/**
 * Conecta una conexión WS con su propio StockfishEngine.
 * @param {WebSocket} ws
 * @param {string|null} enginePath
 * @param {Set<import('./engine.mjs').StockfishEngine>} activeEngines
 */
function handleEngineConnection(ws, enginePath, activeEngines) {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });
  ws.on('error', () => {
    /* 'close' se encarga de la limpieza */
  });

  // Sin binario: el servidor sigue vivo, se avisa con error fatal y se atiende ping.
  if (!enginePath) {
    sendJson(ws, { type: 'error', message: MISSING_ENGINE_MESSAGE, fatal: true });
    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      let msg;
      try {
        msg = JSON.parse(data.toString('utf8'));
      } catch {
        sendJson(ws, { type: 'error', message: 'JSON inválido.' });
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'ping') sendJson(ws, { type: 'pong' });
      else if (msg.type === 'analyze') sendJson(ws, { type: 'error', message: MISSING_ENGINE_MESSAGE, fatal: true });
      else if (msg.type === 'stop') sendJson(ws, { type: 'stopped' });
      // configure se ignora: no hay motor al que aplicarlo.
    });
    return;
  }

  const engine = new StockfishEngine({ enginePath });
  activeEngines.add(engine);

  engine.on('message', (msg) => {
    // Cliente lento: no acumular sin límite líneas de análisis (las de control siempre pasan).
    if (msg.type === 'analysis' && ws.bufferedAmount > MAX_WS_BUFFER_BYTES) return;
    sendJson(ws, msg);
  });

  // Ping/pong a nivel de protocolo WS para detectar clientes muertos (móviles en suspensión).
  const heartbeat = setInterval(() => {
    if (ws.isAlive === false) {
      try {
        ws.terminate();
      } catch {
        /* ignorar */
      }
      return;
    }
    ws.isAlive = false;
    try {
      ws.ping();
    } catch {
      /* ignorar */
    }
  }, HEARTBEAT_MS);
  if (typeof heartbeat.unref === 'function') heartbeat.unref();

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearInterval(heartbeat);
    activeEngines.delete(engine);
    engine.dispose();
  };
  ws.on('close', cleanup);

  ws.on('message', (data, isBinary) => {
    if (isBinary) {
      sendJson(ws, { type: 'error', message: 'Los mensajes binarios no están soportados.' });
      return;
    }
    let msg;
    try {
      msg = JSON.parse(data.toString('utf8'));
    } catch {
      sendJson(ws, { type: 'error', message: 'JSON inválido.' });
      return;
    }
    if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.type !== 'string') {
      sendJson(ws, { type: 'error', message: 'Mensaje sin un campo "type" válido.' });
      return;
    }
    switch (msg.type) {
      case 'analyze':
        engine.analyze(msg);
        break;
      case 'configure':
        engine.configure(msg);
        break;
      case 'stop':
        engine.stop();
        break;
      case 'ping':
        sendJson(ws, { type: 'pong' });
        break;
      default:
        sendJson(ws, { type: 'error', message: `Tipo de mensaje desconocido: ${msg.type}` });
        break;
    }
  });

  // Inicia el handshake UCI; cuando termine se emitirá `ready` (o `error` fatal).
  engine.start();
}

/* -------------------------------------------------------------------------- */
/* Servidor                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Arranca Jaque Local.
 * @param {Partial<ReturnType<typeof parseArgs>>} [rawOptions]
 */
export async function startServer(rawOptions = {}) {
  const options = {
    apiOnly: false,
    noOpen: false,
    noHttps: false,
    port: parsePort(process.env.PORT, 3000),
    httpsPort: parsePort(process.env.HTTPS_PORT, 3443),
    ...rawOptions,
  };
  const apiOnly = Boolean(options.apiOnly);
  const host = apiOnly ? '127.0.0.1' : '0.0.0.0';

  const enginePath = resolveEnginePath();
  // Sondeo único del nombre/autor reales ("Stockfish 19") para /api/info y el banner.
  const engineInfo = enginePath ? probeEngine(enginePath).catch(() => ({ name: null, author: null })) : Promise.resolve({ name: null, author: null });

  const runtime = {
    httpPort: options.port,
    httpsPort: null,
    httpsEnabled: false,
    lanIps: apiOnly ? [] : getLanIPv4(),
  };
  /** Avisos no fatales que se muestran en el banner (p. ej. HTTPS no disponible). */
  const warnings = [];

  /* ------------------------------- Express ------------------------------- */

  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    next();
  });

  // /api nunca se cachea (ni respuestas ni 404).
  app.use('/api', (req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  app.get('/api/health', (req, res) => {
    res.json({ ok: true, engineAvailable: Boolean(enginePath) });
  });

  app.get('/api/info', async (req, res, next) => {
    try {
      const probe = await engineInfo;
      const available = Boolean(enginePath);
      const httpsPort = runtime.httpsEnabled ? runtime.httpsPort : null;
      const local = [`http://localhost:${runtime.httpPort}`];
      if (httpsPort !== null) local.push(`https://localhost:${httpsPort}`);
      const lan = runtime.lanIps.map((ip) => ({
        ip,
        http: `http://${ip}:${runtime.httpPort}`,
        https: httpsPort !== null ? `https://${ip}:${httpsPort}` : null,
      }));
      res.json({
        app: APP_NAME,
        version: APP_VERSION,
        engine: { available, name: available ? probe?.name ?? null : null },
        ports: { http: runtime.httpPort, https: httpsPort },
        urls: { local, lan },
        httpsEnabled: runtime.httpsEnabled,
        apiOnly,
      });
    } catch (err) {
      next(err);
    }
  });

  // Cualquier otra ruta /api/* → 404 JSON.
  // Overlay de escritorio (ventana transparente siempre encima sobre el juego).
  const overlay = createOverlayController({
    projectRoot: PROJECT_ROOT,
    getApiBaseUrl: () => `http://127.0.0.1:${runtime.httpPort}`,
  });
  overlay.registerRoutes(app);

  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'No encontrado', path: req.originalUrl });
  });

  /* ------------------------- Estáticos + fallback SPA -------------------- */

  if (!apiOnly) {
    app.use(
      express.static(DIST_DIR, {
        index: false, // index.html se sirve aparte para controlar su caché
        redirect: false,
        fallthrough: true,
        setHeaders(res, filePath) {
          // index.html (aunque se pida directamente como /index.html) nunca se cachea.
          if (path.resolve(filePath) === INDEX_HTML) {
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
            res.setHeader('Pragma', 'no-cache');
            return;
          }
          const normalized = filePath.split(path.sep).join('/');
          if (normalized.includes('/assets/')) {
            // Recursos con hash de Vite: inmutables.
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else {
            // Piezas, modelos, iconos, fuentes... caché normal de un día.
            res.setHeader('Cache-Control', 'public, max-age=86400');
          }
        },
      }),
    );

    // Fallback SPA: rutas del cliente → index.html sin caché. Recursos ausentes con
    // extensión (p. ej. /assets/foo.js) no deben devolver HTML.
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      const lastSegment = req.path.split('/').pop() ?? '';
      if (lastSegment.includes('.')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.sendFile(INDEX_HTML, (err) => {
        if (!err || res.headersSent) return;
        res
          .status(404)
          .type('text/plain; charset=utf-8')
          .send('La interfaz no está compilada. Ejecuta "npm run build" y vuelve a cargar la página.');
      });
    });
  }

  // 404 final (API desconocida ya tratada arriba; aquí recursos ausentes o modo API-only).
  app.use((req, res) => {
    res.status(404).json({ error: 'No encontrado', path: req.originalUrl });
  });

  // Manejo de errores (Express 5 propaga rechazos de handlers async aquí).
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    console.error('[Jaque Local] Error HTTP:', err?.message || err);
    if (res.headersSent) return;
    res.status(Number(err?.status) || 500).json({ error: 'Error interno del servidor' });
  });

  /* ------------------------------- HTTPS --------------------------------- */

  // HTTPS se prepara ANTES de abrir el HTTP: así el estado de `runtime` (puertos, httpsEnabled)
  // ya es definitivo cuando /api/info empieza a responder y nunca se ve un estado a medias.
  let httpsServer = null;
  if (!apiOnly && !options.noHttps) {
    try {
      const httpsResult = await startHttpsServer(app, options.httpsPort, runtime.lanIps);
      httpsServer = httpsResult.server;
      runtime.httpsPort = httpsResult.port;
      runtime.httpsEnabled = true;
      if (options.httpsPort !== 0 && httpsResult.port !== options.httpsPort) {
        console.log(`El puerto HTTPS ${options.httpsPort} está ocupado; usando ${httpsResult.port}.`);
      }
    } catch (err) {
      const message = `no se pudo iniciar HTTPS (${err.message}); se continúa solo con HTTP.`;
      console.warn(`Aviso: ${message}`);
      warnings.push(message);
      httpsServer = null;
      runtime.httpsEnabled = false;
      runtime.httpsPort = null;
    }
  }

  /* ------------------------------- HTTP ---------------------------------- */

  let httpServer;
  try {
    const httpResult = await listenWithFallback(() => http.createServer(app), options.port, host);
    httpServer = httpResult.server;
    runtime.httpPort = httpResult.port;
  } catch (err) {
    // Si HTTP no puede abrirse, cerrar el HTTPS que ya estuviera escuchando.
    if (httpsServer) await closeServer(httpsServer);
    throw err;
  }
  if (options.port !== 0 && runtime.httpPort !== options.port) {
    console.log(`El puerto HTTP ${options.port} está ocupado; usando ${runtime.httpPort}.`);
  }

  /* ----------------------------- WebSocket ------------------------------- */

  const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false });
  const activeEngines = new Set();

  wss.on('connection', (ws) => handleEngineConnection(ws, enginePath, activeEngines));
  wss.on('error', (err) => console.error('[Jaque Local] Error WebSocket:', err?.message || err));

  const handleUpgrade = (req, socket, head) => {
    let pathname = '';
    try {
      pathname = new URL(req.url || '/', 'http://localhost').pathname;
    } catch {
      pathname = '';
    }
    if (pathname !== WS_PATH && pathname !== `${WS_PATH}/`) {
      socket.destroy();
      return;
    }
    socket.on('error', () => {
      /* evitar errores no capturados del socket durante el handshake */
    });
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req);
    });
  };
  httpServer.on('upgrade', handleUpgrade);
  if (httpsServer) httpsServer.on('upgrade', handleUpgrade);

  /* ------------------------------ Apagado -------------------------------- */

  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    for (const client of wss.clients) {
      try {
        client.terminate();
      } catch {
        /* ignorar */
      }
    }
    for (const engine of [...activeEngines]) {
      try {
        engine.dispose();
      } catch {
        /* ignorar */
      }
    }
    activeEngines.clear();
    try {
      overlay.close();
    } catch {
      /* ignorar */
    }
    try {
      wss.close();
    } catch {
      /* ignorar */
    }
    await Promise.all([closeServer(httpServer), httpsServer ? closeServer(httpsServer) : Promise.resolve()]);
  };

  return {
    app,
    httpServer,
    httpsServer,
    wss,
    runtime,
    options,
    enginePath,
    engineInfo,
    distAvailable: fs.existsSync(INDEX_HTML),
    warnings,
    close,
  };
}

/* -------------------------------------------------------------------------- */
/* Apertura en ventana dedicada (la captura sigue viva aunque esté tapada)    */
/* -------------------------------------------------------------------------- */

function findChromeBinary() {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.JAQUE_BROWSER_PATH,
    ...(process.platform === 'win32'
      ? [
          path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Google/Chrome/Application/chrome.exe'),
          path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Google/Chrome/Application/chrome.exe'),
          path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
          path.join(process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)', 'Microsoft/Edge/Application/msedge.exe'),
          path.join(process.env.PROGRAMFILES || 'C:\\Program Files', 'Microsoft/Edge/Application/msedge.exe'),
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
            '/Applications/Chromium.app/Contents/MacOS/Chromium',
          ]
        : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge']),
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      if (candidate && fs.existsSync(candidate)) return candidate;
    } catch {
      /* seguir */
    }
  }
  return null;
}

/**
 * Abre Jaque en una ventana dedicada de Chrome/Edge (modo app) con el throttling
 * de pestañas en segundo plano desactivado. Así la captura y el análisis siguen
 * a pleno rendimiento mientras el juego está encima y Jaque queda detrás.
 * Si no hay Chrome/Edge, abre el navegador por defecto.
 */
async function openAppWindow(url) {
  const browser = findChromeBinary();
  if (browser) {
    try {
      const profileDir = path.join(os.tmpdir(), 'jaque-local-app-profile');
      const args = [
        `--app=${url}`,
        `--user-data-dir=${profileDir}`,
        '--window-size=1380,920',
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--disable-features=CalculateNativeWinOcclusion',
        '--no-first-run',
        '--no-default-browser-check',
      ];
      const child = spawn(browser, args, { detached: true, stdio: 'ignore', windowsHide: false });
      child.unref();
      return true;
    } catch {
      /* caer al navegador por defecto */
    }
  }
  try {
    const { default: open } = await import('open');
    await open(url);
    return true;
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/* Banner y apertura del navegador                                            */
/* -------------------------------------------------------------------------- */

function printBanner(handle, probe, warnings = []) {
  const { runtime, options, enginePath, distAvailable, httpsServer } = handle;
  const line = '='.repeat(64);
  const out = [];
  out.push('');
  out.push(line);
  out.push(options.apiOnly ? `  ${APP_NAME} v${APP_VERSION} — modo API (desarrollo)` : `  ${APP_NAME} v${APP_VERSION} — copiloto de ajedrez 100% local`);
  out.push(line);

  if (enginePath) {
    const engineName = probe?.name || 'Stockfish';
    out.push(`  Motor           : ${engineName} — ${enginePath}`);
  } else {
    out.push('  Motor           : NO DISPONIBLE — ejecuta "npm run setup:engine"');
  }

  const httpPort = runtime.httpPort;
  if (options.apiOnly) {
    out.push(`  HTTP (127.0.0.1): http://localhost:${httpPort}`);
    out.push(`  WebSocket       : ws://localhost:${httpPort}${WS_PATH}`);
    out.push('  Modo --api-only: sin estáticos, sin HTTPS y sin abrir navegador.');
    out.push('  Interfaz web en desarrollo: usa Vite ("npm run dev", http://localhost:5173).');
  } else {
    out.push(`  HTTP local      : http://localhost:${httpPort}`);
    for (const ip of runtime.lanIps) out.push(`  HTTP LAN        : http://${ip}:${httpPort}`);
    if (runtime.httpsEnabled && runtime.httpsPort !== null) {
      out.push(`  HTTPS local     : https://localhost:${runtime.httpsPort}  (certificado autofirmado)`);
      for (const ip of runtime.lanIps) out.push(`  HTTPS LAN       : https://${ip}:${runtime.httpsPort}`);
      out.push(`  WebSocket       : ws://localhost:${httpPort}${WS_PATH}  |  wss://localhost:${runtime.httpsPort}${WS_PATH}`);
    } else {
      out.push('  HTTPS           : desactivado (solo HTTP)');
      out.push(`  WebSocket       : ws://localhost:${httpPort}${WS_PATH}`);
      if (runtime.lanIps.length > 0) {
        out.push('  Nota            : sin HTTPS la cámara del móvil no estará disponible en la LAN.');
      }
    }
    if (runtime.lanIps.length === 0) out.push('  LAN             : sin IPv4 de red local detectada');
    if (!distAvailable) {
      out.push('  Interfaz        : dist/ no existe — ejecuta "npm run build" para generar la web.');
    }
    if (httpsServer) {
      out.push('  Móvil           : abre la URL HTTPS, acepta el aviso del certificado y permite la cámara.');
    }
  }
  for (const warning of warnings) out.push(`  Aviso           : ${warning}`);
  out.push('  Detener         : Ctrl+C');
  out.push(line);
  out.push('');
  console.log(out.join('\n'));
}

function isMainModule() {
  if (!process.argv[1]) return false;
  try {
    const selfPath = fs.realpathSync(__filename);
    const entryPath = fs.realpathSync(process.argv[1]);
    if (process.platform === 'win32') return selfPath.toLowerCase() === entryPath.toLowerCase();
    return selfPath === entryPath;
  } catch {
    return path.resolve(__filename) === path.resolve(process.argv[1]);
  }
}

async function main() {
  const options = parseArgs();
  let handle;
  try {
    handle = await startServer(options);
  } catch (err) {
    console.error(`No se pudo iniciar ${APP_NAME}: ${err?.message || err}`);
    process.exitCode = 1;
    return;
  }

  const probe = await handle.engineInfo;
  printBanner(handle, probe, handle.warnings ?? []);

  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n${signal} recibido. Cerrando ${APP_NAME}...`);
    try {
      await handle.close();
    } catch {
      /* ignorar */
    }
    process.exit(0);
  };
  process.once('SIGINT', () => void shutdown('SIGINT'));
  process.once('SIGTERM', () => void shutdown('SIGTERM'));

  // Auto-apertura del navegador solo en modo normal.
  if (!options.apiOnly && !options.noOpen) {
    const url = `http://localhost:${handle.runtime.httpPort}`;
    void openAppWindow(url);
  }
}

if (isMainModule()) {
  main().catch((err) => {
    console.error(`Error inesperado en ${APP_NAME}:`, err);
    process.exitCode = 1;
  });
}
