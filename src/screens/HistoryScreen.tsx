import { useEffect, useMemo, useState } from 'react';
import {
  BookOpen,
  ChevronRight,
  Clock,
  ExternalLink,
  History as HistoryIcon,
  MonitorUp,
  LayoutGrid,
  Trash2,
  Trophy,
} from 'lucide-react';
import { useAppStore } from '../state/useAppStore';
import { inspectPosition } from '../lib/chess/position';
import { MOVE_CLASS_META } from '../lib/chess/analysis';
import type { MoveClass, SavedSession } from '../types';
import { ChessBoard } from '../components/board/ChessBoard';
import { EvalGraph } from '../components/history/EvalGraph';

interface SessionStats {
  moves: number;
  accuracy: number | null;
  best: number;
  blunders: number;
  mistakes: number;
  classified: number;
}

const ACCURACY_WEIGHTS: Record<MoveClass, number> = {
  brilliant: 1,
  best: 1,
  excellent: 0.95,
  good: 0.82,
  forced: -1,
  neutral: -1,
  inaccuracy: 0.55,
  mistake: 0.28,
  blunder: 0.08,
};

function computeStats(session: SavedSession): SessionStats {
  let total = 0;
  let count = 0;
  let best = 0;
  let blunders = 0;
  let mistakes = 0;
  let classified = 0;
  for (const move of session.moves) {
    const cls = move.classification;
    if (!cls) continue;
    classified += 1;
    if (cls === 'best' || cls === 'brilliant') best += 1;
    if (cls === 'blunder') blunders += 1;
    if (cls === 'mistake') mistakes += 1;
    const weight = ACCURACY_WEIGHTS[cls];
    if (weight >= 0) {
      total += weight;
      count += 1;
    }
  }
  return {
    moves: session.moves.filter((m) => !m.rebuilt).length,
    accuracy: count > 0 ? Math.round((total / count) * 100) : null,
    best,
    blunders,
    mistakes,
    classified,
  };
}

