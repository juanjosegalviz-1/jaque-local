import { useEffect, useState } from 'react';
import { Cpu, Database, Palette, RefreshCw, RotateCcw, ScanSearch, Settings2, Trash2, Zap } from 'lucide-react';
import { useAppStore } from '../../state/useAppStore';
import { BOARD_THEMES, PIECE_SETS, pieceUrl } from '../../lib/themes';
import { engineClient } from '../../lib/engine/client';
import { formatBytes, getStorageStats, runTemporaryCleanup, type StorageStats } from '../../lib/maintenance';
import { hardwareConcurrency, recommendedHashMb, recommendedThreads } from '../../lib/storage';
import type { AnalysisMode, BoardThemeId, PieceSetId } from '../../types';
import { Modal } from '../ui/Modal';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
}

interface ToggleProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  hint?: string;
}

function Toggle({ checked, onChange, label, hint }: ToggleProps) {
  return (
    <label className="toggle-row">
      <span className="toggle-row__text">
        <strong>{label}</strong>
        {hint && <small>{hint}</small>}
      </span>
      <input
        type="checkbox"
        className="sr-only"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className={`switch ${checked ? 'is-on' : ''}`} aria-hidden="true">
        <span className="switch__thumb" />
      </span>
    </label>
  );
}

const MODES: Array<{ id: AnalysisMode; label: string; hint: string }> = [
  { id: 'fast', label: 'Rápido', hint: 'Máx. 0,4 s' },
  { id: 'balanced', label: 'Equilibrado', hint: 'Máx. 1,2 s' },
  { id: 'max', label: 'Máxima', hint: 'Máx. 4,5 s' },
  { id: 'ultra', label: 'Verdugo', hint: 'Máx. 9 s · élite' },
];

const THEME_ORDER: BoardThemeId[] = ['tournament', 'midnight', 'paper', 'ocean'];

