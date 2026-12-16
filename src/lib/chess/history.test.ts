import { describe, expect, it } from 'vitest';
import { Chess } from 'chess.js';
import type { MoveRecord } from '../../types';
import { START_FEN } from '../../types';
import { buildEngineHistory } from './history';

function recordsFromSan(moves: string[], baseFen = START_FEN): { records: MoveRecord[]; finalFen: string } {
  const chess = new Chess(baseFen);
  const records: MoveRecord[] = [];
  moves.forEach((san, index) => {
    const before = chess.fen();
    const move = chess.move(san);
    records.push({
      ply: index,
      san: move.san,
      uci: `${move.from}${move.to}${move.promotion ?? ''}`,
      color: move.color,
      fenBefore: before,
      fenAfter: move.after,
      from: move.from,
      to: move.to,
      piece: move.piece,
      timestamp: index,
    });
  });
  return { records, finalFen: chess.fen() };
}

describe('buildEngineHistory', () => {
  it('devuelve null sin historial o con FEN inválido', () => {
    expect(buildEngineHistory(START_FEN, [])).toBeNull();
    expect(buildEngineHistory(START_FEN, null)).toBeNull();
    expect(buildEngineHistory('no es fen', [])).toBeNull();
  });

  it('construye base + jugadas UCI de una cadena continua', () => {
    const { records, finalFen } = recordsFromSan(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5']);
    const history = buildEngineHistory(finalFen, records);
    expect(history).not.toBeNull();
    expect(history!.baseFen).toBe(START_FEN);
    expect(history!.moves).toEqual(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5']);
    expect(history!.signature).toMatch(/^[0-9a-f]{8}$/);

    // La propia secuencia es legal y llega a la posición actual.
    const chess = new Chess(history!.baseFen);
    for (const move of history!.moves) chess.move(move);
    expect(chess.fen()).toBe(finalFen);
    // Estable entre llamadas.
    expect(buildEngineHistory(finalFen, records)!.signature).toBe(history!.signature);
  });

  it('incluye coronaciones con UCI completo (pieza incluida)', () => {
    const base = '4k3/3P4/8/8/8/8/8/4K3 w - - 0 1';
    const { records, finalFen } = recordsFromSan(['d8=Q+', 'Kxd8'], base);
    const history = buildEngineHistory(finalFen, records);
    expect(history).not.toBeNull();
    expect(history!.baseFen).toBe(base);
    expect(history!.moves).toEqual(['d7d8q', 'e8d8']);
  });

  it('toma el sufijo continuo más largo si la cadena se rompió al principio', () => {
    const { records, finalFen } = recordsFromSan(['e4', 'e5', 'Nf3', 'Nc6']);
    const broken: MoveRecord[] = [
      { ...records[0]!, fenBefore: 'f8/8/8/8/8/8/8/8 w - - 0 1' },
      ...records.slice(1),
    ];
    const history = buildEngineHistory(finalFen, broken);
    expect(history).not.toBeNull();
    // Empieza en el registro 1 (e5), cuyo fenBefore es la posición tras 1.e4.
    expect(history!.baseFen).toBe(records[1]!.fenBefore);
    expect(history!.moves).toEqual(['e7e5', 'g1f3', 'b8c6']);
  });

  it('ignora el historial si no termina en el FEN actual', () => {
    const { records } = recordsFromSan(['e4', 'e5']);
    expect(buildEngineHistory(START_FEN, records)).toBeNull();
  });

  it('selecciona el último registro que coincide si hay entradas posteriores de otra rama', () => {
    const { records, finalFen } = recordsFromSan(['e4', 'e5', 'Nf3', 'Nc6']);
    // Historial tras deshacer dos jugadas y volver a otra línea: los registros
    // antiguos quedan al principio y los nuevos al final.
    const branchRecords = records.slice(0, 2);
    const chess = new Chess(branchRecords[1]!.fenAfter);
    const before = chess.fen();
    const m = chess.move('Bc4');
    const branch: MoveRecord = {
      ply: 2,
      san: m.san,
      uci: `${m.from}${m.to}`,
      color: m.color,
      fenBefore: before,
      fenAfter: m.after,
      from: m.from,
      to: m.to,
      piece: m.piece,
      timestamp: 2,
    };
    const all = [...records, ...branchRecords, branch];
    const history = buildEngineHistory(chess.fen(), all);
    expect(history).not.toBeNull();
    expect(history!.moves).toEqual(['e2e4', 'e7e5', 'f1c4']);
    expect(finalFen).not.toBe(chess.fen());
  });

  it('se detiene en un registro marcado como reconstruido', () => {
    const { records, finalFen } = recordsFromSan(['e4', 'e5', 'Nf3']);
    const withRebuilt = records.map((r, i) => (i === 1 ? { ...r, rebuilt: true } : r));
    const history = buildEngineHistory(finalFen, withRebuilt);
    expect(history).not.toBeNull();
    expect(history!.baseFen).toBe(records[2]!.fenBefore);
    expect(history!.moves).toEqual(['g1f3']);
  });

  it('cambia la firma si cambia el historial aunque el FEN sea el mismo', () => {
    const kingside = recordsFromSan(['Nf3', 'Nf6', 'Ng1', 'Ng8']);
    const queenside = recordsFromSan(['Nc3', 'Nc6', 'Nb1', 'Nb8']);
    expect(kingside.finalFen).toBe(queenside.finalFen);
    const a = buildEngineHistory(kingside.finalFen, kingside.records)!;
    const b = buildEngineHistory(queenside.finalFen, queenside.records)!;
    expect(a.baseFen).toBe(b.baseFen);
    expect(a.moves).not.toEqual(b.moves);
    expect(a.signature).not.toBe(b.signature);
  });
});
