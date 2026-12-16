# Créditos y licencias de terceros

Jaque Local integra componentes libres y gratuitos. Todos se ejecutan en tu equipo; no hay servicios de pago ni claves API.

| Componente | Uso | Licencia / autoría |
|---|---|---|
| **Stockfish 19** | Motor de ajedrez local (UCI) | GPLv3 — The Stockfish developers. Texto completo en `engine/Stockfish-Copying.txt`. Código fuente: https://github.com/official-stockfish/Stockfish |
| **@scoriiu/fenshot** | Detección de tablero y clasificación de piezas en el navegador | MIT — Kibitzo / fenshot (https://github.com/scoriiu/fenshot). El algoritmo de detección deriva de tensorflow_chessbot (MIT, Elucidation). |
| **ONNX Runtime Web** | Ejecución WASM local del modelo de piezas | MIT — Microsoft |
| **chess.js** | Reglas, FEN, PGN y SAN | BSD-2-Clause — Jeff Hlywa |
| **lichess-org/chess-openings** | Catálogo de aperturas (`src/data/openings.json`) | CC0 — Lichess / comunidad |
| **Piezas Maestro y Cburnett** | Piezas SVG del tablero (`public/pieces/`) | Proyecto Lichess (lila): Cburnett de Colin M. L. Burnett (CC BY-SA 3.0); Maestro de sus autores en Lichess. |
| **React, Vite, Express, ws, zustand, lucide-react, qrcode, selfsigned, open** | Interfaz y servidor local | MIT / ISC / Apache-2.0 según cada paquete (ver `node_modules`). |
| **Geist y Geist Mono** | Tipografía de interfaz | SIL Open Font License 1.1 — Vercel |
| **Instrument Serif** | Tipografía editorial | SIL Open Font License 1.1 — Instrument / Rodrigo Fuenzalida |

Las fuentes se empaquetan localmente mediante `@fontsource`; no se realizan peticiones a Google Fonts ni a ningún CDN en tiempo de ejecución.
