import type { BoardOrientation } from '../../types';
import { evalBarPercent } from '../../lib/chess/analysis';

interface EvalBarProps {
  /** Evaluación en peones desde la perspectiva de las blancas. */
  whitePawns: number | null;
  orientation: BoardOrientation;
  label?: string;
}

export function EvalBar({ whitePawns, orientation, label }: EvalBarProps) {
  if (whitePawns === null || !Number.isFinite(whitePawns)) {
    return (
      <div className="evalbar evalbar--idle" aria-hidden="true">
        <div className="evalbar__placeholder" />
      </div>
    );
  }

  const whitePct = evalBarPercent(whitePawns);
  const blackPct = 100 - whitePct;
  const whiteAtBottom = orientation === 'white';
  const whiteStyle = whiteAtBottom
    ? { height: `${whitePct}%`, bottom: 0 }
    : { height: `${whitePct}%`, top: 0 };
  const blackStyle = whiteAtBottom
    ? { height: `${blackPct}%`, top: 0 }
    : { height: `${blackPct}%`, bottom: 0 };

  return (
    <div
      className="evalbar"
      role="meter"
      aria-label="Barra de evaluación"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(whitePct)}
      title={label ?? `Evaluación: ${whitePawns > 0 ? '+' : ''}${whitePawns.toFixed(2)} (blancas)`}
    >
      <div className="evalbar__side evalbar__side--black" style={blackStyle} />
      <div className="evalbar__side evalbar__side--white" style={whiteStyle} />
      <div className="evalbar__mid" />
    </div>
  );
}
