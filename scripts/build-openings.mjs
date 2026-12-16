#!/usr/bin/env node
/**
 * Genera src/data/openings.json a partir del dataset de aperturas de Lichess
 * (https://github.com/lichess-org/chess-openings, CC0).
 *
 * Uso: node scripts/build-openings.mjs
 * Cuando no hay red y ya existe el JSON, conserva el existente y sale con 0.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Chess } from 'chess.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..');
const OUT_PATH = resolve(ROOT, 'src', 'data', 'openings.json');
const BASE_URL = 'https://raw.githubusercontent.com/lichess-org/chess-openings/master';
const FILES = ['a.tsv', 'b.tsv', 'c.tsv', 'd.tsv', 'e.tsv'];
const SOURCE = 'lichess-org/chess-openings (CC0)';
const FETCH_TIMEOUT_MS = 30_000;

/** Parsea una línea TSV admitiendo campos entrecomillados ("..." con "" como escape). */
function parseTsvLine(line) {
  const fields = [];
  const n = line.length;
  let i = 0;
  for (;;) {
    let value = '';
    if (line[i] === '"') {
      i += 1;
      while (i < n) {
        const ch = line[i];
        if (ch === '"') {
          if (line[i + 1] === '"') {
            value += '"';
            i += 2;
            continue;
          }
          i += 1;
          break;
        }
        value += ch;
        i += 1;
      }
      while (i < n && line[i] !== '\t') {
        value += line[i];
        i += 1;
      }
    } else {
      const start = i;
      while (i < n && line[i] !== '\t') i += 1;
      value = line.slice(start, i);
    }
    fields.push(value);
    if (i < n && line[i] === '\t') {
      i += 1;
      continue;
    }
    break;
  }
  return fields;
}

/** Parsea un TSV completo: quita BOM, normaliza CRLF y verifica las columnas eco/name/pgn. */
function parseTsv(text, label) {
  const clean = text.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r\n|\n|\r/);
  const rows = [];

  let headerChecked = false;
  let idxEco = 0;
  let idxName = 1;
  let idxPgn = 2;

  for (let ln = 0; ln < lines.length; ln += 1) {
    const raw = lines[ln];
    if (raw.trim() === '') continue;
    const fields = parseTsvLine(raw);

    if (!headerChecked) {
      headerChecked = true;
      const lower = fields.map((f) => f.trim().toLowerCase());
      if (lower[0] === 'eco' && lower.includes('name') && lower.includes('pgn')) {
        idxEco = lower.indexOf('eco');
        idxName = lower.indexOf('name');
        idxPgn = lower.indexOf('pgn');
        continue;
      }
    }

    const eco = (fields[idxEco] ?? '').trim();
    const name = (fields[idxName] ?? '').trim();
    // Si hubiera columnas extra por tabulaciones sin entrecomillar, el PGN es la última.
    const pgnFields = fields.slice(idxPgn);
    const pgn = pgnFields.join(' ').trim();
    if (!eco || !name || !pgn) continue;
    rows.push({ eco, name, pgn, line: ln + 1, label });
  }

  if (!headerChecked) {
    throw new Error(`${label}: archivo vacío`);
  }
  return rows;
}

/** Convierte un PGN (SAN con números de jugada) en FEN usando chess.js. */
function pgnToFen(pgn) {
  const chess = new Chess();
  try {
    chess.loadPgn(pgn);
    const history = chess.history();
    if (history.length > 0) {
      return { fen: chess.fen(), plies: history.length, method: 'loadPgn' };
    }
  } catch {
    // Se intenta el análisis manual de tokens SAN.
  }

  const manual = new Chess();
  const cleaned = pgn
    .replace(/\{[^}]*\}/g, ' ')
    .replace(/;[^\n]*/g, ' ')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\$\d+/g, ' ')
    .replace(/\d+\.(?:\.\.)?/g, ' ')
    .replace(/[!?]+/g, ' ');
  const tokens = cleaned.split(/\s+/).filter(Boolean);
  let applied = 0;
  for (const token of tokens) {
    if (/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token)) break;
    try {
      manual.move(token);
    } catch {
      return { fen: null, plies: applied, method: 'failed' };
    }
    applied += 1;
  }
  if (applied === 0) return { fen: null, plies: 0, method: 'failed' };
  return { fen: manual.fen(), plies: applied, method: 'manual' };
}

