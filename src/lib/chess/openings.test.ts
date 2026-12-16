import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import openingsData from '../../data/openings.json';
import {
  OPENINGS_COUNT,
  getOpeningName,
  lookupOpening,
  openingName,
  searchOpenings,
} from './openings';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function fenAfter(moves: string[]): string {
  const chess = new Chess();
  for (const san of moves) chess.move(san);
  return chess.fen();
}

describe('dataset de aperturas', () => {
  it('contiene más de 2500 posiciones únicas y consistente con el JSON', () => {
    expect(OPENINGS_COUNT).toBeGreaterThan(2500);
    expect(openingsData.count).toBe(OPENINGS_COUNT);
    expect(Object.keys(openingsData.byEpd).length).toBe(OPENINGS_COUNT);
    expect(openingsData.source).toContain('lichess-org/chess-openings');
    expect(openingsData.source).toContain('CC0');
    expect(Number.isNaN(Date.parse(openingsData.generatedAt))).toBe(false);
  });

  it('cada entrada tiene eco, name y pgn con formas básicas', () => {
    const invalid: string[] = [];
    for (const [epd, entry] of Object.entries(openingsData.byEpd)) {
      const keys = Object.keys(entry).sort().join(',');
      if (epd.split(' ').length !== 4) invalid.push(`epd:${epd}`);
      if (!/^[A-E]\d{2}$/.test(entry.eco)) invalid.push(`eco:${epd}`);
      if (!entry.name || !entry.pgn) invalid.push(`campos:${epd}`);
      if (keys !== 'eco,name,pgn') invalid.push(`claves:${epd}`);
    }
    expect(invalid).toEqual([]);
  });

  it('la posición inicial no está en el libro', () => {
    expect(lookupOpening(START_FEN)).toBeNull();
    expect(lookupOpening(START_FEN.replace(' 0 1', ' 0 9'))).toBeNull();
    expect(lookupOpening(START_FEN.replace('KQkq', '-'))).toBeNull();
    expect(lookupOpening(START_FEN.replace(' w ', ' b '))).toBeNull();
    expect(getOpeningName(START_FEN)).toBeNull();
  });
});

