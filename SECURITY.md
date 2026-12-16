# Seguridad y privacidad

Jaque Local está diseñado para funcionar **100 % en tu equipo**. Este documento
resume qué datos existen, qué se sube (y qué no) al repositorio y cómo mantener
el proyecto seguro si lo haces público.

## Qué hace la aplicación con los datos

- **No hay cuentas, nube, telemetría ni APIs externas en tiempo de ejecución.**
  El único tráfico de red es local: el WebSocket `/ws/engine` entre la interfaz y
  el servidor Node del equipo, y el acceso opcional desde tu móvil a la LAN.
- **Captura y visión**: las pantallas compartidas, la cámara y las imágenes se
  procesan en el navegador con un modelo ONNX local; no se envían a internet.
- **Análisis**: Stockfish 19 se ejecuta como proceso local; no hay claves API.
- **Historial y ajustes**: se guardan en `localStorage` del navegador. La caché
  temporal de análisis vive solo en memoria y se recorta automáticamente.
- **Certificado HTTPS local**: el servidor genera un certificado auto-firmado y
  su clave privada en `.certs/` la primera vez que se inicia. Solo sirve para
  cifrar el acceso por tu red local (necesario para usar la cámara del móvil).

## Qué NO se sube al repositorio (`.gitignore`)

| Archivo / carpeta | Motivo |
|---|---|
| `.certs/` y `*.pem`, `*.key`, `*.p12`, `*.pfx` | Clave privada y certificado auto-firmado locales. **Nunca deben versionarse.** |
| `.env`, `.env.*` | Variables de entorno o credenciales locales (si algún día se añaden). |
| `engine/*.exe`, `engine/stockfish`, archivos `.zip/.tar.gz` | Binario Stockfish (~100 MB). Se descarga con `npm run setup:engine`; el repositorio solo incluye la licencia GPL. |
| `public/models/*.onnx`, `public/ort/` | Modelo y runtime WASM generados por `npm install` desde paquetes npm versionados (`@scoriiu/fenshot`, `onnxruntime-web`). |
| `node_modules/`, `dist/`, `.vite/`, `coverage/` | Dependencias y artefactos de compilación. |
| `test-results/`, `playwright-report/`, `.cache/`, `*.log` | Resultados temporales de pruebas y registros. |

Todo lo demás que se versiona (código, documentación, piezas SVG, catálogo de
aperturas, fixtures sintéticos, capturas de la interfaz) se revisó para no
contener rutas personales, credenciales, tokens, IPs privadas ni capturas de
terceros.

## Si clonas o publicas el repositorio

```bash
npm install               # instala dependencias y ejecuta postinstall (copia modelo + runtime WASM)
npm run setup:engine      # descarga Stockfish 19 oficial para tu sistema en engine/
npm run build             # compila la interfaz
npm start                 # http://localhost:3000 y https://localhost:3443 (certificado local nuevo)
```

- El certificado y la clave de `.certs/` se crean **en tu máquina** al arrancar;
  no vienen en el repositorio.
- Si compartes el proyecto, no incluyas tu carpeta `.certs/`, tu `engine/stockfish.exe`
  ni ningún `.env`; el `.gitignore` ya los excluye.
- El overlay de escritorio solo acepta peticiones desde loopback (`127.0.0.1`/`::1`).
- El servidor escucha en la red local (`0.0.0.0`) para permitir el acceso del móvil
  por QR; úsalo en redes de confianza. No lo expongas directamente a internet.

## Buenas prácticas antes de hacer push

```bash
git status --ignored --short     # comprueba que no aparezcan .certs, .env, binarios ni logs
git ls-files | Select-String -Pattern '\.certs|\.env|\.pem$|\.key$|\.exe$'   # no debe devolver nada
git grep -n -I -E "ghp_|github_pat_|BEGIN (RSA |OPENSSH )?PRIVATE KEY|api[_-]?key|password|secret"
```

- No pegues tokens, contraseñas ni claves en issues, capturas ni commits.
- Si algún día se filtra una credencial, revócala inmediatamente en GitHub
  (Settings → Developer settings → Personal access tokens) y limpia el historial
  con `git filter-repo` antes de volver a publicar.

## Dependencias y licencias

Las dependencias npm están fijadas en `package-lock.json`. El motor Stockfish se
descarga desde las releases oficiales de `official-stockfish/Stockfish` y se
distribuye bajo GPLv3 (texto en `engine/Stockfish-Copying.txt`). El resto de
créditos y licencias está en [LICENCIAS.md](LICENCIAS.md).
