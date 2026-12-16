#!/usr/bin/env node
/* Verificación end-to-end del módulo de visión de Jaque Local.
 *
 * 1. Genera fixtures realistas de tableros (páginas completas y recortes) con
 *    Playwright + Chrome usando las piezas SVG de public/pieces y varios temas,
 *    posiciones y orientaciones. Todos los fixtures son sintéticos y locales.
 * 2. Levanta Vite en modo dev (para servir TS + public/) y abre
 *    tests/vision-harness.html en Chrome headless.
 * 3. Llama al módulo real recognizeSource / recognizeVideoFrame con el modelo
 *    ONNX y el runtime WASM locales, compara con el manifiesto e imprime
 *    resultados y tiempos. Sale con código != 0 si falla algún fixture core.
 *
 * Uso: node scripts/vision-check.mjs [--regenerate] [--verbose] [--no-video] [--no-prod]
 *   --regenerate  regenera los fixtures sintéticos y el manifiesto antes de probar
 *   --verbose     muestra los avisos de consola del navegador
 *   --no-video    omite las comprobaciones con <video> (captureStream)
 *   --no-prod     omite la verificación del bundle de producción (vite build + estático)
 */

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { createServer as createViteServer } from 'vite';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const FIXTURES_DIR = path.join(ROOT, 'tests', 'fixtures', 'vision');
const MANIFEST_PATH = path.join(FIXTURES_DIR, 'manifest.json');

const CHROME_CANDIDATES = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].filter(Boolean);

/* -------------------------------------------------------------------------- */
/* Datos de los fixtures                                                       */
/* -------------------------------------------------------------------------- */

const POSITIONS = {
  startpos: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR',
  italian: 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R',
  middlegame: 'r2q1rk1/pp1nbppp/2p1pn2/3p4/2PP4/2N1PN2/PP2BPPP/R1BQ1RK1',
  endgame: '8/5pk1/2p3p1/3R4/4P3/4K3/5PPP/r7',
};

const THEMES = {
  brown: {
    light: '#f0d9b5', dark: '#b58863', page: '#161512', panel: '#211f1c', panelAlt: '#2c2926',
    text: '#e8e6e3', muted: '#9b9894', accent: '#7fa650', border: '#3a3632',
  },
  blue: {
    light: '#dee3e6', dark: '#8ca2ad', page: '#101418', panel: '#192128', panelAlt: '#222d37',
    text: '#e6edf3', muted: '#8b98a5', accent: '#4f8cc9', border: '#2b3744',
  },
  green: {
    light: '#eeeed2', dark: '#769656', page: '#1e1d1a', panel: '#2a2825', panelAlt: '#35322d',
    text: '#f0eee9', muted: '#a39f97', accent: '#81b64c', border: '#413d37',
  },
  ocean: {
    light: '#d7e7f2', dark: '#5b8db8', page: '#0d151e', panel: '#152230', panelAlt: '#1c2d3f',
    text: '#e3edf7', muted: '#8aa0b5', accent: '#3aa0d8', border: '#253a4f',
  },
};

const MOVE_LINES = {
  startpos: [],
  italian: ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd4', 'exd4', 'cxd4', 'Bb4+', 'Nc3', 'Nxe4'],
  middlegame: ['d4', 'd5', 'c4', 'e6', 'Nc3', 'Nf6', 'Nf3', 'Be7', 'Bf4', 'O-O', 'e3', 'c6', 'Bd3', 'Nbd7', 'O-O', 'dxc4', 'Bxc4', 'Nb6'],
  endgame: ['Rxd8+', 'Rxd8', 'Ra5', 'Rd2', 'Kf3', 'Kg7', 'Ke3', 'Kf6', 'h4', 'Ke5', 'g3', 'Ra2'],
};

const PLAYERS = {
  white: { name: 'Lucía Márquez', rating: 1842, initials: 'LM', color: '#c26d4a' },
  black: { name: 'Andrés Villalba', rating: 1876, initials: 'AV', color: '#3f7fbf' },
};

/** Fixtures sintéticos. Los 10 primeros + el negativo son "core" (bloquean el resultado). */
const CORE_SPECS = [
  {
    slug: '01-full-startpos-maestro-brown-white', kind: 'core', layout: 'full', position: 'startpos',
    pieceSet: 'maestro', theme: 'brown', orientation: 'white', boardSize: 720,
    viewport: { width: 1440, height: 900 },
    notes: 'Página completa tipo sitio de ajedrez, apertura estándar, piezas maestro, tablero marrón, blancas abajo.',
  },
  {
    slug: '02-full-italian-cburnett-blue-black', kind: 'core', layout: 'full', position: 'italian',
    pieceSet: 'cburnett', theme: 'blue', orientation: 'black', boardSize: 720,
    viewport: { width: 1440, height: 900 },
    notes: 'Página completa, apertura italiana, piezas cburnett, tablero azul, NEGRAS abajo.',
  },
  {
    slug: '03-crop-middlegame-maestro-green-white', kind: 'core', layout: 'crop', position: 'middlegame',
    pieceSet: 'maestro', theme: 'green', orientation: 'white', boardSize: 640,
    notes: 'Recorte solo tablero, medio juego, piezas maestro, tablero verde, blancas abajo.',
  },
  {
    slug: '04-crop-endgame-cburnett-brown-black', kind: 'core', layout: 'crop', position: 'endgame',
    pieceSet: 'cburnett', theme: 'brown', orientation: 'black', boardSize: 560,
    notes: 'Recorte solo tablero, final, piezas cburnett, tablero marrón, NEGRAS abajo.',
  },
  {
    slug: '05-full-endgame-maestro-blue-white', kind: 'core', layout: 'full', position: 'endgame',
    pieceSet: 'maestro', theme: 'blue', orientation: 'white', boardSize: 640,
    viewport: { width: 1280, height: 800 },
    notes: 'Página completa 1280x800, final, piezas maestro, tablero azul, blancas abajo.',
  },
  {
    slug: '06-full-startpos-cburnett-green-black', kind: 'core', layout: 'full', position: 'startpos',
    pieceSet: 'cburnett', theme: 'green', orientation: 'black', boardSize: 720,
    viewport: { width: 1440, height: 900 },
    notes: 'Página completa, posición inicial, piezas cburnett, tablero verde, NEGRAS abajo.',
  },
  {
    slug: '07-crop-italian-maestro-brown-black', kind: 'core', layout: 'crop', position: 'italian',
    pieceSet: 'maestro', theme: 'brown', orientation: 'black', boardSize: 720,
    notes: 'Recorte solo tablero, italiana, piezas maestro, tablero marrón, NEGRAS abajo.',
  },
  {
    slug: '08-full-middlegame-cburnett-ocean-white', kind: 'core', layout: 'full', position: 'middlegame',
    pieceSet: 'cburnett', theme: 'ocean', orientation: 'white', boardSize: 720,
    viewport: { width: 1440, height: 900 },
    notes: 'Página completa, medio juego, piezas cburnett, tablero océano, blancas abajo.',
  },
  {
    slug: '09-full-startpos-maestro-brown-white-2x', kind: 'core', layout: 'full', position: 'startpos',
    pieceSet: 'maestro', theme: 'brown', orientation: 'white', boardSize: 640,
    viewport: { width: 1280, height: 800 }, scale: 2,
    notes: 'Captura retina 2560x1600 (viewport 1280x800 a 2x): fenshot reduce a 1600; valida el mapeo de esquinas y maxDim.',
  },
  {
    slug: '10-crop-middlegame-cburnett-green-white-alpha', kind: 'core', layout: 'crop', position: 'middlegame',
    pieceSet: 'cburnett', theme: 'green', orientation: 'white', boardSize: 480, pad: 40, transparent: true,
    notes: 'PNG con fondo transparente (RGBA) y margen de 40px alrededor del tablero.',
  },
  {
    slug: '11-negative-article-no-board', kind: 'negative', layout: 'negative',
    viewport: { width: 1440, height: 900 },
    notes: 'Página de artículo sin tablero: recognizeSource debe devolver null.',
  },
];

