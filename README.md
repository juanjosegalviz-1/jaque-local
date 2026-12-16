# Jaque Local

**Tu copiloto de ajedrez privado.** Lee el tablero de cualquier partida en pantalla, detecta con qué color juegas y te dice la mejor jugada en tiempo real con Stockfish 19 y el **Perfil Verdugo**: máxima profundidad, remate práctico para ganar antes y cero dependencia de la nube.

![Jaque Local · captura en vivo](docs/captura-en-vivo.png)

## Lo esencial

- **En vivo, en tiempo real y para cualquier app, juego o web**: compartes una pestaña, una ventana de cualquier aplicación o juego de escritorio, un emulador (MuMuPlayer, BlueStacks…) o la pantalla completa; Jaque lee píxeles, no depende del sitio ni del juego. Cuando detecta una jugada nueva, actualiza la posición, la flecha y el análisis al instante. Si la captura tiene HUDs, marcadores o varios tableros, **Encuadrar** te deja dibujar una zona fija alrededor del tablero.
- **Overlay sobre tu propio juego**: con la pantalla completa compartida, pulsa **Activar** en «Sobre el juego» y Jaque dibuja sobre tu partida —encima de cualquier web, app o juego— las casillas origen y destino, una flecha grande, sus coordenadas y una etiqueta con la jugada y la evaluación. La ventana es transparente, siempre está encima y deja pasar los clics; en Windows queda excluida de la captura para no confundir al reconocedor. Así juegas mirando solo tu tablero.
- **Detecta quién eres**: en modo automático deduce tu color por la orientación del tablero (el lado que queda abajo) y distingue tu turno del turno del rival. Puedes cambiarlo a mano en cualquier momento.
- **Stockfish 19 nativo, gratuito y en modo Verdugo**: el motor se ejecuta en local con casi todos los hilos lógicos de tu equipo (14 en un Ryzen de 16), 1 GB de memoria hash y análisis multipv (hasta 5 líneas) en streaming. El **Perfil Verdugo** busca hasta 9 s por jugada, muestra la primera línea en milisegundos y la interfaz marca **«Jugada sólida»** en cuanto la recomendación es plenamente fiable mientras el motor sigue profundizando. Cada búsqueda tiene un **tiempo máximo garantizado** (0,4 s / 1,2 s / 4,5 s / 9 s): el servidor envía `stop` al agotarlo y watchdogs en servidor y cliente reinician Stockfish automáticamente si alguna vez no responde, así que **nunca se queda colgado**.
- **Remate Verdugo (ganar antes y sin regalar tablas)**: Stockfish calcula la probabilidad calibrada de victoria/tablas/derrota (WDL). Entre las jugadas casi igual de buenas (≤ 12 centipeones de diferencia), Jaque recomienda la que **más probabilidad de victoria da**; si hay mate forzado, elige siempre el **mate más corto**. Además envía a Stockfish el historial real de la partida (`position fen … moves …`) para que conozca las repeticiones y la regla de 50 jugadas y no acepte tablas evitables cuando está ganando. La tarjeta y el overlay muestran la **probabilidad de victoria** (`Victoria 87%` / `+0.24 · 87%`).
- **Caché local inteligente y limpieza automática**: las posiciones ya analizadas se muestran al instante desde una caché LRU en memoria mientras se recalcula en segundo plano. La caché temporal se recorta sola cada pocos minutos y puedes vaciarla o reiniciar el motor desde Ajustes; tus partidas, historial y ajustes nunca se borran.
- **Reconocimiento local de tablero**: un modelo ONNX (1,3 MB) detecta el tablero y las 64 casillas dentro del navegador con `@scoriiu/fenshot`; no se sube ninguna imagen.
- **Funciona en web y móvil**: interfaz responsive con navegación inferior en el móvil. Puedes abrirla desde el teléfono con el QR de la app (misma Wi-Fi) y usar la cámara para enfocar la pantalla de tu juego.
- **Tres formas de entrar**: captura de pantalla / cámara en vivo, tablero interactivo (modo espejo) e importación por imagen, FEN o PGN, con editor de piezas para corregir temas o piezas poco habituales.
- **Explicaciones útiles**: qué jugar, por qué (centro, desarrollo, capturas, enroque, mate, comparación con la segunda línea), línea prevista, apertura detectada, clasificación de tus jugadas (Mejor, Excelente, Buena, Imprecisión, Error, Error grave), gráfico de evaluación e historial local.
- **100 % local y offline**: fuentes, piezas, aperturas, modelo de visión y motor viven en tu equipo. Durante el uso normal no se hace ninguna petición a internet.

## Inicio rápido

