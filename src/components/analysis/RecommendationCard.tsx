import { BookOpen, Handshake, LoaderCircle, RefreshCw, Trophy, WifiOff } from 'lucide-react';
import type { AnalysisModel } from '../../hooks/useAnalysisModel';
import type { Color, EngineSnapshot, EngineStatus, PieceSetId } from '../../types';
import { pieceUrl } from '../../lib/themes';
import { pieceAt } from '../../lib/chess/position';
import { parseUci } from '../../lib/chess/pv';

interface RecommendationCardProps {
  fen: string;
  model: AnalysisModel;
  snapshot: EngineSnapshot | null;
  status: EngineStatus;
  isAnalyzing: boolean;
  engineError?: string | null;
  onReconnect?: () => void;
  context: 'live' | 'board' | 'import';
  pieceSet: PieceSetId;
}

export function RecommendationCard({
  fen,
  model,
  snapshot,
  status,
  isAnalyzing,
  engineError,
  onReconnect,
  context,
  pieceSet,
}: RecommendationCardProps) {
  const { info, turn, bestLine, openingLabel, evalTextPlayer, scorePlayerPawns, winChancePlayer, advantageUserLabel, advantageLabel, advantageTone } = model;
  const fresh = snapshot && snapshot.fen === fen ? snapshot : null;

  // Posición terminada
  if (info.valid && info.isGameOver) {
    const wonByPlayer = info.isCheckmate && info.winner === model.playerSide;
    const Icon = info.isCheckmate ? Trophy : Handshake;
    return (
      <section className={`rec-card rec-card--terminal ${wonByPlayer ? 'is-win' : ''}`} aria-live="polite">
        <div className="rec-card__top">
          <span className="rec-label">
            <span className="dot" />
            Partida terminada
          </span>
          <span className="rec-terminal-icon">
            <Icon aria-hidden="true" />
          </span>
        </div>
        <h2 className="rec-terminal-title serif">{info.resultLabel}</h2>
        <p className="rec-terminal-detail">{info.resultDetail}</p>
      </section>
    );
  }

  if (!info.valid) {
    return (
      <section className="rec-card rec-card--offline" aria-live="polite">
        <span className="rec-label">
          <span className="dot" />
          Posición no válida
        </span>
        <h2 className="rec-offline-title">No puedo leer esta posición</h2>
        <p className="rec-offline-text">Revisa la notación FEN o vuelve a sincronizar el tablero.</p>
      </section>
    );
  }

  // Motor desconectado / conectando
  const offline = status.state === 'offline' || status.state === 'error';
  if (!bestLine && (offline || (status.state === 'connecting' && !fresh))) {
    return (
      <section className="rec-card rec-card--offline" aria-live="polite">
        <span className="rec-label">
          <span className="dot" />
          {offline ? 'Motor desconectado' : 'Conectando'}
        </span>
        <div className="rec-offline-body">
          {offline ? <WifiOff aria-hidden="true" /> : <LoaderCircle className="spin" aria-hidden="true" />}
          <div>
            <h2 className="rec-offline-title">
              {offline ? 'Stockfish no responde' : 'Iniciando Stockfish 19…'}
            </h2>
            <p className="rec-offline-text">
              {offline
                ? 'El servidor local de Jaque no está disponible. Comprueba que la aplicación siga abierta en tu equipo.'
                : 'Preparando el motor local. Solo tardará un instante.'}
            </p>
          </div>
        </div>
        {offline && onReconnect && (
          <button type="button" className="btn btn--secondary btn--sm" onClick={onReconnect}>
            <RefreshCw aria-hidden="true" />
            Reconectar
          </button>
        )}
        {status.error && <p className="rec-offline-meta mono">{status.error}</p>}
      </section>
    );
  }

  // Calculando primera línea
  if (!bestLine) {
    return (
      <section className="rec-card rec-card--loading" aria-live="polite" aria-busy="true">
        <div className="rec-card__top">
          <span className="rec-label">
            <LoaderCircle className="spin" aria-hidden="true" />
            Analizando posición
          </span>
          <span className="rec-depth mono">Stockfish 19</span>
        </div>
        <div className="rec-skeleton">
          <div className="rec-skeleton__piece" />
          <div className="rec-skeleton__text" />
        </div>
        <p className="rec-loading-text">Calculando la mejor jugada…</p>
        {engineError && <p className="rec-offline-meta mono">{engineError}</p>}
      </section>
    );
  }

  const bestUci = bestLine.pv[0] ?? '';
  const bestSan = bestLine.pvSan[0] ?? bestUci ?? '—';
  let movedPiece: { color: Color; type: string } | null = null;
  try {
    const parsed = parseUci(bestUci);
    movedPiece = pieceAt(fen, parsed.from);
  } catch {
    movedPiece = null;
  }
  if (!movedPiece) movedPiece = { color: turn, type: 'p' };

  const rivalMove = !model.isUserTurn;
  const label = model.isUserTurn
    ? 'Tu mejor jugada'
    : context === 'live'
      ? 'Mejor respuesta del rival'
      : `Mejor jugada para las ${turn === 'w' ? 'blancas' : 'negras'}`;

  const tone =
    scorePlayerPawns === null ? 'neutral' : scorePlayerPawns > 0.3 ? 'good' : scorePlayerPawns < -0.3 ? 'bad' : 'neutral';
  const complete = Boolean(fresh?.complete);
  const stable = complete && !isAnalyzing;
  // Con el perfil Verdugo el motor sigue profundizando hasta 9 s, pero la jugada ya
  // es plenamente utilizable en cuanto alcanza profundidad alta (~0,1-0,4 s).
  const solid = !stable && Boolean(fresh && fresh.depth >= 18 && bestLine.pv.length > 0);
  const stateLabel = stable
    ? 'Análisis estable'
    : complete
      ? 'En caché · actualizando'
      : solid
        ? 'Jugada sólida'
        : 'Mejorando en directo';

  return (
    <section className={`rec-card ${rivalMove ? 'rec-card--rival' : ''}`} aria-live="polite">
      <div className="rec-card__top">
        <span className="rec-label">
          <span className={`dot ${isAnalyzing ? '' : 'dot--pulse'}`} />
          {label}
        </span>
        {openingLabel && (
          <span className="rec-opening" title={openingLabel}>
            <BookOpen aria-hidden="true" />
            <span>{openingLabel}</span>
          </span>
        )}
      </div>

      <div className="rec-main">
        <div className="rec-move">
          <div className="rec-piece-wrap">
            <img
              src={pieceUrl(pieceSet, movedPiece.color, movedPiece.type)}
              alt=""
              className="rec-piece"
              draggable={false}
            />
          </div>
          <h2 className="rec-san" aria-label={`Jugada recomendada: ${bestSan}`}>
            {bestSan}
          </h2>
        </div>
        <div className={`rec-eval rec-eval--${tone}`} title="Evaluación desde tu perspectiva">
          <span className="rec-eval__value mono">{evalTextPlayer}</span>
          <span className="rec-eval__caption">tu evaluación</span>
        </div>
      </div>

      <div className="rec-sub">
        <span className={`rec-adv rec-adv--${advantageTone}`}>{advantageUserLabel}</span>
        {winChancePlayer !== null && (
          <span className="rec-win" title="Probabilidad de victoria estimada por Stockfish (WDL)">
            Victoria {Math.round(winChancePlayer * 100)}%
          </span>
        )}
        {advantageLabel && advantageLabel !== advantageUserLabel && advantageTone !== 'neutral' && (
          <span className="rec-adv-detail">{advantageLabel}</span>
        )}
      </div>

      <div className="rec-foot">
        <span className={`rec-engine ${stable ? '' : 'is-live'} ${isAnalyzing ? 'is-thinking' : ''}`}>
          <span className={`dot ${stable ? '' : 'dot--pulse'}`} aria-hidden="true" />
          {stateLabel} · d{fresh?.depth ?? bestLine.depth}
        </span>
        {fresh && fresh.lines.length > 1 && (
          <span className="rec-alt mono">{fresh.lines.length} líneas</span>
        )}
      </div>
      {engineError && <p className="rec-offline-meta mono">{engineError}</p>}
    </section>
  );
}