/* -------------------------------------------------------------------------- */
/* Utilidades                                                                  */
/* -------------------------------------------------------------------------- */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function flipPlacement(placement) {
  return placement
    .split('/')
    .reverse()
    .map((rank) => rank.split('').reverse().join(''))
    .join('/');
}

function readPngSize(buffer) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  for (let i = 0; i < sig.length; i++) {
    if (buffer[i] !== sig[i]) throw new Error('El archivo no es un PNG válido');
  }
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

function findChrome() {
  for (const candidate of CHROME_CANDIDATES) {
    if (fs.existsSync(candidate)) return candidate;
  }
  throw new Error(
    'No se encontró Chrome/Edge. Define CHROME_PATH apuntando al ejecutable del navegador.',
  );
}

function parsePlacement(placement) {
  const map = new Map();
  const ranks = placement.split('/');
  ranks.forEach((row, i) => {
    const rank = 8 - i;
    let file = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) {
        file += Number(ch);
      } else {
        map.set(`${file},${rank}`, ch);
        file += 1;
      }
    }
  });
  return map;
}

/* -------------------------------------------------------------------------- */
/* HTML de los fixtures                                                        */
/* -------------------------------------------------------------------------- */

function boardHtml(spec, base, id = 'board') {
  const theme = THEMES[spec.theme];
  const pieces = parsePlacement(POSITIONS[spec.position]);
  const size = spec.boardSize;
  const sq = size / 8;
  const cells = [];
  for (let row = 0; row < 8; row++) {
    for (let col = 0; col < 8; col++) {
      const file = spec.orientation === 'white' ? col : 7 - col;
      const rank = spec.orientation === 'white' ? 8 - row : row + 1;
      const light = (file + (rank - 1)) % 2 === 1;
      const bg = light ? theme.light : theme.dark;
      const ch = pieces.get(`${file},${rank}`);
      let img = '';
      if (ch) {
        const color = ch === ch.toUpperCase() ? 'w' : 'b';
        const code = `${color}${ch.toUpperCase()}`;
        img = `<img class="pc" src="${base}/pieces/${spec.pieceSet}/${code}.svg" alt="" draggable="false">`;
      }
      cells.push(`<div class="sq" style="background:${bg}">${img}</div>`);
    }
  }
  return (
    `<div class="board" id="${id}" style="width:${size}px;height:${size}px;` +
    `grid-template-columns:repeat(8,${sq}px);grid-template-rows:repeat(8,${sq}px)">${cells.join('')}</div>`
  );
}

function cropPageHtml(spec, base) {
  const theme = THEMES[spec.theme];
  const pad = spec.pad ?? 0;
  const total = spec.boardSize + pad * 2;
  const bg = spec.transparent ? 'transparent' : theme.page;
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: ${bg}; width: ${total}px; height: ${total}px; overflow: hidden; }
  body { display: flex; align-items: center; justify-content: center; }
  .board { display: grid; line-height: 0; box-shadow: ${spec.transparent ? 'none' : '0 8px 28px rgba(0,0,0,.4)'}; }
  .sq { position: relative; overflow: hidden; margin: 0; padding: 0; }
  .pc { display: block; width: 100%; height: 100%; user-select: none; -webkit-user-drag: none; }
