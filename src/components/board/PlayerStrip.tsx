import { Crown, LoaderCircle } from 'lucide-react';
import type { Color, PieceSetId } from '../../types';
import { PIECE_NAMES_ES, pieceUrl } from '../../lib/themes';

interface PlayerStripProps {
  color: Color;
  name: string;
  badge?: string;
  badgeTone?: 'accent' | 'amber' | 'neutral' | 'blue';
  isTurn: boolean;
  turnText?: string;
  captured: string[];
  materialDiff?: number;
  pieceSet: PieceSetId;
  thinking?: boolean;
  align?: 'top' | 'bottom';
}

export function PlayerStrip({
  color,
  name,
  badge,
  badgeTone = 'neutral',
  isTurn,
  turnText,
  captured,
  materialDiff = 0,
  pieceSet,
  thinking = false,
  align = 'bottom',
}: PlayerStripProps) {
  const capturedColor: Color = color === 'w' ? 'b' : 'w';
  const material = color === 'w' ? Math.max(0, materialDiff) : Math.max(0, -materialDiff);

  return (
    <div className={`player-strip player-strip--${align} ${isTurn ? 'is-turn' : ''}`}>
      <div className="player-strip__who">
        <div className={`player-avatar player-avatar--${color}`}>
          <img src={pieceUrl(pieceSet, color, 'k')} alt={color === 'w' ? 'Rey blanco' : 'Rey negro'} draggable={false} />
        </div>
        <div className="player-strip__names">
          <div className="player-strip__name-row">
            <span className="player-strip__name">{name}</span>
            {badge && <span className={`player-badge player-badge--${badgeTone}`}>{badge}</span>}
          </div>
          {(captured.length > 0 || material > 0) && (
            <div className="player-strip__captured" aria-label={`Piezas capturadas: ${captured.length}`}>
              {captured.map((type, index) => (
                <img
                  key={`${type}-${index}`}
                  src={pieceUrl(pieceSet, capturedColor, type)}
                  alt={PIECE_NAMES_ES[type] ?? type}
                  title={`${PIECE_NAMES_ES[type] ?? type} capturado`}
                  draggable={false}
                />
              ))}
              {material > 0 && <span className="player-strip__material mono">+{material}</span>}
            </div>
          )}
        </div>
      </div>

      <div className="player-strip__status">
        {isTurn ? (
          <span className={`turn-pill ${badgeTone === 'amber' ? 'turn-pill--amber' : badgeTone === 'neutral' ? 'turn-pill--neutral' : ''}`}>
            {thinking ? <LoaderCircle className="spin" aria-hidden="true" /> : <span className="dot dot--pulse" aria-hidden="true" />}
            {turnText ?? (thinking ? 'Pensando…' : 'En turno')}
          </span>
        ) : (
          <span className="turn-idle">
            <Crown aria-hidden="true" />
            {color === 'w' ? 'Blancas' : 'Negras'}
          </span>
        )}
      </div>
    </div>
  );
}
