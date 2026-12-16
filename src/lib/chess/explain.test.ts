import { describe, expect, it } from 'vitest';
import type { EngineScore } from '../../types';
import { buildExplanation, type ExplainInput, type ExplainLine, type Explanation } from './explain';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4_FEN = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const MATE_IN_1_FEN = '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1';
const PROMO_FEN = '8/P7/8/8/8/8/8/K6k w - - 0 1';
const CASTLE_FEN = 'r3k2r/pppq1ppp/2npbn2/4p3/4P3/2NPBN2/PPPQ1PPP/R3K2R w KQkq - 6 8';
const MIDGAME_FEN = 'r3k2r/pppq1ppp/2npbn2/4p3/4P3/2NPBN2/PPPQ1PPP/R3K2R w KQkq - 6 15';

const FALLBACK: Explanation = {
  headline: 'Análisis disponible.',
  bullets: ['Consulta las líneas del motor.'],
  plan: undefined,
};

function base(overrides: Partial<ExplainInput> = {}): ExplainInput {
  return {
    fen: START_FEN,
    bestSan: 'e4',
    bestUci: 'e2e4',
    score: { type: 'cp', value: 20 },
    whitePawns: 0.2,
    playerSide: 'w',
    sideToMove: 'w',
    ...overrides,
  };
}

function expectShape(res: Explanation): void {
  expect(typeof res.headline).toBe('string');
  expect(res.headline.length).toBeGreaterThan(0);
  expect(res.bullets.length).toBeGreaterThanOrEqual(1);
  expect(res.bullets.length).toBeLessThanOrEqual(4);
  expect(new Set(res.bullets).size).toBe(res.bullets.length);
}

describe('buildExplanation — mates', () => {
  it('mate en 1: titular, bullets y plan', () => {
    const res = buildExplanation(
      base({
        fen: MATE_IN_1_FEN,
        bestSan: 'Ra8#',
        bestUci: 'a1a8',
        score: { type: 'mate', value: 1 },
        whitePawns: 100,
        lines: [
          { multipv: 1, pvSan: ['Ra8#'], score: { type: 'mate', value: 1 } },
          { multipv: 2, pvSan: ['Kf1'], score: { type: 'cp', value: 0 } },
        ],
      }),
    );
    expectShape(res);
    expect(res.headline).toBe('Hay mate forzado en 1 jugada.');
    expect(res.bullets).toEqual([
      'La línea principal fuerza el mate en 1 jugada.',
      'Da jaque mate con Ra8#.',
    ]);
    expect(res.bullets).not.toContain('Da jaque y gana tiempo.');
    expect(res.plan).toBe('Plan principal: 1. Ra8#');
  });

  it('mate en 3 (plural) con jugada tranquila', () => {
    const res = buildExplanation(
      base({
        fen: START_FEN,
        bestSan: 'e4',
        bestUci: 'e2e4',
        score: { type: 'mate', value: 3 },
        whitePawns: 99.8,
      }),
    );
    expectShape(res);
    expect(res.headline).toBe('Hay mate forzado en 3 jugadas.');
    expect(res.bullets).toEqual([
      'La línea principal fuerza el mate en 3 jugadas.',
      'Toma el centro con un peón.',
    ]);
    expect(res.plan).toBeUndefined();
  });

  it('mate contra el lado que mueve: pide la defensa más resistente y no promete mate', () => {
    const res = buildExplanation(
      base({
        fen: START_FEN,
        bestSan: 'e4',
        bestUci: 'e2e4',
        score: { type: 'mate', value: -4 },
        whitePawns: -99.7,
        lines: [
          { multipv: 1, pvSan: ['e4', 'e5'], score: { type: 'mate', value: -4 } },
          { multipv: 2, pvSan: ['d4', 'd5'], score: { type: 'mate', value: -6 } },
        ],
      }),
    );
    expectShape(res);
    expect(res.headline).toBe('El rival tiene mate forzado en 4; busca la defensa más resistente.');
    expect(res.bullets).toContain('Toma el centro con un peón.');
    expect(res.bullets.some((b) => b.includes('fuerza el mate'))).toBe(false);
    expect(res.bullets.some((b) => b.includes('segunda opción'))).toBe(false); // gap con mates: se omite
    expect(res.plan).toBe('Plan principal: 1. e4 e5');
  });
});

