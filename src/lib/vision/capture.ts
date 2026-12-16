/* Utilidades de captura de pantalla y cámara para la UI de Jaque Local.
 *
 * - `getDisplayMedia` / `getUserMedia` con restricciones razonables para un tablero.
 * - Errores traducidos a mensajes claros en español (listos para un toast).
 * - `attachStreamToVideo` conecta el MediaStream a un <video> y espera a que
 *   haya dimensiones reales antes de resolver.
 */

const SCREEN_CAPTURE_CONSTRAINTS = {
  video: {
    frameRate: { ideal: 10, max: 15 },
    width: { ideal: 1920 },
    height: { ideal: 1080 },
  },
  audio: false,
  preferCurrentTab: false,
  selfBrowserSurface: 'exclude',
  surfaceSwitching: 'include',
  systemAudio: 'exclude',
} as unknown as DisplayMediaStreamOptions;

const CAMERA_METADATA_TIMEOUT_MS = 5000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function domErrorName(err: unknown): string {
  if (isRecord(err) && typeof err.name === 'string') return err.name;
  return '';
}

function secureContextMessage(kind: 'pantalla' | 'cámara'): string {
  const subject = kind === 'pantalla' ? 'La captura de pantalla' : 'El acceso a la cámara';
  return (
    `${subject} requiere un contexto seguro (HTTPS o localhost). ` +
    'Si abres Jaque Local desde otro dispositivo de la red local, usa la dirección https:// de este equipo.'
  );
}

/* -------------------------------------------------------------------------- */
/* Detección de capacidades                                                    */
/* -------------------------------------------------------------------------- */

/** `true` si el navegador expone `getDisplayMedia` (la captura real puede fallar por permisos). */
export function isScreenCaptureSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getDisplayMedia;
}

/** `true` si el navegador expone `getUserMedia`. */
export function isCameraSupported(): boolean {
  return typeof navigator !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

/** `true` en contextos seguros (HTTPS o localhost), requisito de ambas APIs. */
export function isSecureCaptureContext(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext === true;
}

/* -------------------------------------------------------------------------- */
/* Captura de pantalla                                                         */
/* -------------------------------------------------------------------------- */

function translateScreenCaptureError(err: unknown): Error {
  const name = domErrorName(err);
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return new Error('Permiso de captura denegado.', { cause: err });
    case 'AbortError':
      return new Error('La selección de pantalla se canceló.', { cause: err });
    case 'NotFoundError':
      return new Error('No se encontró ninguna pantalla o ventana para capturar.', { cause: err });
    case 'NotReadableError':
      return new Error(
        'No se pudo leer la pantalla. Otra aplicación podría estar bloqueando la captura.',
        { cause: err },
      );
    case 'SecurityError':
      return new Error(secureContextMessage('pantalla'), { cause: err });
    default:
      return new Error('No se pudo iniciar la captura de pantalla.', { cause: err });
  }
}

/**
 * Pide al usuario una pantalla/ventana/pestaña para capturar y devuelve su
 * MediaStream (solo vídeo). El llamante debe escuchar el evento `ended` de la
 * pista de vídeo y liberar el stream con `stopMediaStream`.
 */
export async function requestScreenStream(): Promise<MediaStream> {
  if (!isSecureCaptureContext()) {
    throw new Error(secureContextMessage('pantalla'));
  }
  if (!isScreenCaptureSupported() || typeof navigator === 'undefined' || !navigator.mediaDevices) {
    throw new Error('La captura de pantalla no está disponible en este navegador.');
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia(SCREEN_CAPTURE_CONSTRAINTS);
  } catch (err) {
    throw translateScreenCaptureError(err);
  }

  const [track] = stream.getVideoTracks();
  if (!track) {
    stopMediaStream(stream);
    throw new Error('La captura de pantalla no devolvió ninguna pista de vídeo.');
  }

  // Mejor esfuerzo: pedir 1080p si el navegador no lo aplicó ya. Si falla, seguimos.
  try {
    await track.applyConstraints({ width: { ideal: 1920 } });
  } catch {
    /* opcional */
  }

  return stream;
}

/* -------------------------------------------------------------------------- */
/* Cámara                                                                      */
/* -------------------------------------------------------------------------- */

