#!/usr/bin/env node
/* Copia los recursos locales de reconocimiento (modelo ONNX + runtime WASM) y
 * verifica que los sets de piezas estén completos. No descarga nada en tiempo
 * de ejecución de la app: solo prepara `public/` durante la instalación. */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const pub = path.join(root, 'public');

function copy(from, to, label) {
  if (!fs.existsSync(from)) {
    console.error(`[assets] Falta ${from}. Ejecuta "npm install" primero.`);
    process.exitCode = 1;
    return;
  }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to);
  const size = fs.statSync(to).size;
  console.log(`[assets] ${label}: ${(size / 1024 / 1024).toFixed(2)} MB`);
}

copy(
  path.join(root, 'node_modules/@scoriiu/fenshot/model/chess-tiles-v2.onnx'),
  path.join(pub, 'models/chess-tiles-v2.onnx'),
  'Modelo de piezas (fenshot)',
);
for (const file of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  copy(path.join(root, 'node_modules/onnxruntime-web/dist', file), path.join(pub, 'ort', file), `ONNX Runtime · ${file}`);
}

const pieces = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP'];
const sets = ['maestro', 'cburnett'];
let missingPieces = 0;
for (const set of sets) {
  for (const piece of pieces) {
    const dest = path.join(pub, 'pieces', set, `${piece}.svg`);
    if (fs.existsSync(dest)) continue;
    const url = `https://raw.githubusercontent.com/lichess-org/lila/master/public/piece/${set}/${piece}.svg`;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
      console.log(`[assets] Pieza descargada: ${set}/${piece}.svg`);
    } catch (err) {
      missingPieces += 1;
      console.error(`[assets] No se pudo obtener ${set}/${piece}.svg: ${err.message}`);
    }
  }
}
if (missingPieces > 0) {
  console.error(`[assets] Faltan ${missingPieces} piezas. Revisa tu conexión y vuelve a ejecutar "npm run setup:assets".`);
  process.exitCode = 1;
} else if (!process.exitCode) {
  console.log('[assets] Recursos locales listos: modelo, runtime WASM y piezas.');
}
