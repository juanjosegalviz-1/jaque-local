# Jaque Local — contratos internos

App local (Node + React/Vite + Stockfish 19 nativo). Todo en español (UI) y TypeScript estricto.

## Estructura
- `server/index.mjs`: servidor Express (HTTP 3000 + HTTPS 3443), estáticos de `dist/`, `/api/info`, WebSocket `/ws/engine` (ws y wss).
- `server/engine.mjs`: clase que gestiona un proceso Stockfish por conexión y traduce UCI ↔ JSON.
- `src/types.ts`: tipos de dominio. **No cambiar sin avisar.**
- `src/lib/engine/protocol.ts`: mensajes WS. **No cambiar sin avisar.**
- `src/lib/chess/*`: lógica pura de ajedrez (testeable con vitest, sin DOM).
- `src/lib/vision/*`: reconocimiento de tablero con `@scoriiu/fenshot` + filtro de estabilidad.
- `src/lib/engine/client.ts`: cliente WebSocket con reconexión.
- `src/components/*`, `src/screens/*`, `src/state/*`: UI.
- `src/data/openings.json`: dataset de aperturas generado por `scripts/build-openings.mjs`.

## Convenciones de evaluación
- `EngineScore` del motor está SIEMPRE desde la perspectiva del lado que mueve (`fen` con turn).
- Utilidades en `src/lib/chess/analysis.ts` convierten a perspectiva blanca / jugador.
- `MATE_PAWN = 100` centipeones equivalentes para ordenar/mostrar barra.
- `scoreToWhitePawns(score, turn)`: cp → (turn==='w'? v : -v)/100; mate → ±(100 - |v|) aprox (para que mate más corto puntúe más alto).
- `scoreForPerspective(score, sideToMove, perspective)`: misma idea; para mostrar al usuario.

## Reconocimiento
- `@scoriiu/fenshot` `recognize(source)` devuelve `placement` (siempre leído con blancas abajo, ranks 8..1) + `corners` + `confidences` + `reliable` + `plausible`.
- `resolveOrientation(rawPlacement)` devuelve `placement` canónico (blancas abajo) y `orientation` (`"white"` si el tablero se ve con blancas abajo, `"black"` si está volteado).
- La orientación del tablero = color del jugador humano en la mayoría de sitios. En modo `auto`, `playerSide = orientation === 'black' ? 'b' : 'w'`.

## Protocolo motor
Cliente→Servidor: `configure`, `analyze {fen,multiPv,depth,movetimeMs?}`, `stop`, `ping`.
Servidor→Cliente: `ready`, `analysis {fen,depth,seldepth,multipv,score,nodes,nps,timeMs,pv}`, `bestmove {fen,bestmove,ponder}`, `stopped`, `error`, `pong`.
El servidor descarta la búsqueda anterior (stop + esperar bestmove) antes de lanzar la nueva; el cliente puede enviar analyze con frecuencia (último gana). `movetimeMs` fija un presupuesto máximo de tiempo: el servidor envía `stop` al agotarlo y un watchdog de 0,9 s reinicia Stockfish si no llega `bestmove`. Presupuestos por nivel: rápido 450 ms (d18), equilibrado 1200 ms (d26), máxima 4200 ms (d36).

## Overlay de escritorio (solo loopback)
- `POST /api/overlay/start` → lanza `overlay/overlay.py` (Python + Tkinter) y devuelve `{ok,pid}` o `{ok:false,error}`.
- `POST /api/overlay/stop` → cierra el proceso y limpia el estado.
- `POST /api/overlay/state` `{active, board:{x0,y0,x1,y1}|null, orientation, move:{from,to,tone,title,evalText,evalTone}|null, status, title}` → estado normalizado que consume el overlay.
- `GET /api/overlay/state` → último estado + `ageMs` + `running`; el overlay se cierra si `ageMs > 6500`.
- `GET /api/overlay/status` → `{running, pid, error, ageMs, scriptAvailable}`.
- El overlay usa `WS_EX_LAYERED|WS_EX_TRANSPARENT|WS_EX_NOACTIVATE|WS_EX_TOPMOST` (click-through) y `SetWindowDisplayAffinity(hwnd, WDA_EXCLUDEFROMCAPTURE)` para ser invisible a la captura de pantalla.
