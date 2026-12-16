import { useEffect, useMemo, useRef } from 'react';
import type { MoveClass, MoveRecord } from '../../types';
import { MOVE_CLASS_META } from '../../lib/chess/analysis';

interface MoveListProps {
  history: MoveRecord[];
}

interface MoveRow {
  moveNo: number;
  white?: MoveRecord;
  black?: MoveRecord;
}

function moveNumber(record: MoveRecord): number {
  const parts = record.fenBefore.split(' ');
  const no = Number(parts[5]);
  return Number.isFinite(no) && no > 0 ? no : Math.floor(record.ply / 2) + 1;
}

export function MoveList({ history }: MoveListProps) {
  const scrollRef = useRef<HTMLDivElement>(null);

  const rows = useMemo<MoveRow[]>(() => {
    const visible = history.filter((m) => !m.rebuilt);
    const map = new Map<number, MoveRow>();
    for (const record of visible) {
      const no = moveNumber(record);
      const row = map.get(no) ?? { moveNo: no };
      if (record.color === 'w') row.white = record;
      else row.black = record;
      map.set(no, row);
    }
    return [...map.values()].sort((a, b) => a.moveNo - b.moveNo);
  }, [history]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [history.length]);

  return (
    <section className="moves-section" aria-label="Jugadas de la partida">
      <header className="section-head">
        <div className="section-head__title">
          <h3>Jugadas</h3>
          {history.length > 0 && <span className="section-head__count mono">{history.length}</span>}
        </div>
      </header>

      {rows.length === 0 ? (
        <p className="moves-empty">Las jugadas aparecerán aquí a medida que avance la partida.</p>
      ) : (
        <div className="movelist" ref={scrollRef}>
          {rows.map((row) => (
            <div className="movelist__row" key={row.moveNo}>
              <span className="movelist__num mono">{row.moveNo}.</span>
              <MoveCell record={row.white} />
              <MoveCell record={row.black} />
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function MoveCell({ record }: { record?: MoveRecord }) {
  if (!record) return <span className="movelist__cell is-empty">…</span>;
  const cls = record.classification as MoveClass | undefined;
  const meta = cls ? MOVE_CLASS_META[cls] : null;
  const loss = record.lossP;
  const title = meta
    ? `${meta.label}${typeof loss === 'number' ? ` · pierde ${loss.toFixed(2)} peones` : ''}`
    : record.san;
  return (
    <span className={`movelist__cell ${cls ? `move-${meta?.tone ?? 'neutral'}` : ''}`} title={title}>
      <span className="movelist__san">{record.san}</span>
      {meta && cls !== 'neutral' && cls !== 'forced' && (
        <span className={`move-tag move-tag--${meta.tone}`} aria-label={meta.label}>
          {meta.symbol}
        </span>
      )}
      {cls === 'forced' && <span className="move-tag move-tag--neutral">forzada</span>}
    </span>
  );
}
