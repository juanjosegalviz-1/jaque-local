import { chromium } from '@playwright/test';
import { Chess } from 'chess.js';
import fs from 'node:fs';
import path from 'node:path';

const outDir = path.resolve('tests/fixtures/live');
fs.mkdirSync(outDir, { recursive: true });
const pieceFiles = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP'];
const pieceData = Object.fromEntries(
  pieceFiles.map((p) => [p, `data:image/svg+xml;base64,${fs.readFileSync(path.resolve(`public/pieces/maestro/${p}.svg`)).toString('base64')}`]),
);

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
function renderBoard(fen, orientation) {
  const chess = new Chess(fen);
  const board = chess.board();
  const cells = [];
  const dark = orientation === 'black' ? '#94a8ba' : '#3f6f5a';
  const light = orientation === 'black' ? '#d5dee6' : '#ebe6d6';
  for (let dr = 0; dr < 8; dr++) {
    for (let dc = 0; dc < 8; dc++) {
      const rankIdx = orientation === 'white' ? dr : 7 - dr;
      const fileIdx = orientation === 'white' ? dc : 7 - dc;
      const piece = board[rankIdx][fileIdx];
      const square = `${FILES[fileIdx]}${8 - rankIdx}`;
      const isLight = (fileIdx + rankIdx) % 2 === 0;
      const showRank = dc === 0;
      const showFile = dr === 7;
      const coordColor = isLight ? '#3f6f5a' : '#ebe6d6';
      const img = piece ? `<img src="${pieceData[piece.color + piece.type.toUpperCase()]}" style="width:88%;height:88%;object-fit:contain;position:relative;z-index:2;filter:drop-shadow(0 2px 2px rgba(0,0,0,.3))">` : '';
      cells.push(`<div style="position:relative;display:flex;align-items:center;justify-content:center;background:${isLight ? light : dark}">
        ${img}
        ${showRank ? `<span style="position:absolute;top:5%;left:7%;font:700 13px monospace;color:${coordColor};z-index:3">${8 - rankIdx}</span>` : ''}
        ${showFile ? `<span style="position:absolute;bottom:5%;right:7%;font:700 13px monospace;color:${coordColor};z-index:3">${FILES[fileIdx]}</span>` : ''}
      </div>`);
    }
  }
  return `<div style="display:grid;grid-template-columns:repeat(8,1fr);grid-template-rows:repeat(8,1fr);width:720px;height:720px">${cells.join('')}</div>`;
}

function pageHtml(fen, orientation, moveLabel, flipped) {
  return `<!doctype html><html><body style="margin:0;width:1440px;height:900px;background:linear-gradient(135deg,#121614,#0b0e0d);font-family:Segoe UI,Arial,sans-serif;color:#e8e6dd;overflow:hidden">
    <div style="position:absolute;left:0;top:0;width:220px;height:900px;background:#0c100e;border-right:1px solid rgba(255,255,255,.06);padding:26px 22px;box-sizing:border-box">
      <div style="font-size:26px;font-weight:700;color:#c8f56a">Chess<span style="color:#eee">Arena</span></div>
      <div style="margin-top:34px;font-size:13px;color:#aab4ae;line-height:2.2">Jugar<br><span style="color:#c8f56a">En directo</span><br>Puzzles<br>Clasificación<br>Aprender</div>
    </div>
    <div style="position:absolute;left:220px;top:0;width:1220px;height:900px">
      <div style="position:absolute;left:110px;top:32px;font-size:14px;color:#98a39d;letter-spacing:.08em;text-transform:uppercase">Partida rápida · 10 + 0</div>
      <div style="position:absolute;left:208px;top:58px;width:720px;display:flex;justify-content:space-between;align-items:center">
        <div style="display:flex;align-items:center;gap:10px"><div style="width:32px;height:32px;border-radius:8px;background:#2a3530;display:grid;place-items:center;font-weight:700">${flipped ? 'Tú' : 'Rival'}</div><b style="font-size:15px">${flipped ? 'Tú (Negras)' : 'Rival (Negras)'}</b></div>
        <div style="font:600 15px monospace;color:#aab4ae">05:00</div>
      </div>
      <div style="position:absolute;left:140px;top:110px">${renderBoard(fen, orientation)}</div>
      <div style="position:absolute;left:208px;top:844px;width:720px;display:flex;justify-content:space-between;align-items:center">
        <div style="display:flex;align-items:center;gap:10px"><div style="width:32px;height:32px;border-radius:8px;background:#c8f56a;color:#10160a;display:grid;place-items:center;font-weight:700">${flipped ? 'Rival' : 'Tú'}</div><b style="font-size:15px">${flipped ? 'Rival (Blancas)' : 'Tú (Blancas)'}</b></div>
        <div style="font:600 15px monospace;color:#aab4ae">05:00</div>
      </div>
      <div style="position:absolute;left:1120px;top:110px;width:250px;height:720px;background:#111713;border:1px solid rgba(255,255,255,.07);border-radius:16px;padding:18px;box-sizing:border-box">
        <div style="font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#75817b">Movimientos</div>
        <div style="margin-top:14px;font:500 14px monospace;color:#c7d0ca;line-height:2">${moveLabel}</div>
        <div style="position:absolute;left:18px;right:18px;bottom:18px;padding:12px;border-radius:10px;background:rgba(200,245,106,.08);border:1px solid rgba(200,245,106,.16);font-size:12px;color:#aab4ae;line-height:1.5">Sala local de prueba.<br>La app de Jaque leerá este tablero.</div>
      </div>
    </div>
  </body></html>`;
}

const moves = ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'd3', 'Nf6'];
const chess = new Chess();
const states = [{ fen: chess.fen(), label: '' }];
let label = '';
for (let i = 0; i < moves.length; i++) {
  chess.move(moves[i]);
  label += `${i % 2 === 0 ? `${Math.floor(i / 2) + 1}. ` : ''}${moves[i]} `;
  states.push({ fen: chess.fen(), label: label.trim() });
}

const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
for (const orientation of ['white', 'black']) {
  for (let i = 0; i < states.length; i++) {
    await page.setContent(pageHtml(states[i].fen, orientation, states[i].label || '—', orientation === 'black'), { waitUntil: 'load' });
    await page.screenshot({ path: path.join(outDir, `${orientation}-${String(i).padStart(2, '0')}.png`) });
  }
}
fs.writeFileSync(
  path.join(outDir, 'manifest.json'),
  JSON.stringify({ moves, states, orientations: ['white', 'black'], viewport: { width: 1440, height: 900 }, boardRect: { x: 360, y: 110, width: 720, height: 720 } }, null, 2),
);
await browser.close();
console.log('Generados', states.length * 2, 'fotogramas en', outDir);