</style></head><body>${boardHtml(spec, base)}</body></html>`;
}

function playerBarHtml(player, clock, active) {
  return `<div class="playerbar">
    <div class="player">
      <span class="avatar" style="background:${player.color}">${player.initials}</span>
      <span class="pname">${player.name}<span class="prating">(${player.rating})</span></span>
    </div>
    <div class="clock${active ? ' active' : ''}">${clock}</div>
  </div>`;
}

function fullPageHtml(spec, base) {
  const t = THEMES[spec.theme];
  const { width, height } = spec.viewport;
  const size = spec.boardSize;
  const compact = width < 1400;
  const headerH = compact ? 44 : 48;
  const leftW = compact ? 164 : 204;
  const rightW = compact ? 312 : 352;
  const whiteBottom = spec.orientation === 'white';
  const topPlayer = whiteBottom ? PLAYERS.black : PLAYERS.white;
  const bottomPlayer = whiteBottom ? PLAYERS.white : PLAYERS.black;
  const topClock = whiteBottom ? '05:12' : '04:37';
  const bottomClock = whiteBottom ? '04:37' : '05:12';

  const moves = MOVE_LINES[spec.position];
  const moveRows = [];
  for (let i = 0; i < moves.length; i += 2) {
    moveRows.push(
      `<div class="move-row"><span class="num">${i / 2 + 1}.</span><span>${moves[i] ?? ''}</span><span>${moves[i + 1] ?? ''}</span></div>`,
    );
  }
  const movesBody = moveRows.length
    ? moveRows.join('')
    : '<div class="moves-empty">Sin movimientos todavía.<br>La partida comenzará en cuanto muevas.</div>';

  const sideItems = [
    ['Inicio', false], ['Partidas', false], ['Puzzles', false], ['Aprender', false],
    ['Rankings', false], ['Análisis', true], ['Ajustes', false],
  ];
  const sidebar = sideItems
    .map(([label, active]) => `<div class="item${active ? ' active' : ''}"><span class="dot"></span>${label}</div>`)
    .join('');

  const navLinks = ['Jugar', 'Ver', 'Herramientas', 'Aprender', 'Comunidad']
    .map((label, i) => `<span class="navlink${i === 1 ? ' active' : ''}">${label}</span>`)
    .join('');

  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><style>
  :root {
    --page: ${t.page}; --panel: ${t.panel}; --panel-alt: ${t.panelAlt}; --text: ${t.text};
    --muted: ${t.muted}; --accent: ${t.accent}; --border: ${t.border};
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: ${width}px; height: ${height}px; overflow: hidden; }
  body { background: var(--page); color: var(--text); font-family: "Segoe UI", Arial, sans-serif; font-size: 14px; }
  header.topbar {
    height: ${headerH}px; display: flex; align-items: center; gap: 20px; padding: 0 18px;
    background: var(--panel); border-bottom: 1px solid var(--border);
  }
  .brand { display: flex; align-items: center; gap: 9px; font-weight: 700; font-size: 16px; letter-spacing: .01em; }
  .brand .mark {
    width: 26px; height: 26px; border-radius: 6px; background: var(--accent); color: #10120f;
    display: flex; align-items: center; justify-content: center; font-size: 13px; font-weight: 800;
  }
  .navlinks { display: flex; gap: 4px; margin-left: 8px; }
  .navlink { padding: 6px 11px; border-radius: 6px; color: var(--muted); font-weight: 600; font-size: 13.5px; }
  .navlink.active { background: var(--panel-alt); color: var(--text); }
  .topright { margin-left: auto; display: flex; align-items: center; gap: 10px; color: var(--muted); font-size: 13px; }
  .chip { padding: 5px 11px; border-radius: 999px; background: var(--panel-alt); border: 1px solid var(--border); color: var(--text); font-weight: 600; }
  .layout { display: grid; grid-template-columns: ${leftW}px minmax(0, 1fr) ${rightW}px; height: ${height - headerH}px; }
  .sidebar { background: var(--panel); border-right: 1px solid var(--border); padding: 14px 10px; display: flex; flex-direction: column; gap: 3px; }
  .sidebar .item { padding: 9px 12px; border-radius: 6px; color: var(--muted); font-weight: 600; font-size: 13.5px; display: flex; align-items: center; gap: 10px; }
  .sidebar .item.active { background: var(--panel-alt); color: var(--text); }
  .sidebar .dot { width: 7px; height: 7px; border-radius: 2px; background: currentColor; opacity: .65; }
  .stage { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 9px; padding: 10px 12px; min-width: 0; }
  .playerbar { width: ${size}px; display: flex; align-items: center; justify-content: space-between; gap: 10px; height: 36px; flex: none; }
  .player { display: flex; align-items: center; gap: 9px; min-width: 0; }
  .avatar { width: 30px; height: 30px; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 11.5px; color: #fff; flex: none; }
  .pname { font-weight: 600; font-size: 14px; white-space: nowrap; }
  .prating { color: var(--muted); font-size: 12px; margin-left: 6px; font-weight: 500; }
  .clock { font-family: Consolas, "Courier New", monospace; font-weight: 700; font-size: 17px; background: var(--panel-alt); padding: 4px 12px; border-radius: 6px; border: 1px solid var(--border); min-width: 84px; text-align: center; }
  .clock.active { background: var(--accent); color: #10120f; border-color: transparent; }
  .board { display: grid; line-height: 0; box-shadow: 0 8px 26px rgba(0, 0, 0, .42); flex: none; }
  .sq { position: relative; overflow: hidden; margin: 0; padding: 0; }
  .pc { display: block; width: 100%; height: 100%; user-select: none; -webkit-user-drag: none; }
  .rightpanel { background: var(--panel); border-left: 1px solid var(--border); display: flex; flex-direction: column; padding: 13px; gap: 11px; min-width: 0; overflow: hidden; }
  .tabs { display: flex; gap: 6px; border-bottom: 1px solid var(--border); padding-bottom: 9px; }
  .tab { padding: 5px 11px; border-radius: 6px; color: var(--muted); font-weight: 600; font-size: 13px; }
  .tab.active { background: var(--panel-alt); color: var(--text); }
  .moves { flex: 1 1 auto; overflow: hidden; border: 1px solid var(--border); border-radius: 8px; background: var(--page); min-height: 0; }
  .moves-head, .move-row { display: grid; grid-template-columns: 38px 1fr 1fr; align-items: center; }
  .moves-head { font-size: 10.5px; text-transform: uppercase; letter-spacing: .07em; color: var(--muted); padding: 8px 10px; border-bottom: 1px solid var(--border); font-weight: 700; }
  .move-row { font-family: Consolas, "Courier New", monospace; font-size: 13px; padding: 5.5px 10px; }
  .move-row:nth-child(odd) { background: var(--panel-alt); }
  .move-row .num { color: var(--muted); }
  .moves-empty { padding: 16px 12px; color: var(--muted); font-size: 12.5px; line-height: 1.5; }
  .card { border: 1px solid var(--border); border-radius: 8px; padding: 11px 12px; background: var(--page); flex: none; }
  .card h3 { margin: 0 0 5px; font-size: 12.5px; letter-spacing: .02em; }
  .card p { margin: 0; color: var(--muted); font-size: 12px; line-height: 1.45; }
  .statusline { display: flex; justify-content: space-between; align-items: center; font-size: 12px; color: var(--muted); padding: 0 2px; }
  .badge { padding: 3px 8px; border-radius: 5px; background: var(--panel-alt); border: 1px solid var(--border); color: var(--text); font-weight: 600; font-size: 11.5px; }
</style></head>
<body>
  <header class="topbar">
    <div class="brand"><span class="mark">AL</span>Ajedrez Local</div>
    <div class="navlinks">${navLinks}</div>
    <div class="topright"><span class="chip">Invitado · 1420</span><span>ES</span></div>
  </header>
  <div class="layout">
    <aside class="sidebar">${sidebar}</aside>
    <main class="stage">
      ${playerBarHtml(topPlayer, topClock, false)}
      ${boardHtml(spec, base)}
      ${playerBarHtml(bottomPlayer, bottomClock, true)}
    </main>
    <aside class="rightpanel">
      <div class="tabs"><span class="tab active">Movimientos</span><span class="tab">Análisis</span><span class="tab">Chat</span></div>
      <div class="statusline"><span>Sala rápida · 5+3</span><span class="badge">Partida valorada</span></div>
      <div class="moves">
        <div class="moves-head"><span>#</span><span>Blancas</span><span>Negras</span></div>
        ${movesBody}
      </div>
      <div class="card">
        <h3>Entrenador de aperturas</h3>
        <p>Repasa tus líneas y guarda las variantes que quieras analizar más tarde en tu biblioteca local.</p>
      </div>
      <div class="card">
        <h3>Sesión local</h3>
        <p>El historial y los ajustes se conservan en este dispositivo. Nada sale de tu equipo.</p>
      </div>
    </aside>
  </div>
</body></html>`;
}

