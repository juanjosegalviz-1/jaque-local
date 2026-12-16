@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Jaque Local

if not exist node_modules (
  echo Instalando dependencias por primera vez...
  call npm install --no-audit --no-fund || goto :error
)

if not exist public\models\chess-tiles-v2.onnx call npm run setup:assets || goto :error
if not exist public\ort\ort-wasm-simd-threaded.wasm call npm run setup:assets || goto :error

if not exist dist (
  echo Compilando la interfaz...
  call npm run build || goto :error
)

if not exist engine\stockfish.exe (
  echo Descargando Stockfish 19...
  call npm run setup:engine || goto :error
)

echo.
echo Iniciando Jaque Local. El navegador se abrirá automáticamente.
echo Para detener el servidor pulsa Ctrl+C en esta ventana.
echo.
node server/index.mjs
if errorlevel 1 goto :error
goto :eof

:error
echo.
echo No se pudo iniciar Jaque Local. Revisa el mensaje anterior.
pause