### Windows (lo más fácil)

Haz doble clic en **`iniciar.bat`**. El script instala dependencias si faltan, compila la interfaz si hace falta, descarga Stockfish 19 si no está y arranca el servidor; Jaque se abre solo en una **ventana dedicada de Chrome/Edge** (modo app, sin pestañas ni barra de direcciones) apuntando a `http://localhost:3000`, preparada para que la captura y el overlay sigan funcionando aunque la ventana quede tapada por el juego. Si no encuentra Chrome/Edge, abre el navegador por defecto.

### Manual (Windows, macOS o Linux)

Requisitos: Node.js 20+ (probado con Node 24), Google Chrome o Microsoft Edge actualizado y, para el overlay de escritorio, Python 3 con Tkinter (incluido en la instalación normal de Python en Windows; ya está instalado en este equipo). El resto de funciones no necesita Python.

```bash
npm install
npm run setup:engine    # descarga Stockfish 19 para tu sistema si no está
npm run setup:assets    # copia modelo ONNX + runtime WASM y verifica piezas
npm run build
npm start               # sirve en http://localhost:3000 y https://localhost:3443
```

`npm start` abre Jaque automáticamente en la ventana dedicada (o en el navegador por defecto si no hay Chrome/Edge). Si el puerto 3000 está ocupado, el servidor toma el siguiente libre y lo indica en consola (las direcciones reales también están en `http://localhost:3000/api/info`). `npm run start:noopen` inicia sin abrir ventana.

Para desarrollar con recarga en caliente:

```bash
npm run dev             # Vite en http://127.0.0.1:5173 + API/motor en 3000
```

### Desde un clon de GitHub

```bash
git clone https://github.com/juanjosegalviz-1/jaque-local.git
cd jaque-local
npm install            # instala dependencias y ejecuta postinstall (copia modelo ONNX + runtime WASM locales)
npm run setup:engine   # descarga Stockfish 19 (~80 MB) en engine/ (no se versiona)
npm run build
npm start              # en Windows también puedes usar iniciar.bat
```

El repositorio no contiene claves, certificados ni el binario del motor: todo eso se genera o descarga localmente en tu equipo.

## Cómo se usa

### 1. En vivo — compartir pantalla (escritorio, cualquier web/app/juego)

1. Abre tu partida donde sea: una pestaña del navegador (chess.com, Lichess, cualquier web), una aplicación de ajedrez de escritorio, un juego o un emulador Android en el PC. También puedes espejar un móvil físico al PC (por ejemplo con scrcpy) y compartir esa ventana.
2. En Jaque, pulsa **Compartir pantalla** y elige la pestaña, la ventana de la app/juego o la pantalla completa. En Chrome/Edge puedes compartir solo la pestaña del juego aunque esté en segundo plano.
3. En cuanto Jaque detecta el tablero, aparece el recuadro verde **«Tablero detectado»** y la posición se sincroniza. Si el tablero está con negras abajo, verás **«Tú · Negras · auto»** y el tablero de Jaque se mostrará desde tu lado.
4. Cuando mueves en tu partida, la lectura se confirma en décimas: con una lectura muy nítida se aplica en el primer fotograma y, en general, en dos lecturas consecutivas (≈ 0,2–0,5 s). El panel cambia de *«Mejor respuesta del rival»* (flecha ámbar) a *«Tu mejor jugada»* (flecha lima), o viceversa.
5. Si alguna vez no coincide el turno, usa **«Es mi turno» / «Es del rival»** en la tarjeta de sincronización. Con **«Forzar sincronización»** aplicas la última lectura aunque la confianza no sea perfecta. Si desactivas *Sincronización automática* en Ajustes, solo se sincroniza cuando pulses ese botón.
6. **Detener** apaga la captura y libera el stream; la posición queda guardada en el historial.
7. **Encuadrar** (zona fija): si el juego tiene HUDs, chat, marcadores, animaciones alrededor o varios tableros, pulsa **Encuadrar** y arrastra un rectángulo alrededor del tablero en la vista previa. Desde ese momento solo se lee esa zona (indicada con «Zona fija»), lo que evita distracciones y acelera la lectura. **Quitar zona** vuelve a la detección automática.

Consejos para una lectura estable: comparte la pestaña o ventana (mejor que toda la pantalla), mantén el tablero completo visible, sin animaciones a medio terminar ni superposiciones encima, y con un tamaño aproximado de 400 px o más. Si algo estorba, usa **Encuadrar**. El panel *Fuente* muestra la vista previa, los fps, la latencia de cada lectura y la confianza.

### Overlay: la jugada dibujada sobre tu propio juego

