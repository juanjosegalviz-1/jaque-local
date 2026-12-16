import type { CaptureRead } from './types';

/**
 * Criterio de confianza para lectura en vivo / importación:
 * - `reliable` de fenshot (todas las casillas ≥ 0.7 y sin empate de alineaciones), o
 * - lectura plausible con confianza mínima ≥ 0.8 y media ≥ 0.9.
 *
 * El segundo caso cubre falsos negativos por "lectura en disputa" entre dos
 * alineaciones casi idénticas (frecuente al pasar la imagen por un vídeo),
 * donde todas las casillas siguen siendo muy seguras. Temas de piezas ajenos
 * (p. ej. Monster) quedan fuera porque su confianza mínima cae muy por debajo.
 */
export function isConfidentRead(
  read: Pick<CaptureRead, 'reliable' | 'plausible' | 'minConfidence' | 'meanConfidence'>,
): boolean {
  if (!read.plausible) return false;
  return read.reliable || (read.minConfidence >= 0.8 && read.meanConfidence >= 0.9);
}
