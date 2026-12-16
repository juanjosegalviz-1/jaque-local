import { useEffect, useState } from 'react';
import {
  Camera,
  Check,
  ChevronRight,
  Copy,
  Crop,
  Image as ImageIcon,
  LoaderCircle,
  Lock,
  MonitorUp,
  Projector,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
  Square,
  SwitchCamera,
  TriangleAlert,
  X,
} from 'lucide-react';
import type { LiveCaptureController } from '../../hooks/useLiveCapture';
import type { OverlayController } from '../../hooks/useOverlay';
import type { Color, SideMode } from '../../types';
import { useAppStore } from '../../state/useAppStore';
import { pieceUrl } from '../../lib/themes';
import { CapturePreview } from './CapturePreview';

interface SourcePanelProps {
  capture: LiveCaptureController;
  overlay: OverlayController;
  onGoImport: () => void;
  onGoBoard: () => void;
}

export function SourcePanel({ capture, overlay, onGoImport, onGoBoard }: SourcePanelProps) {
  const live = useAppStore((s) => s.live);
  const settings = useAppStore((s) => s.settings);
  const liveSetPlayerSide = useAppStore((s) => s.liveSetPlayerSide);
  const liveSetSideMode = useAppStore((s) => s.liveSetSideMode);
  const liveSetTurn = useAppStore((s) => s.liveSetTurn);
  const showToast = useAppStore((s) => s.showToast);
  const [copied, setCopied] = useState(false);
  const [cropMode, setCropMode] = useState(false);

  useEffect(() => {
    if (!capture.stream) setCropMode(false);
  }, [capture.stream]);

  const active = capture.mode !== 'idle';
  const starting = capture.phase === 'starting';
  const sideMode: SideMode = live.sideMode;
  const playerSide: Color = live.playerSide;
  const rivalSide: Color = playerSide === 'w' ? 'b' : 'w';
  const auto = sideMode === 'auto';

  const copyFen = async () => {
    try {
      await navigator.clipboard.writeText(live.fen);
      setCopied(true);
      showToast('FEN copiado al portapapeles.', 'accent');
      setTimeout(() => setCopied(false), 1600);
    } catch {
      showToast('No se pudo copiar. Selecciona el texto manualmente.', 'danger');
    }
  };

  const confidence = capture.lastRead?.meanConfidence ?? live.confidence ?? 0;
  const confidencePct = Math.round(Math.max(0, Math.min(1, confidence)) * 100);
  const confidenceTone = confidencePct >= 90 ? 'good' : confidencePct >= 75 ? 'warn' : 'bad';

  const statusTone = !live.synced
    ? 'idle'
    : live.status === 'unstable'
      ? 'warn'
      : live.status === 'resynced'
        ? 'accent'
        : live.status === 'searching'
          ? 'warn'
          : 'good';

  return (
    <aside className="panel source-panel" aria-label="Fuente de captura en vivo">
      <header className="panel__head">
        <div>
          <span className="eyebrow">Fuente</span>
          <h2>Captura en vivo</h2>
        </div>
        {active && (
          <span className="chip chip--accent live-chip">
            <span className="dot dot--pulse" />
            En vivo
          </span>
        )}
      </header>

      <div className="source-panel__body">
        {capture.error && (
          <div className="alert alert--danger" role="alert">
            <TriangleAlert aria-hidden="true" />
            <div>
              <strong>No se pudo iniciar la captura</strong>
              <p>{capture.error}</p>
            </div>
          </div>
        )}

        {active && capture.stream ? (
          <div className="source-live">
            <CapturePreview
              stream={capture.stream}
              mode={capture.mode}
              facing={capture.facing}
              lastRead={capture.lastRead}
              region={capture.region}
              cropMode={cropMode}
              onRegionChange={(next) => {
                capture.setRegion(next);
                setCropMode(false);
              }}
            />
            <div className="capture-meta">
              <div className="capture-stats">
                <span className="mono">{capture.stats.fps > 0 ? `${capture.stats.fps.toFixed(1)} fps` : 'leyendo…'}</span>
                <span className="capture-stats__sep" />
                <span className="mono">
                  {capture.lastRead ? `${Math.round(capture.lastRead.elapsedMs)} ms` : '— ms'}
                </span>
                <span className="capture-stats__sep" />
                <span>{capture.lastRead ? 'IA local' : capture.region ? 'zona fija' : 'procesando'}</span>
              </div>
              {cropMode ? (
                <p className="crop-hint">
                  <Crop aria-hidden="true" />
                  <span>
                    Arrastra un rectángulo alrededor del tablero en la vista previa.
                    <button
                      type="button"
                      onClick={() => {
                        capture.setRegion(null);
                        setCropMode(false);
                      }}
                    >
                      Usar detección automática
                    </button>
                  </span>
                </p>
              ) : (
                <div className="capture-actions">
                  {capture.mode === 'camera' && (
                    <button type="button" className="btn btn--secondary btn--sm" onClick={() => void capture.switchCamera()}>
                      <SwitchCamera aria-hidden="true" />
                      Cambiar
                    </button>
                  )}
                  {capture.region ? (
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={() => capture.setRegion(null)}
                      title="Quitar la zona fija y volver a la detección automática"
                    >
                      <X aria-hidden="true" />
                      Quitar zona
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--secondary btn--sm"
                      onClick={() => setCropMode(true)}
                      title="Dibuja un recuadro sobre el tablero para leer solo esa zona (útil con juegos, HUDs o varias ventanas)"
                    >
                      <Crop aria-hidden="true" />
                      Encuadrar
                    </button>
                  )}
                  <button type="button" className="btn btn--danger btn--sm" onClick={capture.stop}>
                    <Square aria-hidden="true" />
                    Detener
                  </button>
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="source-actions">
            <button
              type="button"
              className={`source-btn source-btn--primary ${starting ? 'is-busy' : ''}`}
              onClick={() => void capture.startScreen()}
              disabled={starting || !capture.supported.screen}
              title={capture.supported.screenReason}
            >
              <span className="source-btn__icon">
                {starting ? <LoaderCircle className="spin" aria-hidden="true" /> : <MonitorUp aria-hidden="true" />}
              </span>
              <span className="source-btn__text">
                <strong>{starting ? 'Iniciando captura…' : 'Compartir pantalla'}</strong>
                <small>Cualquier app, juego, pestaña o pantalla</small>
              </span>
              <ChevronRight className="source-btn__arrow" aria-hidden="true" />
            </button>

            <button
              type="button"
              className="source-btn"
              onClick={() => void capture.startCamera('environment')}
              disabled={starting || !capture.supported.camera}
              title={capture.supported.cameraReason}
            >
              <span className="source-btn__icon">
                <Camera aria-hidden="true" />
              </span>
              <span className="source-btn__text">
                <strong>Usar cámara</strong>
                <small>Enfoca la pantalla de tu juego en el móvil</small>
              </span>
              <ChevronRight className="source-btn__arrow" aria-hidden="true" />
            </button>

            {(!capture.supported.secure || !capture.supported.camera) && capture.supported.cameraReason && (
              <p className="source-warning">
                <Lock aria-hidden="true" />
                <span>{capture.supported.cameraReason}</span>
              </p>
            )}

            <div className="source-alt">
              <button type="button" className="source-link" onClick={onGoImport}>
                <ImageIcon aria-hidden="true" />
                Subir captura
              </button>
              <span className="source-alt__sep" />
              <button type="button" className="source-link" onClick={onGoBoard}>
                Tablero manual
              </button>
            </div>
          </div>
        )}

        {/* Overlay sobre el juego */}
        {capture.stream && capture.mode === 'screen' && (
          <section
            className={`source-card overlay-card ${overlay.active ? 'is-active' : ''}`}
            aria-label="Overlay sobre el juego"
          >
            <div className="source-card__head">
              <span className="eyebrow">Sobre el juego</span>
              {overlay.active ? (
                <span className="mini-mode mini-mode--auto">
                  <span className="dot dot--pulse" />
                  Activo
                </span>
              ) : (
                <span className="mini-mode">
                  <Projector aria-hidden="true" />
                  Overlay
                </span>
              )}
            </div>
            <div className="overlay-card__row">
              <div className="overlay-card__text">
                <strong>{overlay.active ? 'Flecha y casillas sobre tu pantalla' : 'Resalta la jugada sobre el juego'}</strong>
                <small>
                  {overlay.active
                    ? 'Deja esta ventana detrás del juego: verás la flecha y las casillas encima, sin bloquear clics.'
                    : 'Comparte la pantalla completa y actívalo para ver la jugada sobre cualquier web, app o juego.'}
                </small>
              </div>
              <button
                type="button"
                className={`btn btn--sm ${overlay.active ? 'btn--secondary' : 'btn--primary'}`}
                onClick={() => void overlay.toggle()}
                disabled={overlay.starting || (!overlay.active && !overlay.canUse)}
                title={overlay.surfaceWarning ?? undefined}
              >
                {overlay.starting ? (
                  <LoaderCircle className="spin" aria-hidden="true" />
                ) : overlay.active ? (
                  <X aria-hidden="true" />
                ) : (
                  <Projector aria-hidden="true" />
                )}
                {overlay.starting ? '…' : overlay.active ? 'Quitar' : 'Activar'}
              </button>
            </div>
            {overlay.error && (
              <p className="overlay-card__msg overlay-card__msg--error" role="alert">
                <TriangleAlert aria-hidden="true" />
                <span>{overlay.error}</span>
              </p>
            )}
            {!overlay.error && overlay.surfaceWarning && (
              <p className="overlay-card__msg overlay-card__msg--warn">
                <TriangleAlert aria-hidden="true" />
                <span>{overlay.surfaceWarning}</span>
              </p>
            )}
          </section>
        )}

        {/* Quién soy yo */}
        <section className="source-card" aria-label="Detección de tu color">
          <div className="source-card__head">
            <span className="eyebrow">Quién juega</span>
            <span className={`mini-mode ${auto ? 'mini-mode--auto' : ''}`}>
              {auto ? <ScanSearch aria-hidden="true" /> : null}
              {auto ? 'Auto' : 'Manual'}
            </span>
          </div>
          <p className="source-card__question">Estás jugando con</p>
          <div className="side-toggle" role="group" aria-label="Elige tu color">
            {(['w', 'b'] as Color[]).map((side) => {
              const selected = playerSide === side;
              return (
                <button
                  key={side}
                  type="button"
                  className={`side-toggle__btn ${selected ? 'is-active' : ''}`}
                  onClick={() => liveSetPlayerSide(side)}
                  aria-pressed={selected}
                >
                  <img src={pieceUrl(settings.pieceSet, side, 'k')} alt="" draggable={false} />
                  <span>{side === 'w' ? 'Blancas' : 'Negras'}</span>
                </button>
              );
            })}
          </div>
          {auto ? (
            <p className="source-card__hint">
              <ScanSearch aria-hidden="true" />
              {live.synced
                ? `Detectado por la orientación: ${live.orientation === 'white' ? 'blancas' : 'negras'} abajo.`
                : 'Se detectará automáticamente al leer el tablero.'}
            </p>
          ) : (
            <button type="button" className="source-card__auto-link" onClick={() => liveSetSideMode('auto')}>
              <ScanSearch aria-hidden="true" />
              Volver a detección automática
            </button>
          )}
        </section>

        {/* Sincronización */}
        <section className="source-card" aria-label="Estado de sincronización">
          <div className="source-card__head">
            <span className="eyebrow">Sincronización</span>
            <span className={`sync-state sync-state--${statusTone}`}>
              <span className="dot" />
              {!live.synced ? 'Sin señal' : live.status === 'resynced' ? 'Resincronizado' : live.status === 'searching' || live.status === 'unstable' ? 'Leyendo' : 'Sincronizado'}
            </span>
          </div>

          <p className="sync-message">{live.statusMessage}</p>

          <div className="confidence">
            <div className="confidence__top">
              <span>Confianza de lectura</span>
              <span className="mono">{capture.lastRead ? `${confidencePct}%` : '—'}</span>
            </div>
            <div className="confidence__track" aria-hidden="true">
              <div className={`confidence__fill confidence__fill--${confidenceTone}`} style={{ width: `${capture.lastRead ? confidencePct : 0}%` }} />
            </div>
          </div>

          <dl className="sync-facts">
            <div>
              <dt>Turno actual</dt>
              <dd>
                <span className={`turn-dot turn-dot--${live.turn}`} />
                {live.turn === 'w' ? 'Blancas' : 'Negras'}
                <em>{live.turn === playerSide ? 'tú' : 'rival'}</em>
              </dd>
            </div>
            <div>
              <dt>Vista del tablero</dt>
              <dd>{live.orientation === 'white' ? 'Blancas abajo' : 'Negras abajo'}</dd>
            </div>
          </dl>

          <div className="fen-box">
            <code className="mono" title={live.fen}>
              {live.fen}
            </code>
            <button type="button" className="icon-btn icon-btn--sm" onClick={() => void copyFen()} aria-label="Copiar FEN" title="Copiar FEN">
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            </button>
          </div>

          <button
            type="button"
            className="btn btn--secondary btn--sm btn--block"
            onClick={capture.forceSync}
            disabled={!capture.lastRead}
          >
            <RefreshCw aria-hidden="true" />
            Forzar sincronización
          </button>

          <div className="turn-fix">
            <span>¿No coincide el turno?</span>
            <div className="turn-fix__buttons">
              <button type="button" onClick={() => liveSetTurn(playerSide)} disabled={live.turn === playerSide}>
                Es mi turno
              </button>
              <button type="button" onClick={() => liveSetTurn(rivalSide)} disabled={live.turn === rivalSide}>
                Es del rival
              </button>
            </div>
          </div>
        </section>
      </div>

      <footer className="source-panel__foot">
        <ShieldCheck aria-hidden="true" />
        <span>Todo ocurre en tu equipo. Tus pantallas no salen de aquí.</span>
      </footer>
    </aside>
  );
}