function formatDate(ts: number): string {
  try {
    return new Intl.DateTimeFormat('es-ES', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toLocaleString();
  }
}

export function HistoryScreen() {
  const sessions = useAppStore((s) => s.sessions);
  const settings = useAppStore((s) => s.settings);
  const boardLoadSession = useAppStore((s) => s.boardLoadSession);
  const deleteSession = useAppStore((s) => s.deleteSession);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const showToast = useAppStore((s) => s.showToast);

  const [selectedId, setSelectedId] = useState<string | null>(sessions[0]?.id ?? null);
  const [confirmId, setConfirmId] = useState<string | null>(null);

  useEffect(() => {
    if (!sessions.length) {
      setSelectedId(null);
      return;
    }
    if (!selectedId || !sessions.some((s) => s.id === selectedId)) {
      setSelectedId(sessions[0].id);
    }
  }, [sessions, selectedId]);

  const selected = useMemo(
    () => sessions.find((s) => s.id === selectedId) ?? sessions[0] ?? null,
    [sessions, selectedId],
  );

  const totals = useMemo(() => {
    let moves = 0;
    let accSum = 0;
    let accCount = 0;
    for (const s of sessions) {
      const st = computeStats(s);
      moves += st.moves;
      if (st.accuracy !== null) {
        accSum += st.accuracy;
        accCount += 1;
      }
    }
    return {
      sessions: sessions.length,
      moves,
      accuracy: accCount ? Math.round(accSum / accCount) : null,
    };
  }, [sessions]);

  const handleOpen = (session: SavedSession) => {
    const ok = boardLoadSession(session.id);
    if (ok) showToast('Sesión abierta en el tablero.', 'accent');
    else showToast('No se pudo abrir la sesión.', 'danger');
  };

  const handleDelete = (id: string) => {
    deleteSession(id);
    setConfirmId(null);
    showToast('Sesión eliminada del historial.', 'default');
  };

  const selectedStats = selected ? computeStats(selected) : null;
  const selectedInfo = selected ? inspectPosition(selected.finalFen) : null;

  if (!sessions.length) {
    return (
      <div className="history-screen screen-scroll">
        <div className="history-empty panel">
          <div className="history-empty__art" aria-hidden="true">
            <span className="history-empty__icon">
              <HistoryIcon />
            </span>
          </div>
          <span className="eyebrow">Historial local</span>
          <h2 className="serif history-empty__title">Tus partidas quedan guardadas aquí</h2>
          <p className="history-empty__lead">
            Cada sesión de captura en vivo o de tablero se guarda automáticamente en este navegador. Nada viaja a
            la nube: puedes volver a abrirlas cuando quieras.
          </p>
          <div className="history-empty__actions">
            <button type="button" className="btn btn--primary" onClick={() => setActiveTab('live')}>
              <MonitorUp aria-hidden="true" />
              Iniciar captura en vivo
            </button>
            <button type="button" className="btn btn--secondary" onClick={() => setActiveTab('board')}>
              <LayoutGrid aria-hidden="true" />
              Analizar en el tablero
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="history-screen screen-scroll">
      <div className="history-summary">
        <div className="history-summary__text">
          <span className="eyebrow">Guardado en este equipo</span>
          <h2>Tus sesiones, listas para retomar</h2>
        </div>
        <div className="history-summary__stats">
          <div className="history-stat">
            <span>Sesiones</span>
            <strong className="mono">{totals.sessions}</strong>
          </div>
          <div className="history-stat">
            <span>Jugadas</span>
            <strong className="mono">{totals.moves}</strong>
          </div>
          <div className="history-stat">
            <span>Precisión media</span>
            <strong className="mono">{totals.accuracy !== null ? `${totals.accuracy}%` : '—'}</strong>
          </div>
        </div>
      </div>

      <div className="history-grid">
        <aside className="panel history-list-panel" aria-label="Sesiones guardadas">
          <header className="panel__head panel__head--tight">
            <div>
              <span className="eyebrow">Sesiones</span>
              <h2>Historial reciente</h2>
            </div>
          </header>
          <div className="history-list">
            {sessions.map((session) => {
              const stats = computeStats(session);
              const active = selected?.id === session.id;
              const confirming = confirmId === session.id;
              return (
                <div key={session.id} className={`history-item ${active ? 'is-active' : ''}`}>
                  <button
                    type="button"
                    className="history-item__main"
                    onClick={() => setSelectedId(session.id)}
                    aria-pressed={active}
                  >
                    <span className={`history-item__source history-item__source--${session.source}`}>
                      {session.source === 'live' ? <MonitorUp aria-hidden="true" /> : session.source === 'import' ? <ExternalLink aria-hidden="true" /> : <LayoutGrid aria-hidden="true" />}
                      {session.source === 'live' ? 'En vivo' : session.source === 'import' ? 'Importada' : 'Tablero'}
                    </span>
                    <span className="history-item__title">{session.title}</span>
                    <span className="history-item__meta">
                      <span>
                        <Clock aria-hidden="true" />
                        {formatDate(session.updatedAt)}
                      </span>
                      <span>
                        {stats.moves} {stats.moves === 1 ? 'jugada' : 'jugadas'}
                      </span>
                      {stats.accuracy !== null && <span>{stats.accuracy}% precisión</span>}
                    </span>
                  </button>
                  {confirming ? (
                    <div className="history-item__confirm">
                      <span>¿Borrar sesión?</span>
                      <button type="button" className="btn btn--danger btn--sm" onClick={() => handleDelete(session.id)}>
                        Sí, borrar
                      </button>
                      <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfirmId(null)}>
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      className="icon-btn icon-btn--sm history-item__delete"
                      onClick={() => setConfirmId(session.id)}
                      aria-label={`Eliminar sesión ${session.title}`}
                      title="Eliminar sesión"
                    >
                      <Trash2 aria-hidden="true" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </aside>

        {selected && selectedStats && (
          <section className="panel history-detail" aria-label="Detalle de la sesión">
            <header className="history-detail__head">
              <div>
                <span className="eyebrow">
                  {selected.source === 'live' ? 'Sesión en vivo' : selected.source === 'import' ? 'Sesión importada' : 'Sesión de tablero'} ·{' '}
                  {formatDate(selected.updatedAt)}
                </span>
                <h2>{selected.title}</h2>
              </div>
              <div className="history-detail__actions">
                {confirmId === `detail-${selected.id}` ? (
                  <>
                    <span className="history-detail__confirm-text">¿Borrar esta sesión?</span>
                    <button type="button" className="btn btn--danger btn--sm" onClick={() => handleDelete(selected.id)}>
                      Sí, borrar
                    </button>
                    <button type="button" className="btn btn--ghost btn--sm" onClick={() => setConfirmId(null)}>
                      Cancelar
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() => setConfirmId(`detail-${selected.id}`)}
                    >
                      <Trash2 aria-hidden="true" />
                      Eliminar
                    </button>
                    <button type="button" className="btn btn--primary btn--sm" onClick={() => handleOpen(selected)}>
                      <ExternalLink aria-hidden="true" />
                      Abrir en tablero
                    </button>
                  </>
                )}
              </div>
            </header>

            <div className="history-detail__body">
              <div className="history-detail__overview">
                <div className="history-detail__board">
                  <ChessBoard
                    fen={selected.finalFen}
                    orientation={selected.playerSide === 'w' ? 'white' : 'black'}
                    interactive={false}
                    coordinates={settings.showCoordinates}
                    pieceSet={settings.pieceSet}
                    theme={settings.boardTheme}
                  />
                </div>

                <div className="history-detail__info">
                  <div className="history-stats-grid">
                    <div className="history-stat-card">
                      <span>Jugadas</span>
                      <strong className="mono">{selectedStats.moves}</strong>
                    </div>
                    <div className="history-stat-card">
                      <span>Precisión</span>
                      <strong className="mono">{selectedStats.accuracy !== null ? `${selectedStats.accuracy}%` : '—'}</strong>
                    </div>
                    <div className="history-stat-card">
                      <span>Mejores</span>
                      <strong className="mono">{selectedStats.best}</strong>
                    </div>
                    <div className="history-stat-card">
                      <span>Errores</span>
                      <strong className="mono">{selectedStats.mistakes + selectedStats.blunders}</strong>
                    </div>
                  </div>

                  {selected.opening && (
                    <p className="history-detail__opening">
                      <BookOpen aria-hidden="true" />
                      {selected.opening}
                    </p>
                  )}
                  {selectedInfo?.isGameOver && (
                    <p className="history-detail__result">
                      <Trophy aria-hidden="true" />
                      {selectedInfo.resultLabel} · {selectedInfo.resultDetail}
                    </p>
                  )}

                  <div className="history-detail__section">
                    <div className="section-head">
                      <div className="section-head__title">
                        <h3>Evaluación</h3>
                      </div>
                      <span className="section-head__hint">perspectiva blanca</span>
                    </div>
                    <EvalGraph moves={selected.moves} />
                  </div>

                  {selectedStats.classified === 0 && selectedStats.moves > 0 && (
                    <p className="history-detail__disclaimer">
                      Las jugadas de esta sesión aún no tienen clasificación del motor. Vuelve a abrirla y reproduce
                      las jugadas para obtener precisión y errores.
                    </p>
                  )}
                </div>
              </div>

              <div className="history-detail__moves">
                <div className="section-head">
                  <div className="section-head__title">
                    <h3>Resumen de jugadas</h3>
                  </div>
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => handleOpen(selected)}>
                    Continuar análisis
                    <ChevronRight aria-hidden="true" />
                  </button>
                </div>
                {selected.moves.length === 0 ? (
                  <p className="moves-empty">Esta sesión guarda una posición sin jugadas registradas.</p>
                ) : (
                  <div className="history-move-table">
                    {selected.moves.map((move) => {
                      const cls = move.classification;
                      const meta = cls ? MOVE_CLASS_META[cls] : null;
                      return (
                        <div className="history-move-row" key={`${move.ply}-${move.san}-${move.timestamp}`}>
                          <span className="history-move-row__num mono">
                            {move.color === 'w' ? `${Math.floor(move.ply / 2) + 1}.` : ''}
                          </span>
                          <span className={`history-move-row__color turn-dot turn-dot--${move.color}`} />
                          <span className="history-move-row__san">{move.san}</span>
                          <span className="history-move-row__class">
                            {meta ? (
                              <span className={`move-tag move-tag--${meta.tone}`}>
                                {meta.symbol} {meta.label}
                              </span>
                            ) : (
                              <span className="history-move-row__pending">Sin clasificar</span>
                            )}
                          </span>
                          <span className="history-move-row__loss mono">
                            {typeof move.lossP === 'number' && move.lossP > 0.03 && cls !== 'best' && cls !== 'brilliant'
                              ? `−${move.lossP.toFixed(2)}`
                              : ''}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
