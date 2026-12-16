/* Reconocimiento de tablero 100 % local en el navegador.
 *
 * Envuelve `@scoriiu/fenshot` (detección + CNN de piezas sobre onnxruntime-web)
 * y normaliza la salida al contrato `CaptureRead` de Jaque Local:
 * - decodifica la fuente y cierra los ImageBitmap propios,
 * - traduce la orientación física con `resolveOrientation`,
 * - expresa `corners` en píxeles del frame de salida (imagen original o canvas),
 * - convierte fallos de carga del modelo/WASM en errores claros en español.
 */

import {
  createRecognizer,
  resolveOrientation,
  type BoardScanResult,
  type Recognizer,
  type RecognizerOptions,
} from '@scoriiu/fenshot';
import type { CaptureRead, Rect } from './types';

export const MODEL_URL = '/models/chess-tiles-v2.onnx';
/** Ruta pública del runtime WASM (build de producción, preview y servidor Express). */
export const PUBLIC_WASM_PATHS = '/ort/';

/**
 * onnxruntime-web hace `import()` dinámico del `.mjs` del runtime. En dev,
 * Vite (v8) pre-empaqueta la dependencia y envuelve ese import con
 * `__vite__injectQuery(url, 'import')`, es decir, pide
 * `/ort/ort-wasm-simd-threaded.mjs?import`; su middleware se niega a transformar
 * archivos de `/public` con esa query y responde 500. Servir el par desde
 * `/node_modules/onnxruntime-web/dist/` (la versión exacta fijada en
 * package.json) sí pasa por el pipeline de Vite. En producción `DEV` es false y
 * se usan las rutas estáticas `/ort/` de siempre.
 */
export const WASM_PATHS: RecognizerOptions['wasmPaths'] = import.meta.env?.DEV
  ? {
      mjs: '/node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs',
      wasm: '/node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm',
    }
  : PUBLIC_WASM_PATHS;

/** Lado máximo del fotograma de vídeo antes de reconocer (fenshot reduce a 1600 por dentro). */
export const DEFAULT_VIDEO_MAX_DIM = 1600;

export type RecognizeSourceInput = File | Blob | HTMLImageElement | ImageBitmap;

/** Error del módulo de visión con mensaje ya listo para mostrar en la UI. */
export class VisionError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'VisionError';
  }
}

type FenshotRecognizer = Recognizer;

let recognizerSingleton: FenshotRecognizer | null = null;

/** Recognizer perezoso compartido por toda la app (no carga nada hasta el primer uso). */
export function getRecognizer(): FenshotRecognizer {
  if (!recognizerSingleton) {
    recognizerSingleton = createRecognizer({ modelUrl: MODEL_URL, wasmPaths: WASM_PATHS });
  }
  return recognizerSingleton;
}

/** Precarga el runtime WASM y el modelo ONNX. Best-effort: nunca lanza. */
export function warmUpRecognizer(): void {
  try {
    getRecognizer().warmUp();
  } catch {
    /* El calentamiento es opcional; el primer recognize reintenta la carga. */
  }
}

/* -------------------------------------------------------------------------- */
/* Helpers puros (testeables en Node)                                          */
/* -------------------------------------------------------------------------- */

/** Multiplica las cuatro coordenadas de una caja por `scale`. `null` se propaga. */
export function scaleCorners(corners: Rect | null | undefined, scale: number): Rect | null {
  if (!corners) return null;
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  return {
    x0: corners.x0 * s,
    y0: corners.y0 * s,
    x1: corners.x1 * s,
    y1: corners.y1 * s,
  };
}

/**
 * Ajusta unas dimensiones para que su lado mayor no supere `maxDim` conservando
 * la relación de aspecto. Si `maxDim` no es un número positivo, no hay límite.
 */
export function fitDimensions(
  width: number,
  height: number,
  maxDim?: number | null,
): { width: number; height: number; scale: number } {
  const longest = Math.max(width, height);
  if (
    maxDim == null ||
    !Number.isFinite(maxDim) ||
    maxDim <= 0 ||
    !Number.isFinite(longest) ||
    longest <= maxDim
  ) {
    return { width, height, scale: 1 };
  }
  const scale = maxDim / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
    scale,
  };
}

/**
 * Factor para convertir coordenadas del frame en el que detectó fenshot
 * (`scan.frame`, como mucho 1600 px de lado) a coordenadas del frame de salida.
 */
