import { History, ImageUp, LayoutGrid, Lock, ScanSearch } from 'lucide-react';
import { useAppStore } from '../../state/useAppStore';
import type { AppTab } from '../../types';

const NAV: Array<{ id: AppTab; label: string; icon: typeof ScanSearch }> = [
  { id: 'live', label: 'En vivo', icon: ScanSearch },
  { id: 'board', label: 'Tablero', icon: LayoutGrid },
  { id: 'import', label: 'Importar', icon: ImageUp },
  { id: 'history', label: 'Historial', icon: History },
];

export function Sidebar() {
  const activeTab = useAppStore((s) => s.activeTab);
  const setActiveTab = useAppStore((s) => s.setActiveTab);

  return (
    <aside className="rail" aria-label="Navegación de Jaque">
      <button
        type="button"
        className="rail__brand"
        onClick={() => setActiveTab('live')}
        aria-label="Jaque Local — ir a En vivo"
        title="Jaque Local"
      >
        <span className="brand-mark serif" aria-hidden="true">
          J
        </span>
      </button>

      <nav className="rail__nav" aria-label="Secciones">
        {NAV.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              className={`rail__item ${active ? 'is-active' : ''}`}
              onClick={() => setActiveTab(item.id)}
              aria-current={active ? 'page' : undefined}
              title={item.label}
            >
              <span className="rail__icon">
                <Icon aria-hidden="true" />
              </span>
              <span className="rail__label">{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="rail__bottom">
        <span className="rail__local" title="Todo se procesa en tu equipo">
          <Lock aria-hidden="true" />
        </span>
        <span className="rail__version mono">1.0</span>
      </div>
    </aside>
  );
}