export function SettingsModal({ open, onClose }: SettingsModalProps) {
  const settings = useAppStore((s) => s.settings);
  const updateSettings = useAppStore((s) => s.updateSettings);
  const resetSettings = useAppStore((s) => s.resetSettings);
  const showToast = useAppStore((s) => s.showToast);
  const [stats, setStats] = useState<StorageStats>({ sessions: 0, usedBytes: 0, tempKeys: 0, cacheEntries: 0 });

  useEffect(() => {
    if (open) setStats(getStorageStats());
  }, [open]);

  const handleCleanup = () => {
    const result = runTemporaryCleanup({ includeCache: true });
    setStats(getStorageStats());
    showToast(
      `Caché temporal liberada (${result.cacheEntries} ${result.cacheEntries === 1 ? 'posición' : 'posiciones'} en memoria). Tus partidas e historial siguen intactos.`,
      'accent',
    );
  };

  const handleRestartEngine = () => {
    engineClient.reconnectNow();
    showToast('Motor reiniciado. Volviendo a analizar la posición…', 'accent');
  };

  const hw = hardwareConcurrency();
  const bestThreads = recommendedThreads(hw);
  const bestHash = recommendedHashMb(hw);
  const threadOptions = Array.from(
    new Set([1, 2, 4, 6, 8, 12, 14, 16, 24, 32].filter((n) => n <= hw || n === 1).concat(bestThreads)),
  );
  if (!threadOptions.includes(settings.threads)) threadOptions.push(settings.threads);
  threadOptions.sort((a, b) => a - b);
  const isVerdugoProfile =
    settings.analysisMode === 'ultra' &&
    settings.fastWin &&
    settings.threads === bestThreads &&
    settings.hashMb === bestHash &&
    settings.multiPv === 3 &&
    settings.captureIntervalMs === 300;

  const applyVerdugoProfile = () => {
    updateSettings({
      analysisMode: 'ultra',
      fastWin: true,
      multiPv: 3,
      threads: bestThreads,
      hashMb: bestHash,
      captureIntervalMs: 300,
    });
    showToast(
      `Perfil Verdugo activado: ${bestThreads} hilos, ${bestHash >= 1024 ? `${bestHash / 1024} GB` : `${bestHash} MB`} de hash, hasta 9 s por jugada y remate rápido.`,
      'accent',
    );
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow="Configuración"
      title="Ajusta Jaque a tu manera"
      subtitle="Los cambios se aplican al instante y se guardan solo en este navegador."
      icon={<Settings2 aria-hidden="true" />}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={resetSettings}>
            <RotateCcw aria-hidden="true" />
            Restablecer ajustes
          </button>
          <button type="button" className="btn btn--primary" onClick={onClose}>
            Listo
          </button>
        </>
      }
    >
      <div className="settings-grid">
        <section className="settings-section">
          <header className="settings-section__head">
            <span className="settings-section__icon">
              <Cpu aria-hidden="true" />
            </span>
            <div>
              <h3>Motor</h3>
              <p>Stockfish 19 se ejecuta en tu equipo con el perfil Verdugo: hasta 9 s de búsqueda profunda, casi todos los hilos y 1 GB de memoria. La jugada aparece en décimas y el motor nunca se queda colgado.</p>
            </div>
          </header>

          <div className="setting-inline">
            <span>
              <strong>Perfil Verdugo</strong> — máximo rendimiento recomendado para este equipo ({bestThreads} hilos,{' '}
              {bestHash >= 1024 ? `${bestHash / 1024} GB` : `${bestHash} MB`}, 9 s, remate rápido).
            </span>
            <button
              type="button"
              className={`btn btn--sm ${isVerdugoProfile ? 'btn--secondary' : 'btn--primary'}`}
              onClick={applyVerdugoProfile}
              disabled={isVerdugoProfile}
            >
              <Zap aria-hidden="true" />
              {isVerdugoProfile ? 'Perfil Verdugo activo' : 'Activar Perfil Verdugo'}
            </button>
          </div>

          <div className="setting">
            <div className="setting__label">
              <strong>Nivel de análisis</strong>
              <small>Tiempo máximo por jugada. Las líneas se muestran en directo desde el primer instante y el motor cierra solo su búsqueda.</small>
            </div>
            <div className="segmented segmented--4" role="group" aria-label="Nivel de análisis">
              {MODES.map((mode) => (
                <button
                  key={mode.id}
                  type="button"
                  className={settings.analysisMode === mode.id ? 'is-active' : ''}
                  onClick={() => updateSettings({ analysisMode: mode.id })}
                  aria-pressed={settings.analysisMode === mode.id}
                >
                  <strong>{mode.label}</strong>
                  <small>{mode.hint}</small>
                </button>
              ))}
            </div>
            <div className="setting-toggles">
              <Toggle
                checked={settings.fastWin}
                onChange={(v) => updateSettings({ fastWin: v })}
                label="Remate Verdugo"
                hint="Entre jugadas casi igual de buenas elige la que da más probabilidad de victoria (WDL) y acorta el mate. Nunca elige una jugada inferior."
              />
            </div>
          </div>

          <div className="setting">
            <div className="setting__label">
              <strong>Líneas alternativas</strong>
              <small>Cuántas jugadas candidatas muestra el panel. Con 1 el motor profundiza más; con 3 o más se aplica el Remate Verdugo.</small>
            </div>
            <div className="segmented segmented--5" role="group" aria-label="Líneas a mostrar">
              {[1, 2, 3, 4, 5].map((n) => (
                <button
                  key={n}
                  type="button"
                  className={settings.multiPv === n ? 'is-active' : ''}
                  onClick={() => updateSettings({ multiPv: n })}
                  aria-pressed={settings.multiPv === n}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div className="setting-row">
            <label className="setting-field">
              <span>
                <strong>Hilos de CPU</strong>
                <small>Tu equipo tiene {hw} hilos lógicos.</small>
              </span>
              <select
                value={settings.threads}
                onChange={(e) => updateSettings({ threads: Number(e.target.value) })}
              >
                {threadOptions.map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? 'hilo' : 'hilos'}
                  </option>
                ))}
              </select>
            </label>
            <label className="setting-field">
              <span>
                <strong>Memoria (hash)</strong>
                <small>Más memoria acelera el cálculo profundo.</small>
              </span>
              <select
                value={settings.hashMb}
                onChange={(e) => updateSettings({ hashMb: Number(e.target.value) })}
              >
                {[128, 256, 512, 1024, 2048].map((mb) => (
                  <option key={mb} value={mb}>
                    {mb >= 1024 ? `${mb / 1024} GB` : `${mb} MB`}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="setting-inline">
            <span>¿El motor tarda o quieres empezar de cero? Reinícialo sin perder la partida.</span>
            <button type="button" className="btn btn--secondary btn--sm" onClick={handleRestartEngine}>
              <RefreshCw aria-hidden="true" />
              Reiniciar motor
            </button>
          </div>
        </section>

        <section className="settings-section">
          <header className="settings-section__head">
            <span className="settings-section__icon">
              <Palette aria-hidden="true" />
            </span>
            <div>
              <h3>Tablero</h3>
              <p>Elige cómo se ve tu mesa de análisis.</p>
            </div>
          </header>

          <div className="setting">
            <div className="setting__label">
              <strong>Tema del tablero</strong>
            </div>
            <div className="theme-options" role="group" aria-label="Tema del tablero">
              {THEME_ORDER.map((id) => {
                const theme = BOARD_THEMES[id];
                return (
                  <button
                    key={id}
                    type="button"
                    className={`theme-option ${settings.boardTheme === id ? 'is-active' : ''}`}
                    onClick={() => updateSettings({ boardTheme: id })}
                    aria-pressed={settings.boardTheme === id}
                  >
                    <span className="theme-option__preview" aria-hidden="true">
                      <i style={{ background: theme.light }} />
                      <i style={{ background: theme.dark }} />
                      <i style={{ background: theme.dark }} />
                      <i style={{ background: theme.light }} />
                    </span>
                    <span>{theme.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="setting">
            <div className="setting__label">
              <strong>Piezas</strong>
            </div>
            <div className="piece-options" role="group" aria-label="Estilo de piezas">
              {PIECE_SETS.map((set) => (
                <button
                  key={set.id}
                  type="button"
                  className={`piece-option ${settings.pieceSet === set.id ? 'is-active' : ''}`}
                  onClick={() => updateSettings({ pieceSet: set.id as PieceSetId })}
                  aria-pressed={settings.pieceSet === set.id}
                >
                  <span className="piece-option__imgs" aria-hidden="true">
                    <img src={pieceUrl(set.id, 'w', 'n')} alt="" />
                    <img src={pieceUrl(set.id, 'b', 'k')} alt="" />
                  </span>
                  <span className="piece-option__text">
                    <strong>{set.name}</strong>
                    <small>{set.note}</small>
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="setting-toggles">
            <Toggle
              checked={settings.showBestArrow}
              onChange={(v) => updateSettings({ showBestArrow: v })}
              label="Flecha de la mejor jugada"
              hint="Dibuja la jugada recomendada sobre el tablero."
            />
            <Toggle
              checked={settings.showSecondArrow}
              onChange={(v) => updateSettings({ showSecondArrow: v })}
              label="Flecha de la segunda línea"
              hint="Muestra una flecha tenue con la mejor alternativa."
            />
            <Toggle
              checked={settings.showEvalBar}
              onChange={(v) => updateSettings({ showEvalBar: v })}
              label="Barra de evaluación"
              hint="Ventaja acumulada de blancas frente a negras."
            />
            <Toggle
              checked={settings.showCoordinates}
              onChange={(v) => updateSettings({ showCoordinates: v })}
              label="Coordenadas"
              hint="Letras y números en los bordes del tablero."
            />
          </div>
        </section>

        <section className="settings-section">
          <header className="settings-section__head">
            <span className="settings-section__icon">
              <ScanSearch aria-hidden="true" />
            </span>
            <div>
              <h3>Captura y avisos</h3>
              <p>Controla cómo Jaque lee la pantalla y cuándo te avisa.</p>
            </div>
          </header>

          <div className="setting">
            <div className="setting__label">
              <strong>Frecuencia de lectura</strong>
              <small>Más frecuente reacciona antes; menos frecuente usa menos CPU.</small>
            </div>
            <div className="segmented segmented--3" role="group" aria-label="Frecuencia de lectura">
              {[
                { ms: 300, label: 'Ultra', hint: 'Cada 0,30 s' },
                { ms: 450, label: 'Equilibrada', hint: 'Cada 0,45 s' },
                { ms: 750, label: 'Ahorro', hint: 'Cada 0,75 s' },
              ].map((opt) => (
                <button
                  key={opt.ms}
                  type="button"
                  className={settings.captureIntervalMs === opt.ms ? 'is-active' : ''}
                  onClick={() => updateSettings({ captureIntervalMs: opt.ms })}
                  aria-pressed={settings.captureIntervalMs === opt.ms}
                >
                  <strong>{opt.label}</strong>
                  <small>{opt.hint}</small>
                </button>
              ))}
            </div>
          </div>

          <div className="setting-toggles">
            <Toggle
              checked={settings.autoSync}
              onChange={(v) => updateSettings({ autoSync: v })}
              label="Sincronización automática"
              hint="Acepta las jugadas nuevas en cuanto el tablero se estabiliza. Si lo desactivas, usa «Forzar sincronización»."
            />
            <Toggle
              checked={settings.sound}
              onChange={(v) => updateSettings({ sound: v })}
              label="Avisos sonoros"
              hint="Un tono suave al detectar una jugada o tu turno."
            />
          </div>
        </section>

        <section className="settings-section">
          <header className="settings-section__head">
            <span className="settings-section__icon">
              <Database aria-hidden="true" />
            </span>
            <div>
              <h3>Datos y rendimiento</h3>
              <p>Tu historial y la partida en curso se conservan siempre. La caché temporal se limpia sola para que Jaque siga ágil y local.</p>
            </div>
          </header>

          <div className="storage-grid">
            <div className="storage-stat">
              <span>Historial</span>
              <strong>{stats.sessions} {stats.sessions === 1 ? 'sesión' : 'sesiones'}</strong>
            </div>
            <div className="storage-stat">
              <span>Datos guardados</span>
              <strong>{formatBytes(stats.usedBytes)}</strong>
            </div>
            <div className="storage-stat">
              <span>Caché de análisis</span>
              <strong>{stats.cacheEntries} {stats.cacheEntries === 1 ? 'posición' : 'posiciones'}</strong>
            </div>
            <div className="storage-stat">
              <span>Claves temporales</span>
              <strong>{stats.tempKeys}</strong>
            </div>
          </div>

          <div className="setting-toggles">
            <Toggle
              checked={settings.autoCleanup}
              onChange={(v) => updateSettings({ autoCleanup: v })}
              label="Limpieza automática"
              hint="Borra caché temporal y recorta las posiciones antiguas en memoria cada pocos minutos. Nunca borra partidas, historial ni ajustes."
            />
          </div>

          <div className="storage-actions">
            <button type="button" className="btn btn--secondary btn--sm" onClick={handleCleanup}>
              <Trash2 aria-hidden="true" />
              Limpiar caché temporal ahora
            </button>
            <span className="storage-actions__note">
              Se conservan todas tus sesiones guardadas y la partida en curso.
            </span>
          </div>
        </section>
      </div>
    </Modal>
  );
}