Pensado para no tener que mirar Jaque y luego volver a mirar la partida:

1. Pulsa **Compartir pantalla** y elige **Pantalla completa** (todo el escritorio). El overlay necesita las coordenadas de toda la pantalla; si compartes solo una pestaña o una ventana, Jaque te avisa y no lo activa.
2. En cuanto se detecte el tablero, pulsa **Activar** en la tarjeta **«Sobre el juego»** del panel *Fuente*.
3. Deja la ventana de Jaque detrás del juego (o minimízala). Sobre tu partida verás:
   - la **casilla de origen** y la **casilla de destino** resaltadas, cada una con su coordenada (`e2`, `e4`…);
   - una **flecha grande**: lima para **tu jugada**, ámbar para la **mejor respuesta esperada del rival**;
   - una etiqueta con la indicación, la evaluación y la probabilidad de victoria: `TU JUGADA · e4  +0.24 · 62%`, `RIVAL · e5  +0.10 · 55%` o `+M3` si hay mate forzado.
4. El overlay es una ventana transparente, **siempre encima** y **click-through**: puedes arrastrar tus piezas a través de ella sin que bloquee el ratón. En Windows se marca como *excluida de captura* (`WDA_EXCLUDEFROMCAPTURE`), así que la flecha no aparece en la captura que lee el reconocedor. Además, mientras el overlay está activo se excluye de la captura la ventana dedicada de Jaque (si la abriste con `iniciar.bat`), de modo que el reconocedor nunca confunde el tablero de la propia app con el de tu juego; al desactivarlo se restaura.
5. Para apagarlo, vuelve a Jaque y pulsa **Quitar** o **Detener** la captura. Si cierras Jaque o dejas de enviar latidos, el overlay se cierra solo en unos segundos.

Notas del overlay:

- **Usa `iniciar.bat`**: el servidor abre Jaque en una **ventana dedicada de Chrome/Edge** (modo app) con el *throttling* de segundo plano desactivado. Así la captura, el reconocimiento y el motor siguen a pleno rendimiento aunque la ventana de Jaque quede tapada por el juego. Si abres Jaque en una pestaña normal y la tapas, el navegador puede ralentizar los temporizadores.
- **Juega en ventana o ventana sin bordes**: el overlay siempre-encima se ve sobre juegos de escritorio, emuladores y navegadores; algunos juegos en pantalla completa exclusiva (DirectX exclusivo) pueden quedar por encima de cualquier ventana superpuesta.
- **Requisitos**: Windows 10/11 para transparencia, click-through y exclusión de captura; Python 3 con Tkinter (incluido en Windows). En macOS/Linux el overlay nativo no está disponible y se muestra un aviso; el resto de Jaque sigue funcionando. Si Python no está disponible, el overlay muestra el error y nada más se rompe.
- **Alineación**: usa el monitor principal. El overlay se dibuja a pantalla completa en coordenadas físicas (el proceso se declara DPI-aware) y se alinea con las esquinas del tablero detectado.

### 2. En vivo — cámara en el móvil

El navegador del móvil no permite capturar la pantalla de otra app, así que la cámara está pensada para enfocar la pantalla de tu juego desde otro dispositivo (o desde el mismo si lo tienes delante).

1. Pulsa el icono **QR** en la barra superior de Jaque (abre la ventana *«Lleva Jaque a tu teléfono»*).
2. Conecta el móvil a la misma red Wi-Fi y escanea el QR. Apunta a la dirección **HTTPS** (`https://<tu-ip-local>:3443`).
3. La primera vez el navegador avisará de que el certificado es auto-firmado (lo genera tu propio equipo): entra en *Avanzado → Continuar* (Chrome Android) o *Mostrar detalles → Visitar este sitio* (Safari).
4. En el móvil pulsa **Usar cámara** (traslada la cámara, enfoque automático) y autoriza el permiso. Sujeta el móvil paralelo a la pantalla del juego, con el tablero completo y recto. La vista previa marca el tablero detectado; el análisis se calcula en el equipo y viaja por tu red local.
5. El botón **Cambiar** alterna cámara trasera/frontal. Si el tablero no se reconoce bien por la perspectiva, acerca el móvil o usa una captura.

> En una IP local por HTTP el navegador bloquea la cámara y la captura de pantalla (necesitan un contexto seguro). Por eso Jaque levanta también HTTPS en el puerto 3443; en `localhost` funciona directamente en HTTP.

### 3. Tablero interactivo

