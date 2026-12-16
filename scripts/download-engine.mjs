#!/usr/bin/env node
/* scripts/download-engine.mjs — Descarga Stockfish 19 oficial desde GitHub y lo instala en engine/.
 *
 * Uso:
 *   node scripts/download-engine.mjs           (omite la descarga si engine/stockfish[.exe] ya existe)
 *   node scripts/download-engine.mjs --force   (vuelve a descargar e instalar)
 *
 * Plataformas: Windows (x64/arm64), Linux (x64/arm64), macOS (x64/arm64).
 * Solo usa módulos nativos de Node + herramientas del sistema (tar / unzip / PowerShell Expand-Archive).
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE_DIR = path.join(ROOT, 'engine');
const IS_WIN = process.platform === 'win32';
const BINARY_NAME = IS_WIN ? 'stockfish.exe' : 'stockfish';
const TARGET_BINARY = path.join(ENGINE_DIR, BINARY_NAME);
const TARGET_LICENSE = path.join(ENGINE_DIR, 'Stockfish-Copying.txt');

const RELEASE_TAG = 'sf_19';
const RELEASE_BASE = `https://github.com/official-stockfish/Stockfish/releases/download/${RELEASE_TAG}`;

/** Nombres reales de los assets del release sf_19 en official-stockfish/Stockfish. */
const ASSETS = {
  'win32-x64': 'stockfish-windows-x86-64-universal.zip',
  'win32-arm64': 'stockfish-windows-arm64-universal.zip',
  'linux-x64': 'stockfish-linux-x86-64-universal.tar.gz',
  'linux-arm64': 'stockfish-linux-arm64-universal.tar.gz',
  'darwin-x64': 'stockfish-macos-universal.tar.gz',
  'darwin-arm64': 'stockfish-macos-universal.tar.gz',
};

export function getAssetName(platform = process.platform, arch = process.arch) {
  return ASSETS[`${platform}-${arch}`] ?? null;
}

function rel(filePath) {
  return path.relative(ROOT, filePath).split(path.sep).join('/');
}

function printHelp() {
  console.log(`Uso: node scripts/download-engine.mjs [--force]

Descarga Stockfish 19 (release oficial sf_19) y lo instala en engine/:
  - engine/${BINARY_NAME}              binario ejecutable
  - engine/Stockfish-Copying.txt       licencia GPLv3 del motor

Opciones:
  --force, -f   Vuelve a descargar e instalar aunque el binario ya exista.
  --help,  -h   Muestra esta ayuda.

También puedes definir STOCKFISH_PATH para usar otro binario ya instalado.`);
}

/* -------------------------------------------------------------------------- */
/* Descarga                                                                   */
/* -------------------------------------------------------------------------- */

async function download(url, dest) {
  let response;
  try {
    response = await fetch(url, {
      redirect: 'follow',
      headers: { 'User-Agent': `jaque-local-setup/1.0 (${process.platform}; ${process.arch})` },
    });
  } catch (err) {
    throw new Error(`No se pudo conectar con GitHub para descargar ${url}: ${err.message}`);
  }
  if (!response.ok || !response.body) {
    throw new Error(`La descarga falló (HTTP ${response.status} ${response.statusText || ''}) desde ${url}`.trim());
  }

  const total = Number(response.headers.get('content-length')) || 0;
  let received = 0;
  let lastReport = 0;
  const startedAt = Date.now();
  const isTty = Boolean(process.stdout.isTTY);

  const report = (force = false) => {
    const now = Date.now();
    if (!force && now - lastReport < 300) return;
    lastReport = now;
    const seconds = Math.max(0.001, (now - startedAt) / 1000);
    const speed = (received / 1048576 / seconds).toFixed(1);
    const mb = (received / 1048576).toFixed(1);
    const line = total > 0
      ? `  Descargando... ${((received / total) * 100).toFixed(0).padStart(3)}% (${mb}/${(total / 1048576).toFixed(1)} MB, ${speed} MB/s)`
      : `  Descargando... ${mb} MB (${speed} MB/s)`;
    if (isTty) process.stdout.write(`\r${line}   `);
    else console.log(line);
  };

  const counter = new Transform({
    transform(chunk, _encoding, callback) {
      received += chunk.length;
      report(false);
      callback(null, chunk);
    },
  });

  await pipeline(Readable.fromWeb(response.body), counter, fs.createWriteStream(dest));

  if (isTty) process.stdout.write(`\r${' '.repeat(78)}\r`);
  const finalMb = (received / 1048576).toFixed(1);
  console.log(`  Descarga completada: ${finalMb} MB en ${((Date.now() - startedAt) / 1000).toFixed(1)} s.`);
  if (total > 0 && received !== total) {
    throw new Error(`Descarga incompleta: se recibieron ${received} de ${total} bytes.`);
  }
}

/* -------------------------------------------------------------------------- */
/* Extracción                                                                 */
/* -------------------------------------------------------------------------- */

