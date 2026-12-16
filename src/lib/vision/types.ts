/* Tipos del módulo de visión (reconocimiento de tablero en el navegador). */

/** Rectángulo en coordenadas de píxel (x0,y0 = esquina superior izquierda; x1,y1 = inferior derecha). */
export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Resultado de una lectura de tablero.
 *
 * `corners` y `frameWidth`/`frameHeight` siempre están en el mismo sistema de
 * coordenadas: el de la imagen original en `recognizeSource`, o el del canvas
 * capturado (tras aplicar `maxDim`) en `recognizeVideoFrame`. Así el overlay de
 * la vista previa puede dibujar el rectángulo directamente sobre ese frame.
 */
export interface CaptureRead {
  /** Campo de placement FEN tal cual lo leyó el modelo (siempre asumiendo blancas abajo). */
  rawPlacement: string;
  /** Placement canónico (blancas abajo, ranks 8..1) tras `resolveOrientation`. */
  placement: string;
  /** Orientación física del tablero: qué color está abajo en la imagen. */
  orientation: 'white' | 'black';
  /** Veredicto de fiabilidad de fenshot (minConfidence >= 0.7 y sin lecturas en disputa). */
  reliable: boolean;
  /** Veredicto de plausibilidad de fenshot (un rey por bando). */
  plausible: boolean;
  minConfidence: number;
  meanConfidence: number;
  /** Caja del tablero en coordenadas del frame de salida (ver nota de la interfaz). */
  corners: Rect | null;
  /** Dimensiones del frame al que corresponden `corners`. */
  frameWidth: number;
  frameHeight: number;
  elapsedMs: number;
  timestamp: number;
  /** Dimensiones de la fuente original cuando difieren del frame (p. ej. fotograma de vídeo reducido). */
  sourceWidth?: number;
  sourceHeight?: number;
}