- Arrastra una pieza o toca origen y destino para mover. También funciona con teclado (Tab + Enter/Espacio).
- **Tu color** (Blancas/Negras) orienta la vista y decide si la recomendación se etiqueta como *tuya* o *del rival*.
- **Modo espejo**: replica las jugadas de una partida externa; cuando muevas la del rival, verás tu mejor respuesta. El turno cambia solo; **Turno** permite corregirlo.
- **Nueva partida**, **Voltear**, **Deshacer**, **Copiar FEN**, **Importar una posición**.
- Las jugadas se clasifican automáticamente en cuanto el motor madura la evaluación posterior y se guardan en el historial.

### 4. Importar

- **Captura**: arrastra una imagen, pégala con `Ctrl+V` o elige un archivo (PNG/JPG/WebP). Se reconoce el tablero, la orientación y las piezas. Si la lectura es fiable, verás la vista previa con el análisis y los selectores *Mueven blancas / Mueven negras* y **Voltear** (por si un final con peones muy avanzados se detectó girado 180°). Si el modelo no está seguro (por ejemplo, piezas personalizadas tipo *Monster*), **no se analiza a ciegas**: te avisa y ofrece el **editor de piezas** para corregir las casillas y aplicar la posición.
- **FEN**: pega una notación FEN. Se valida la estructura y la legalidad básica (reyes, peones en filas válidas, rey rival no en jaque cuando no mueve) antes de enviarla al motor. Incluye ejemplos: Inicio, Italiana y Mate en 1.
- **PGN**: pega una partida; se carga la posición final con todas sus jugadas en el tablero.
- **Editar**: editor de 64 casillas con paleta de piezas, borrador, turno, volteo, vaciar y posición inicial. Útil para arreglar lecturas dudosas o construir posiciones a mano.

### 5. Historial y ajustes

- Las sesiones de **En vivo** y **Tablero** se guardan automáticamente en `localStorage` (sin salir del navegador). En *Historial* puedes ver precisión estimada, mejores jugadas, errores, apertura, gráfico de evaluación, lista de jugadas clasificadas, reabrir la sesión en el tablero o eliminarla.
- En *Ajustes*: **Perfil Verdugo** en un clic (modo Ultra, remate rápido, 3 líneas, hilos y memoria recomendados para tu equipo, captura a 0,30 s), nivel de análisis con tiempo máximo (Rápido 0,4 s / Equilibrado 1,2 s / Máxima 4,5 s / **Verdugo 9 s · élite**), interruptor **Remate Verdugo**, líneas alternativas (1-5; con 1 el motor profundiza más, con 3+ se aplica el remate práctico), hilos de CPU, memoria hash (128 MB–2 GB), botón **Reiniciar motor**, tema del tablero (Torneo, Noche, Papel, Océano), piezas (Maestro, Clásico), flecha de mejor jugada, flecha tenue de segunda línea, barra de evaluación, coordenadas, frecuencia de lectura (Ultra 0,30 s / Equilibrada 0,45 s / Ahorro 0,75 s; al confirmar una jugada se acelera sola a ~160 ms), sincronización automática, avisos sonoros y la sección **Datos y rendimiento**. Los ajustes antiguos se migran una vez al Perfil Verdugo conservando tema, piezas y preferencias.
- **Datos y rendimiento**: muestra cuántas sesiones tienes, el espacio guardado, las posiciones en caché y las claves temporales. **Limpiar caché temporal ahora** vacía la caché de análisis y las claves `jaque.tmp.*`/`jaque.cache.*` sin tocar partidas, historial ni ajustes. La **limpieza automática** (activada por defecto) hace ese mantenimiento cada 8 minutos y recorta la caché de análisis a las 24 posiciones más recientes sin interrumpir la posición activa. Si el navegador se queda sin cuota, solo se descartan las sesiones más antiguas para conservar siempre la partida en curso.

## Cómo funciona

```
Navegador (React + TypeScript + Vite)
 ├─ Captura: getDisplayMedia / getUserMedia → <video> → canvas → onnxruntime-web (WASM)
 │    └─ @scoriiu/fenshot: detecta tablero + CNN de 64 casillas → placement + orientación
 │         └─ política de confianza → LiveGameTracker (estabiliza 2 lecturas, resuelve la jugada legal)
 ├─ Tablero / FEN / PGN / Editor → chess.js + validación estricta
 ├─ useEngineAnalysis ⇄ WebSocket /ws/engine (HTTP o WSS)
 └─ localStorage: ajustes, sesiones del historial
Servidor local (Node + Express + ws)
 ├─ Sirve dist/ por HTTP (3000) y HTTPS auto-firmado (3443) + QR/red local
 ├─ /api/info, /api/health, /api/overlay/{start,stop,state,status} (solo loopback)
 ├─ Un proceso Stockfish 19 por conexión WebSocket (UCI ↔ JSON, último analyze gana)
 └─ overlay/overlay.py (Python + Tkinter): ventana transparente topmost y click-through
      └─ consulta /api/overlay/state y dibuja casillas, flecha, coordenadas y evaluación
         (WDA_EXCLUDEFROMCAPTURE: invisible para la captura de pantalla)
```