describe('buildExplanation — titular por evaluación', () => {
  it('posición equilibrada', () => {
    const res = buildExplanation(base({ score: { type: 'cp', value: 15 }, whitePawns: 0.15 }));
    expect(res.headline).toBe('Posición equilibrada, sin ventaja clara.');
  });

  it('ligera ventaja, ventaja clara, decisiva y ganadora para blancas', () => {
    expect(buildExplanation(base({ whitePawns: 0.4, score: { type: 'cp', value: 40 } })).headline).toBe(
      'Las blancas tienen una ligera ventaja.',
    );
    expect(buildExplanation(base({ whitePawns: 1.2, score: { type: 'cp', value: 120 } })).headline).toBe(
      'Las blancas tienen una ventaja clara.',
    );
    expect(buildExplanation(base({ whitePawns: 3.5, score: { type: 'cp', value: 350 } })).headline).toBe(
      'Las blancas tienen una ventaja decisiva.',
    );
    expect(buildExplanation(base({ whitePawns: 6.5, score: { type: 'cp', value: 650 } })).headline).toBe(
      'Las blancas tienen una posición ganadora.',
    );
  });

  it('frases análogas para negras (evaluación desde el lado que mueve)', () => {
    expect(
      buildExplanation(
        base({
          fen: AFTER_E4_FEN,
          bestSan: 'e5',
          bestUci: 'e7e5',
          sideToMove: 'b',
          score: { type: 'cp', value: 120 },
          whitePawns: -1.2,
        }),
      ).headline,
    ).toBe('Las negras tienen una ventaja clara.');
    expect(buildExplanation(base({ whitePawns: -0.4, score: { type: 'cp', value: -40 } })).headline).toBe(
      'Las negras tienen una ligera ventaja.',
    );
    expect(buildExplanation(base({ whitePawns: -3.2, score: { type: 'cp', value: -320 } })).headline).toBe(
      'Las negras tienen una ventaja decisiva.',
    );
    expect(buildExplanation(base({ whitePawns: -6.5, score: { type: 'cp', value: -650 } })).headline).toBe(
      'Las negras tienen una posición ganadora.',
    );
  });
});