function epdFromFen(fen) {
  return fen.split(' ').slice(0, 4).join(' ');
}

async function fetchText(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
  return res.text();
}

/** a es "mejor" que b para el mismo EPD: más jugadas, luego PGN más largo, luego nombre A-Z. */
function isBetter(a, b) {
  if (a.plies !== b.plies) return a.plies > b.plies;
  if (a.pgn.length !== b.pgn.length) return a.pgn.length > b.pgn.length;
  if (a.name !== b.name) return a.name < b.name;
  return a.eco < b.eco;
}

function readExisting() {
  if (!existsSync(OUT_PATH)) return null;
  try {
    const parsed = JSON.parse(readFileSync(OUT_PATH, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.byEpd && typeof parsed.byEpd === 'object') {
      return parsed;
    }
  } catch {
    // JSON corrupto: se tratará como inexistente.
  }
  return null;
}

function writeAtomically(json) {
  mkdirSync(dirname(OUT_PATH), { recursive: true });
  const tmp = `${OUT_PATH}.tmp`;
  writeFileSync(tmp, json, 'utf8');
  renameSync(tmp, OUT_PATH);
}

async function main() {
  let rows;
  try {
    const parts = await Promise.all(
      FILES.map(async (file) => {
        const text = await fetchText(`${BASE_URL}/${file}`);
        return parseTsv(text, file);
      }),
    );
    rows = parts.flat();
  } catch (err) {
    console.warn(`[openings] No se pudo descargar el dataset de Lichess: ${err?.message ?? err}`);
    const existing = readExisting();
    if (existing) {
      const n = existing.byEpd ? Object.keys(existing.byEpd).length : 0;
      console.warn(`[openings] Se conserva el JSON existente (${n} entradas) en src/data/openings.json.`);
      process.exit(0);
    }
    console.error('[openings] No existe src/data/openings.json; ejecuta el script con conexión a red.');
    process.exit(1);
  }

  const stats = { rows: rows.length, loadPgn: 0, manual: 0, failed: 0 };
  const best = new Map(); // epd -> { eco, name, pgn, plies }
  const failures = [];

  for (const row of rows) {
    const { fen, plies, method } = pgnToFen(row.pgn);
    if (!fen) {
      stats.failed += 1;
      failures.push(row);
      continue;
    }
    stats[method] += 1;
    const epd = epdFromFen(fen);
    const candidate = { eco: row.eco, name: row.name, pgn: row.pgn, plies };
    const current = best.get(epd);
    if (!current || isBetter(candidate, current)) {
      best.set(epd, candidate);
    }
  }

  if (failures.length > 0) {
    console.warn(`[openings] ${failures.length} línea(s) no se pudieron interpretar como PGN válido:`);
    for (const f of failures.slice(0, 10)) {
      console.warn(`  - ${f.label}:${f.line} [${f.eco}] ${f.name} :: ${f.pgn}`);
    }
  }

  if (best.size === 0) {
    console.error('[openings] El dataset está vacío o no se pudo interpretar ninguna apertura.');
    process.exit(1);
  }

  // Salida determinista: claves EPD ordenadas y sólo los campos eco/name/pgn.
  const byEpd = {};
  for (const epd of [...best.keys()].sort()) {
    const { eco, name, pgn } = best.get(epd);
    byEpd[epd] = { eco, name, pgn };
  }

  const existing = readExisting();
  const sameContent =
    existing &&
    existing.source === SOURCE &&
    typeof existing.generatedAt === 'string' &&
    JSON.stringify(existing.byEpd) === JSON.stringify(byEpd);
  const generatedAt = sameContent ? existing.generatedAt : new Date().toISOString();

  const payload = {
    source: SOURCE,
    generatedAt,
    count: Object.keys(byEpd).length,
    byEpd,
  };
  const json = JSON.stringify(payload);
  writeAtomically(json);

  console.log(`[openings] Filas leídas: ${stats.rows} (loadPgn: ${stats.loadPgn}, manual: ${stats.manual}, fallidas: ${stats.failed})`);
  console.log(`[openings] Posiciones únicas (EPD): ${payload.count}`);
  console.log(`[openings] Escrito src/data/openings.json (${(Buffer.byteLength(json, 'utf8') / 1024).toFixed(1)} KiB)${sameContent ? ' — sin cambios de contenido' : ''}`);
}

main().catch((err) => {
  console.error('[openings] Error inesperado:', err);
  process.exit(1);
});
