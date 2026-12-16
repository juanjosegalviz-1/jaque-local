@echo off
setlocal
pushd "%~dp0"
title Jaque Local

where node >nul 2>nul
if errorlevel 1 (
  echo No se encontro Node.js. Instala Node.js 20 o superior desde https://nodejs.org y vuelve a intentarlo.
  goto :error
)

if not exist node_modules (
  echo Instalando dependencias por primera vez...
  call npm install --no-audit --no-fund
  if errorlevel 1 goto :error
)

if not exist public\models\chess-tiles-v2.onnx (
  call npm run setup:assets
  if errorlevel 1 goto :error
)
if not exist public\ort\ort-wasm-simd-threaded.wasm (
  call npm run setup:assets
  if errorlevel 1 goto :error
)

if not exist dist (
  echo Compilando la interfaz...
  call npm run build
  if errorlevel 1 goto :error
)

if not exist engine\stockfish.exe (
  echo Descargando Stockfish 19...
  call npm run setup:engine
  if errorlevel 1 goto :error
)

echo.
echo Iniciando Jaque Local. La ventana de la aplicacion se abrira automaticamente.
echo Para detener el servidor pulsa Ctrl+C en esta ventana.
echo.
node server/index.mjs
if errorlevel 1 goto :error
popd
endlocal
exit /b 0

:error
echo.
echo No se pudo iniciar Jaque Local. Revisa el mensaje anterior.
pause
popd
endlocal
exit /b 1
