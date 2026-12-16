import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Crop } from 'lucide-react';
import type { CaptureRead } from '../../lib/vision/types';
import type { NormalizedRegion } from '../../lib/vision/recognizer';
import { isConfidentRead } from '../../lib/vision/quality';
import type { CameraFacing, CaptureMode } from '../../hooks/useLiveCapture';

interface CapturePreviewProps {
  stream: MediaStream;
  mode: CaptureMode;
  facing: CameraFacing;
  lastRead: CaptureRead | null;
  region: NormalizedRegion | null;
  cropMode: boolean;
  onRegionChange: (region: NormalizedRegion | null) => void;
}

interface DraftRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

function rectFromPoints(ax: number, ay: number, bx: number, by: number): DraftRect {
  const x = Math.min(ax, bx);
  const y = Math.min(ay, by);
  return { x, y, w: Math.abs(bx - ax), h: Math.abs(by - ay) };
}

export function CapturePreview({ stream, mode, facing, lastRead, region, cropMode, onRegionChange }: CapturePreviewProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [aspect, setAspect] = useState(mode === 'camera' ? 4 / 3 : 16 / 9);
  const [draft, setDraft] = useState<DraftRect | null>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; mirror: boolean } | null>(null);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    video.srcObject = stream;
    const playPromise = video.play();
    if (playPromise && typeof playPromise.catch === 'function') playPromise.catch(() => undefined);
    return () => {
      video.srcObject = null;
    };
  }, [stream]);

  useEffect(() => {
    setAspect(mode === 'camera' ? 4 / 3 : 16 / 9);
  }, [stream, mode]);

  useEffect(() => {
    if (!cropMode) {
      dragRef.current = null;
      setDraft(null);
    }
  }, [cropMode]);

  const box = useMemo(() => {
    const c = lastRead?.corners;
    if (!c || !lastRead) return null;
    const w = lastRead.frameWidth || 1;
    const h = lastRead.frameHeight || 1;
    const clamp = (n: number) => Math.max(0, Math.min(100, n));
    const left = clamp((c.x0 / w) * 100);
    const top = clamp((c.y0 / h) * 100);
    const right = clamp((c.x1 / w) * 100);
    const bottom = clamp((c.y1 / h) * 100);
    if (right - left < 4 || bottom - top < 4) return null;
    return { left, top, width: right - left, height: bottom - top };
  }, [lastRead]);

  const mirrored = mode === 'camera' && facing === 'user';
  const trusted = lastRead ? isConfidentRead(lastRead) : false;

  /** Convierte la posición del puntero en coordenadas normalizadas del fotograma real. */
  const pointFromEvent = (e: ReactPointerEvent<HTMLDivElement>) => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const px = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const py = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    return { x: mirrored ? 1 - px : px, y: py };
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!cropMode) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    const p = pointFromEvent(e);
    dragRef.current = { pointerId: e.pointerId, startX: p.x, startY: p.y, mirror: mirrored };
    setDraft({ x: p.x, y: p.y, w: 0, h: 0 });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* noop */
    }
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || !cropMode || drag.pointerId !== e.pointerId) return;
    const p = pointFromEvent(e);
    setDraft(rectFromPoints(drag.startX, drag.startY, p.x, p.y));
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || !cropMode || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    const p = pointFromEvent(e);
    const rect = rectFromPoints(drag.startX, drag.startY, p.x, p.y);
    setDraft(null);
    if (rect.w >= 0.06 && rect.h >= 0.06) {
      // Márgenes de seguridad mínimos para que el detector tenga contexto.
      const padX = Math.min(0.015, rect.x, 1 - (rect.x + rect.w));
      const padY = Math.min(0.015, rect.y, 1 - (rect.y + rect.h));
      const expanded = {
        x: Math.max(0, rect.x - padX),
        y: Math.max(0, rect.y - padY),
        w: Math.min(1, rect.w + padX * 2),
        h: Math.min(1, rect.h + padY * 2),
      };
      onRegionChange(expanded);
    }
  };

  const cancelDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragRef.current?.pointerId !== e.pointerId) return;
    dragRef.current = null;
    setDraft(null);
  };

  const pct = (r: { x: number; y: number; w: number; h: number }) => ({
    left: `${r.x * 100}%`,
    top: `${r.y * 100}%`,
    width: `${r.w * 100}%`,
    height: `${r.h * 100}%`,
  });

  const activeRect = draft ?? (cropMode ? null : region);

  return (
    <div
      ref={rootRef}
      className={`capture-preview ${cropMode ? 'is-cropping' : ''}`}
      style={{ aspectRatio: String(aspect) }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={cancelDrag}
    >
      <video
        ref={videoRef}
        className={`capture-preview__video ${mirrored ? 'is-mirrored' : ''}`}
        muted
        playsInline
        autoPlay
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          if (v.videoWidth > 0 && v.videoHeight > 0) setAspect(v.videoWidth / v.videoHeight);
        }}
      />

      {/* Zona fija activa (fuera del modo de selección) */}
      {!cropMode && region && (
        <div className="capture-region" style={pct(region)} aria-hidden="true">
          <span className="capture-region__tag">Zona fija</span>
        </div>
      )}

      {!cropMode && box && (
        <div
          className={`capture-box ${trusted ? 'is-locked' : 'is-unsure'}`}
          style={{ left: `${box.left}%`, top: `${box.top}%`, width: `${box.width}%`, height: `${box.height}%` }}
          aria-hidden="true"
        >
          <i className="capture-box__corner capture-box__corner--tl" />
          <i className="capture-box__corner capture-box__corner--tr" />
          <i className="capture-box__corner capture-box__corner--bl" />
          <i className="capture-box__corner capture-box__corner--br" />
          <span className="capture-box__tag">{trusted ? 'Tablero detectado' : 'Lectura dudosa'}</span>
        </div>
      )}

      {/* Rectángulo mientras se arrastra en modo encuadre */}
      {cropMode && activeRect && draft && (
        <div className="capture-draft" style={pct(draft)} aria-hidden="true">
          <i className="capture-draft__h" />
          <i className="capture-draft__h" />
        </div>
      )}
      {cropMode && (
        <div className="capture-preview__crop-veil" aria-hidden="true">
          <span className="capture-preview__crop-tip">
            <Crop aria-hidden="true" />
            Arrastra un rectángulo alrededor del tablero
          </span>
        </div>
      )}

      {!cropMode && (
        <div className="capture-preview__badge">
          <span className="dot dot--pulse" />
          En vivo
        </div>
      )}
    </div>
  );
}
