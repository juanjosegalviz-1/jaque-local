import { LoaderCircle, QrCode, Settings2, WifiOff } from 'lucide-react';
import type { EngineAnalysisState } from '../../hooks/useEngineAnalysis';
import { useAppStore } from '../../state/useAppStore';
import { pieceUrl } from '../../lib/themes';
import type { AppTab } from '../../types';

interface TopBarProps {
  engine: EngineAnalysisState;
}

const TITLES: Record<AppTab, { eyebrow: string; title: string }> = {
  live: { eyebrow: 'En vivo', title: 'Copiloto en tiempo real' },
  board: { eyebrow: 'Tablero', title: 'Análisis libre' },
  import: { eyebrow: 'Importar', title: 'Captura, FEN o PGN' },
  history: { eyebrow: 'Historial', title: 'Sesiones guardadas' },
};

export function TopBar({ engine }: TopBarProps) {
  const activeTab = useAppStore((s) => s.activeTab);
  const live = useAppStore((s) => s.live);
  const board = useAppStore((s) => s.board);
  const settings = useAppStore((s) => s.settings);
  const openSettings = useAppStore((s) => s.openSettings);
  const openShare = useAppStore((s) => s.openShare);

  const meta = TITLES[activeTab];
  const showSide = activeTab === 'live' || activeTab === 'board';
  const side = activeTab === 'live' ? live.playerSide : board.playerSide;

  const state = engine.status.state;
  const ready = state === 'ready';
  const connecting = state === 'connecting';
  const engineName = engine.status.name ?? 'Stockfish 19';
  const fresh = engine.snapshot && engine.snapshot.fen === (activeTab === 'live' ? live.fen : activeTab === 'board' ? board.fen : '') ? engine.snapshot : null;
  const depth = fresh?.depth ?? 0;

  const profile =
    settings.analysisMode === 'ultra'
      ? settings.fastWin
        ? 'Verdugo'
        : 'Ultra'
      : settings.analysisMode === 'max'
        ? 'Máxima'
        : settings.analysisMode === 'fast'
          ? 'Rápido'
          : 'Equilibrado';

  let sub = `${profile} · listo`;
  if (ready) {
    if (engine.isAnalyzing) sub = depth > 0 ? `${profile} · d${depth}` : `${profile} · pensando…`;
    else if (fresh?.complete) sub = `${profile} · d${depth}`;
  } else if (connecting) {
    sub = 'Iniciando motor local';
  } else {
    sub = 'Reconectando…';
  }

  return (
    <header className="topbar">
      <div className="topbar__title">
        <div className="mobile-brand" aria-label="Jaque Local">
          <span className="brand-mark serif" aria-hidden="true">
            J
          </span>
          <span className="mobile-brand__word serif">
            Jaque<span className="brand-dot">.</span>
          </span>
        </div>
        <div className="topbar__titles">
          <span className="eyebrow">{meta.eyebrow}</span>
          <h1>{meta.title}</h1>
        </div>
      </div>

      <div className="topbar__right">
        {showSide && (
          <span className="topbar__side chip chip--plain" title="Tu color en esta sesión">
            <img src={pieceUrl(settings.pieceSet, side, 'k')} alt="" draggable={false} />
            <span>
              Tú · {side === 'w' ? 'Blancas' : 'Negras'}
              {activeTab === 'live' && live.sideMode === 'auto' ? ' · auto' : ''}
            </span>
          </span>
        )}

        <div
          className={`engine-chip engine-chip--${state} ${engine.isAnalyzing ? 'is-working' : ''}`}
          title={engine.status.error ?? 'Stockfish 19 se ejecuta en tu equipo'}
        >
          <span className="engine-chip__icon">
            {ready ? (
              <span className={`dot ${engine.isAnalyzing ? 'dot--pulse' : ''}`} />
            ) : connecting ? (
              <LoaderCircle className="spin" aria-hidden="true" />
            ) : (
              <WifiOff aria-hidden="true" />
            )}
          </span>
          <span className="engine-chip__text">
            <strong>{ready ? engineName : connecting ? 'Conectando…' : 'Motor sin conexión'}</strong>
            <small>{sub}</small>
          </span>
        </div>

        <button
          type="button"
          className="icon-btn topbar__btn topbar__btn--qr"
          onClick={openShare}
          aria-label="Abrir en el móvil"
          title="Abrir en el móvil (QR y red local)"
        >
          <QrCode aria-hidden="true" />
        </button>
        <button
          type="button"
          className="icon-btn topbar__btn"
          onClick={openSettings}
          aria-label="Ajustes"
          title="Ajustes"
        >
          <Settings2 aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
