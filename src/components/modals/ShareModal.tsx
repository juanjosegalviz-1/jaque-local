import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, LoaderCircle, Lock, Smartphone, Wifi } from 'lucide-react';
import { fetchAppInfo, type AppInfo } from '../../lib/api';
import { useAppStore } from '../../state/useAppStore';
import { Modal } from '../ui/Modal';

interface ShareModalProps {
  open: boolean;
  onClose: () => void;
}

interface UrlRowProps {
  label: string;
  url: string;
  badge?: string;
  onCopy: (url: string, label: string) => void;
  copied: string | null;
}

function UrlRow({ label, url, badge, onCopy, copied }: UrlRowProps) {
  const isCopied = copied === label;
  return (
    <div className="share-url">
      <div className="share-url__text">
        <span className="share-url__label">
          {label}
          {badge && <em>{badge}</em>}
        </span>
        <code className="mono">{url}</code>
      </div>
      <button
        type="button"
        className="icon-btn icon-btn--sm"
        onClick={() => onCopy(url, label)}
        aria-label={`Copiar ${label}`}
        title="Copiar dirección"
      >
        {isCopied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      </button>
    </div>
  );
}

export function ShareModal({ open, onClose }: ShareModalProps) {
  const showToast = useAppStore((s) => s.showToast);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [qr, setQr] = useState<string | null>(null);
  const [qrError, setQrError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    void fetchAppInfo().then((data) => {
      if (cancelled) return;
      setInfo(data);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const lanEntry = info?.urls.lan.find((l) => l.https || l.http) ?? null;
  const lanHttps = info?.urls.lan.find((l) => l.https)?.https ?? null;
  const lanHttp = lanEntry?.http ?? null;
  const localHttp = info?.urls.local.find((u) => u.startsWith('http://')) ?? null;
  const localHttps = info?.urls.local.find((u) => u.startsWith('https://')) ?? null;
  const currentOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const qrTarget = lanHttps ?? localHttps ?? (currentOrigin || localHttp || localHttps || '');

  useEffect(() => {
    if (!open || !qrTarget) return;
    let cancelled = false;
    setQrError(null);
    QRCode.toDataURL(qrTarget, {
      width: 440,
      margin: 1,
      errorCorrectionLevel: 'M',
      color: { dark: '#0b100e', light: '#f3f1e8' },
    })
      .then((url) => {
        if (!cancelled) setQr(url);
      })
      .catch(() => {
        if (!cancelled) setQrError('No se pudo generar el código QR. Copia la dirección manualmente.');
      });
    return () => {
      cancelled = true;
    };
  }, [open, qrTarget]);

  const copy = async (url: string, label: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(label);
      showToast(`Dirección copiada: ${url}`, 'accent');
      setTimeout(() => setCopied((c) => (c === label ? null : c)), 1600);
    } catch {
      showToast('No se pudo copiar. Selecciona la dirección manualmente.', 'danger');
    }
  };

  const hasLan = Boolean(lanEntry);

  return (
    <Modal
      open={open}
      onClose={onClose}
      eyebrow="En tu móvil"
      title="Lleva Jaque a tu teléfono"
      subtitle="Abre la misma sesión local desde el móvil y usa la cámara para leer la pantalla de tu juego."
      icon={<Smartphone aria-hidden="true" />}
      size="md"
      footer={
        <button type="button" className="btn btn--primary" onClick={onClose}>
          Entendido
        </button>
      }
    >
      {loading ? (
        <div className="share-loading">
          <LoaderCircle className="spin" aria-hidden="true" />
          <span>Consultando la red local…</span>
        </div>
      ) : (
        <div className="share-body">
          <div className="share-top">
            <div className="share-qr">
              {qr ? (
                <img src={qr} alt={`Código QR para abrir ${qrTarget}`} draggable={false} />
              ) : (
                <div className="share-qr__placeholder">
                  {qrError ? <span>{qrError}</span> : <LoaderCircle className="spin" aria-hidden="true" />}
                </div>
              )}
              <span className="share-qr__caption">Escanea con la cámara del móvil</span>
            </div>

            <ol className="share-steps">
              <li>
                <span className="share-steps__num mono">1</span>
                <div>
                  <strong>Misma red Wi-Fi</strong>
                  <p>El móvil y este equipo deben estar conectados al mismo router.</p>
                </div>
              </li>
              <li>
                <span className="share-steps__num mono">2</span>
                <div>
                  <strong>Abre el enlace seguro</strong>
                  <p>Escanea el QR. Si el navegador avisa del certificado local, entra en «Avanzado» y elige «Continuar».</p>
                </div>
              </li>
              <li>
                <span className="share-steps__num mono">3</span>
                <div>
                  <strong>Usa la cámara</strong>
                  <p>En «En vivo» pulsa «Usar cámara» y enfoca el tablero de tu juego, recto y completo.</p>
                </div>
              </li>
            </ol>
          </div>

          <div className="share-urls">
            {lanHttps && (
              <UrlRow label="Móvil · HTTPS" badge="cámara" url={lanHttps} onCopy={copy} copied={copied} />
            )}
            {lanHttp && <UrlRow label="Móvil · HTTP (red local)" url={lanHttp} onCopy={copy} copied={copied} />}
            {!hasLan && (
              <p className="share-note">
                <Wifi aria-hidden="true" />
                No se encontró una dirección de red local. Conecta este equipo a Wi-Fi o abre Jaque desde el propio
                dispositivo con <code className="mono">localhost</code>.
              </p>
            )}
            {(localHttps || localHttp) && (
              <UrlRow
                label="En este equipo"
                url={localHttps ?? localHttp ?? ''}
                onCopy={copy}
                copied={copied}
              />
            )}
          </div>

          <p className="share-privacy">
            <Lock aria-hidden="true" />
            Las direcciones solo funcionan dentro de tu red local. Jaque no abre puertos en internet ni envía datos
            a servidores externos.
          </p>
        </div>
      )}
    </Modal>
  );
}