function runTar(args) {
  const result = spawnSync('tar', args, { encoding: 'utf8', windowsHide: true });
  if (result.error) throw new Error(`No se pudo ejecutar "tar": ${result.error.message}`);
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || '').trim() || `código de salida ${result.status}`;
    throw new Error(`"tar ${args.join(' ')}" falló: ${detail}`);
  }
}

function hasExtractedFiles(dir) {
  try {
    return walkFiles(dir).length > 0;
  } catch {
    return false;
  }
}

/** Alternativa en Windows: Expand-Archive de PowerShell (con -ErrorAction Stop y verificación). */
function extractWithPowerShell(archivePath, destDir) {
  const quote = (p) => `'${p.replace(/'/g, "''")}'`;
  const command = `$ErrorActionPreference = 'Stop'; Expand-Archive -LiteralPath ${quote(archivePath)} -DestinationPath ${quote(destDir)} -Force`;
  const ps = spawnSync('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', command], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (ps.error) return { ok: false, detail: ps.error.message };
  if (ps.status !== 0) {
    return { ok: false, detail: ((ps.stderr || ps.stdout || '').trim() || `código ${ps.status}`).slice(0, 300) };
  }
  // Expand-Archive puede devolver código 0 tras un error no terminante: comprobar que extrajo algo.
  if (!hasExtractedFiles(destDir)) {
    return { ok: false, detail: ((ps.stderr || '').trim() || 'Expand-Archive no extrajo archivos').slice(0, 300) };
  }
  return { ok: true };
}

function extractArchive(archivePath, destDir) {
  const isZip = archivePath.toLowerCase().endsWith('.zip');

  if (IS_WIN) {
    // Windows 10 1803+ incluye bsdtar (`tar`), que extrae tanto .zip como .tar.gz sin depender
    // de PowerShell (Expand-Archive falla si el módulo Archive de PS7 está en PSModulePath).
    try {
      runTar([isZip ? '-xf' : '-xzf', archivePath, '-C', destDir]);
      if (hasExtractedFiles(destDir)) return;
    } catch (err) {
      if (!isZip) throw err;
      console.warn(`  tar falló (${err.message.slice(0, 240)}); intentando con PowerShell Expand-Archive...`);
    }
    if (isZip) {
      const ps = extractWithPowerShell(archivePath, destDir);
      if (ps.ok) return;
      throw new Error(`No se pudo extraer el paquete .zip: ${ps.detail}`);
    }
    throw new Error('No se pudo extraer el paquete descargado con tar.');
  }

  if (isZip) {
    const result = spawnSync('unzip', ['-o', '-q', archivePath, '-d', destDir], { encoding: 'utf8' });
    if (result.error) {
      throw new Error('Se necesita el comando "unzip" para extraer este paquete .zip.');
    }
    if (result.status !== 0) {
      throw new Error(`unzip falló: ${(result.stderr || result.stdout || '').trim() || `código ${result.status}`}`);
    }
  } else {
    runTar(['-xzf', archivePath, '-C', destDir]);
  }
  if (!hasExtractedFiles(destDir)) throw new Error('La extracción del paquete no produjo archivos.');
}

/* -------------------------------------------------------------------------- */
/* Localizar binario y licencia                                               */
/* -------------------------------------------------------------------------- */

function walkFiles(dir, depth = 0, acc = []) {
  if (depth > 6) return acc;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return acc;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, depth + 1, acc);
    else if (entry.isFile()) acc.push(full);
  }
  return acc;
}

function pickLargest(files) {
  let best = null;
  let bestSize = -1;
  for (const file of files) {
    try {
      const { size } = fs.statSync(file);
      if (size > bestSize) {
        best = file;
        bestSize = size;
      }
    } catch {
      /* ignorar */
    }
  }
  return best;
}

/**
 * Localiza el ejecutable dentro del árbol extraído. Los paquetes "universal" pueden traer
 * el binario con distintos nombres; se prefiere el nombre exacto (stockfish[.exe]) y, si hay
 * varios, el de mayor tamaño (la variante universal suele incluir todas las instrucciones).
 */
function findEngineBinary(dir) {
  const files = walkFiles(dir);
  const exactNames = IS_WIN ? ['stockfish.exe'] : ['stockfish'];
  const exact = files.filter((f) => exactNames.includes(path.basename(f).toLowerCase()));
  if (exact.length > 0) return pickLargest(exact);

  const named = files.filter((f) => {
    const base = path.basename(f).toLowerCase();
    if (IS_WIN) return base.endsWith('.exe') && base.includes('stockfish');
    try {
      const st = fs.statSync(f);
      return base.includes('stockfish') && (st.mode & 0o111) !== 0 && !/\.(txt|md|json|yml|yaml|sh)$/.test(base);
    } catch {
      return false;
    }
  });
  if (named.length > 0) return pickLargest(named);

  // Último recurso: un ejecutable grande (los binarios de Stockfish pesan decenas de MB).
  const executables = files.filter((f) => {
    const base = path.basename(f).toLowerCase();
    try {
      const st = fs.statSync(f);
      if (st.size < 5 * 1024 * 1024) return false;
      if (IS_WIN) return base.endsWith('.exe');
      return (st.mode & 0o111) !== 0;
    } catch {
      return false;
    }
  });
  return pickLargest(executables);
}