describe('buildExplanation — jugada recomendada', () => {
  it('captura de pieza indefensa: gana material', () => {
    const res = buildExplanation(
      base({
        fen: 'rnbqkbnr/pppp1ppp/8/4n3/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 3',
        bestSan: 'dxe5',
        bestUci: 'd4e5',
        score: { type: 'cp', value: 320 },
        whitePawns: 3.2,
      }),
    );
    expectShape(res);
    expect(res.headline).toBe('Las blancas tienen una ventaja decisiva.');
    expect(res.bullets).toEqual(['Gana material con dxe5.', 'Es la jugada más precisa de la posición.']);
    expect(res.plan).toBeUndefined();
  });

  it('captura de peón con recaptura: no afirma ganar material', () => {
    const res = buildExplanation(
      base({
        fen: 'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
        bestSan: 'exd5',
        bestUci: 'e4d5',
        score: { type: 'cp', value: 15 },
        whitePawns: 0.15,
      }),
    );
    expectShape(res);
    expect(res.headline).toBe('Posición equilibrada, sin ventaja clara.');
    expect(res.bullets[0]).toBe('Captura un peón con exd5.');
    expect(res.bullets.some((b) => b.includes('Gana material'))).toBe(false);
  });

  it('captura de dama con recaptura y jaque', () => {
    const res = buildExplanation(
      base({
        fen: '3qk3/8/8/8/8/8/8/3QK3 w - - 0 1',
        bestSan: 'Qxd8+',
        bestUci: 'd1d8',
        score: { type: 'cp', value: 0 },
        whitePawns: 0,
      }),
    );
    expectShape(res);
    expect(res.headline).toBe('Posición equilibrada, sin ventaja clara.');
    expect(res.bullets).toEqual(['Captura una dama con Qxd8+.', 'Da jaque y gana tiempo.']);
  });

  it('captura de torre sin recaptura y con jaque', () => {
    const res = buildExplanation(
      base({
        fen: 'r3k3/8/8/8/8/8/8/R3K3 w - - 0 1',
        bestSan: 'Rxa8+',
        bestUci: 'a1a8',
        score: { type: 'cp', value: 500 },
        whitePawns: 5.0,
      }),
    );
    expectShape(res);
    expect(res.headline).toBe('Las blancas tienen una ventaja decisiva.');
    expect(res.bullets).toEqual(['Gana material con Rxa8+.', 'Da jaque y gana tiempo.']);
  });

  it('enroque corto y largo', () => {
    const short = buildExplanation(
      base({
        fen: CASTLE_FEN,
        bestSan: 'O-O',
        bestUci: 'e1g1',
        score: { type: 'cp', value: 30 },
        whitePawns: 0.3,
      }),
    );
    expectShape(short);
    expect(short.headline).toBe('Las blancas tienen una ligera ventaja.');
    expect(short.bullets).toEqual([
      'Enroca para poner el rey a salvo y activar la torre.',
      'Es la jugada más precisa de la posición.',
    ]);
    const long = buildExplanation(
      base({
        fen: CASTLE_FEN,
        bestSan: 'O-O-O',
        bestUci: 'e1c1',
        score: { type: 'cp', value: 30 },
        whitePawns: 0.3,
      }),
    );
    expect(long.bullets[0]).toBe('Enroca para poner el rey a salvo y activar la torre.');
  });

  it('coronación a dama con jaque y plan', () => {
    const res = buildExplanation(
      base({
        fen: PROMO_FEN,
        bestSan: 'a8=Q+',
        bestUci: 'a7a8q',
        score: { type: 'cp', value: 900 },
        whitePawns: 9.0,
        lines: [{ multipv: 1, pvSan: ['a8=Q+'], score: { type: 'cp', value: 900 } }],
      }),
    );
    expectShape(res);
    expect(res.headline).toBe('Las blancas tienen una posición ganadora.');
    expect(res.bullets).toEqual(['Corona peón; gana una dama.', 'Da jaque y gana tiempo.']);
    expect(res.plan).toBe('Plan principal: 1. a8=Q+');
  });

  it('coronación a caballo', () => {
    const res = buildExplanation(
      base({
        fen: PROMO_FEN,
        bestSan: 'a8=N',
        bestUci: 'a7a8n',
        score: { type: 'cp', value: 300 },
        whitePawns: 3.0,
      }),
    );
    expectShape(res);
    expect(res.headline).toBe('Las blancas tienen una ventaja decisiva.');
    expect(res.bullets).toEqual(['Corona a caballo.', 'Es la jugada más precisa de la posición.']);
  });

  it('tolera UCI sin pieza de coronación si el SAN es válido', () => {
    const res = buildExplanation(
      base({
        fen: PROMO_FEN,
        bestSan: 'a8=Q+',
        bestUci: 'a7a8',
        score: { type: 'cp', value: 900 },
        whitePawns: 9.0,
      }),
    );
    expect(res.bullets[0]).toBe('Corona peón; gana una dama.');
  });

  it('jaque sin mate', () => {
    const res = buildExplanation(
      base({
        fen: 'rnbqkbnr/ppp2ppp/8/3pp3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 0 3',
        bestSan: 'Bb5+',
        bestUci: 'f1b5',
        score: { type: 'cp', value: 40 },
        whitePawns: 0.4,
      }),
    );
    expectShape(res);
    expect(res.headline).toBe('Las blancas tienen una ligera ventaja.');
    expect(res.bullets).toEqual(['Da jaque y gana tiempo.', 'Es la jugada más precisa de la posición.']);
    expect(res.bullets.some((b) => b.includes('jaque mate'))).toBe(false);
  });

  it('desarrollo de caballo y alfil en apertura', () => {
    const nf3 = buildExplanation(base({ bestSan: 'Nf3', bestUci: 'g1f3' }));
    expect(nf3.bullets).toEqual(['Desarrolla el caballo hacia el centro.', 'Es la jugada más precisa de la posición.']);

    const na3 = buildExplanation(base({ bestSan: 'Na3', bestUci: 'b1a3' }));
    expect(na3.bullets[0]).toBe('Desarrolla el caballo.');

    // Posición tras 1.e4 e5 (e2 vacío): Bc4 y Bb5 son legales.
    const afterE4E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const bc4 = buildExplanation(
      base({ fen: afterE4E5, bestSan: 'Bc4', bestUci: 'f1c4', score: { type: 'cp', value: 25 }, whitePawns: 0.25 }),
    );
    expect(bc4.bullets[0]).toBe('Desarrolla el alfil hacia el centro.');
    const bb5 = buildExplanation(
      base({ fen: afterE4E5, bestSan: 'Bb5', bestUci: 'f1b5', score: { type: 'cp', value: 25 }, whitePawns: 0.25 }),
    );
    expect(bb5.bullets[0]).toBe('Desarrolla el alfil y activa sus diagonales.');
  });

  it('peón central d4/e4/d5/e5', () => {
    for (const [san, uci] of [
      ['e4', 'e2e4'],
      ['d4', 'd2d4'],
    ] as const) {
      const res = buildExplanation(base({ bestSan: san, bestUci: uci }));
      expect(res.bullets).toEqual(['Toma el centro con un peón.', 'Es la jugada más precisa de la posición.']);
    }
    const black = buildExplanation(
      base({
        fen: AFTER_E4_FEN,
        bestSan: 'e5',
        bestUci: 'e7e5',
        sideToMove: 'b',
        score: { type: 'cp', value: 20 },
        whitePawns: 0.2,
      }),
    );
    expect(black.bullets).toEqual(['Toma el centro con un peón.', 'Es la jugada más precisa de la posición.']);
    expect(black.headline).toBe('Posición equilibrada, sin ventaja clara.');
  });

  it('fallback por pieza en medio juego y dama en apertura', () => {
    const rook = buildExplanation(
      base({
        fen: MIDGAME_FEN,
        bestSan: 'Rd1',
        bestUci: 'a1d1',
        score: { type: 'cp', value: 40 },
        whitePawns: 0.4,
      }),
    );
    expectShape(rook);
    expect(rook.bullets).toEqual(['Mejora la posición de tu torre.', 'Es la jugada más precisa de la posición.']);

    const queenOpening = buildExplanation(
      base({
        fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3',
        bestSan: 'Qe2',
        bestUci: 'd1e2',
        score: { type: 'cp', value: 10 },
        whitePawns: 0.1,
      }),
    );
    expectShape(queenOpening);
    expect(queenOpening.bullets).toEqual([
      'Mejora la posición de tu dama.',
      'Es la jugada más precisa de la posición.',
    ]);
  });

  it('no afirma que una jugada tranquila de rey en medio juego "mejore" la posición', () => {
    const res = buildExplanation(
      base({
        fen: MIDGAME_FEN,
        bestSan: 'Kf1',
        bestUci: 'e1f1',
        score: { type: 'cp', value: 40 },
        whitePawns: 0.4,
      }),
    );
    expectShape(res);
    expect(res.bullets).toEqual(['Es la jugada más precisa de la posición.']);
    expect(res.bullets.some((b) => b.includes('rey'))).toBe(false);
    expect(res.bullets.some((b) => b.includes('Mejora la posición'))).toBe(false);
  });
});

