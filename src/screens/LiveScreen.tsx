import { useMemo } from 'react';
import { Camera, Copy, ExternalLink, FlipVertical2, MonitorUp, Square } from 'lucide-react';
import type { EngineAnalysisState } from '../hooks/useEngineAnalysis';
import { useAnalysisModel } from '../hooks/useAnalysisModel';
import { useLiveCapture } from '../hooks/useLiveCapture';
import { useOverlay } from '../hooks/useOverlay';
import { useAppStore } from '../state/useAppStore';
import { summarizeCaptures } from '../lib/chess/position';
import { SourcePanel } from '../components/live/SourcePanel';
import { ChessBoard } from '../components/board/ChessBoard';
import { EvalBar } from '../components/board/EvalBar';
import { PlayerStrip } from '../components/board/PlayerStrip';
import { AnalysisPanel } from '../components/analysis/AnalysisPanel';
import type { Color } from '../types';

interface LiveScreenProps {
  engine: EngineAnalysisState;
}

export function LiveScreen({ engine }: LiveScreenProps) {
  const live = useAppStore((s) => s.live);
  const settings = useAppStore((s) => s.settings);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const boardLoadHistory = useAppStore((s) => s.boardLoadHistory);
  const showToast = useAppStore((s) => s.showToast);
  const liveSetOrientation = useAppStore((s) => s.liveSetOrientation);
  const liveSetPlayerSide = useAppStore((s) => s.liveSetPlayerSide);

  const capture = useLiveCapture();

  const model = useAnalysisModel({
    fen: live.fen,
    snapshot: engine.snapshot,
    playerSide: live.playerSide,
    settings,
    context: 'live',
    engineStatus: engine.status,
    isAnalyzing: engine.isAnalyzing,
  });

  const overlay = useOverlay({ capture, live, engine, model });

  const captures = useMemo(() => summarizeCaptures(live.fen), [live.fen]);

  const topColor: Color = live.orientation === 'white' ? 'b' : 'w';
  const bottomColor: Color = topColor === 'w' ? 'b' : 'w';

  const playerFor = (color: Color) => {
    const isUser = color === live.playerSide;
    return {
      name: isUser ? 'Tú' : 'Rival',
      badge: color === 'w' ? 'Blancas' : 'Negras',
      badgeTone: (isUser ? 'accent' : 'amber') as 'accent' | 'amber',
      captured: color === 'w' ? captures.byWhite : captures.byBlack,
    };
  };

  const stripFor = (color: Color, align: 'top' | 'bottom') => {
    const who = playerFor(color);
    const isTurn = live.turn === color;
    const isUser = color === live.playerSide;
    void isUser;
    return (
      <PlayerStrip
        color={color}
        name={who.name}
        badge={who.badge}
        badgeTone={who.badgeTone}
        isTurn={isTurn}
        turnText={isUser ? 'Tu turno' : 'Turno del rival'}
        thinking={isTurn && engine.isAnalyzing && Boolean(engine.snapshot)}
        captured={who.captured}
        materialDiff={captures.materialWhite}
        pieceSet={settings.pieceSet}
        align={align}
      />
    );
  };

  const openInBoard = () => {
    capture.stop();
    boardLoadHistory(live.history, live.fen, live.playerSide);
    setActiveTab('board');
  };

  const copyFen = async () => {
    try {
      await navigator.clipboard.writeText(live.fen);
      showToast('FEN copiado al portapapeles.', 'accent');
    } catch {
      showToast('No se pudo copiar al portapapeles.', 'danger');
    }
  };

  const flipView = () => {
    const next = live.orientation === 'white' ? 'black' : 'white';
    // Voltear la vista equivale a elegir manualmente el color que queda abajo.
    liveSetPlayerSide(next === 'white' ? 'w' : 'b');
    liveSetOrientation(next);
  };

  const captureActive = capture.mode !== 'idle';
  const demo = !live.synced && !captureActive;

  return (
    <div className="live-grid screen-grid">
      <SourcePanel
        capture={capture}
        overlay={overlay}
        onGoImport={() => {
          capture.stop();
          setActiveTab('import');
        }}
        onGoBoard={() => {
          capture.stop();
          if (live.synced) boardLoadHistory(live.history, live.fen, live.playerSide);
          setActiveTab('board');
        }}
      />

      <section className="live-center table-zone" aria-label="Mesa de juego en vivo">
        <div className="mobile-source-bar">
          {captureActive ? (
            <button type="button" className="btn btn--danger btn--sm" onClick={capture.stop}>
              <Square aria-hidden="true" />
              Detener captura
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn btn--primary btn--sm"
                onClick={() => void capture.startScreen()}
                disabled={!capture.supported.screen}
              >
                <MonitorUp aria-hidden="true" />
                Compartir pantalla
              </button>
              <button
                type="button"
                className="btn btn--secondary btn--sm"
                onClick={() => void capture.startCamera('environment')}
                disabled={!capture.supported.camera}
              >
                <Camera aria-hidden="true" />
                Cámara
              </button>
            </>
          )}
          {capture.error && <span className="mobile-source-bar__error">{capture.error}</span>}
        </div>

        {stripFor(topColor, 'top')}

        <div className={`board-stage ${settings.showEvalBar ? '' : 'board-stage--no-bar'}`}>
          {settings.showEvalBar && (
            <EvalBar whitePawns={model.evalBarPawns} orientation={live.orientation} />
          )}
          <ChessBoard
            fen={live.fen}
            orientation={live.orientation}
            lastMove={live.lastMove}
            arrows={model.arrows}
            interactive={false}
            coordinates={settings.showCoordinates}
            pieceSet={settings.pieceSet}
            theme={settings.boardTheme}
          />
        </div>

        {stripFor(bottomColor, 'bottom')}

        <div className="board-footer">
          <span className="board-footer__note">
            {demo
              ? 'Sin captura · posición inicial de ejemplo'
              : live.status === 'unstable' || live.status === 'searching'
                ? 'Leyendo el tablero…'
                : live.status === 'resynced'
                  ? 'Posición resincronizada'
                  : 'Lectura en espejo · solo lectura'}
          </span>
          <div className="board-footer__actions">
            <button type="button" className="btn btn--ghost btn--sm" onClick={flipView} title="Voltear la vista del tablero">
              <FlipVertical2 aria-hidden="true" />
              Voltear
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => void copyFen()} title="Copiar FEN">
              <Copy aria-hidden="true" />
              FEN
            </button>
            <button type="button" className="btn btn--secondary btn--sm" onClick={openInBoard}>
              <ExternalLink aria-hidden="true" />
              Abrir en tablero
            </button>
          </div>
        </div>
      </section>

      <aside className="panel analysis-panel" aria-label="Análisis del motor">
        <AnalysisPanel
          fen={live.fen}
          model={model}
          history={live.history}
          snapshot={engine.snapshot}
          status={engine.status}
          isAnalyzing={engine.isAnalyzing}
          engineError={engine.engineError}
          onReconnect={engine.reconnect}
          context="live"
          pieceSet={settings.pieceSet}
        />
      </aside>
    </div>
  );
}