export function cornerScaleForFrame(
  scan: Pick<BoardScanResult, 'frame'>,
  targetWidth: number,
): number {
  const detectedWidth = scan.frame?.width;
  if (typeof detectedWidth !== 'number' || !Number.isFinite(detectedWidth) || detectedWidth <= 0) {
    return 1;
  }
  return targetWidth / detectedWidth;
}

/**
 * Recorta una caja al rectángulo [0,width]×[0,height]. fenshot puede devolver
 * esquinas unas décimas por fuera del borde en tableros que llenan la imagen;
 * la caja de salida debe poder dibujarse tal cual sobre el frame.
 */
export function clampRectToFrame(
  rect: Rect | null | undefined,
  width: number,
  height: number,
): Rect | null {
  if (!rect) return null;
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { x0: rect.x0, y0: rect.y0, x1: rect.x1, y1: rect.y1 };
  }
  const x0 = Math.min(Math.max(rect.x0, 0), width);
  const y0 = Math.min(Math.max(rect.y0, 0), height);
  const x1 = Math.min(Math.max(rect.x1, 0), width);
  const y1 = Math.min(Math.max(rect.y1, 0), height);
  return { x0, y0, x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
}

export interface CaptureMapping {
  /** Escala de las coordenadas de detección al frame de salida. */
  frameScale: number;
  frameWidth: number;
  frameHeight: number;
  sourceWidth?: number;
  sourceHeight?: number;
  elapsedMs: number;
  timestamp: number;
}

/** Convierte el resultado crudo de fenshot en `CaptureRead` (orientación, esquinas, métricas). */
export function toCaptureRead(scan: BoardScanResult, mapping: CaptureMapping): CaptureRead {
  const { placement, orientation } = resolveOrientation(scan.placement);
  const read: CaptureRead = {
    rawPlacement: scan.placement,
    placement,
    orientation,
    reliable: scan.reliable,
    plausible: scan.plausible,
    minConfidence: scan.minConfidence,
    meanConfidence: scan.meanConfidence,
    corners: clampRectToFrame(
      scaleCorners(scan.corners, mapping.frameScale),
      mapping.frameWidth,
      mapping.frameHeight,
    ),
    frameWidth: mapping.frameWidth,
    frameHeight: mapping.frameHeight,
    elapsedMs: mapping.elapsedMs,
    timestamp: mapping.timestamp,
  };
  if (mapping.sourceWidth != null) read.sourceWidth = mapping.sourceWidth;
  if (mapping.sourceHeight != null) read.sourceHeight = mapping.sourceHeight;
  return read;
}

/* -------------------------------------------------------------------------- */
/* Utilidades internas                                                         */
/* -------------------------------------------------------------------------- */

function errorDetail(err: unknown): string {
  if (err instanceof Error) return err.message || err.name;
  return String(err);
}

/** Invalida el singleton para que el siguiente intento vuelva a cargar modelo/WASM. */
function wrapRecognizerFailure(err: unknown): VisionError {
  recognizerSingleton = null;
  return new VisionError(
    `No se pudo cargar el modelo de reconocimiento o el runtime ONNX (${errorDetail(err)}). ` +
      'Comprueba que los archivos /models/chess-tiles-v2.onnx y /ort/ estén disponibles.',
    { cause: err },
  );
}

interface DecodedSource {
  /** Fuente que se pasa a fenshot (posiblemente ya reducida). */
  input: HTMLImageElement | ImageBitmap;
  /** Dimensiones originales de la imagen (frame de salida de `recognizeSource`). */
  originalWidth: number;
  originalHeight: number;
  /** Dimensiones reales de `input`. */
  preparedWidth: number;
  preparedHeight: number;
  /** Bitmap propio que hay que cerrar en `finally` (null si lo aporta el llamante). */
  ownedBitmap: ImageBitmap | null;
}

async function resizeBitmap(
  source: ImageBitmap,
  width: number,
  height: number,
): Promise<ImageBitmap> {
  return createImageBitmap(source, {
    resizeWidth: width,
    resizeHeight: height,
    resizeQuality: 'high',
  });
}

/**
 * Decodifica la fuente a algo que fenshot entiende. Si se indica `maxDim` y la
 * imagen lo supera, se reduce antes de pasarla al reconocedor (manteniendo las
 * dimensiones originales para mapear las esquinas de vuelta).
 */
