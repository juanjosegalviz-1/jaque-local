import type { Color, EngineLine, EngineSnapshot, EngineStatus } from '../../types';
import { formatScore, scoreForPerspective } from '../../lib/chess/analysis';

interface EngineLinesProps {
  lines: EngineLine[];
  turn: Color;
  playerSide: Color;
  selectedIndex: number;
  onSelect: (index: number) => void;
  snapshot: EngineSnapshot | null;
  isAnalyzing: boolean;
  status: EngineStatus;
  terminal?: boolean;
}

function formatNodes(nodes: number): string {
  if (!Number.isFinite(nodes) || nodes <= 0) return '';
  if (nodes >= 1_000_000) return `${(nodes / 1_000_000).toFixed(1)}M`;
  if (nodes >= 1_000) return `${(nodes / 1_000).toFixed(0)}k`;
  return String(nodes);
}

export function EngineLines({
  lines,
  turn,
  playerSide,
  selectedIndex,
  onSelect,
  snapshot,
  isAnalyzing,
  status,
  terminal = false,
}: EngineLinesProps) {
  const depth = snapshot?.depth ?? 0;
  const loading = !lines.length && !terminal && (isAnalyzing || status.state === 'connecting');

  return (
    <section className="lines-section" aria-label="Líneas del motor">
      <header className="section-head">
        <div className="section-head__title">
          <h3>Líneas del motor</h3>
          <span className="section-head__hint" title="Las evaluaciones se muestran desde tu perspectiva">
            desde tu lado
          </span>
        </div>
        <div className="lines-meta">
          {snapshot && depth > 0 && (
            <>
              {snapshot.nodes > 0 && <span className="lines-meta__nodes mono">{formatNodes(snapshot.nodes)} nodos</span>}
              <span className={`lines-meta__depth mono ${isAnalyzing && !snapshot?.complete ? 'is-live' : ''}`}>
                {isAnalyzing && !snapshot?.complete && <span className="dot dot--pulse" aria-hidden="true" />}
                d{depth}
              </span>
            </>
          )}
        </div>
      </header>

      {loading && (
        <div className="lines-skeleton" aria-hidden="true">
          {[0, 1, 2].slice(0, 3).map((i) => (
            <div className="lines-skeleton__row" key={i}>
              <span className="skeleton skeleton--dot" />
              <span className="skeleton skeleton--move" />
              <span className="skeleton skeleton--rest" />
            </div>
          ))}
        </div>
      )}

      {!loading && lines.length === 0 && (
        <p className="lines-empty">
          {terminal ? 'La partida ha terminado; no hay jugadas que calcular.' : 'Sin líneas disponibles por ahora.'}
        </p>
      )}

      {lines.length > 0 && (
        <ol className="lines-list">
          {lines.map((line, index) => {
            const firstSan = line.pvSan[0] ?? line.pv[0] ?? '—';
            const rest = line.pvSan.slice(1, 10).join(' ');
            const evalText = formatScore(line.score, turn, playerSide);
            const own = scoreForPerspective(line.score, turn, playerSide);
            const tone = own > 0.35 ? 'good' : own < -0.35 ? 'bad' : 'even';
            const selected = index === selectedIndex;
            const isMate = line.score.type === 'mate';
            return (
              <li key={`${line.multipv}-${line.pv[0] ?? index}`}>
                <button
                  type="button"
                  className={`line-row ${selected ? 'is-selected' : ''}`}
                  onClick={() => onSelect(index)}
                  aria-pressed={selected}
                  title={`Ver flecha de esta línea · ${line.pvSan.join(' ')}`}
                >
                  <span className={`line-rank ${selected ? 'is-selected' : ''}`}>{index + 1}</span>
                  <span className="line-body">
                    <span className="line-body__top">
                      <span className="line-first">{firstSan}</span>
                      <span className={`line-eval mono line-eval--${tone} ${isMate ? 'is-mate' : ''}`}>{evalText}</span>
                    </span>
                    {rest && <span className="line-cont mono">{rest}</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}
