import { useEffect } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { useAppStore } from '../../state/useAppStore';

export function ToastHost() {
  const toast = useAppStore((s) => s.toast);
  const dismissToast = useAppStore((s) => s.dismissToast);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => dismissToast(toast.id), 3400);
    return () => clearTimeout(t);
  }, [toast, dismissToast]);

  if (!toast) return null;
  const Icon = toast.tone === 'danger' ? AlertTriangle : toast.tone === 'accent' ? CheckCircle2 : Info;

  return (
    <div className={`toast toast--${toast.tone}`} role="status" aria-live="polite">
      <Icon aria-hidden="true" />
      <span>{toast.message}</span>
      <button type="button" onClick={() => dismissToast(toast.id)} aria-label="Cerrar aviso">
        ×
      </button>
    </div>
  );
}