async function decodeSource(
  source: RecognizeSourceInput,
  maxDim?: number,
): Promise<DecodedSource> {
  // ImageBitmap (lo aporta el llamante: no lo cerramos nosotros).
  if (typeof ImageBitmap !== 'undefined' && source instanceof ImageBitmap) {
    const w = source.width;
    const h = source.height;
    if (!w || !h) throw new VisionError('La imagen no tiene dimensiones.');
    const target = fitDimensions(w, h, maxDim);
    if (target.scale === 1) {
      return {
        input: source,
        originalWidth: w,
        originalHeight: h,
        preparedWidth: w,
        preparedHeight: h,
        ownedBitmap: null,
      };
    }
    let resized: ImageBitmap;
    try {
      resized = await resizeBitmap(source, target.width, target.height);
    } catch (err) {
      throw new VisionError(`No se pudo preparar la imagen (${errorDetail(err)}).`, { cause: err });
    }
    return {
      input: resized,
      originalWidth: w,
      originalHeight: h,
      preparedWidth: resized.width,
      preparedHeight: resized.height,
      ownedBitmap: resized,
    };
  }

  // HTMLImageElement.
  if (typeof HTMLImageElement !== 'undefined' && source instanceof HTMLImageElement) {
    if ((!source.complete || source.naturalWidth === 0) && typeof source.decode === 'function') {
      try {
        await source.decode();
      } catch {
        /* se comprueba justo debajo con un error claro */
      }
    }
    const w = source.naturalWidth;
    const h = source.naturalHeight;
    if (!w || !h) {
      throw new VisionError('La imagen no está cargada o no tiene dimensiones.');
    }
    const target = fitDimensions(w, h, maxDim);
    if (target.scale === 1) {
      return {
        input: source,
        originalWidth: w,
        originalHeight: h,
        preparedWidth: w,
        preparedHeight: h,
        ownedBitmap: null,
      };
    }
    const canvas = document.createElement('canvas');
    canvas.width = target.width;
    canvas.height = target.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new VisionError('No se pudo crear el contexto 2D para preparar la imagen.');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(source, 0, 0, target.width, target.height);
    let bitmap: ImageBitmap;
    try {
      bitmap = await createImageBitmap(canvas);
    } catch (err) {
      throw new VisionError(`No se pudo preparar la imagen (${errorDetail(err)}).`, { cause: err });
    }
    return {
      input: bitmap,
      originalWidth: w,
      originalHeight: h,
      preparedWidth: bitmap.width,
      preparedHeight: bitmap.height,
      ownedBitmap: bitmap,
    };
  }

  // File | Blob: lo decodificamos nosotros para poder cerrar el bitmap.
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(source);
  } catch (err) {
    throw new VisionError(`No se pudo decodificar la imagen (${errorDetail(err)}).`, { cause: err });
  }
  const originalWidth = bitmap.width;
  const originalHeight = bitmap.height;
  const target = fitDimensions(originalWidth, originalHeight, maxDim);
  if (target.scale === 1) {
    return {
      input: bitmap,
      originalWidth,
      originalHeight,
      preparedWidth: originalWidth,
      preparedHeight: originalHeight,
      ownedBitmap: bitmap,
    };
  }
  let resized: ImageBitmap;
  try {
    resized = await resizeBitmap(bitmap, target.width, target.height);
  } catch (err) {
    bitmap.close();
    throw new VisionError(`No se pudo preparar la imagen (${errorDetail(err)}).`, { cause: err });
  }
  bitmap.close();
  return {
    input: resized,
    originalWidth,
    originalHeight,
    preparedWidth: resized.width,
    preparedHeight: resized.height,
    ownedBitmap: resized,
  };
}

async function runRecognizer(
  input: HTMLImageElement | ImageBitmap,
): Promise<BoardScanResult | null> {
  const recognizer = getRecognizer();
  try {
    return await recognizer.recognize(input);
  } catch (err) {
    throw wrapRecognizerFailure(err);
  }
}

/* -------------------------------------------------------------------------- */
/* API pública: imágenes                                                       */
/* -------------------------------------------------------------------------- */