- **Tiempo real y sin cuelgues**: el motor emite `info` en cada profundidad con evaluación y WDL; el cliente acumula las líneas multipv, convierte a SAN solo lo que se va a pintar (con caché de conversiones) y actualiza la interfaz como mucho cada 55 ms. Cada petición lleva `movetimeMs`: el servidor envía `stop` al agotar el presupuesto y, si Stockfish no devuelve `bestmove` en 0,9 s, lo reinicia y reanuda la última petición pendiente. Al cambiar de posición se detiene la búsqueda anterior con esa misma vigilancia y se lanza la nueva. En paralelo, el cliente vigila la respuesta: si no llega la primera línea en 2,2 s, o pasa el margen de estancamiento (6,5 s, ampliado a presupuesto + 3,5 s en búsquedas largas como los 9 s de Verdugo) sin novedades, reconecta el WebSocket (proceso Stockfish nuevo) y reanaliza solo.
- **Velocidad percibida**: la primera línea llega en milisegundos; las posiciones repetidas (deshacer, volver a una pestaña, abrir una sesión) se muestran al instante desde la caché LRU local y se revalidan en segundo plano. El estado de la tarjeta recomendada indica *Mejorando en directo*, *Jugada sólida* (profundidad ≥ 18, ya fiable aunque el motor siga profundizando), *En caché · actualizando* o *Análisis estable*, sin spinners eternos.
- **Remate Verdugo con WDL e historial**: Stockfish envía `UCI_ShowWDL` (victoria/tablas/derrota calibrados). Si hay mate a favor se elige el más corto; si no, entre líneas dentro de 12 centipeones de la mejor se sube a recomendada la que gana al menos 0,5 % más de probabilidad de victoria. El cliente reconstruye el sufijo continuo de jugadas UCI desde el historial del tracker y el servidor lo valida con chess.js antes de enviar `position fen <base> moves <…>`; así Stockfish ve repeticiones y la regla de 50 jugadas. Si el historial no cuadra con el FEN, se ignora sin error y se analiza solo la posición.
- **Estabilidad y rapidez de la captura**: una posición nueva se confirma con dos lecturas fiables consecutivas; si la lectura es muy nítida (confianza media ≥ 0,94 y mínima ≥ 0,85) y corresponde a una **jugada legal inmediata**, se acepta ya en el primer fotograma. Mientras hay una jugada pendiente de confirmar, el sondeo se acelera hasta ~160 ms; en reposo usa el intervalo configurado (0,30 s por defecto). El tracker busca la jugada legal (1 o 2 plies) que lleva de la posición anterior a la nueva; si no existe (salto, resincronización), reconstruye la posición, infiere el turno y lo indica. Una lectura dudosa nunca pisa la última posición buena.
- **Coronaciones, capturas y orientación a prueba de fallos**:
  - la orientación automática por media de peones puede invertirse en finales con peones muy avanzados; desde que la partida está sincronizada, el tracker prueba las dos hipótesis (lectura normal y girada 180°) y elige la que coincide con la posición actual o produce una jugada legal, así que **nunca cambia el turno al rival por un volteo**;
  - se reconocen las cuatro coronaciones (dama, torre, alfil, caballo), con captura, con jaque y con peón negro o blanco; si el modelo confunde el **color o el tipo** de la pieza recién coronada, se aplica igualmente la promoción legal real (color correcto, tipo leído) conservando historial y turno; si la lectura errónea persiste en fotogramas siguientes, se detecta que solo difiere en una casilla (algo imposible en una jugada legal) y se ignora sin corromper nada;
  - los fotogramas transitorios del diálogo de coronación (peón aún en la octava/primera fila) se descartan en lugar de resincronizar;
  - tras una jugada perdida intermedia que acaba en coronación se resuelve la secuencia de 2 plies (conservando turno y promoción).