function findLicense(dir) {
  const files = walkFiles(dir);
  const preferred = ['copying.txt', 'stockfish-copying.txt', 'license.txt', 'license', 'copying', 'license.md'];
  for (const name of preferred) {
    const match = files.find((f) => path.basename(f).toLowerCase() === name);
    if (match) return match;
  }
  return files.find((f) => /^(copying|licen[cs]e)/i.test(path.basename(f))) ?? null;
}

/* -------------------------------------------------------------------------- */
/* Instalación                                                                */
/* -------------------------------------------------------------------------- */

function installBinary(sourcePath) {
  const tempTarget = `${TARGET_BINARY}.download-${process.pid}`;
  try {
    fs.copyFileSync(sourcePath, tempTarget);
    if (!IS_WIN) fs.chmodSync(tempTarget, 0o755);
    // Renombrar es atómico dentro del mismo volumen. En Windows falla si el motor está en uso.
    fs.renameSync(tempTarget, TARGET_BINARY);
    if (!IS_WIN) fs.chmodSync(TARGET_BINARY, 0o755);
  } catch (err) {
    try {
      fs.rmSync(tempTarget, { force: true });
    } catch {
      /* ignorar */
    }
    if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES')) {
      throw new Error(`No se pudo reemplazar ${rel(TARGET_BINARY)} (¿está el servidor en ejecución?). Cierra Jaque Local y vuelve a intentarlo. Detalle: ${err.message}`);
    }
    throw err;
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.includes('-h')) {
    printHelp();
    return;
  }
  const force = args.includes('--force') || args.includes('-f');

  console.log('Jaque Local — instalador del motor Stockfish 19');
  console.log(`Plataforma detectada: ${process.platform}/${process.arch}`);

  const asset = getAssetName();
  if (!asset) {
    console.error(`Plataforma no soportada: ${process.platform}/${process.arch}.`);
    console.error('Puedes descargar Stockfish 19 manualmente y definir la variable STOCKFISH_PATH.');
    process.exitCode = 1;
    return;
  }

  if (fs.existsSync(TARGET_BINARY) && !force) {
    console.log(`El motor ya está instalado en ${rel(TARGET_BINARY)} (${(fs.statSync(TARGET_BINARY).size / 1048576).toFixed(1)} MB).`);
    console.log('Usa --force para volver a descargarlo.');
    return;
  }

  fs.mkdirSync(ENGINE_DIR, { recursive: true });
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jaque-stockfish-'));
  const archivePath = path.join(tmpDir, asset);
  const extractDir = path.join(tmpDir, 'extract');
  fs.mkdirSync(extractDir, { recursive: true });

  try {
    const url = `${RELEASE_BASE}/${asset}`;
    console.log(`Descargando Stockfish 19 desde GitHub:\n  ${url}`);
    await download(url, archivePath);

    console.log('Extrayendo el paquete...');
    extractArchive(archivePath, extractDir);

    console.log('Buscando el binario y la licencia...');
    const binary = findEngineBinary(extractDir);
    if (!binary) throw new Error('No se encontró el binario de Stockfish dentro del paquete descargado.');
    const license = findLicense(extractDir);

    installBinary(binary);
    console.log(`  Binario instalado: ${rel(TARGET_BINARY)} (${(fs.statSync(TARGET_BINARY).size / 1048576).toFixed(1)} MB)`);

    if (license) {
      fs.copyFileSync(license, TARGET_LICENSE);
      console.log(`  Licencia copiada:  ${rel(TARGET_LICENSE)}`);
    } else if (!fs.existsSync(TARGET_LICENSE)) {
      console.warn('  Aviso: el paquete no incluía archivo de licencia (Copying.txt).');
    }

    console.log('');
    console.log('Stockfish 19 instalado correctamente. Ya puedes ejecutar "npm start".');
    if (process.platform === 'darwin') {
      console.log('Nota (macOS): si Gatekeeper bloquea el binario, permítelo en Ajustes > Privacidad y seguridad.');
    }
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      /* la carpeta temporal se deja si está en uso; no es crítico */
    }
  }
}

const isMain = (() => {
  if (!process.argv[1]) return false;
  try {
    const self = fs.realpathSync(fileURLToPath(import.meta.url));
    const entry = fs.realpathSync(process.argv[1]);
    return IS_WIN ? self.toLowerCase() === entry.toLowerCase() : self === entry;
  } catch {
    return path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);
  }
})();

if (isMain) {
  main().catch((err) => {
    console.error(`\nError: ${err?.message || err}`);
    process.exitCode = 1;
  });
}
