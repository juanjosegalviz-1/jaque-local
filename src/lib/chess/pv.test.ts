import { describe, expect, it } from 'vitest';
import {
  boardPlacementFromFen,
  firstMoveSan,
  formatPv,
  moveNumberLabel,
  moveToUci,
  parseUci,
  pvToSan,
  sanitizeFen,
} from './pv';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4_FEN = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const MATE_IN_1_FEN = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
const PROMO_FEN = '8/P7/8/8/8/8/8/K6k w - - 0 1';
const CASTLE_FEN = 'r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R w KQkq - 0 1';

// 16 medias jugadas legales (Ruy López cerrada simplificada, sin repeticiones).
const LONG_LINE_UCI = [
  'e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5a4', 'g8f6',
  'e1g1', 'f8e7', 'f1e1', 'b7b5', 'a4b3', 'd7d6', 'c2c3', 'e8g8',
];
const LONG_LINE_SAN = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5', 'Bb3', 'd6', 'c3', 'O-O'];

describe('parseUci', () => {
  it('parsea jugadas normales sin propiedad promotion', () => {
    const parsed = parseUci('e2e4');
    expect(parsed).toEqual({ from: 'e2', to: 'e4' });
    expect('promotion' in parsed).toBe(false);
  });

  it('parsea promociones y normaliza mayúsculas y espacios', () => {
    expect(parseUci('e7e8q')).toEqual({ from: 'e7', to: 'e8', promotion: 'q' });
    expect(parseUci('E7E8Q')).toEqual({ from: 'e7', to: 'e8', promotion: 'q' });
    expect(parseUci(' e7e8n ')).toEqual({ from: 'e7', to: 'e8', promotion: 'n' });
    expect(parseUci('a2a1r')).toEqual({ from: 'a2', to: 'a1', promotion: 'r' });
    expect(parseUci('h7h8b')).toEqual({ from: 'h7', to: 'h8', promotion: 'b' });
  });

  it('lanza error con entradas mal formadas', () => {
    const bad = ['', 'e2', 'e2e', 'e2e9', 'i2i4', 'e2i4', 'e7e8k', 'e7e8qq', 'e2-e4', '0000', 'e2e4x', 'pe2e4'];
    for (const uci of bad) {
      expect(() => parseUci(uci), uci).toThrow();
    }
    expect(() => parseUci(null as unknown as string)).toThrow();
    expect(() => parseUci(undefined as unknown as string)).toThrow();
    expect(() => parseUci(42 as unknown as string)).toThrow();
  });
});

describe('moveToUci', () => {
  it('construye la cadena UCI', () => {
    expect(moveToUci({ from: 'e2', to: 'e4' })).toBe('e2e4');
    expect(moveToUci({ from: 'e7', to: 'e8', promotion: 'q' })).toBe('e7e8q');
    expect(moveToUci({ from: 'e7', to: 'e8', promotion: 'Q' })).toBe('e7e8q');
    expect(moveToUci({ from: 'e7', to: 'e8', promotion: null })).toBe('e7e8');
    expect(moveToUci({ from: 'e7', to: 'e8', promotion: undefined })).toBe('e7e8');
  });

  it('hace ida y vuelta con parseUci', () => {
    for (const uci of ['e2e4', 'g1f3', 'e7e8q', 'a2a1n', 'h7h8r']) {
      expect(moveToUci(parseUci(uci))).toBe(uci);
    }
  });
});