describe('buildExplanation — apertura, comparación de líneas y posición perdida', () => {
  it('apertura conocida y comparación con segunda línea casi igual', () => {
    const res = buildExplanation(
      base({
        bestSan: 'e4',
        bestUci: 'e2e4',
        score: { type: 'cp', value: 25 },
        whitePawns: 0.25,
        isBook: true,
        openingName: 'Apertura de peón de rey',
        lines: [
          { multipv: 1, pvSan: ['e4', 'e5', 'Nf3', 'Nc6'], score: { type: 'cp', value: 25 } },
          { multipv: 2, pvSan: ['d4', 'd5'], score: { type: 'cp', value: 20 } },
        ],
      }),
    );
    expectShape(res);
    expect(res.headline).toBe('Posición equilibrada, sin ventaja clara.');
    expect(res.bullets).toEqual([
      'Estás en la apertura: Apertura de peón de rey.',
      'Toma el centro con un peón.',
      'Varias jugadas mantienen la igualdad; esta es la más precisa.',
    ]);
    expect(res.plan).toBe('Plan principal: 1. e4 e5 2. Nf3 Nc6');
  });

  it('no muestra viñeta de apertura si falta el nombre o isBook es falso', () => {
    const noName = buildExplanation(base({ isBook: true, openingName: '   ' }));
    expect(noName.bullets.some((b) => b.includes('Estás en la apertura'))).toBe(false);
    const notBook = buildExplanation(base({ isBook: false, openingName: 'Italiana' }));
    expect(notBook.bullets.some((b) => b.includes('Italiana'))).toBe(false);
    const noFlag = buildExplanation(base({ openingName: 'Italiana' }));
    expect(noFlag.bullets.some((b) => b.includes('Italiana'))).toBe(false);
  });

  it('ventaja clara sobre la segunda opción (gap ≥ 0.6), con líneas desordenadas', () => {
    const res = buildExplanation(
      base({
        bestSan: 'e4',
        bestUci: 'e2e4',
        score: { type: 'cp', value: 120 },
        whitePawns: 1.2,
        lines: [
          { multipv: 2, pvSan: ['Nf3', 'Nf6'], score: { type: 'cp', value: 20 } },
          { multipv: 1, pvSan: ['e4', 'e5'], score: { type: 'cp', value: 120 } },
        ],
      }),
    );
    expectShape(res);
    expect(res.headline).toBe('Las blancas tienen una ventaja clara.');
    expect(res.bullets).toEqual([
      'Toma el centro con un peón.',
      'Es claramente superior a la segunda opción (Nf3, +1.00 mejor).',
    ]);
    expect(res.plan).toBe('Plan principal: 1. e4 e5');
  });

  it('gap exactamente 0.6 también cuenta como claramente superior', () => {
    const res = buildExplanation(
      base({
        score: { type: 'cp', value: 80 },
        whitePawns: 0.8,
        lines: [
          { multipv: 1, pvSan: ['e4', 'e5'], score: { type: 'cp', value: 80 } },
          { multipv: 2, pvSan: ['Nf3', 'Nf6'], score: { type: 'cp', value: 20 } },
        ],
      }),
    );
    expect(res.bullets).toContain('Es claramente superior a la segunda opción (Nf3, +0.60 mejor).');
  });

  it('gap intermedio (0.12–0.6): no agrega comparación', () => {
    const res = buildExplanation(
      base({
        score: { type: 'cp', value: 100 },
        whitePawns: 1.0,
        lines: [
          { multipv: 1, pvSan: ['e4', 'e5'], score: { type: 'cp', value: 100 } },
          { multipv: 2, pvSan: ['Nf3', 'Nf6'], score: { type: 'cp', value: 70 } },
        ],
      }),
    );
    expectShape(res);
    expect(res.bullets.some((b) => b.includes('segunda opción'))).toBe(false);
    expect(res.bullets.some((b) => b.includes('esta es la más precisa'))).toBe(false);
  });

  it('gap < 0.12 en posición ya ventajosa: no dice "mantienen la igualdad"', () => {
    const res = buildExplanation(
      base({
        score: { type: 'cp', value: 300 },
        whitePawns: 3.0,
        lines: [
          { multipv: 1, pvSan: ['e4', 'e5'], score: { type: 'cp', value: 300 } },
          { multipv: 2, pvSan: ['d4', 'd5'], score: { type: 'cp', value: 295 } },
        ],
      }),
    );
    expectShape(res);
    expect(res.headline).toBe('Las blancas tienen una ventaja decisiva.');
    expect(res.bullets).toContain('Hay varias jugadas muy parecidas en evaluación; esta es la más precisa.');
    expect(res.bullets.some((b) => b.includes('mantienen la igualdad'))).toBe(false);
  });

  it('omite la comparación si alguna línea tiene evaluación de mate', () => {
    const res = buildExplanation(
      base({
        score: { type: 'cp', value: 500 },
        whitePawns: 5.0,
        lines: [
          { multipv: 1, pvSan: ['e4', 'e5'], score: { type: 'cp', value: 500 } },
          { multipv: 2, pvSan: ['d4'], score: { type: 'mate', value: -3 } },
        ],
      }),
    );
    expectShape(res);
    expect(res.bullets.some((b) => b.includes('segunda opción'))).toBe(false);
    expect(res.bullets.some((b) => b.includes('mantienen la igualdad'))).toBe(false);
  });

  it('posición perdida para quien mueve (blancas): agrega observación realista', () => {
    const res = buildExplanation(
      base({
        fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBN1 w Qkq - 0 1',
        bestSan: 'Nf3',
        bestUci: 'g1f3',
        score: { type: 'cp', value: -500 },
        whitePawns: -5.0,
      }),
    );
    expectShape(res);
    expect(res.headline).toBe('Las negras tienen una ventaja decisiva.');
    expect(res.bullets).toEqual([
      'Desarrolla el caballo hacia el centro.',
      'La posición está claramente desfavorable; prioriza la defensa y la resistencia.',
    ]);
  });

  it('posición perdida para quien mueve (negras): el signo se invierte correctamente', () => {
    const res = buildExplanation(
      base({
        fen: AFTER_E4_FEN,
        bestSan: 'e5',
        bestUci: 'e7e5',
        sideToMove: 'b',
        score: { type: 'cp', value: -500 },
        whitePawns: 5.0,
      }),
    );
    expectShape(res);
    expect(res.headline).toBe('Las blancas tienen una ventaja decisiva.');
    expect(res.bullets).toEqual([
      'Toma el centro con un peón.',
      'La posición está claramente desfavorable; prioriza la defensa y la resistencia.',
    ]);
  });

  it('no agrega la observación de derrota si la desventaja es menor a 3 peones', () => {
    const res = buildExplanation(
      base({
        bestSan: 'Nf3',
        bestUci: 'g1f3',
        score: { type: 'cp', value: -250 },
        whitePawns: -2.5,
      }),
    );
    expectShape(res);
    expect(res.headline).toBe('Las negras tienen una ventaja clara.');
    expect(res.bullets.some((b) => b.includes('desfavorable'))).toBe(false);
  });

  it('nunca supera 4 viñetas aunque haya muchos rasgos', () => {
    const res = buildExplanation(
      base({
        fen: 'r3k3/1P6/8/8/8/8/8/4K3 w - - 0 1',
        bestSan: 'bxa8=Q+',
        bestUci: 'b7a8q',
        score: { type: 'cp', value: 900 },
        whitePawns: 9.0,
        isBook: true,
        openingName: 'Apertura de prueba',
        lines: [
          { multipv: 1, pvSan: ['bxa8=Q+', 'Ke7'], score: { type: 'cp', value: 900 } },
          { multipv: 2, pvSan: ['bxa8=N'], score: { type: 'cp', value: 500 } },
        ],
      }),
    );
    expectShape(res);
    expect(res.bullets.length).toBe(4);
    expect(res.bullets).toEqual([
      'Estás en la apertura: Apertura de prueba.',
      'Corona peón; gana una dama.',
      'Gana material con bxa8=Q+.',
      'Da jaque y gana tiempo.',
    ]);
    expect(res.plan).toBe('Plan principal: 1. bxa8=Q+ Ke7');
  });

  it('plan truncado a 10 medias jugadas con puntos suspensivos', () => {
    const pv = ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', 'O-O', 'Be7', 'Re1', 'b5'];
    const res = buildExplanation(
      base({
        score: { type: 'cp', value: 30 },
        whitePawns: 0.3,
        lines: [{ multipv: 1, pvSan: pv, score: { type: 'cp', value: 30 } }],
      }),
    );
    expect(res.plan).toBe('Plan principal: 1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 …');
  });

  it('plan usa la línea multipv 1 aunque las líneas vengan desordenadas o con basura', () => {
    const res = buildExplanation(
      base({
        lines: [
          null as unknown as ExplainLine,
          { multipv: 2, pvSan: ['d4', 'd5'], score: { type: 'cp', value: 15 } },
          { multipv: 1, pvSan: ['e4', 'e5', 'Nf3'], score: { type: 'cp', value: 25 } },
        ],
      }),
    );
    expectShape(res);
    expect(res.plan).toBe('Plan principal: 1. e4 e5 2. Nf3');
    // gap = 0.10 < 0.12 con |0.25| < 1
    expect(res.bullets).toContain('Varias jugadas mantienen la igualdad; esta es la más precisa.');
  });

  it('plan queda undefined sin PV utilizable', () => {
    expect(buildExplanation(base({ lines: [] })).plan).toBeUndefined();
    expect(
      buildExplanation(
        base({
          lines: [{ multipv: 1, pvSan: [], score: { type: 'cp', value: 20 } }],
        }),
      ).plan,
    ).toBeUndefined();
    expect(
      buildExplanation(
        base({
          lines: [{ multipv: 1, score: { type: 'cp', value: 20 } } as unknown as NonNullable<ExplainInput['lines']>[number]],
        }),
      ).plan,
    ).toBeUndefined();
  });
});

