import { useEffect } from 'react';
import { useAppStore } from './state/useAppStore';
import { runAutomaticMaintenance } from './lib/maintenance';
import { useEngineAnalysis } from './hooks/useEngineAnalysis';
import { useMoveReview } from './hooks/useMoveReview';
import { useSessionPersistence } from './hooks/useSessionPersistence';
import { Sidebar } from './components/shell/Sidebar';
import { TopBar } from './components/shell/TopBar';
import { ToastHost } from './components/shell/Toast';
import { SettingsModal } from './components/modals/SettingsModal';
import { ShareModal } from './components/modals/ShareModal';
import { LiveScreen } from './screens/LiveScreen';
import { BoardScreen } from './screens/BoardScreen';
import { ImportScreen } from './screens/ImportScreen';
import { HistoryScreen } from './screens/HistoryScreen';

export default function App() {
  const activeTab = useAppStore((s) => s.activeTab);
  const settings = useAppStore((s) => s.settings);
  const liveFen = useAppStore((s) => s.live.fen);
  const boardFen = useAppStore((s) => s.board.fen);
  const liveHistory = useAppStore((s) => s.live.history);
  const boardHistory = useAppStore((s) => s.board.history);
  const importFen = useAppStore((s) => s.importFen);
  const settingsOpen = useAppStore((s) => s.settingsOpen);
  const shareOpen = useAppStore((s) => s.shareOpen);
  const closeSettings = useAppStore((s) => s.closeSettings);
  const closeShare = useAppStore((s) => s.closeShare);

  const activeFen =
    activeTab === 'live' ? liveFen : activeTab === 'board' ? boardFen : activeTab === 'import' ? importFen : null;
  const activeHistory =
    activeTab === 'live' ? liveHistory : activeTab === 'board' ? boardHistory : null;

  const engine = useEngineAnalysis(activeFen, settings, activeHistory);
  useMoveReview(activeTab, activeFen, engine.snapshot);
  useSessionPersistence();

  // Mantenimiento local: borra claves temporales y recorta la caché de análisis
  // en memoria cada pocos minutos. Nunca toca ajustes, partidas ni historial.
  useEffect(() => {
    if (!settings.autoCleanup) return;
    runAutomaticMaintenance();
    const timer = setInterval(runAutomaticMaintenance, 8 * 60 * 1000);
    return () => clearInterval(timer);
  }, [settings.autoCleanup]);

  return (
    <div className="app-shell">
      <div className="ambient" aria-hidden="true">
        <span className="ambient__glow ambient__glow--one" />
        <span className="ambient__glow ambient__glow--two" />
        <span className="ambient__grid" />
      </div>

      <Sidebar />

      <div className="main">
        <TopBar engine={engine} />
        <main className={`content content--${activeTab}`}>
          {activeTab === 'live' && <LiveScreen engine={engine} />}
          {activeTab === 'board' && <BoardScreen engine={engine} />}
          {activeTab === 'import' && <ImportScreen engine={engine} />}
          {activeTab === 'history' && <HistoryScreen />}
        </main>
      </div>

      <SettingsModal open={settingsOpen} onClose={closeSettings} />
      <ShareModal open={shareOpen} onClose={closeShare} />
      <ToastHost />
    </div>
  );
}