- **Clasificación de jugadas**: se compara la evaluación de la mejor línea antes de mover con la evaluación posterior desde la perspectiva del que movió. La pérdida en peones se convierte en Mejor / Excelente / Buena / Imprecisión / Error / Error grave. Son estimaciones prácticas, no verdad absoluta.
- **Aperturas**: catálogo local de 3.865 posiciones (Lichess `chess-openings`, CC0) indexado por EPD y por colocación+turno; los nombres frecuentes se traducen al español.
- **Robustez del motor**: el servidor valida el FEN y el historial, activa `UCI_ShowWDL`, gestiona el último-gana y, si Stockfish muere inesperadamente (por ejemplo, ante un FEN ilegal), lo reinicia automáticamente un par de veces; el cliente se recupera y vuelve a analizar la posición activa.

## Rendimiento observado (equipo de desarrollo: Ryzen 9 5950X, 16 hilos)

- **Perfil Verdugo (14 hilos, 1024 MB, MultiPV 3, 9 s máx.)**: la primera línea aparece en ~1-2 ms (la interfaz la pinta en <0,1 s), la profundidad 10 se alcanza en ~25-65 ms y la 20 en ~1,3-3,4 s según la posición. En 9 s llega a **profundidad 26-28** en aperturas/medio juego (frente a 16-20 del perfil anterior de 8 hilos/256 MB/1,2 s), con WDL calibrado desde las primeras iteraciones. El `bestmove` se entrega en ~9,0 s o antes si el motor termina; la jugada recomendada ya es utilizable desde el primer instante.
- **Perfil anterior de referencia (8 hilos, 256 MB, MultiPV 3, 1,2 s)**: profundidad ~16-20 en las mismas posiciones; con 4,5 s (Máxima) se llega a ~22-25. El tiempo de respuesta está acotado siempre por el presupuesto.
- **Cancelación**: una búsqueda larga reemplazada por otra nueva se detiene y devuelve el `bestmove` de la nueva en ~0,2-0,3 s (verificado en las pruebas de motor; 224 ms en la última ejecución).
- **Reconocimiento de tablero en el navegador**: ~90-180 ms por lectura en caliente (mediana ~104 ms en los fixtures de visión); ~0,7 s la primera vez por la carga del runtime WASM y el modelo.
- **Captura en vivo**: intervalo por defecto de 0,30 s; mientras hay una jugada pendiente de confirmar el sondeo baja a ~160 ms. En la práctica son ~2-3 lecturas/s en reposo y ~5-6/s al confirmar, con jugadas aplicadas en ~0,2-0,5 s desde que aparecen en pantalla (primer fotograma con lectura muy nítida o dos confirmaciones).
- La interfaz carga en local; el bundle principal pesa ~1,2 MB (265 KB gzip), en su mayoría el catálogo de aperturas.

## Pruebas y verificación

```bash
npm test               # 274 pruebas unitarias (Vitest): reglas, análisis, PV, aperturas, tracker, visión, validación, ajustes, Verdugo e historial
npm run test:engine    # integración real con Stockfish + WebSocket (12 bloques: WDL, presupuesto de tiempo, cancelación rápida e historial)
npm run test:e2e       # 12 pruebas Playwright (Chrome) sobre la app compilada (incluye overlay nativo real, coronaciones e historial UCI)
node scripts/vision-check.mjs   # fixtures sintéticos de reconocimiento en Chrome (10 casos + negativo)
```

- `src/lib/chess/verdugo.test.ts`: 11 pruebas del Remate Verdugo (mate más corto, margen de 12 cp, ganancia mínima WDL, perspectiva del jugador, líneas sin WDL/desordenadas y no mutación).
- `src/lib/chess/history.test.ts`: 8 pruebas del historial para Stockfish (cadenas continuas, sufijo tras ruptura, coronaciones, registros reconstruidos, FEN que no coincide y firmas distintas para un mismo FEN).
- `src/lib/storage.test.ts` y `server/engine.test.mjs`: migración única al Perfil Verdugo conservando preferencias, recomendaciones de hilos/hash, parseo de `wdl`, validación de historial legal y rechazo seguro de historiales incoherentes.

- `tests/unit` y `src/lib/chess/trackerPromotion.test.ts`: 18 pruebas específicas de coronaciones (dama/torre/alfil/caballo, blancas y negras, con captura y jaque, lectura girada 180°, color o tipo mal leído, fotograma intermedio del diálogo de coronación, diferencia de una sola casilla, salto de 2 plies con promoción y `forceSync`).