describe('buildExplanation — errores y robustez', () => {
  it('FEN inválido devuelve el fallback exacto', () => {
    expect(buildExplanation(base({ fen: 'esto no es un fen' }))).toEqual(FALLBACK);
    expect(buildExplanation(base({ fen: '' }))).toEqual(FALLBACK);
    expect(buildExplanation(base({ fen: '4k3/8/8/8/8/8/8/4K3 w - - 0 1 extra' }))).toEqual(FALLBACK);
  });

  it('jugada ilegal o mal formada devuelve el fallback exacto', () => {
    expect(buildExplanation(base({ bestSan: 'Ke2', bestUci: 'e2e5' }))).toEqual(FALLBACK);
    expect(buildExplanation(base({ bestSan: '', bestUci: '' }))).toEqual(FALLBACK);
    expect(buildExplanation(base({ bestSan: 'zzz', bestUci: 'zzz' }))).toEqual(FALLBACK);
    // Pieza de coronación ausente en la UCI: chess.js la rechaza y no hay SAN de respaldo.
    expect(buildExplanation(base({ fen: PROMO_FEN, bestSan: '', bestUci: 'a7a8' }))).toEqual(FALLBACK);
  });

  it('UCI mal formada pero SAN válido sigue funcionando', () => {
    const res = buildExplanation(base({ bestSan: 'Nf3', bestUci: 'no-es-uci' }));
    expect(res).not.toEqual(FALLBACK);
    expect(res.bullets[0]).toBe('Desarrolla el caballo hacia el centro.');
  });

  it('entradas nulas o con formas inesperadas no lanzan', () => {
    expect(buildExplanation(null as unknown as ExplainInput)).toEqual(FALLBACK);
    expect(buildExplanation(undefined as unknown as ExplainInput)).toEqual(FALLBACK);
    expect(buildExplanation({} as unknown as ExplainInput)).toEqual(FALLBACK);
    expect(
      buildExplanation(base({ score: { type: 'cp', value: Number.NaN } })),
    ).toEqual(FALLBACK);
    expect(
      buildExplanation(base({ score: { type: 'otro', value: 10 } as unknown as EngineScore })),
    ).toEqual(FALLBACK);
    expect(
      buildExplanation(base({ lines: 'no-es-array' as unknown as ExplainInput['lines'] })),
    ).not.toEqual(FALLBACK);
  });

  it('si whitePawns no es finito lo calcula desde score y sideToMove', () => {
    const res = buildExplanation(
      base({
        bestSan: 'e4',
        bestUci: 'e2e4',
        score: { type: 'cp', value: 40 },
        whitePawns: Number.NaN,
        sideToMove: 'w',
      }),
    );
    expect(res.headline).toBe('Las blancas tienen una ligera ventaja.');
    const black = buildExplanation(
      base({
        fen: AFTER_E4_FEN,
        bestSan: 'e5',
        bestUci: 'e7e5',
        score: { type: 'cp', value: 40 },
        whitePawns: Number.NaN,
        sideToMove: 'b',
      }),
    );
    expect(black.headline).toBe('Las negras tienen una ligera ventaja.');
  });

  it('no inventa texto de mate en posiciones con evaluación cp', () => {
    const samples: ExplainInput[] = [
      base(),
      base({ bestSan: 'Nf3', bestUci: 'g1f3', score: { type: 'cp', value: 0 }, whitePawns: 0 }),
      base({
        fen: 'rnbqkbnr/pppp1ppp/8/4n3/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 3',
        bestSan: 'dxe5',
        bestUci: 'd4e5',
        score: { type: 'cp', value: 320 },
        whitePawns: 3.2,
      }),
      base({ score: { type: 'cp', value: -500 }, whitePawns: -5.0, bestSan: 'Nf3', bestUci: 'g1f3' }),
      base({
        fen: CASTLE_FEN,
        bestSan: 'O-O',
        bestUci: 'e1g1',
        lines: [
          { multipv: 1, pvSan: ['O-O', 'O-O-O'], score: { type: 'cp', value: 30 } },
          { multipv: 2, pvSan: ['a3'], score: { type: 'cp', value: 0 } },
        ],
      }),
    ];
    for (const sample of samples) {
      const res = buildExplanation(sample);
      const text = JSON.stringify(res);
      expect(/\bmate\b/i.test(text), text).toBe(false);
      expect(text).not.toContain('M1');
      expect(text).not.toContain('M2');
    }
  });
});