function negativePageHtml(spec) {
  const { width, height } = spec.viewport;
  const cards = [
    ['1 240', 'Partidas analizadas este mes'],
    ['18', 'Aperturas distintas en tu repertorio'],
    ['92 %', 'Precisión media en tus últimas diez partidas'],
  ]
    .map(
      ([num, label]) =>
        `<div class="stat"><div class="stat-num">${num}</div><div class="stat-label">${label}</div></div>`,
    )
    .join('');
  const tips = [
    'Desarrolla las piezas menores antes de lanzar ataques prematuros.',
    'Enroca pronto y conecta las torres para coordinar la presión central.',
    'Revisa tus partidas perdidas: la mayoría se decide por errores en el final.',
    'Controla las casillas centrales con peones y piezas desde la apertura.',
  ]
    .map((tip) => `<li>${tip}</li>`)
    .join('');
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><style>
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; width: ${width}px; height: ${height}px; overflow: hidden; }
  body { background: #f4f1ea; color: #23211d; font-family: "Segoe UI", Arial, sans-serif; }
  header { height: 56px; display: flex; align-items: center; gap: 22px; padding: 0 34px; background: #23211d; color: #f4f1ea; }
  .brand { font-weight: 700; font-size: 17px; letter-spacing: .02em; }
  header nav { display: flex; gap: 18px; color: #b9b4a8; font-size: 14px; }
  main { max-width: 980px; margin: 0 auto; padding: 44px 24px 0; }
  .kicker { text-transform: uppercase; letter-spacing: .14em; font-size: 12px; font-weight: 700; color: #8a6d3b; margin-bottom: 12px; }
  h1 { font-family: Georgia, "Times New Roman", serif; font-size: 42px; line-height: 1.1; margin: 0 0 16px; font-weight: 700; }
  .lead { font-size: 18px; line-height: 1.55; color: #4b463d; margin: 0 0 28px; max-width: 760px; }
  .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-bottom: 32px; }
  .stat { background: #fffdf8; border: 1px solid #dcd5c5; border-radius: 10px; padding: 18px 20px; }
  .stat-num { font-family: Georgia, serif; font-size: 32px; font-weight: 700; margin-bottom: 4px; }
  .stat-label { font-size: 13.5px; color: #6b6457; line-height: 1.35; }
  h2 { font-family: Georgia, serif; font-size: 24px; margin: 0 0 10px; }
  p { font-size: 15.5px; line-height: 1.65; color: #3a362f; margin: 0 0 14px; max-width: 820px; }
  ul { margin: 8px 0 0; padding-left: 22px; }
  li { font-size: 15.5px; line-height: 1.7; color: #3a362f; }
</style></head>
<body>
  <header><div class="brand">Cuaderno de Aperturas</div><nav><span>Inicio</span><span>Guías</span><span>Ejercicios</span><span>Contacto</span></nav></header>
  <main>
    <div class="kicker">Guía práctica</div>
    <h1>Cómo construir un repertorio sólido con blancas</h1>
    <p class="lead">Elegir un pequeño conjunto de líneas y entender sus ideas es más rentable que memorizar decenas de variantes. Estas son las claves para empezar con buen pie.</p>
    <div class="stats">${cards}</div>
    <h2>Principios que conviene interiorizar</h2>
    <p>La apertura no va de ganar material en las primeras jugadas, sino de llegar a un medio juego cómodo con un rey seguro y piezas activas.</p>
    <ul>${tips}</ul>
  </main>
</body></html>`;
}

function htmlForSpec(spec, base) {
  if (spec.layout === 'full') return fullPageHtml(spec, base);
  if (spec.layout === 'crop') return cropPageHtml(spec, base);
  return negativePageHtml(spec);
}

/* -------------------------------------------------------------------------- */
/* Generación de fixtures                                                      */
/* -------------------------------------------------------------------------- */

function startPiecesServer() {
  const piecesRoot = path.join(ROOT, 'public', 'pieces');
  const server = http.createServer((req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const rel = decodeURIComponent(url.pathname);
      if (!rel.startsWith('/pieces/')) {
        res.writeHead(404);
        res.end('not found');
        return;
      }
      const filePath = path.join(ROOT, 'public', ...rel.split('/').filter(Boolean));
      if (!filePath.startsWith(piecesRoot + path.sep)) {
        res.writeHead(403);
        res.end('forbidden');
        return;
      }
      fs.readFile(filePath, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end('missing');
          return;
        }
        res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' });
        res.end(data);
      });
    } catch {
      res.writeHead(500);
      res.end('error');
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve(server));
  });
}

async function generateFixtures() {
  await fsp.mkdir(FIXTURES_DIR, { recursive: true });
  console.log('Generando fixtures de visión…');
  const piecesServer = await startPiecesServer();
  const piecesPort = piecesServer.address().port;
  const assetBase = `http://127.0.0.1:${piecesPort}`;
  const browser = await chromium.launch({ executablePath: findChrome(), headless: true });
  const fixtures = [];

  try {
    for (const spec of CORE_SPECS) {
      const scale = spec.scale ?? 1;
      let viewport;
      if (spec.layout === 'full' || spec.layout === 'negative') {
        viewport = spec.viewport;
      } else {
        const total = spec.boardSize + 2 * (spec.pad ?? 0);
        viewport = { width: total, height: total };
      }
      const context = await browser.newContext({ viewport, deviceScaleFactor: scale, locale: 'es-ES' });
      const page = await context.newPage();
      await page.setContent(htmlForSpec(spec, assetBase), { waitUntil: 'load' });
      await page.evaluate(async () => {
        try {
          await document.fonts.ready;
        } catch {
          /* sin fuentes web */
        }
        await Promise.all(
          Array.from(document.images).map((img) => img.decode().catch(() => undefined)),
        );
      });
      const broken = await page.evaluate(() =>
        Array.from(document.images)
          .filter((img) => !img.complete || img.naturalWidth === 0)
          .map((img) => img.src),
      );
      if (broken.length) {
        throw new Error(`Imágenes sin cargar en ${spec.slug}: ${broken.join(', ')}`);
      }
      let boardRect = null;
      if (spec.layout !== 'negative') {
        boardRect = await page.evaluate((k) => {
          const el = document.getElementById('board');
          const r = el.getBoundingClientRect();
          return { x0: r.left * k, y0: r.top * k, x1: r.right * k, y1: r.bottom * k };
        }, scale);
      }
      const file = `${spec.slug}.png`;
      const outPath = path.join(FIXTURES_DIR, file);
      await page.screenshot({
        path: outPath,
        omitBackground: spec.transparent === true,
        fullPage: false,
      });
      await context.close();

      const png = readPngSize(await fsp.readFile(outPath));
      const isNegative = spec.kind === 'negative';
      const canonical = isNegative ? null : POSITIONS[spec.position];
      const expected = isNegative
        ? {
            placement: null, rawPlacement: null, orientation: null, reliable: null, plausible: null,
            width: png.width, height: png.height, boardRect: null, acceptUnusable: true,
          }
        : {
            placement: canonical,
            rawPlacement: spec.orientation === 'black' ? flipPlacement(canonical) : canonical,
            orientation: spec.orientation,
            reliable: true,
            plausible: true,
            width: png.width,
            height: png.height,
            boardRect,
            boardTolerancePx: 12,
          };

      fixtures.push({
        id: spec.slug,
        file,
        kind: spec.kind,
        layout: spec.layout,
        position: isNegative ? null : spec.position,
        expectedPlacement: canonical,
        pieceSet: spec.pieceSet ?? null,
        theme: spec.theme ?? null,
        orientation: spec.orientation ?? null,
        orientationAsShown: spec.orientation ?? null,
        viewport,
        deviceScaleFactor: scale,
        boardSize: spec.boardSize ?? null,
        transparentBackground: spec.transparent === true,
        expected,
        notes: spec.notes,
      });
      console.log(`  · ${file}  ${png.width}x${png.height}${boardRect ? `  tablero=(${Math.round(boardRect.x0)},${Math.round(boardRect.y0)})-(${Math.round(boardRect.x1)},${Math.round(boardRect.y1)})` : ''}`);
    }

  } finally {
    await browser.close();
    await new Promise((resolve) => piecesServer.close(resolve));
  }

  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    generator: 'scripts/vision-check.mjs',
    description:
      'Fixtures de verificación del reconocimiento de tablero. expected.placement es el placement canónico (blancas abajo, ranks 8..1); expected.rawPlacement es lo que fenshot lee asumiendo blancas abajo (volteado 180° si las negras están abajo). expected.boardRect son las esquinas del tablero en píxeles de la imagen. En fixtures negativos (sin tablero) se acepta null o una lectura marcada reliable=false y plausible=false.',
    fixtures,
  };
  await fsp.writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`Manifiesto escrito en ${path.relative(ROOT, MANIFEST_PATH)} (${fixtures.length} fixtures)`);
  return manifest;
}

async function loadOrGenerateManifest(regenerate) {
  if (!regenerate && fs.existsSync(MANIFEST_PATH)) {
    try {
      const manifest = JSON.parse(await fsp.readFile(MANIFEST_PATH, 'utf8'));
      const ids = new Set(Array.isArray(manifest.fixtures) ? manifest.fixtures.map((f) => f.id) : []);
      const requiredIds = [...CORE_SPECS.map((s) => s.slug)];
      const ok =
        Array.isArray(manifest.fixtures) &&
        requiredIds.every((id) => ids.has(id)) &&
        manifest.fixtures.every((f) => fs.existsSync(path.join(FIXTURES_DIR, f.file)));
      if (ok) return manifest;
    } catch {
      /* se regenera */
    }
  }
  return generateFixtures();
}

/* -------------------------------------------------------------------------- */
/* Evaluación                                                                  */
/* -------------------------------------------------------------------------- */

function fmtRect(r) {
  if (!r) return 'null';
  return `(${r.x0.toFixed(1)},${r.y0.toFixed(1)})-(${r.x1.toFixed(1)},${r.y1.toFixed(1)})`;
}

function maxCornerDelta(a, b) {
  if (!a || !b) return null;
  return Math.max(
    Math.abs(a.x0 - b.x0),
    Math.abs(a.y0 - b.y0),
    Math.abs(a.x1 - b.x1),
    Math.abs(a.y1 - b.y1),
  );
}

function isErrorResult(result) {
  return result != null && typeof result === 'object' && typeof result.__error === 'string';
}

/** Compara un CaptureRead con lo esperado en el manifiesto. */
function evaluateRead(expected, result) {
  const issues = [];
  if (isErrorResult(result)) {
    return { issues: [`error del módulo: ${result.__error}`], cornerDelta: null, read: null };
  }
  if (expected.placement === null) {
    // Página sin tablero: se acepta null o una lectura que fenshot marque como
    // no fiable Y no plausible (la UI debe descartarla / pedir corrección).
    if (result === null) return { issues, cornerDelta: null, read: null, discarded: false };
    const unusable = result.reliable === false && result.plausible === false;
    if (unusable && expected.acceptUnusable !== false) {
      return { issues, cornerDelta: null, read: result, discarded: true };
    }
    issues.push(
      `falso positivo: se obtuvo placement "${result.placement}" (reliable=${result.reliable}, plausible=${result.plausible})`,
    );
    return { issues, cornerDelta: null, read: result };
  }
  if (result === null || result === undefined) {
    return { issues: ['no se detectó tablero (resultado null)'], cornerDelta: null, read: null };
  }
  if (result.placement !== expected.placement) {
    issues.push(`placement: esperado ${expected.placement} · obtenido ${result.placement}`);
  }
  if (expected.rawPlacement != null && result.rawPlacement !== expected.rawPlacement) {
    issues.push(`rawPlacement: esperado ${expected.rawPlacement} · obtenido ${result.rawPlacement}`);
  }
  if (expected.orientation != null && result.orientation !== expected.orientation) {
    issues.push(`orientación: esperada ${expected.orientation} · obtenida ${result.orientation}`);
  }
  if (expected.reliable != null && result.reliable !== expected.reliable) {
    issues.push(`reliable: esperado ${expected.reliable} · obtenido ${result.reliable}`);
  }
  if (expected.plausible != null && result.plausible !== expected.plausible) {
    issues.push(`plausible: esperado ${expected.plausible} · obtenido ${result.plausible}`);
  }
  if (result.frameWidth !== expected.width || result.frameHeight !== expected.height) {
    issues.push(
      `frame: esperado ${expected.width}x${expected.height} · obtenido ${result.frameWidth}x${result.frameHeight}`,
    );
  }
  let cornerDelta = null;
  if (expected.boardRect) {
    if (!result.corners) {
      issues.push('corners: null');
    } else {
      cornerDelta = maxCornerDelta(result.corners, expected.boardRect);
      const tol = expected.boardTolerancePx ?? 12;
      if (cornerDelta > tol) {
        issues.push(
          `corners: delta máx ${cornerDelta.toFixed(1)}px > tolerancia ${tol}px ` +
            `(esperado ${fmtRect(expected.boardRect)} · obtenido ${fmtRect(result.corners)})`,
        );
      }
    }
  }
  return { issues, cornerDelta, read: result };
}

function fixtureUrl(file) {
  return `/tests/fixtures/vision/${encodeURIComponent(file)}`;
}

function printReadLine(label, result) {
  if (isErrorResult(result)) {
    console.log(`   ${label}: ERROR ${result.__error}`);
    return;
  }
  if (result === null || result === undefined) {
    console.log(`   ${label}: null`);
    return;
  }
  console.log(
    `   ${label}: placement=${result.placement} orient=${result.orientation} reliable=${result.reliable} ` +
      `plausible=${result.plausible} min=${result.minConfidence.toFixed(3)} mean=${result.meanConfidence.toFixed(3)} ` +
      `ms=${Math.round(result.elapsedMs)} corners=${fmtRect(result.corners)}`,
  );
}

/* -------------------------------------------------------------------------- */
/* Verificación del bundle de producción                                       */
/* -------------------------------------------------------------------------- */

/**
 * Compila tests/vision-harness.html con `vite build` (modo producción, donde
 * `import.meta.env.DEV` es false y se usan las rutas públicas /models y /ort/),
 * sirve el resultado con un servidor estático sin transformaciones (como hará
 * Express) y reconoce un par de fixtures con Chrome. Demuestra que el módulo
 * funciona también fuera del dev server de Vite.
 */
async function verifyProductionBundle(fixtures) {
  const { build } = await import('vite');
  const os = await import('node:os');
  const outDir = await fsp.mkdtemp(path.join(os.tmpdir(), 'jaque-vision-prod-'));
  let browser = null;
  let server = null;
  const issues = [];
  const info = { requests: [], results: [] };
  try {
    // `createServer()` de Vite deja process.env.NODE_ENV='development' en este
    // proceso; si construimos después en el mismo proceso, hay que forzar
    // producción para que `import.meta.env.DEV` sea false (como en `vite build`).
    const previousNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await build({
        root: ROOT,
        configFile: path.join(ROOT, 'vite.config.ts'),
        mode: 'production',
        logLevel: 'error',
        build: {
          outDir,
          emptyOutDir: true,
          copyPublicDir: true,
          rollupOptions: { input: path.join(ROOT, 'tests', 'vision-harness.html') },
        },
      });
    } finally {
      if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = previousNodeEnv;
    }

    const MIME = {
      '.html': 'text/html; charset=utf-8',
      '.js': 'text/javascript; charset=utf-8',
      '.mjs': 'text/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.json': 'application/json',
      '.wasm': 'application/wasm',
      '.onnx': 'application/octet-stream',
      '.png': 'image/png',
      '.svg': 'image/svg+xml',
    };
    const outResolved = path.resolve(outDir);
    server = http.createServer((req, res) => {
      try {
        const url = new URL(req.url, 'http://127.0.0.1');
        const rel = decodeURIComponent(url.pathname);
        let filePath;
        if (rel.startsWith('/tests/fixtures/vision/')) {
          filePath = path.join(FIXTURES_DIR, path.basename(rel));
        } else {
          filePath = path.resolve(outResolved, '.' + rel);
          if (filePath !== outResolved && !filePath.startsWith(outResolved + path.sep)) {
            res.writeHead(403);
            res.end();
            return;
          }
        }
        fs.readFile(filePath, (err, data) => {
          if (err) {
            res.writeHead(404);
            res.end('not found');
            return;
          }
          res.writeHead(200, {
            'content-type': MIME[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream',
            'cache-control': 'no-store',
          });
          res.end(data);
        });
      } catch {
        res.writeHead(500);
        res.end();
      }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    const baseUrl = `http://127.0.0.1:${port}`;

    browser = await chromium.launch({ executablePath: findChrome(), headless: true });
    const page = await browser.newPage();
    const browserErrors = [];
    page.on('request', (req) => {
      const u = req.url();
      if (/\/(ort|node_modules|models)\//.test(u)) info.requests.push(u.replace(baseUrl, ''));
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') browserErrors.push(`console.error: ${msg.text()}`);
    });
    page.on('pageerror', (err) => browserErrors.push(`pageerror: ${err.message}`));

    await page.goto(`${baseUrl}/tests/vision-harness.html`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => window.__visionHarness?.ready === true, null, { timeout: 60000 });

    // Dos fixtures representativos: página completa blanca-abajo y negras-abajo.
    const targets = [
      fixtures.find((f) => f.id.startsWith('01-')),
      fixtures.find((f) => f.id.startsWith('02-')),
    ].filter(Boolean);
    for (const fixture of targets) {
      const result = await page.evaluate(
        (url) => window.__visionHarness.recognizeUrl(url, 'file'),
        fixtureUrl(fixture.file),
      );
      const evaluated = evaluateRead(fixture.expected, result);
      info.results.push({ id: fixture.id, read: result });
      for (const issue of evaluated.issues) issues.push(`${fixture.id}: ${issue}`);
    }

    if (info.requests.some((u) => u.includes('/node_modules/'))) {
      issues.push(
        `la build pidió /node_modules: ${info.requests.filter((u) => u.includes('/node_modules/')).join(', ')}`,
      );
    }
    if (info.requests.some((u) => u.includes('?import'))) {
      issues.push('la build pidió un recurso con ?import');
    }
    if (!info.requests.some((u) => u.startsWith('/ort/ort-wasm-simd-threaded.mjs'))) {
      issues.push('la build no pidió /ort/ort-wasm-simd-threaded.mjs');
    }
    if (!info.requests.some((u) => u.startsWith('/ort/ort-wasm-simd-threaded.wasm'))) {
      issues.push('la build no pidió /ort/ort-wasm-simd-threaded.wasm');
    }
    if (!info.requests.some((u) => u.startsWith('/models/chess-tiles-v2.onnx'))) {
      issues.push('la build no pidió /models/chess-tiles-v2.onnx');
    }
    for (const e of browserErrors) issues.push(e);
  } catch (err) {
    issues.push(`error en la verificación de producción: ${err instanceof Error ? err.message : String(err)}`);
  } finally {
    try {
      if (browser) await browser.close();
    } catch {
      /* nada */
    }
    try {
      if (server) await new Promise((resolve) => server.close(resolve));
    } catch {
      /* nada */
    }
    try {
      await fsp.rm(outDir, { recursive: true, force: true });
    } catch {
      /* nada */
    }
  }
  return { issues, info };
}

/* -------------------------------------------------------------------------- */
/* Programa principal                                                          */
/* -------------------------------------------------------------------------- */

async function main() {
  const args = process.argv.slice(2);
  const flags = new Set(args);
  const regenerate = flags.has('--regenerate');
  const verbose = flags.has('--verbose');
  const skipVideo = flags.has('--no-video');

  const manifest = await loadOrGenerateManifest(regenerate);
  const fixtures = manifest.fixtures;
  const failures = [];
  const rows = [];

  let vite = null;
  let browser = null;
  try {
    vite = await createViteServer({
      root: ROOT,
      configFile: path.join(ROOT, 'vite.config.ts'),
      logLevel: 'error',
      server: { host: '127.0.0.1', port: 5199, strictPort: false },
      optimizeDeps: { include: ['@scoriiu/fenshot', 'onnxruntime-web/wasm'] },
    });
    await vite.listen();
    const address = vite.httpServer?.address();
    const port =
      vite.config?.server?.port ??
      (address && typeof address === 'object' ? address.port : 5199);
    const baseUrl = `http://127.0.0.1:${port}`;

    browser = await chromium.launch({ executablePath: findChrome(), headless: true });
    const context = await browser.newContext({ viewport: { width: 1100, height: 800 } });
    const page = await context.newPage();
    const consoleErrors = [];
    const consoleWarnings = [];
    const pageErrors = [];
    const requestFailures = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
      else if (msg.type() === 'warning') consoleWarnings.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('requestfailed', (req) =>
      requestFailures.push(`${req.url()} — ${req.failure()?.errorText ?? 'fallo'}`),
    );

    await page.goto(`${baseUrl}/tests/vision-harness.html`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => window.__visionHarness?.ready === true, null, {
      timeout: 60000,
    });

    const capabilities = await page.evaluate(() => window.__visionHarness.capabilities());
    console.log('\nEntorno del harness:');
    console.log(`  Vite: ${baseUrl}  ·  Chrome headless (${path.basename(findChrome())})`);
    console.log(
      `  Contexto seguro: ${capabilities.secureContext}  ·  getDisplayMedia: ${capabilities.screenCaptureSupported}  ·  getUserMedia: ${capabilities.cameraSupported}`,
    );

    // Calentamiento best-effort (carga ONNX + WASM en segundo plano).
    await page.evaluate(() => window.__visionHarness.warmUp());
    await sleep(2500);

    // Lectura en frío (puede incluir parte de la carga del modelo si el warmup no terminó).
    const firstCore = fixtures.find((f) => f.kind === 'core');
    let coldMs = null;
    if (firstCore) {
      const cold = await page.evaluate(
        (url) => window.__visionHarness.recognizeUrl(url, 'file'),
        fixtureUrl(firstCore.file),
      );
      coldMs = cold && !isErrorResult(cold) ? cold.elapsedMs : null;
    }

    console.log('\nReconocimiento con modelo real (ficheros → recognizeSource):');
    for (const fixture of fixtures) {
      const result = await page.evaluate(
        (url) => window.__visionHarness.recognizeUrl(url, 'file'),
        fixtureUrl(fixture.file),
      );
      const { issues, cornerDelta, read, discarded } = evaluateRead(fixture.expected, result);
      const gating = fixture.kind === 'core' || fixture.kind === 'negative';
      const ok = issues.length === 0;
      if (gating && !ok) failures.push({ id: fixture.id, issues });
      const status = ok ? 'OK  ' : gating ? 'FAIL' : 'WARN';
      if (discarded) {
        console.log(
          `  [${status}] ${fixture.id.padEnd(44)} sin tablero válido (fenshot: lectura no plausible/no fiable, se descarta) · ${Math.round(read.elapsedMs)}ms`,
        );
        console.log(
          `         lectura descartada: "${read.placement}" reliable=${read.reliable} plausible=${read.plausible} corners=${fmtRect(read.corners)}`,
        );
        rows.push({ fixture, result, issues, cornerDelta, status, read, discarded });
        continue;
      }
      const orient = read && !isErrorResult(read) && read.orientation ? read.orientation : '-';
      const rel =
        read && !isErrorResult(read) && typeof read.reliable === 'boolean'
          ? String(read.reliable)
          : '-';
      const minC =
        read && !isErrorResult(read) && typeof read.minConfidence === 'number'
          ? read.minConfidence.toFixed(2)
          : ' -  ';
      const meanC =
        read && !isErrorResult(read) && typeof read.meanConfidence === 'number'
          ? read.meanConfidence.toFixed(2)
          : ' -  ';
      const ms =
        read && !isErrorResult(read) && typeof read.elapsedMs === 'number'
          ? String(Math.round(read.elapsedMs)).padStart(5)
          : '    -';
      const delta = cornerDelta != null ? `${cornerDelta.toFixed(1).padStart(5)}px` : '    -';
      console.log(
        `  [${status}] ${fixture.id.padEnd(44)} orient=${orient.padEnd(5)} rel=${rel.padEnd(5)} ` +
          `min=${minC} mean=${meanC} Δ=${delta} ${ms}ms`,
      );
      rows.push({ fixture, result, issues, cornerDelta, status, read });
      if (!ok) {
        if (fixture.expected.placement) {
          console.log(`         esperado: placement=${fixture.expected.placement} orient=${fixture.expected.orientation ?? '-'}`);
        }
        for (const issue of issues) console.log(`         · ${issue}`);
        if (!gating && read && !isErrorResult(read)) printReadLine('lectura real', read);
      }
    }

    // ---------------------------------------------------------------------
    // Comprobaciones extra del contrato (core)
    // ---------------------------------------------------------------------
    console.log('\nComprobaciones extra del contrato:');
    const extraFailures = [];

    const runExtra = async (name, fn, check) => {
      let res;
      try {
        res = await fn();
      } catch (err) {
        res = { __error: err instanceof Error ? err.message : String(err) };
      }
      const issues = check(res);
      const ok = issues.length === 0;
      if (!ok) extraFailures.push({ id: name, issues });
      console.log(`  [${ok ? 'OK  ' : 'FAIL'}] ${name}`);
      for (const issue of issues) console.log(`         · ${issue}`);
      return { res, issues };
    };

    // Fuentes alternativas: Blob, HTMLImageElement, ImageBitmap sobre el recorte 03.
    const f03 = fixtures.find((f) => f.id.startsWith('03-')) ?? firstCore;
    const f01 = fixtures.find((f) => f.id.startsWith('01-')) ?? firstCore;
    const f09 = fixtures.find((f) => f.id.startsWith('09-')) ?? firstCore;

    if (f03) {
      for (const as of ['blob', 'image', 'bitmap']) {
        await runExtra(`recognizeSource(<${as}>) sobre ${f03.id}`, () =>
          page.evaluate(
            ({ url, as }) => window.__visionHarness.recognizeUrl(url, as),
            { url: fixtureUrl(f03.file), as },
          ), (res) => evaluateRead(f03.expected, res).issues);
      }
    }

    // Opción maxDim sobre la captura retina 2560x1600: el frame de salida sigue
    // siendo el original y las esquinas se mapean a coordenadas originales.
    if (f09) {
      await runExtra(`recognizeSource(file, { maxDim: 1600 }) sobre ${f09.id}`, () =>
        page.evaluate(
          ({ url }) => window.__visionHarness.recognizeUrlWithMaxDim(url, 1600),
          { url: fixtureUrl(f09.file) },
        ), (res) => evaluateRead(f09.expected, res).issues);
      await runExtra(`recognizeSource(<image>, { maxDim: 1600 }) sobre ${f09.id}`, () =>
        page.evaluate(
          ({ url }) => window.__visionHarness.recognizeUrlWithMaxDim(url, 1600, 'image'),
          { url: fixtureUrl(f09.file) },
        ), (res) => evaluateRead(f09.expected, res).issues);
      await runExtra(`recognizeSource(<bitmap>, { maxDim: 1600 }) sobre ${f09.id}`, () =>
        page.evaluate(
          ({ url }) => window.__visionHarness.recognizeUrlWithMaxDim(url, 1600, 'bitmap'),
          { url: fixtureUrl(f09.file) },
        ), (res) => evaluateRead(f09.expected, res).issues);
    }
    // maxDim mayor que la imagen (no se reduce): el bitmap propio no debe cerrarse antes de usarlo.
    if (f01) {
      await runExtra(`recognizeSource(file, { maxDim: 2000 }) sobre ${f01.id} (sin reducción)`, () =>
        page.evaluate(
          ({ url }) => window.__visionHarness.recognizeUrlWithMaxDim(url, 2000),
          { url: fixtureUrl(f01.file) },
        ), (res) => evaluateRead(f01.expected, res).issues);
    }

    // attachStreamToVideo + stopMediaStream (capture.ts) con un stream de canvas.
    if (f03) {
      await runExtra('attachStreamToVideo + stopMediaStream (canvas 640x640 → <video>)', () =>
        page.evaluate(
          (url) => window.__visionHarness.attachStreamCheck(url),
          fixtureUrl(f03.file),
        ), (res) => {
          if (!res || res.__error) return [`error: ${res?.__error ?? 'sin resultado'}`];
          const issues = [];
          if (res.videoWidth !== 640 || res.videoHeight !== 640) {
            issues.push(`dimensiones: ${res.videoWidth}x${res.videoHeight} (esperado 640x640)`);
          }
          if (res.muted !== true) issues.push('muted no es true');
          if (res.playsInline !== true) issues.push('playsInline no es true');
          if (res.paused !== false) issues.push('el vídeo sigue pausado');
          if (res.srcIsStream !== true) issues.push('srcObject no es el stream');
          if (res.trackState !== 'ended') issues.push(`pista tras stopMediaStream: ${res.trackState} (esperado ended)`);
          if (issues.length === 0) {
            console.log(`         video ${res.videoWidth}x${res.videoHeight} · muted=${res.muted} · paused=${res.paused} · pista=${res.trackState}`);
          }
          return issues;
        });
    }

    // Prueba de error de decodificación (archivo que no es imagen).
    await runExtra('recognizeSource(archivo corrupto) → VisionError en español', () =>
      page.evaluate(async () => {
        try {
          const res = await fetch('/tests/fixtures/vision/manifest.json');
          const blob = await res.blob();
          const { recognizeSource } = await import('/src/lib/vision/recognizer.ts');
          await recognizeSource(blob);
          return { ok: false, message: '(no lanzó error)' };
        } catch (err) {
          return { ok: true, message: err && err.message ? err.message : String(err), name: err && err.name };
        }
      }), (res) => {
        const issues = [];
        if (!res || res.__error || res.ok !== true) issues.push(`no lanzó error: ${JSON.stringify(res)}`);
        else if (!/No se pudo decodificar la imagen/.test(res.message)) issues.push(`mensaje inesperado: ${res.message}`);
        else console.log(`         mensaje: ${res.message}`);
        return issues;
      });

    // Reconocimiento de fotogramas de vídeo (canvas.captureStream → <video>).
    if (!skipVideo && f03 && f01) {
      // 1) Fotograma a tamaño natural (640x640).
      await runExtra(`recognizeVideoFrame(video 640x640) sobre ${f03.id}`, () =>
        page.evaluate(
          ({ url }) => window.__visionHarness.recognizeVideoUrl(url, {}),
          { url: fixtureUrl(f03.file) },
        ), (res) => {
          if (!res || res.__error) return [`error del harness: ${res?.__error ?? 'sin resultado'}`];
          const issues = evaluateRead(f03.expected, res.read).issues;
          const read = res.read;
          if (read) {
            if (read.sourceWidth !== 640 || read.sourceHeight !== 640) {
              issues.push(`sourceWidth/Height: esperado 640x640 · obtenido ${read.sourceWidth}x${read.sourceHeight}`);
            }
            if (read.frameWidth !== 640 || read.frameHeight !== 640) {
              issues.push(`frame: esperado 640x640 · obtenido ${read.frameWidth}x${read.frameHeight}`);
            }
          }
          if (res.videoWidth !== 640 || res.videoHeight !== 640) {
            issues.push(`vídeo de prueba: esperado 640x640 · obtenido ${res.videoWidth}x${res.videoHeight}`);
          }
          if (read && !isErrorResult(read)) {
            console.log(`         ${read.placement} · ${Math.round(read.elapsedMs)}ms · corners ${fmtRect(read.corners)}`);
          }
          return issues;
        });

      // 2) Fotograma 1440x900 reducido a 1000px de lado mayor (625px de alto).
      const scaledRect = f01.expected.boardRect
        ? Object.fromEntries(
            Object.entries(f01.expected.boardRect).map(([k, v]) => [k, (v * 1000) / 1440]),
          )
        : null;
      const videoExpected = {
        ...f01.expected,
        width: 1000,
        height: 625,
        boardRect: scaledRect,
        boardTolerancePx: 12,
      };
      await runExtra(`recognizeVideoFrame(video 1440x900, { maxDim: 1000 }) sobre ${f01.id}`, () =>
        page.evaluate(
          ({ url }) => window.__visionHarness.recognizeVideoUrl(url, { recognize: { maxDim: 1000 } }),
          { url: fixtureUrl(f01.file) },
        ), (res) => {
          if (!res || res.__error) return [`error del harness: ${res?.__error ?? 'sin resultado'}`];
          const issues = evaluateRead(videoExpected, res.read).issues;
          const read = res.read;
          if (read && !isErrorResult(read)) {
            if (read.sourceWidth !== 1440 || read.sourceHeight !== 900) {
              issues.push(`sourceWidth/Height: esperado 1440x900 · obtenido ${read.sourceWidth}x${read.sourceHeight}`);
            }
            console.log(
              `         ${read.placement} · ${Math.round(read.elapsedMs)}ms · frame ${read.frameWidth}x${read.frameHeight} · source ${read.sourceWidth}x${read.sourceHeight} · corners ${fmtRect(read.corners)}`,
            );
          }
          if (res.videoWidth !== 1440 || res.videoHeight !== 900) {
            issues.push(`vídeo de prueba: esperado 1440x900 · obtenido ${res.videoWidth}x${res.videoHeight}`);
          }
          return issues;
        });

      // 3) Fotograma 1920x1200 (stream tipo 1080p+) con el maxDim por defecto (1600):
      //    el canvas interno queda en 1600x1000 y las esquinas deben estar en esas coordenadas.
      const bigRect = f01.expected.boardRect
        ? Object.fromEntries(
            Object.entries(f01.expected.boardRect).map(([k, v]) => [k, (v * 1600) / 1440]),
          )
        : null;
      const bigExpected = {
        ...f01.expected,
        width: 1600,
        height: 1000,
        boardRect: bigRect,
        boardTolerancePx: 12,
      };
      await runExtra(`recognizeVideoFrame(video 1920x1200, maxDim por defecto 1600) sobre ${f01.id}`, () =>
        page.evaluate(
          ({ url }) => window.__visionHarness.recognizeVideoUrl(url, { drawWidth: 1920, drawHeight: 1200 }),
          { url: fixtureUrl(f01.file) },
        ), (res) => {
          if (!res || res.__error) return [`error del harness: ${res?.__error ?? 'sin resultado'}`];
          const issues = evaluateRead(bigExpected, res.read).issues;
          const read = res.read;
          if (read && !isErrorResult(read)) {
            if (read.sourceWidth !== 1920 || read.sourceHeight !== 1200) {
              issues.push(`sourceWidth/Height: esperado 1920x1200 · obtenido ${read.sourceWidth}x${read.sourceHeight}`);
            }
            console.log(
              `         ${read.placement} · ${Math.round(read.elapsedMs)}ms · frame ${read.frameWidth}x${read.frameHeight} · source ${read.sourceWidth}x${read.sourceHeight} · corners ${fmtRect(read.corners)}`,
            );
          }
          if (res.videoWidth !== 1920 || res.videoHeight !== 1200) {
            issues.push(`vídeo de prueba: esperado 1920x1200 · obtenido ${res.videoWidth}x${res.videoHeight}`);
          }
          return issues;
        });

      // 4) <video> sin fotograma → null.
      await runExtra('recognizeVideoFrame(<video> sin fotograma) → null', () =>
        page.evaluate(() => window.__visionHarness.emptyVideoCheck()), (res) => {
          if (!res || res.__error) return [`error: ${res?.__error ?? 'sin resultado'}`];
          if (res.read !== null) return [`esperado null · obtenido ${JSON.stringify(res.read)}`];
          console.log(`         videoWidth=${res.videoWidth} → null`);
          return [];
        });
    } else if (skipVideo) {
      console.log('  (comprobaciones de vídeo omitidas con --no-video)');
    }

    // ---------------------------------------------------------------------
    // Build de producción: Vite build + servidor estático (rutas /ort/ y /models/)
    // ---------------------------------------------------------------------
    let prodResult = null;
    if (!flags.has('--no-prod')) {
      prodResult = await verifyProductionBundle(fixtures);
      const ok = prodResult.issues.length === 0;
      console.log('\nBuild de producción (vite build + servidor estático, rutas públicas /ort/ y /models/):');
      console.log(`  [${ok ? 'OK  ' : 'FAIL'}] bundle de producción reconoce fixtures con el modelo real`);
      for (const r of prodResult.info.results) {
        const read = r.read;
        if (read && !isErrorResult(read)) {
          console.log(
            `         ${r.id}: ${read.placement} · orient=${read.orientation} · reliable=${read.reliable} · ${Math.round(read.elapsedMs)}ms`,
          );
        }
      }
      const reqs = [...new Set(prodResult.info.requests)];
      console.log(`         peticiones de runtime: ${reqs.join('  ')}`);
      for (const issue of prodResult.issues) console.log(`         · ${issue}`);
      if (!ok) {
        extraFailures.push({ id: 'build de producción (Vite build + estáticos, /ort/)', issues: prodResult.issues });
      }
    }

    // ---------------------------------------------------------------------
    // Resumen
    // ---------------------------------------------------------------------
    const coreRows = rows.filter((r) => r.fixture.kind === 'core');
    const negativeRows = rows.filter((r) => r.fixture.kind === 'negative');
    const stressRows = rows.filter((r) => r.fixture.kind === 'stress');
    const timedCore = coreRows
      .map((r) => (r.read && !isErrorResult(r.read) ? r.read.elapsedMs : null))
      .filter((v) => typeof v === 'number');
    const avg = timedCore.length
      ? timedCore.reduce((a, b) => a + b, 0) / timedCore.length
      : null;
    const sorted = [...timedCore].sort((a, b) => a - b);
    const median = sorted.length ? sorted[Math.floor(sorted.length / 2)] : null;

    console.log('\nResumen:');
    console.log(
      `  Core: ${coreRows.filter((r) => r.status === 'OK  ').length}/${coreRows.length} OK` +
        `  ·  Negativo: ${negativeRows.filter((r) => r.status === 'OK  ').length}/${negativeRows.length} OK` +
        `  ·  Extras: ${extraFailures.length === 0 ? 'OK' : `${extraFailures.length} fallo(s)`}`,
    );
    if (coldMs != null) console.log(`  Primera lectura (fría, tras warmUp): ${Math.round(coldMs)} ms`);
    if (avg != null) {
      console.log(
        `  Tiempo por lectura core (caliente): media ${Math.round(avg)} ms · mediana ${Math.round(median)} ms · min ${Math.round(sorted[0])} ms · max ${Math.round(sorted[sorted.length - 1])} ms`,
      );
    }
    for (const stress of stressRows) {
      const read = stress.read;
      console.log('  Prueba de estrés (no bloquea):');
      if (read && !isErrorResult(read)) {
        console.log(
          `    ${stress.fixture.id}: placement ${read.placement === stress.fixture.expected.placement ? 'COINCIDE' : 'NO COINCIDE'} · ` +
            `orientation=${read.orientation} · reliable=${read.reliable} · plausible=${read.plausible} · ` +
            `min=${read.minConfidence.toFixed(3)} mean=${read.meanConfidence.toFixed(3)} · ${Math.round(read.elapsedMs)} ms`,
        );
        if (read.placement !== stress.fixture.expected.placement) {
          console.log(`      esperado: ${stress.fixture.expected.placement}`);
          console.log(`      obtenido: ${read.placement}`);
        }
      } else {
        console.log(`    ${stress.fixture.id}: ${isErrorResult(read) ? `ERROR ${read.__error}` : 'null (sin tablero)'}`);
      }
    }

    const diagnostics = [
      ...consoleErrors.map((t) => `console.error: ${t}`),
      ...pageErrors.map((t) => `pageerror: ${t}`),
      ...requestFailures.map((t) => `requestfailed: ${t}`),
    ];
    if (consoleWarnings.length) {
      console.log(`  Avisos de consola: ${consoleWarnings.length}${verbose ? '' : ' (usar --verbose para verlos)'}`);
      if (verbose) for (const w of consoleWarnings) console.log(`    warn: ${w}`);
    }
    if (diagnostics.length) {
      console.log(`  Diagnóstico del navegador (${diagnostics.length}):`);
      for (const d of diagnostics.slice(0, 20)) console.log(`    ${d}`);
    }

    const totalFailures = failures.length + extraFailures.length;
    if (totalFailures > 0) {
      console.log('\nFALLOS:');
      for (const f of [...failures, ...extraFailures]) {
        console.log(`  · ${f.id}`);
        for (const issue of f.issues) console.log(`      - ${issue}`);
      }
      console.log('\nResultado: FALLO');
      process.exitCode = 1;
    } else {
      console.log('\nResultado: OK — fixtures core, negativo y extras superados.');
      process.exitCode = 0;
    }
  } finally {
    try {
      if (browser) await browser.close();
    } catch {
      /* nada */
    }
    try {
      if (vite) await vite.close();
    } catch {
      /* nada */
    }
  }
}

main().catch((err) => {
  console.error('\nvision-check falló inesperadamente:');
  console.error(err && err.stack ? err.stack : err);
  process.exitCode = 1;
});
