import { describe, expect, it } from 'vitest';
import { isConfidentRead } from './quality';

const base = { reliable: true, plausible: true, minConfidence: 0.9, meanConfidence: 0.96 };

describe('isConfidentRead', () => {
  it('acepta una lectura fiable y plausible', () => {
    expect(isConfidentRead(base)).toBe(true);
  });
  it('acepta lecturas en disputa con todas las casillas muy seguras', () => {
    expect(isConfidentRead({ ...base, reliable: false, minConfidence: 0.88, meanConfidence: 0.96 })).toBe(true);
    expect(isConfidentRead({ ...base, reliable: false, minConfidence: 0.8, meanConfidence: 0.9 })).toBe(true);
  });
  it('rechaza lecturas con confianza mínima baja (piezas ajenas)', () => {
    expect(isConfidentRead({ ...base, reliable: false, minConfidence: 0.247, meanConfidence: 0.752 })).toBe(false);
    expect(isConfidentRead({ ...base, reliable: false, minConfidence: 0.5, meanConfidence: 0.95 })).toBe(false);
    expect(isConfidentRead({ ...base, reliable: false, minConfidence: 0.85, meanConfidence: 0.88 })).toBe(false);
  });
  it('rechaza siempre lecturas no plausibles', () => {
    expect(isConfidentRead({ ...base, plausible: false })).toBe(false);
    expect(isConfidentRead({ reliable: false, plausible: false, minConfidence: 0.99, meanConfidence: 0.99 })).toBe(false);
  });
});