/**
 * Reconoce el tablero de una imagen (archivo, blob, <img> o ImageBitmap).
 *
 * - Devuelve `null` si no se detecta ningún tablero.
 * - `corners` y `frameWidth`/`frameHeight` se devuelven SIEMPRE en píxeles de la
 *   imagen original, aunque se pase `maxDim` (que solo reduce el coste interno).
 * - Lanza `VisionError` con mensaje en español si la imagen no se puede
 *   decodificar o si falla la carga del modelo/runtime.
 */
export async function recognizeSource(
  source: RecognizeSourceInput,
  opts?: { maxDim?: number },
): Promise<CaptureRead | null> {
  const start = performance.now();
  const decoded = await decodeSource(source, opts?.maxDim);
  try {
    const scan = await runRecognizer(decoded.input);
    if (!scan) return null;
    const frameScale = cornerScaleForFrame(scan, decoded.originalWidth);
    return toCaptureRead(scan, {
      frameScale,
      frameWidth: decoded.originalWidth,
      frameHeight: decoded.originalHeight,
      sourceWidth: decoded.originalWidth,
      sourceHeight: decoded.originalHeight,
      elapsedMs: performance.now() - start,
      timestamp: Date.now(),
    });
  } finally {
    decoded.ownedBitmap?.close();
  }
}

/** Alias de conveniencia para el flujo de importación de capturas. */
export function recognizeImageFile(
  file: File,
  opts?: { maxDim?: number },
): Promise<CaptureRead | null> {
  return recognizeSource(file, opts);
}

/* -------------------------------------------------------------------------- */
/* API pública: fotogramas de vídeo                                            */
/* -------------------------------------------------------------------------- */

export interface VideoSnapshot {
  canvas: HTMLCanvasElement;
  width: number;
  height: number;
}

let videoFrameCanvas: HTMLCanvasElement | null = null;

/**
 * Dibuja el fotograma actual del vídeo en un canvas (reutilizable) ajustando su
 * lado mayor a `maxDim`. Devuelve el canvas y las dimensiones reales usadas.
 * Lanza `VisionError` si el vídeo aún no tiene fotograma o no hay contexto 2D.
 */