function translateCameraError(err: unknown): Error {
  const name = domErrorName(err);
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return new Error(
        'Permiso de cámara denegado. Permite el acceso a la cámara en el navegador e inténtalo de nuevo.',
        { cause: err },
      );
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return new Error('No se encontró ninguna cámara.', { cause: err });
    case 'NotReadableError':
    case 'TrackStartError':
      return new Error('La cámara está en uso por otra aplicación.', { cause: err });
    case 'OverconstrainedError':
    case 'ConstraintNotSatisfiedError':
      return new Error('La cámara no admite la configuración solicitada.', { cause: err });
    case 'AbortError':
      return new Error('No se pudo iniciar la cámara.', { cause: err });
    case 'SecurityError':
      return new Error(secureContextMessage('cámara'), { cause: err });
    default:
      return new Error('No se pudo iniciar la cámara.', { cause: err });
  }
}

/**
 * Abre la cámara con `getUserMedia` (solo vídeo). `facingMode` es una
 * preferencia (`ideal`): en escritorio suele usarse 'environment' y funciona
 * con cualquier webcam; en móvil elige trasera o frontal.
 */
export async function requestCameraStream(
  facingMode: 'environment' | 'user' = 'environment',
): Promise<MediaStream> {
  if (!isSecureCaptureContext()) {
    throw new Error(secureContextMessage('cámara'));
  }
  if (!isCameraSupported() || typeof navigator === 'undefined' || !navigator.mediaDevices) {
    throw new Error('El acceso a la cámara no está disponible en este navegador.');
  }

  try {
    return await navigator.mediaDevices.getUserMedia({
      video: {
        facingMode: { ideal: facingMode },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 15, max: 30 },
      },
      audio: false,
    });
  } catch (err) {
    throw translateCameraError(err);
  }
}

/* -------------------------------------------------------------------------- */
/* Gestión de streams y <video>                                                */
/* -------------------------------------------------------------------------- */

/** Detiene todas las pistas del stream. Acepta null/undefined sin fallar. */
export function stopMediaStream(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  try {
    for (const track of stream.getTracks()) {
      try {
        track.stop();
      } catch {
        /* pista ya detenida */
      }
    }
  } catch {
    /* stream no válido */
  }
}

function hasVideoDimensions(video: HTMLVideoElement): boolean {
  return video.videoWidth > 0 && video.videoHeight > 0;
}

function waitForVideoDimensions(video: HTMLVideoElement, timeoutMs: number): Promise<void> {
  if (hasVideoDimensions(video) && video.readyState >= 1) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      globalThis.clearTimeout(timer);
      video.removeEventListener('loadedmetadata', onReady);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('resize', onReady);
      video.removeEventListener('playing', onReady);
      video.removeEventListener('error', onError);
      if (err) reject(err);
      else resolve();
    };
    const onReady = () => {
      if (hasVideoDimensions(video)) finish();
    };
    const onError = () => {
      finish(new Error('No se pudo cargar el vídeo de captura.'));
    };
    const timer = globalThis.setTimeout(() => {
      finish(new Error('Tiempo de espera agotado al iniciar el vídeo de captura.'));
    }, timeoutMs);
    video.addEventListener('loadedmetadata', onReady);
    video.addEventListener('loadeddata', onReady);
    video.addEventListener('resize', onReady);
    video.addEventListener('playing', onReady);
    video.addEventListener('error', onError);
  });
}

function playErrorToError(err: unknown): Error {
  const name = domErrorName(err);
  if (name === 'NotAllowedError') {
    return new Error('El navegador bloqueó la reproducción del vídeo de captura.', { cause: err });
  }
  return new Error('No se pudo reproducir el vídeo de captura.', { cause: err });
}

/**
 * Conecta un MediaStream a un <video>, lo deja silenciado y en reproducción, y
 * espera a que `videoWidth`/`videoHeight` sean mayores que 0 (para poder
 * capturar fotogramas). Los `AbortError` de `play()` (cambios de fuente) se
 * ignoran; otros fallos de reproducción se propagan con mensaje en español.
 */
export async function attachStreamToVideo(
  video: HTMLVideoElement,
  stream: MediaStream,
): Promise<void> {
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;

  if (video.srcObject !== stream) {
    video.srcObject = stream;
  }

  const metadataPromise = waitForVideoDimensions(video, CAMERA_METADATA_TIMEOUT_MS);

  let playError: unknown = null;
  let hasPlayError = false;
  const playSettled = (() => {
    try {
      return video.play();
    } catch (err) {
      return Promise.reject(err);
    }
  })().then(
    () => undefined,
    (err: unknown) => {
      playError = err;
      hasPlayError = true;
    },
  );

  try {
    await metadataPromise;
  } catch (err) {
    await playSettled;
    if (hasPlayError && domErrorName(playError) !== 'AbortError') {
      throw playErrorToError(playError);
    }
    throw err;
  }
  await playSettled;
  if (hasPlayError && domErrorName(playError) !== 'AbortError') {
    throw playErrorToError(playError);
  }
}
