import { useMemo } from 'react';
import {
  ClipboardPaste,
  Copy,
  FlipVertical2,
  RotateCcw,
  Swords,
  Undo2,
} from 'lucide-react';
import type { EngineAnalysisState } from '../hooks/useEngineAnalysis';
import { useAnalysisModel } from '../hooks/useAnalysisModel';
import { useAppStore } from '../state/useAppStore';
import { summarizeCaptures } from '../lib/chess/position';
import { playSound } from '../lib/sound';
import { pieceUrl } from '../lib/themes';
import { ChessBoard, type BoardMoveInput } from '../components/board/ChessBoard';
import { EvalBar } from '../components/board/EvalBar';
import { PlayerStrip } from '../components/board/PlayerStrip';
import { AnalysisPanel } from '../components/analysis/AnalysisPanel';
import type { Color } from '../types';

interface BoardScreenProps {
  engine: EngineAnalysisState;
}

export function BoardScreen({ engine }: BoardScreenProps) {
  const board = useAppStore((s) => s.board);
  const settings = useAppStore((s) => s.settings);
  const boardMakeMove = useAppStore((s) => s.boardMakeMove);
  const boardUndo = useAppStore((s) => s.boardUndo);
  const boardReset = useAppStore((s) => s.boardReset);
  const boardFlip = useAppStore((s) => s.boardFlip);
  const boardSetPlayerSide = useAppStore((s) => s.boardSetPlayerSide);
  const boardSetTurn = useAppStore((s) => s.boardSetTurn);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const showToast = useAppStore((s) => s.showToast);

  const model = useAnalysisModel({
    fen: board.fen,
    snapshot: engine.snapshot,
    playerSide: board.playerSide,
    settings,
    context: 'board',
    engineStatus: engine.status,
    isAnalyzing: engine.isAnalyzing,
  });

  const captures = useMemo(() => summarizeCaptures(board.fen), [board.fen]);
  const topColor: Color = board.orientation === 'white' ? 'b' : 'w';
  const bottomColor: Color = topColor === 'w' ? 'b' : 'w';

  const stripFor = (color: Color, align: 'top' | 'bottom') => {
    const isUser = color === board.playerSide;
    const isTurn = board.turn === color;
    return (
      <PlayerStrip
        color={color}
        name={isUser ? 'Tú' : 'Rival'}
        badge={color === 'w' ? 'Blancas' : 'Negras'}
        badgeTone={isUser ? 'accent' : 'amber'}
        isTurn={isTurn}
        turnText={isUser ? 'Tu turno' : 'Turno del rival'}
        thinking={isTurn && engine.isAnalyzing && Boolean(engine.snapshot)}
        captured={color === 'w' ? captures.byWhite : captures.byBlack}
        materialDiff={captures.materialWhite}
        pieceSet={settings.pieceSet}
        align={align}
      />
    );
  };

  const handleMove = (move: BoardMoveInput) => {
    const record = boardMakeMove(move);
    if (record && settings.sound) {
      const after = useAppStore.getState().board;
      playSound(after.turn === after.playerSide ? 'ready' : 'move');
    }
  };

  const handleUndo = () => {
    const rec = boardUndo();
    if (!rec) showToast('No hay jugadas para deshacer en esta sesión.', 'default');
  };

  const copyFen = async () => {
    try {
      await navigator.clipboard.writeText(board.fen);
      showToast('FEN copiado al portapapeles.', 'accent');
    } catch {
      showToast('No se pudo copiar al portapapeles.', 'danger');
    }
  };

  return (
    <div className="live-grid screen-grid board-screen">
      <aside className="panel side-panel" aria-label="Controles del tablero">
        <header className="panel__head">
          <div>
            <span className="eyebrow">Tablero</span>
            <h2>Mesa de análisis</h2>
          </div>
        </header>

        <div className="side-panel__body">
          <p className="side-panel__intro">
            Mueve las piezas para analizar cualquier posición. La recomendación se actualiza al instante.
          </p>

          <section className="source-card">
            <div className="source-card__head">
              <span className="eyebrow">Tu color</span>
            </div>
            <p className="source-card__question">Juegas con</p>
            <div className="side-toggle" role="group" aria-label="Elegir tu color">
              {(['w', 'b'] as Color[]).map((side) => (
                <button
                  key={side}
                  type="button"
                  className={`side-toggle__btn ${board.playerSide === side ? 'is-active' : ''}`}
                  onClick={() => boardSetPlayerSide(side)}
                  aria-pressed={board.playerSide === side}
                >
                  <img src={pieceUrl(settings.pieceSet, side, 'k')} alt="" draggable={false} />
                  <span>{side === 'w' ? 'Blancas' : 'Negras'}</span>
                </button>
              ))}
            </div>
            <p className="source-card__hint">
              La vista gira para dejar tu color abajo. Tú mueves las piezas del turno actual.
            </p>
          </section>

          <section className="source-card">
            <div className="source-card__head">
              <span className="eyebrow">Turno</span>
            </div>
            <div className="mini-segment" role="group" aria-label="Elegir lado que mueve">
              {(['w', 'b'] as Color[]).map((side) => (
                <button
                  key={side}
                  type="button"
                  className={board.turn === side ? 'is-active' : ''}
                  onClick={() => boardSetTurn(side)}
                  aria-pressed={board.turn === side}
                >
                  <span className={`turn-dot turn-dot--${side}`} />
                  {side === 'w' ? 'Blancas' : 'Negras'}
                </button>
              ))}
            </div>
            <p className="source-card__hint">Cambia solo con cada jugada. Ajusta el turno si cargas una posición a mano.</p>
          </section>

          <div className="side-actions">
            <button type="button" className="btn btn--secondary btn--block" onClick={boardReset}>
              <RotateCcw aria-hidden="true" />
              Nueva partida
            </button>
            <div className="side-actions__row">
              <button type="button" className="btn btn--secondary" onClick={boardFlip}>
                <FlipVertical2 aria-hidden="true" />
                Voltear
              </button>
              <button type="button" className="btn btn--secondary" onClick={handleUndo} disabled={!board.history.length}>
                <Undo2 aria-hidden="true" />
                Deshacer
              </button>
            </div>
          </div>

          <div className="fen-box">
            <code className="mono" title={board.fen}>
              {board.fen}
            </code>
            <button type="button" className="icon-btn icon-btn--sm" onClick={() => void copyFen()} aria-label="Copiar FEN" title="Copiar FEN">
              <Copy aria-hidden="true" />
            </button>
          </div>

          <button type="button" className="side-import-link" onClick={() => setActiveTab('import')}>
            <ClipboardPaste aria-hidden="true" />
            <span>
              <strong>Importar una posición</strong>
              <small>FEN, PGN o una captura de pantalla</small>
            </span>
          </button>

          <div className="tip-card">
            <span className="tip-card__icon">
              <Swords aria-hidden="true" />
            </span>
            <div>
              <strong>Modo espejo</strong>
              <p>
                Replica aquí las jugadas de tu partida. Cuando muevas la del rival, verás al instante la mejor
                respuesta para ti.
              </p>
            </div>
          </div>
        </div>
      </aside>

      <section className="live-center table-zone" aria-label="Tablero interactivo">
        {stripFor(topColor, 'top')}

        <div className={`board-stage ${settings.showEvalBar ? '' : 'board-stage--no-bar'}`}>
          {settings.showEvalBar && <EvalBar whitePawns={model.evalBarPawns} orientation={board.orientation} />}
          <ChessBoard
            fen={board.fen}
            orientation={board.orientation}
            lastMove={board.lastMove}
            arrows={model.arrows}
            interactive={!model.info.isGameOver && model.info.valid}
            onMove={handleMove}
            coordinates={settings.showCoordinates}
            pieceSet={settings.pieceSet}
            theme={settings.boardTheme}
          />
        </div>

        {stripFor(bottomColor, 'bottom')}

        <div className="board-footer">
          <span className="board-footer__note">
            {model.info.isGameOver
              ? model.info.resultLabel
              : board.history.length > 0
                ? `${board.history.length} ${board.history.length === 1 ? 'jugada' : 'jugadas'} en esta sesión`
                : 'Arrastra una pieza o toca origen y destino'}
          </span>
          <div className="board-footer__actions">
            <button type="button" className="btn btn--ghost btn--sm" onClick={handleUndo} disabled={!board.history.length}>
              <Undo2 aria-hidden="true" />
              Deshacer
            </button>
            <button type="button" className="btn btn--ghost btn--sm" onClick={boardReset}>
              <RotateCcw aria-hidden="true" />
              Reiniciar
            </button>
          </div>
        </div>
      </section>

      <aside className="panel analysis-panel" aria-label="Análisis del motor">
        <AnalysisPanel
          fen={board.fen}
          model={model}
          history={board.history}
          snapshot={engine.snapshot}
          status={engine.status}
          isAnalyzing={engine.isAnalyzing}
          engineError={engine.engineError}
          onReconnect={engine.reconnect}
          context="board"
          pieceSet={settings.pieceSet}
        />
      </aside>
    </div>
  );
}