describe('sanitizeFen / boardPlacementFromFen', () => {
  it('acepta FEN válidos y colapsa espacios', () => {
    expect(sanitizeFen(START_FEN)).toBe(START_FEN);
    expect(sanitizeFen(`  ${START_FEN}  `)).toBe(START_FEN);
    expect(sanitizeFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR   w KQkq - 0 1')).toBe(START_FEN);
    expect(sanitizeFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR\tw\nKQkq  -  0 1')).toBe(START_FEN);
    expect(sanitizeFen(MATE_IN_1_FEN)).toBe(MATE_IN_1_FEN);
    expect(sanitizeFen('4k3/8/8/8/8/8/8/4K3 w - - 0 1')).toBe('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
  });

  it('devuelve null ante FEN inválidos o basura', () => {
    const bad = [
      '',
      '   ',
      'bad',
      'no es un fen en absoluto',
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 0', // jugada 0
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -', // faltan campos
      '8/8/8/8/8/8/8/8 w - - 0 1', // sin reyes
      '4k3/8/8/8/8/8/8/4K3 x - - 0 1', // turno inválido
      '4k3/8/8/8/8/8/8/4K3 w - - 0 1 extra',
    ];
    for (const fen of bad) {
      expect(sanitizeFen(fen), fen).toBeNull();
    }
    expect(sanitizeFen(null as unknown as string)).toBeNull();
    expect(sanitizeFen(undefined as unknown as string)).toBeNull();
  });

  it('extrae la colocación de piezas', () => {
    expect(boardPlacementFromFen(START_FEN)).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR');
    expect(boardPlacementFromFen(AFTER_E4_FEN)).toBe('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR');
    expect(boardPlacementFromFen(`  ${AFTER_E4_FEN} `)).toBe('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR');
    expect(boardPlacementFromFen('nope')).toBeNull();
    expect(boardPlacementFromFen('')).toBeNull();
  });
});

describe('pvToSan', () => {
  it('convierte una PV de la posición inicial', () => {
    expect(pvToSan(START_FEN, ['e2e4', 'e7e5', 'g1f3', 'b8c6'])).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
  });

  it('incluye capturas, jaque y mate', () => {
    expect(pvToSan(MATE_IN_1_FEN, ['a1a8'])).toEqual(['Ra8#']);
    expect(pvToSan('r3k3/8/8/8/8/8/8/R3K3 w - - 0 1', ['a1a8', 'e8f7'])).toEqual(['Rxa8+', 'Kf7']);
    // Kd8 es ilegal tras Rxa8+ (la torre controla la octava fila): la PV se corta ahí.
    expect(pvToSan('r3k3/8/8/8/8/8/8/R3K3 w - - 0 1', ['a1a8', 'e8d8'])).toEqual(['Rxa8+']);
  });

  it('convierte promociones', () => {
    expect(pvToSan(PROMO_FEN, ['a7a8q'])).toEqual(['a8=Q+']);
    expect(pvToSan(PROMO_FEN, ['a7a8n'])).toEqual(['a8=N']);
    expect(pvToSan(PROMO_FEN, ['a7a8r'])).toEqual(['a8=R']);
    expect(pvToSan(PROMO_FEN, ['a7a8b'])).toEqual(['a8=B+']);
    // UCI sin pieza de coronación es ilegal para chess.js: se detiene.
    expect(pvToSan(PROMO_FEN, ['a7a8'])).toEqual([]);
  });

  it('convierte enroques', () => {
    expect(pvToSan(CASTLE_FEN, ['e1g1', 'e8c8'])).toEqual(['O-O', 'O-O-O']);
  });

  it('se detiene ante una jugada ilegal o mal formada', () => {
    expect(pvToSan(START_FEN, ['e2e5', 'e7e5'])).toEqual([]);
    expect(pvToSan(START_FEN, ['e2e4', 'e7e4', 'g1f3'])).toEqual(['e4']);
    expect(pvToSan(START_FEN, ['e2e4', 'zzzz', 'e7e5'])).toEqual(['e4']);
    expect(pvToSan(START_FEN, ['e2e4', 'e7e5', 'g1f3', 'e7e5'])).toEqual(['e4', 'e5', 'Nf3']);
  });

  it('se detiene al terminar la partida (mate del loco)', () => {
    const pv = ['f2f3', 'e7e5', 'g2g4', 'd8h4', 'a2a3', 'a7a6'];
    expect(pvToSan(START_FEN, pv)).toEqual(['f3', 'e5', 'g4', 'Qh4#']);
  });

  it('respeta maxPlies', () => {
    expect(pvToSan(START_FEN, ['e2e4', 'e7e5', 'g1f3', 'b8c6'], 2)).toEqual(['e4', 'e5']);
    expect(pvToSan(START_FEN, ['e2e4', 'e7e5', 'g1f3', 'b8c6'], 0)).toEqual([]);
    expect(pvToSan(START_FEN, ['e2e4', 'e7e5', 'g1f3', 'b8c6'], -3)).toEqual([]);
    expect(pvToSan(START_FEN, ['e2e4', 'e7e5', 'g1f3', 'b8c6'], 4.9)).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
    // Por defecto: 14 medias jugadas.
    expect(pvToSan(START_FEN, LONG_LINE_UCI)).toEqual(LONG_LINE_SAN.slice(0, 14));
    expect(pvToSan(START_FEN, LONG_LINE_UCI, 20)).toEqual(LONG_LINE_SAN);
  });

  it('devuelve [] con FEN inválido, PV vacía o argumentos raros', () => {
    expect(pvToSan('fen inválido', ['e2e4'])).toEqual([]);
    expect(pvToSan('', ['e2e4'])).toEqual([]);
    expect(pvToSan(START_FEN, [])).toEqual([]);
    expect(pvToSan(START_FEN, null as unknown as string[])).toEqual([]);
  });

  it('no muta los arreglos del llamador', () => {
    const pv = Object.freeze(['e2e4', 'e7e5', 'g1f3']) as readonly string[];
    const result = pvToSan(START_FEN, pv as unknown as string[]);
    expect(result).toEqual(['e4', 'e5', 'Nf3']);
    expect(pv).toEqual(['e2e4', 'e7e5', 'g1f3']);
  });
});

describe('formatPv', () => {
  it('numera desde la posición inicial con blancas en la jugada 1', () => {
    expect(formatPv(START_FEN, ['e4', 'e5', 'Nf3', 'Nc6'])).toBe('1. e4 e5 2. Nf3 Nc6');
    expect(formatPv(START_FEN, ['e4'])).toBe('1. e4');
  });

  it('numera con N... cuando arranca con negras', () => {
    expect(formatPv(AFTER_E4_FEN, ['e5', 'Nf3', 'Nc6'])).toBe('1... e5 2. Nf3 Nc6');
    expect(formatPv(AFTER_E4_FEN, ['e5'])).toBe('1... e5');
    const blackMove5 = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 5';
    expect(formatPv(blackMove5, ['Nf6', 'c4'])).toBe('5... Nf6 6. c4');
  });

  it('respeta números de jugada altos', () => {
    const whiteMove12 = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 12';
    expect(formatPv(whiteMove12, ['Qd8+', 'Rxd8'])).toBe('12. Qd8+ Rxd8');
  });

  it('usa el SAN tal cual se recibe (no traduce letras)', () => {
    expect(formatPv(START_FEN, ['e4', 'e5', 'Cf3', 'Cc6'])).toBe('1. e4 e5 2. Cf3 Cc6');
    expect(formatPv(START_FEN, ['e4', 'e5', 'Nf3'])).toBe('1. e4 e5 2. Nf3');
  });

  it('trunca con maxPlies y agrega puntos suspensivos', () => {
    expect(formatPv(START_FEN, ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5'], { maxPlies: 3 })).toBe('1. e4 e5 2. Nf3 …');
    expect(formatPv(START_FEN, ['e4', 'e5', 'Nf3'], { maxPlies: 1 })).toBe('1. e4 …');
    expect(formatPv(AFTER_E4_FEN, ['e5', 'Nf3', 'Nc6'], { maxPlies: 2 })).toBe('1... e5 2. Nf3 …');
    // Sin truncamiento no hay puntos suspensivos.
    expect(formatPv(START_FEN, ['e4', 'e5'], { maxPlies: 2 })).toBe('1. e4 e5');
    expect(formatPv(START_FEN, ['e4', 'e5', 'Nf3'], { maxPlies: 10 })).toBe('1. e4 e5 2. Nf3');
    // Por defecto 14 medias jugadas.
    expect(formatPv(START_FEN, LONG_LINE_SAN)).toBe(
      '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 …',
    );
    expect(formatPv(START_FEN, LONG_LINE_SAN, { maxPlies: 20 })).toBe(
      '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O',
    );
    expect(formatPv(START_FEN, ['e4', 'e5'], { maxPlies: 0 })).toBe('');
  });

  it('tolera entradas vacías o inválidas', () => {
    expect(formatPv(START_FEN, [])).toBe('');
    expect(formatPv(START_FEN, null as unknown as string[])).toBe('');
    expect(formatPv(START_FEN, ['', '  '])).toBe('');
    expect(formatPv(START_FEN, ['e4', '', 'e5'])).toBe('1. e4 e5');
    // FEN inválido: numera con valores por defecto sin lanzar.
    expect(formatPv('no es fen', ['e4', 'e5'])).toBe('1. e4 e5');
  });
});

describe('moveNumberLabel', () => {
  it('indica el número y lado que mueve', () => {
    expect(moveNumberLabel(START_FEN)).toBe('1.');
    expect(moveNumberLabel(AFTER_E4_FEN)).toBe('1...');
    const blackMove5 = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 5';
    expect(moveNumberLabel(blackMove5)).toBe('5...');
    const whiteMove12 = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 12';
    expect(moveNumberLabel(whiteMove12)).toBe('12.');
    expect(moveNumberLabel('basura')).toBe('1.');
  });
});

describe('firstMoveSan', () => {
  it('devuelve la primera jugada en SAN', () => {
    expect(firstMoveSan(START_FEN, ['e2e4', 'e7e5'])).toBe('e4');
    expect(firstMoveSan(MATE_IN_1_FEN, ['a1a8', 'g8a8'])).toBe('Ra8#');
    expect(firstMoveSan(PROMO_FEN, ['a7a8q'])).toBe('a8=Q+');
    expect(firstMoveSan(START_FEN, ['g1f3'])).toBe('Nf3');
  });

  it('devuelve null si no hay jugada legal', () => {
    expect(firstMoveSan(START_FEN, [])).toBeNull();
    expect(firstMoveSan(START_FEN, ['e2e5'])).toBeNull();
    expect(firstMoveSan(START_FEN, ['zzz'])).toBeNull();
    expect(firstMoveSan('fen malo', ['e2e4'])).toBeNull();
    expect(firstMoveSan(START_FEN, null as unknown as string[])).toBeNull();
  });
});