- `tests/e2e/app.spec.ts`: análisis local, tablero y clasificación, historial, FEN/PGN, importación de captura fiable y dudosa + editor, **coronación en el tablero eligiendo dama/torre/alfil/caballo y cambiándola al deshacer**, ajustes (tiempos máximos y limpieza de caché sin perder historial) y móvil sin desbordamiento horizontal.
- `tests/e2e/live-capture.spec.ts`: simula `getDisplayMedia` con fotogramas reales de una partida y comprueba detección automática de color (blancas y negras), sincronización de jugadas, cambio de turno, sincronización manual, **zona fija (Encuadrar/Quitar zona)**, liberación del stream y **overlay nativo** (arranca el proceso Python real, verifica que recibe tablero + jugada, cambia a la respuesta del rival y se apaga al quitarlo; avisa si se comparte una pestaña/ventana).
- Además se verificó con Chrome real en ventana dedicada: con la ventana **minimizada** la captura y el análisis siguen funcionando y el overlay recibe la nueva jugada; y que la ventana de overlay queda **excluida de la captura** (0 píxeles de diferencia en `mss` al activarla/desactivarla) mientras es visible en pantalla.
- `scripts/vision-check.mjs`: 10 fixtures sintéticos propios (distintos sets, temas, orientaciones, retina, PNG con alfa) leídos con el modelo real. El caso de piezas personalizadas no estándar (`tests/fixtures/vision/custom-pieces-board.png`, también sintético) se usa en las pruebas E2E para comprobar que la UI no analiza a ciegas y ofrece el editor de piezas.
- También se verificó manualmente con Chrome real: captura de una pestaña con `getDisplayMedia` (stream real, tablero detectado y sincronizado), cámara con dispositivo simulado, acceso por HTTPS auto-firmado y QR con la IP LAN.

## Limitaciones honestas

- **El lado «tuyo» automático es una heurística**: usa la orientación del tablero (en chess.com/Lichess el tablero se muestra desde tu lado). Si juegas con el tablero volteado a propósito, pulsa el otro color; en cuanto lo haces, pasa a modo manual. Al sincronizar a mitad de partida se asume que te toca mover si la posición no es la inicial; los botones *Es mi turno / Es del rival* lo corrigen.
- **El turno no se ve en una imagen fija**: en capturas importadas o FEN con solo la colocación, el turno se elige con el selector *Mueven blancas / negras*; en vivo se deduce de las jugadas legales detectadas.
- **Enroque y al paso**: una captura no contiene historia; al sincronizar se infieren los derechos de enroque por reyes/torres en casillas iniciales y el tracker los mantiene exactos mientras detecte jugadas legales.
- **Reconocimiento**: pensado para tableros 2D razonablemente alineados (capturas, pestañas, ventanas). Fotos muy inclinadas, tableros 3D, temas con texturas fuertes o sets de piezas muy personalizados pueden marcarse como dudosos; para eso está el editor. Con el fixture sintético de piezas personalizadas (círculos con letras) el modelo no da la lectura por fiable y la app no analiza a ciegas: ofrece corregir las piezas en el editor.
- **Móvil**: si juegas en el propio teléfono, el navegador no permite que una web capture la pantalla de otra app (límite de seguridad del sistema, no de Jaque). Opciones reales: jugar en un emulador Android en el PC y compartir su ventana; espejar el móvil al PC (scrcpy) y compartir esa ventana; usar la cámara de otro dispositivo apuntando a la pantalla; subir una captura; o replicar jugadas en *Tablero*. La cámara requiere la URL HTTPS y aceptar el aviso del certificado local una vez.
- **Juegos de escritorio a pantalla completa exclusiva**: algunos motores gráficos con overlays exclusivos pueden verse en negro al compartir toda la pantalla; usa el modo ventana/ventana sin bordes o comparte la ventana del juego.
- **HTTPS local**: el certificado es auto-firmado y solo sirve en tu red; si cambia la IP LAN, el servidor lo regenera.
- **Un solo servidor local**: el análisis se ejecuta en el equipo donde corre `npm start`. Los dispositivos que se conectan por LAN usan ese motor de forma remota-local (los datos no salen de tu red).
- **Precisión y clasificaciones**: dependen de la profundidad alcanzada dentro del tiempo máximo; en posiciones muy tácticas o con cambios rápidos pueden variar respecto a un análisis más profundo. Las métricas de «precisión» son orientativas. Si quieres más profundidad, elige **Verdugo** (9 s) o sube hilos/memoria; con **MultiPV 1** el motor profundiza bastante más porque concentra toda la búsqueda en una línea (con 1 no hay alternativas para el Remate Verdugo).
- **Ganar siempre no es matemáticamente garantizable**: ningún motor gana el 100 % de las partidas ante cualquier rival o desde cualquier posición perdida. El Perfil Verdugo maximiza la fuerza práctica (más profundidad, más hilos/memoria, WDL, historial de repeticiones y mate más corto) y el Remate Verdugo solo desempata entre jugadas casi iguales; no sustituye tu criterio en posiciones ya perdidas ni garantiza un resultado ante cualquier bot o humano.
- **Limpieza de datos**: la limpieza automática y el botón de caché **nunca** borran `jaque.sessions.v1` (historial/partidas) ni `jaque.settings.v1` (ajustes). Solo se eliminan claves temporales, la caché de análisis en memoria y, si el navegador se queda sin cuota, las sesiones más antiguas (nunca la partida en curso).
- **Navegadores**: probado en Chrome/Edge de escritorio y en emulación móvil Chromium. Firefox/Safari pueden variar en `getDisplayMedia` y en el rendimiento WASM.

