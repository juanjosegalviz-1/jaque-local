import { useMemo } from 'react';
import type { MoveRecord } from '../../types';

interface EvalGraphProps {
  moves: MoveRecord[];
  height?: number;
}

const MAX_ABS = 6;

export function EvalGraph({ moves, height = 112 }: EvalGraphProps) {
  const points = useMemo(() => {
    const evals: number[] = [];
    for (const move of moves) {
      if (typeof move.evalAfterWhite === 'number' && Number.isFinite(move.evalAfterWhite)) {
        evals.push(Math.max(-MAX_ABS, Math.min(MAX_ABS, move.evalAfterWhite)));
      }
    }
    return evals;
  }, [moves]);

  if (points.length < 2) {
    return (
      <div className="evalgraph evalgraph--empty" style={{ height }}>
        <span>El gráfico de evaluación aparecerá cuando el motor analice varias jugadas.</span>
      </div>
    );
  }

  const W = 360;
  const H = 112;
  const padX = 10;
  const padY = 10;
  const mid = H / 2;
  const usableW = W - padX * 2;
  const usableH = H / 2 - padY;
  const step = usableW / (points.length - 1);
  const coords = points.map((value, index) => ({
    x: padX + index * step,
    y: mid - (value / MAX_ABS) * usableH,
  }));
  const line = coords.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
  const area = `${padX},${H - padY / 2} ${line} ${(padX + usableW).toFixed(2)},${H - padY / 2}`;
  const last = points[points.length - 1];
  const positive = last >= 0;

  return (
    <div className="evalgraph" style={{ height }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label="Gráfico de evaluación de la partida">
        <defs>
          <linearGradient id="evalgraph-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.28" />
            <stop offset="100%" stopColor="var(--accent)" stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <line x1={padX} y1={mid} x2={W - padX} y2={mid} className="evalgraph__zero" />
        <line x1={padX} y1={padY} x2={W - padX} y2={padY} className="evalgraph__guide" />
        <line x1={padX} y1={H - padY} x2={W - padX} y2={H - padY} className="evalgraph__guide" />
        <polygon points={area} fill="url(#evalgraph-fill)" />
        <polyline points={line} className="evalgraph__line" />
        <circle cx={coords[coords.length - 1].x} cy={coords[coords.length - 1].y} r="3.2" className="evalgraph__dot" />
      </svg>
      <span className="evalgraph__label evalgraph__label--top mono">+6</span>
      <span className="evalgraph__label evalgraph__label--mid mono">0</span>
      <span className="evalgraph__label evalgraph__label--bottom mono">−6</span>
      <span className={`evalgraph__last mono ${positive ? 'is-good' : 'is-bad'}`}>
        {positive ? '+' : '−'}
        {Math.abs(last).toFixed(1)}
      </span>
    </div>
  );
}