describe('lookupOpening', () => {
  it('reconoce el Italiano tras 1.e4 e5 2.Nf3 Nc6 3.Bc4', () => {
    const fen = fenAfter(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
    expect(fen).toBe('r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R b KQkq - 3 3');
    const entry = lookupOpening(fen);
    expect(entry).not.toBeNull();
    expect(entry!.eco).toBe('C50');
    expect(entry!.name).toContain('Italian');
    expect(entry!.name).toBe('Italian Game');
    expect(entry!.pgn).toBe('1. e4 e5 2. Nf3 Nc6 3. Bc4');
    expect(Object.keys(entry!).sort()).toEqual(['eco', 'name', 'pgn']);
    expect(getOpeningName(fen)).toBe('C50 · Italian Game');
    expect(openingName(fen)).toBe('C50 · Italian Game');
  });

  it("reconoce el Gambito de Dama tras 1.d4 d5 2.c4", () => {
    const fen = fenAfter(['d4', 'd5', 'c4']);
    const entry = lookupOpening(fen);
    expect(entry).not.toBeNull();
    expect(entry!.name).toContain("Queen's Gambit");
    expect(entry!.eco.startsWith('D')).toBe(true);
    expect(entry!.pgn).toBe('1. d4 d5 2. c4');
    expect(getOpeningName(fen)).toBe(`${entry!.eco} · ${entry!.name}`);
  });

  it('funciona con FEN de 6 campos, con contadores distintos o con sólo placement y turno', () => {
    const fen = fenAfter(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
    const expected = lookupOpening(fen);
    expect(lookupOpening(fen.replace(/ \d+ \d+$/, ' 0 1'))).toEqual(expected);
    expect(lookupOpening(fen.split(' ').slice(0, 2).join(' '))).toEqual(expected);
    expect(lookupOpening(fen.replace(/ -\s+\d+ \d+$/, ' - 0 42'))).toEqual(expected);
  });

  it('aplica el respaldo por placement+turno si se quita el enroque', () => {
    const fen = fenAfter(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4']);
    const stripped = fen.replace('KQkq', '-');
    expect(stripped).not.toBe(fen);
    const entry = lookupOpening(stripped);
    expect(entry).not.toBeNull();
    expect(entry!.eco).toBe('C50');
    expect(entry!.name).toBe('Italian Game');

    // También con derechos de enroque totalmente distintos a los del libro.
    const wrongCastling = lookupOpening(fen.replace('KQkq', 'Kq'));
    expect(wrongCastling).toEqual(entry);
  });

  it('respaldo ignora la casilla de paso (FEN con captura al paso legal vs. variantes sin ella)', () => {
    // 6...d5 permite exd6 al paso, así que chess.js incluye "d6" como casilla de paso.
    const fenWithEp = fenAfter(['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5', 'c3', 'Nf6', 'd4', 'exd4', 'e5', 'd5']);
    expect(fenWithEp.split(' ')[3]).toBe('d6');
    const exact = lookupOpening(fenWithEp);
    expect(exact).not.toBeNull();
    expect(exact!.eco).toBe('C54');
    expect(exact!.name).toBe('Italian Game: Classical Variation, Greco Gambit, Modern Line');

    // Si el FEN pierde la casilla de paso, se encuentra la misma entrada (variante sin ep / placement+turno).
    const noEp = fenWithEp.replace(' d6 ', ' - ');
    expect(noEp).not.toBe(fenWithEp);
    expect(lookupOpening(noEp)).toEqual(exact);

    // Igual si además se pierden los derechos de enroque.
    expect(lookupOpening(noEp.replace('KQkq', '-'))).toEqual(exact);
  });

  it('devuelve null para FEN inválidos o posiciones fuera del libro', () => {
    const invalid = [
      '',
      '   ',
      'no es un fen',
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR', // sin turno
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x KQkq - 0 1', // turno inválido
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP w KQkq - 0 1', // 7 filas
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNRR w KQkq - 0 1', // casillas de más
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBN w KQkq - 0 1', // fila incompleta
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNX w KQkq - 0 1', // pieza inválida
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w ZZZZ - 0 1', // enroque inválido
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq z9 0 1', // al paso inválido
    ];
    for (const fen of invalid) {
      expect(lookupOpening(fen), JSON.stringify(fen)).toBeNull();
      expect(getOpeningName(fen), JSON.stringify(fen)).toBeNull();
    }
    expect(lookupOpening(null as unknown as string)).toBeNull();
    expect(getOpeningName(undefined as unknown as string)).toBeNull();

    // Posición legal pero inexistente en el libro (sólo reyes).
    const unknown = '8/8/8/8/8/8/8/4K2k w - - 0 1';
    expect(lookupOpening(unknown)).toBeNull();
    expect(getOpeningName(unknown)).toBeNull();
  });

  it('getOpeningName usa el punto medio con espacios alrededor', () => {
    const fen = fenAfter(['e4', 'c5']);
    const entry = lookupOpening(fen)!;
    expect(entry.name.toLowerCase()).toContain('sicilian');
    expect(getOpeningName(fen)).toBe(`${entry.eco} \u00b7 ${entry.name}`);
  });
});

describe('searchOpenings', () => {
  it('devuelve [] para consultas vacías o sólo espacios', () => {
    expect(searchOpenings('')).toEqual([]);
    expect(searchOpenings('   \t ')).toEqual([]);
  });

  it('encuentra aperturas sicilianas y respeta el límite', () => {
    const all = searchOpenings('Sicilian', 50);
    expect(all.length).toBe(50);
    for (const r of all) expect(r.name.toLowerCase()).toContain('sicilian');

    expect(searchOpenings('Sicilian')).toHaveLength(20);
    expect(searchOpenings('Sicilian', 5)).toHaveLength(5);
    expect(searchOpenings('Sicilian', 0)).toHaveLength(1);
    expect(searchOpenings('Sicilian', -10)).toHaveLength(1);
    expect(searchOpenings('Sicilian', 500)).toHaveLength(50);
    expect(searchOpenings('Sicilian', Number.NaN)).toHaveLength(20);
    expect(searchOpenings('Sicilian', 7.9)).toHaveLength(7);
    expect(searchOpenings('Defense', 100)).toHaveLength(50);
  });

  it('es insensible a mayúsculas y acentos', () => {
    const lower = searchOpenings('reti', 50);
    expect(lower.length).toBeGreaterThan(0);
    expect(lower.some((r) => r.name.startsWith('Réti'))).toBe(true);
    expect(searchOpenings('Réti', 50)).toEqual(lower);
    expect(searchOpenings('RETI', 50)).toEqual(lower);
    expect(searchOpenings('RÉTI', 50)).toEqual(lower);

    const sic = searchOpenings('sIcIlIaN', 10);
    expect(sic).toEqual(searchOpenings('SICILIAN', 10));
    expect(sic.length).toBe(10);
  });

  it('busca también por ECO y por PGN', () => {
    const byEco = searchOpenings('C50', 50);
    expect(byEco.length).toBeGreaterThan(0);
    for (const r of byEco) expect(r.eco).toBe('C50');
    expect(byEco.some((r) => r.name === 'Italian Game')).toBe(true);

    const byPgn = searchOpenings('1. e4 e5 2. Nf3 Nc6 3. Bc4', 50);
    expect(byPgn.some((r) => r.name === 'Italian Game')).toBe(true);
    for (const r of byPgn) {
      const haystack = `${r.name} ${r.eco} ${r.pgn}`.toLowerCase();
      for (const token of ['1.', 'e4', 'e5', '2.', 'nf3', 'nc6', '3.', 'bc4']) {
        expect(haystack).toContain(token);
      }
    }
  });

  it('exige que todos los términos aparezcan y ordena por nombre ascendente', () => {
    const results = searchOpenings('sicilian najdorf', 50);
    expect(results.length).toBeGreaterThan(0);
    expect(results.length).toBeLessThanOrEqual(50);
    for (const r of results) {
      expect(r.name.toLowerCase()).toContain('sicilian');
      expect(r.name.toLowerCase()).toContain('najdorf');
    }

    const sorted = searchOpenings('defense', 50);
    expect(sorted).toHaveLength(50);
    const names = sorted.map((r) => r.name);
    const expectedOrder = [...names].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    expect(names).toEqual(expectedOrder);

    // Determinista entre llamadas.
    expect(searchOpenings('defense', 50)).toEqual(sorted);
  });

  it('cada resultado incluye epd coherente con lookupOpening y es una copia mutable', () => {
    const results = searchOpenings('Italian Game', 10);
    expect(results.length).toBeGreaterThan(0);
    for (const r of results) {
      expect(Object.keys(r).sort()).toEqual(['eco', 'epd', 'name', 'pgn']);
      expect(r.epd.split(' ')).toHaveLength(4);
      const looked = lookupOpening(`${r.epd} 0 1`);
      expect(looked).toEqual({ eco: r.eco, name: r.name, pgn: r.pgn });
    }

    const first = searchOpenings('Italian Game', 1)[0];
    const originalName = first.name;
    first.name = 'mutado';
    first.epd = 'mutado';
    expect(searchOpenings('Italian Game', 1)[0].name).toBe(originalName);
  });

  it('limit no numérico o query no string no rompen la búsqueda', () => {
    expect(searchOpenings('Sicilian', Number.POSITIVE_INFINITY)).toHaveLength(20);
    expect(searchOpenings(null as unknown as string)).toEqual([]);
    expect(searchOpenings(undefined as unknown as string)).toEqual([]);
  });
});