## Solución de problemas

- **«Motor sin conexión»**: comprueba que la ventana del servidor sigue abierta; pulsa *Reconectar* en la tarjeta de análisis. Si falta el binario: `npm run setup:engine` o define `STOCKFISH_PATH`.
- **No detecta el tablero**: comparte solo la pestaña/ventana del juego, evita superposiciones (relojes, flechas, diálogos) y que el tablero esté completo. En importación, recorta la zona del tablero o corrígelo en el editor.
- **La cámara no abre en el móvil**: usa la URL `https://…:3443` del QR, acepta el certificado y concede permiso de cámara. En HTTP plano el navegador la bloquea.
- **Puerto ocupado**: el servidor prueba puertos siguientes (+1…+10) y muestra las URLs reales; `--port` y `--https-port` permiten fijarlos.
- **FEN rechazado**: revisa que tenga 8 filas, un rey por bando, sin peones en primera/octava fila y que el bando que no mueve no esté en jaque.

## Estructura del proyecto

```
engine/                 Stockfish 19 nativo + licencia
server/                 index.mjs (HTTP/HTTPS/estático/WS), engine.mjs (UCI↔JSON)
scripts/                descarga del motor, aperturas, assets, fixtures, tests de motor/visión
public/                 modelo ONNX, runtime WASM, piezas SVG, favicon
src/
  screens/              Live, Board, Import, History
  components/           tablero, análisis, fuente en vivo, importador/editor, modales, shell
  hooks/                useEngineAnalysis, useLiveCapture, useAnalysisModel, useMoveReview, useSessionPersistence
  lib/chess/            analysis, pv, explain, openings, tracker, position, verdugo, history
  lib/vision/           recognizer (fenshot), capture (media), quality, types
  lib/engine/           protocol, client
  state/                useAppStore (zustand)
  styles/               tokens y CSS por dominio
overlay/                overlay.py: ventana transparente nativa (Tkinter + Win32)
tests/                  unitarias, e2e Playwright, fixtures de visión y de partida en vivo
docs/                   capturas y notas de interfaces
```

## Seguridad, privacidad y publicación

- **Sin secretos en el repositorio**: `.gitignore` excluye `.certs/` (clave privada y certificado HTTPS local), `.env*`, `*.pem`, `*.key`, logs, resultados de pruebas, el binario de Stockfish (`engine/stockfish.exe`, ~100 MB, se descarga con `npm run setup:engine`) y los recursos generados por `npm install` (`public/models/` y `public/ort/`). El repositorio solo versiona código, documentación, piezas SVG, catálogo de aperturas, fixtures sintéticos y capturas de la propia interfaz.
- **Certificado local**: al arrancar, el servidor crea un certificado auto-firmado nuevo en `.certs/` de tu equipo. Nunca viaja en Git; si compartes tu carpeta, no copies `.certs/`.
- **Todo local**: no hay claves API, tokens ni telemetría. La captura y las imágenes se procesan en el navegador; Stockfish corre en tu equipo; el historial se queda en `localStorage`. El overlay solo acepta peticiones desde loopback.
- **Revisión antes de publicar**: consulta [SECURITY.md](SECURITY.md) para la lista de comprobación (`git status --ignored`, búsqueda de claves, qué hacer si se filtra un token) y las buenas prácticas de la red local.
- **Licencia**: código propio bajo licencia MIT (`LICENSE`); los componentes de terceros conservan sus licencias (ver [LICENCIAS.md](LICENCIAS.md)). El workflow de CI (`.github/workflows/ci.yml`) ejecuta instalación, pruebas unitarias y compilación en cada push.

## Créditos

Stockfish 19 (GPLv3), fenshot (MIT), ONNX Runtime Web (MIT), chess.js (BSD-2), catálogo de aperturas de Lichess (CC0), piezas de Lichess, tipografías Geist e Instrument Serif (OFL). Detalle completo en [LICENCIAS.md](LICENCIAS.md). Jaque Local no está afiliado a chess.com, Lichess ni a Stockfish; úsalo respetando las normas de la plataforma en la que juegues.