export function snapshotCanvasFromVideo(
  video: Pick<HTMLVideoElement, 'videoWidth' | 'videoHeight'>,
  maxDim: number | null | undefined = DEFAULT_VIDEO_MAX_DIM,
  canvas?: HTMLCanvasElement,
): VideoSnapshot {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (!vw || !vh || !Number.isFinite(vw) || !Number.isFinite(vh)) {
    throw new VisionError('El vídeo no tiene un fotograma disponible (videoWidth/videoHeight = 0).');
  }
  if (typeof document === 'undefined' && !canvas) {
    throw new VisionError('No hay documento disponible para crear el canvas de captura.');
  }
  const target = fitDimensions(vw, vh, maxDim);
  const out = canvas ?? (videoFrameCanvas ??= document.createElement('canvas'));
  if (out.width !== target.width) out.width = target.width;
  if (out.height !== target.height) out.height = target.height;
  const ctx = out.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new VisionError('No se pudo crear el contexto 2D para capturar el fotograma.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(video as CanvasImageSource, 0, 0, target.width, target.height);
  return { canvas: out, width: target.width, height: target.height };
}

/** Libera el canvas interno reutilizable (memoria GPU/CPU). */
export function releaseVideoFrameCanvas(): void {
  if (videoFrameCanvas) {
    videoFrameCanvas.width = 0;
    videoFrameCanvas.height = 0;
    videoFrameCanvas = null;
  }
}

/**
 * Reconoce el fotograma actual de un <video> (stream de pantalla o cámara).
 *
 * - Devuelve `null` si el vídeo aún no tiene dimensiones (videoWidth/Height = 0)
 *   o si no se detecta tablero.
 * - El fotograma se reduce para que su lado mayor no supere `opts.maxDim`
 *   (por defecto 1600). `corners`, `frameWidth` y `frameHeight` corresponden al
 *   canvas reducido (lo mismo que se ve en la vista previa); las dimensiones
 *   originales del vídeo quedan en `sourceWidth`/`sourceHeight`.
 */
export async function recognizeVideoFrame(
  video: HTMLVideoElement,
  canvas?: HTMLCanvasElement,
  opts?: { maxDim?: number },
): Promise<CaptureRead | null> {
  const start = performance.now();
  const vw = video?.videoWidth ?? 0;
  const vh = video?.videoHeight ?? 0;
  if (!vw || !vh || vw <= 0 || vh <= 0) return null;

  const maxDim =
    opts?.maxDim != null && Number.isFinite(opts.maxDim) && opts.maxDim > 0
      ? opts.maxDim
      : DEFAULT_VIDEO_MAX_DIM;

  let snap: VideoSnapshot;
  let bitmap: ImageBitmap;
  try {
    snap = snapshotCanvasFromVideo(video, maxDim, canvas);
    bitmap = await createImageBitmap(snap.canvas);
  } catch (err) {
    if (err instanceof VisionError) throw err;
    throw new VisionError(`No se pudo capturar el fotograma del vídeo (${errorDetail(err)}).`, {
      cause: err,
    });
  }

  try {
    const scan = await runRecognizer(bitmap);
    if (!scan) return null;
    const frameScale = cornerScaleForFrame(scan, snap.width);
    return toCaptureRead(scan, {
      frameScale,
      frameWidth: snap.width,
      frameHeight: snap.height,
      sourceWidth: vw,
      sourceHeight: vh,
      elapsedMs: performance.now() - start,
      timestamp: Date.now(),
    });
  } finally {
    bitmap.close();
  }
}

/** Región normalizada (0..1) relativa al fotograma de vídeo. */
export interface NormalizedRegion {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Reconoce el tablero dentro de una región fija del fotograma. Útil cuando la
 * captura contiene varios tableros, HUDs o elementos que confunden al detector.
 * Las esquinas devueltas se expresan en coordenadas del fotograma completo.
 */
export async function recognizeVideoRegion(
  video: HTMLVideoElement,
  region: NormalizedRegion,
  opts?: { maxDim?: number },
): Promise<CaptureRead | null> {
  const start = performance.now();
  const vw = video?.videoWidth ?? 0;
  const vh = video?.videoHeight ?? 0;
  if (!vw || !vh || vw <= 0 || vh <= 0) return null;

  const clamp01 = (n: number) => Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0));
  const rx = clamp01(region.x);
  const ry = clamp01(region.y);
  const rw = Math.max(0.03, Math.min(1 - rx, clamp01(region.w)));
  const rh = Math.max(0.03, Math.min(1 - ry, clamp01(region.h)));

  const sx = Math.round(rx * vw);
  const sy = Math.round(ry * vh);
  const sw = Math.max(1, Math.min(vw - sx, Math.round(rw * vw)));
  const sh = Math.max(1, Math.min(vh - sy, Math.round(rh * vh)));

  const maxDim =
    opts?.maxDim != null && Number.isFinite(opts.maxDim) && opts.maxDim > 0
      ? opts.maxDim
      : DEFAULT_VIDEO_MAX_DIM;
  const scale = Math.min(1, maxDim / Math.max(sw, sh));
  const cw = Math.max(1, Math.round(sw * scale));
  const ch = Math.max(1, Math.round(sh * scale));

  let bitmap: ImageBitmap;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) throw new Error('Canvas 2d no disponible');
    ctx.drawImage(video, sx, sy, sw, sh, 0, 0, cw, ch);
    bitmap = await createImageBitmap(canvas);
  } catch (err) {
    throw new VisionError(`No se pudo recortar el fotograma del vídeo (${errorDetail(err)}).`, { cause: err });
  }

  try {
    const scan = await runRecognizer(bitmap);
    if (!scan) return null;
    const frameScale = cornerScaleForFrame(scan, cw);
    const cropRead = toCaptureRead(scan, {
      frameScale,
      frameWidth: cw,
      frameHeight: ch,
      elapsedMs: performance.now() - start,
      timestamp: Date.now(),
    });
    // Esquinas del recorte → coordenadas normalizadas del fotograma completo.
    const mapX = (px: number) => rx * vw + (px / cw) * (sw * 1);
    const mapY = (py: number) => ry * vh + (py / ch) * (sh * 1);
    const c = cropRead.corners;
    const corners = c
      ? { x0: mapX(c.x0), y0: mapY(c.y0), x1: mapX(c.x1), y1: mapY(c.y1) }
      : null;
    return {
      ...cropRead,
      corners,
      frameWidth: vw,
      frameHeight: vh,
      sourceWidth: vw,
      sourceHeight: vh,
      elapsedMs: performance.now() - start,
      timestamp: Date.now(),
    };
  } finally {
    bitmap.close();
  }
}
