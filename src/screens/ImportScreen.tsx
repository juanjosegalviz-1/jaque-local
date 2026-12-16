import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Cpu,
  ExternalLink,
  FileText,
  FlipVertical2,
  ImageUp,
  LoaderCircle,
  MonitorUp,
  Pencil,
  RefreshCw,
  ScanSearch,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type { EngineAnalysisState } from '../hooks/useEngineAnalysis';
import { useAnalysisModel } from '../hooks/useAnalysisModel';
import { useAppStore } from '../state/useAppStore';
import { recognizeSource } from '../lib/vision/recognizer';
import type { CaptureRead } from '../lib/vision/types';
import { isConfidentRead } from '../lib/vision/quality';
import { fenFromPlacement, flipPlacement180, inspectPosition, validateFenStrict, withTurn } from '../lib/chess/position';
import { START_FEN, START_PLACEMENT, type BoardOrientation, type Color } from '../types';
import { ChessBoard } from '../components/board/ChessBoard';
import { EvalBar } from '../components/board/EvalBar';
import { AnalysisPanel } from '../components/analysis/AnalysisPanel';
import { PositionEditor } from '../components/import/PositionEditor';

interface ImportScreenProps {
  engine: EngineAnalysisState;
}

type ImportTab = 'image' | 'fen' | 'pgn' | 'edit';

interface ScanState {
  read: CaptureRead;
  fileName: string;
}

interface EditorSeed {
  key: number;
  placement?: string;
  turn: Color;
  orientation: BoardOrientation;
}

const FEN_EXAMPLES: Array<{ label: string; fen: string }> = [
  { label: 'Inicio', fen: START_FEN },
  {
    label: 'Italiana',
    fen: 'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
  },
  { label: 'Mate en 1', fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1' },
];

const PGN_EXAMPLE =
  '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O';

export function ImportScreen({ engine }: ImportScreenProps) {
  const settings = useAppStore((s) => s.settings);
  const importFen = useAppStore((s) => s.importFen);
  const setImportFen = useAppStore((s) => s.setImportFen);
  const boardLoadFen = useAppStore((s) => s.boardLoadFen);
  const boardLoadPgn = useAppStore((s) => s.boardLoadPgn);
  const setActiveTab = useAppStore((s) => s.setActiveTab);
  const showToast = useAppStore((s) => s.showToast);

  const [tab, setTab] = useState<ImportTab>('image');
  const [scanning, setScanning] = useState(false);
  const [scan, setScan] = useState<ScanState | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);

  const [fenInput, setFenInput] = useState('');
  const [fenError, setFenError] = useState<string | null>(null);
  const [pgnInput, setPgnInput] = useState('');
  const [pgnError, setPgnError] = useState<string | null>(null);
  const [editorSeed, setEditorSeed] = useState<EditorSeed>({ key: 0, turn: 'w', orientation: 'white' });
  // La orientación automática por peones puede fallar en finales con peones muy
  // avanzados; el botón «Voltear» permite corregirla antes de analizar.
  const [orientationFlipped, setOrientationFlipped] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);
  const processTokenRef = useRef(0);

  const replacePreviewUrl = useCallback((next: string | null) => {
    if (previewUrlRef.current && previewUrlRef.current !== next) {
      URL.revokeObjectURL(previewUrlRef.current);
    }
    previewUrlRef.current = next;
    setPreviewUrl(next);
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    };
  }, []);

  const processFile = useCallback(
    async (file: File) => {
      if (!file.type.startsWith('image/')) {
        setScanError('El archivo debe ser una imagen PNG, JPG o WebP.');
        return;
      }
      if (file.size > 25 * 1024 * 1024) {
        setScanError('La imagen es demasiado grande (máximo 25 MB).');
        return;
      }
      const token = ++processTokenRef.current;
      const url = URL.createObjectURL(file);
      replacePreviewUrl(url);
      setTab('image');
      setScanning(true);
      setScan(null);
      setScanError(null);
      setOrientationFlipped(false);
      setImportFen(null);

      try {
        const read = await recognizeSource(file);
        if (token !== processTokenRef.current) return;
        if (!read) {
          setScan(null);
          setScanError(
            'No se detectó ningún tablero en la imagen. Prueba con una captura más nítida, con el tablero completo y sin recortes.',
          );
          return;
        }
        setScan({ read, fileName: file.name });
        // Solo pasamos automáticamente al análisis si la lectura es fiable.
        // Si no lo es, la UI ofrece el editor de piezas para corregirla a mano.
        if (read.plausible && isConfidentRead(read)) {
          const isStart = read.placement === START_PLACEMENT;
          const turn: Color = isStart ? 'w' : read.orientation === 'black' ? 'b' : 'w';
          setImportFen(fenFromPlacement(read.placement, turn));
        }
      } catch (err) {
        if (token !== processTokenRef.current) return;
        setScanError(err instanceof Error ? err.message : 'No se pudo reconocer la imagen.');
      } finally {
        if (token === processTokenRef.current) setScanning(false);
      }
    },
    [replacePreviewUrl, setImportFen],
  );

  // Pegar imágenes con Ctrl+V mientras la pantalla de importación está abierta.
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void processFile(file);
            return;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, [processFile]);

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    const file = e.dataTransfer.files?.[0];
    if (file) void processFile(file);
  };

  const clearScan = () => {
    processTokenRef.current += 1;
    replacePreviewUrl(null);
    setScan(null);
    setScanError(null);
    setScanning(false);
    setOrientationFlipped(false);
    setImportFen(null);
  };

  const pasteFromClipboard = async () => {
    try {
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((t) => t.startsWith('image/'));
        if (type) {
          const blob = await item.getType(type);
          const ext = type.split('/')[1] ?? 'png';
          const file = new File([blob], `portapapeles-${Date.now()}.${ext}`, { type });
          void processFile(file);
          return;
        }
      }
      showToast('El portapapeles no contiene una imagen.', 'default');
    } catch {
      showToast('Pega la imagen con Ctrl+V o elige un archivo.', 'default');
    }
  };

  const submitFen = (value?: string) => {
    const raw = value ?? fenInput;
    const validation = validateFenStrict(raw);
    if (!validation.ok || !validation.fen) {
      setFenError(validation.error ?? 'Esa notación FEN no es válida.');
      return;
    }
    setFenError(null);
    setScan(null);
    setOrientationFlipped(false);
    setImportFen(validation.fen);
    setFenInput(validation.fen);
    showToast('Posición cargada. Revisa el análisis previo.', 'accent');
  };

  const openEditor = () => {
    const scanTurn: Color = scan
      ? scan.read.placement === START_PLACEMENT
        ? 'w'
        : scan.read.orientation === 'black'
          ? 'b'
          : 'w'
      : 'w';
    const fenParts = importFen?.split(' ') ?? [];
    const placement = importFen ? fenParts[0] : scan?.read.plausible ? scan.read.placement : undefined;
    const turn: Color = importFen
      ? fenParts[1] === 'b'
        ? 'b'
        : 'w'
      : scanTurn;
    const orientation: BoardOrientation = scan?.read.orientation ?? (turn === 'b' ? 'black' : 'white');
    setEditorSeed({ key: Date.now(), placement, turn, orientation });
    setTab('edit');
  };

  const handleEditorApply = (fen: string) => {
    setImportFen(fen);
    setFenInput(fen);
    setFenError(null);
    setScan(null);
    setScanError(null);
    setOrientationFlipped(false);
    setTab('fen');
    showToast('Posición lista para analizar.', 'accent');
  };

  const submitPgn = () => {
    setPgnError(null);
    const result = boardLoadPgn(pgnInput);
    if (!result.ok) {
      setPgnError(result.error ?? 'No se pudo cargar el PGN.');
      return;
    }
    setPgnInput('');
    setActiveTab('board');
    showToast(`PGN cargado en el tablero · ${result.moves} ${result.moves === 1 ? 'jugada' : 'jugadas'}.`, 'accent');
  };

  // Posición de vista previa para FEN y capturas.
  const previewFen = importFen ?? START_FEN;
  const previewInfo = useMemo(() => inspectPosition(previewFen), [previewFen]);
  const previewPlayerSide: Color = previewInfo.turn;
  const model = useAnalysisModel({
    fen: previewFen,
    snapshot: engine.snapshot,
    playerSide: previewPlayerSide,
    settings,
    context: 'import',
    engineStatus: engine.status,
    isAnalyzing: engine.isAnalyzing,
  });

  const basePreviewOrientation: 'white' | 'black' = scan
    ? scan.read.orientation
    : previewInfo.turn === 'b'
      ? 'black'
      : 'white';
  const previewOrientation: 'white' | 'black' = orientationFlipped
    ? basePreviewOrientation === 'white'
      ? 'black'
      : 'white'
    : basePreviewOrientation;

  const togglePreviewOrientation = () => {
    if (!importFen) return;
    const parts = importFen.trim().split(/\s+/);
    const placement = parts[0] ?? '';
    const turn: Color = parts[1] === 'b' ? 'b' : 'w';
    if (placement.split('/').length !== 8) return;
    const flipped = fenFromPlacement(flipPlacement180(placement), turn);
    setImportFen(flipped);
    setFenInput(flipped);
    setOrientationFlipped((v) => !v);
    showToast('Orientación del tablero volteada. Revisa que las piezas coincidan.', 'default');
  };

  const openPreviewInBoard = () => {
    if (!importFen) return;
    const ok = boardLoadFen(importFen, { playerSide: inspectPosition(importFen).turn });
    if (ok) {
      setActiveTab('board');
      showToast('Posición abierta en el tablero.', 'accent');
    }
  };

  const copyPreviewFen = async () => {
    if (!importFen) return;
    try {
      await navigator.clipboard.writeText(importFen);
      showToast('FEN copiado al portapapeles.', 'accent');
    } catch {
      showToast('No se pudo copiar al portapapeles.', 'danger');
    }
  };

  const togglePreviewTurn = (turn: Color) => {
    if (!importFen) return;
    setImportFen(withTurn(importFen, turn));
  };

  const box = useMemo(() => {
    const read = scan?.read;
    const c = read?.corners;
    if (!c || !read) return null;
    const w = read.frameWidth || 1;
    const h = read.frameHeight || 1;
    return {
      left: `${Math.max(0, (c.x0 / w) * 100)}%`,
      top: `${Math.max(0, (c.y0 / h) * 100)}%`,
      width: `${Math.min(100, ((c.x1 - c.x0) / w) * 100)}%`,
      height: `${Math.min(100, ((c.y1 - c.y0) / h) * 100)}%`,
    };
  }, [scan]);

  const reliable = Boolean(scan && isConfidentRead(scan.read));
  const plausible = Boolean(scan?.read.plausible);
  const alignmentNote = Boolean(scan && reliable && !scan.read.reliable);

  return (
    <div className="import-screen screen-scroll">
      <div className="import-grid">
        {/* Columna izquierda: fuentes */}
        <section className="panel import-controls" aria-label="Importar posición">
          <header className="panel__head">
            <div>
              <span className="eyebrow">Importar</span>
              <h2>De cualquier pantalla a tu tablero</h2>
            </div>
          </header>

          <div className="import-tabs" role="tablist" aria-label="Método de importación">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'image'}
              className={tab === 'image' ? 'is-active' : ''}
              onClick={() => setTab('image')}
            >
              <ImageUp aria-hidden="true" />
              Captura
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'fen'}
              className={tab === 'fen' ? 'is-active' : ''}
              onClick={() => setTab('fen')}
            >
              <FileText aria-hidden="true" />
              FEN
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'pgn'}
              className={tab === 'pgn' ? 'is-active' : ''}
              onClick={() => setTab('pgn')}
            >
              <FileText aria-hidden="true" />
              PGN
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'edit'}
              className={tab === 'edit' ? 'is-active' : ''}
              onClick={() => {
                if (tab !== 'edit') openEditor();
              }}
            >
              <Pencil aria-hidden="true" />
              Editar
            </button>
          </div>

          {tab === 'image' && (
            <div className="import-pane">
              {!previewUrl ? (
                <div
                  className={`dropzone ${dragOver ? 'is-over' : ''}`}
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragOver(true);
                  }}
                  onDragLeave={() => setDragOver(false)}
                  onDrop={onDrop}
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  aria-label="Subir una captura de pantalla del tablero"
                >
                  <span className="dropzone__icon">
                    <Upload aria-hidden="true" />
                  </span>
                  <strong>Arrastra una captura o haz clic para elegirla</strong>
                  <span className="dropzone__hint">PNG, JPG o WebP · también puedes pegarla con Ctrl+V</span>
                  <span className="dropzone__formats">
                    <span>chess.com</span>
                    <span>Lichess</span>
                    <span>apps móviles</span>
                    <span>diagramas</span>
                  </span>
                </div>
              ) : (
                <div className="import-preview-image-wrap">
                  <div className="import-image">
                    <img src={previewUrl} alt="Captura importada" draggable={false} />
                    {box && <div className="import-image__box" style={box} aria-hidden="true" />}
                    {scanning && (
                      <div className="import-image__scanning">
                        <LoaderCircle className="spin" aria-hidden="true" />
                        <span>Reconociendo tablero…</span>
                      </div>
                    )}
                  </div>
                  <div className="import-image-actions">
                    <button type="button" className="btn btn--secondary btn--sm" onClick={() => fileInputRef.current?.click()}>
                      <RefreshCw aria-hidden="true" />
                      Cambiar imagen
                    </button>
                    <button type="button" className="btn btn--ghost btn--sm" onClick={clearScan}>
                      <X aria-hidden="true" />
                      Quitar
                    </button>
                  </div>
                </div>
              )}

              <input
                ref={fileInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,image/*"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void processFile(file);
                  e.target.value = '';
                }}
              />

              {!previewUrl && (
                <div className="import-aux-actions">
                  <button type="button" className="btn btn--secondary btn--sm" onClick={() => void pasteFromClipboard()}>
                    <ClipboardPaste aria-hidden="true" />
                    Pegar del portapapeles
                  </button>
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => fileInputRef.current?.click()}>
                    <ImageUp aria-hidden="true" />
                    Elegir archivo
                  </button>
                </div>
              )}

              {scanError && (
                <div className="alert alert--warn" role="alert">
                  <AlertTriangle aria-hidden="true" />
                  <div>
                    <strong>Sin lectura fiable</strong>
                    <p>{scanError}</p>
                  </div>
                </div>
              )}

              {scan && !scanning && (
                <div className={`scan-result ${reliable ? 'is-good' : plausible ? 'is-warn' : 'is-bad'}`}>
                  <div className="scan-result__head">
                    <span className="scan-result__status">
                      {reliable ? <CheckCircle2 aria-hidden="true" /> : <AlertTriangle aria-hidden="true" />}
                      {reliable ? 'Tablero reconocido' : plausible ? 'Lectura poco fiable' : 'No parece una posición jugable'}
                    </span>
                    <span className="scan-result__file" title={scan.fileName}>
                      {scan.fileName}
                    </span>
                  </div>
                  <div className="scan-metrics">
                    <div>
                      <span>Confianza media</span>
                      <strong className="mono">{Math.round(scan.read.meanConfidence * 100)}%</strong>
                    </div>
                    <div>
                      <span>Confianza mínima</span>
                      <strong className="mono">{Math.round(scan.read.minConfidence * 100)}%</strong>
                    </div>
                    <div>
                      <span>Orientación</span>
                      <strong>{scan.read.orientation === 'white' ? 'Blancas abajo' : 'Negras abajo'}</strong>
                    </div>
                    <div>
                      <span>Tiempo</span>
                      <strong className="mono">{Math.round(scan.read.elapsedMs)} ms</strong>
                    </div>
                  </div>
                  {alignmentNote && (
                    <p className="scan-result__note">
                      Todas las casillas tienen confianza alta, aunque el modelo detectó una ligera ambigüedad de
                      alineación. Revisa la vista previa; si algo no cuadra, usa «Corregir piezas a mano».
                    </p>
                  )}
                  {!reliable && (
                    <p className="scan-result__note">
                      {plausible
                        ? 'El modelo no está seguro de todas las piezas (tema o piezas poco habituales). No lo analizamos a ciegas: corrige las casillas que hagan falta en el editor y pulsa «Aplicar y analizar».'
                        : 'La lectura no tiene un rey de cada color, así que no se puede analizar. Corrige las piezas a mano o prueba con otra captura.'}
                    </p>
                  )}
                  {reliable && importFen && (
                    <div className="scan-result__fen">
                      <code className="mono">{importFen}</code>
                      <button
                        type="button"
                        className="icon-btn icon-btn--sm"
                        onClick={() => void navigator.clipboard.writeText(importFen).then(() => showToast('FEN copiado.', 'accent')).catch(() => showToast('No se pudo copiar.', 'danger'))}
                        aria-label="Copiar FEN reconocido"
                        title="Copiar FEN"
                      >
                        <Copy aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  <div className="scan-result__actions">
                    <button type="button" className="btn btn--secondary btn--sm" onClick={openEditor}>
                      <Pencil aria-hidden="true" />
                      {reliable ? 'Corregir piezas a mano' : 'Corregir piezas'}
                    </button>
                    {reliable && importFen && (
                      <button type="button" className="btn btn--ghost btn--sm" onClick={openPreviewInBoard}>
                        <ExternalLink aria-hidden="true" />
                        Abrir en tablero
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="import-note">
                <ShieldCheck aria-hidden="true" />
                <span>El reconocimiento corre en tu navegador con un modelo local. La imagen nunca se sube a internet.</span>
              </div>
            </div>
          )}

          {tab === 'fen' && (
            <form
              className="import-pane"
              onSubmit={(e) => {
                e.preventDefault();
                submitFen();
              }}
            >
              <label className="field-label" htmlFor="fen-input">
                Notación FEN
              </label>
              <textarea
                id="fen-input"
                className="text-input text-input--area mono"
                value={fenInput}
                onChange={(e) => setFenInput(e.target.value)}
                placeholder="rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"
                rows={4}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
              />
              {fenError && (
                <p className="field-error" role="alert">
                  <AlertTriangle aria-hidden="true" />
                  {fenError}
                </p>
              )}
              <div className="example-row">
                <span>Ejemplos:</span>
                {FEN_EXAMPLES.map((ex) => (
                  <button
                    key={ex.label}
                    type="button"
                    onClick={() => {
                      setFenInput(ex.fen);
                      setFenError(null);
                      submitFen(ex.fen);
                    }}
                  >
                    {ex.label}
                  </button>
                ))}
              </div>
              <button type="submit" className="btn btn--primary btn--block">
                <ScanSearch aria-hidden="true" />
                Analizar posición
              </button>
              <div className="import-note">
                <ShieldCheck aria-hidden="true" />
                <span>También puedes pegar cualquier FEN que copie tu sitio de ajedrez.</span>
              </div>
            </form>
          )}

          {tab === 'pgn' && (
            <div className="import-pane">
              <label className="field-label" htmlFor="pgn-input">
                Partida en formato PGN
              </label>
              <textarea
                id="pgn-input"
                className="text-input text-input--area mono"
                value={pgnInput}
                onChange={(e) => setPgnInput(e.target.value)}
                placeholder="1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 …"
                rows={8}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
              />
              {pgnError && (
                <p className="field-error" role="alert">
                  <AlertTriangle aria-hidden="true" />
                  {pgnError}
                </p>
              )}
              <div className="example-row">
                <span>¿Sin partida a mano?</span>
                <button type="button" onClick={() => setPgnInput(PGN_EXAMPLE)}>
                  Probar ejemplo
                </button>
              </div>
              <button type="button" className="btn btn--primary btn--block" onClick={submitPgn}>
                <ArrowRight aria-hidden="true" />
                Cargar PGN en el tablero
              </button>
              <div className="import-note">
                <ShieldCheck aria-hidden="true" />
                <span>Se carga la posición final con todas sus jugadas para que puedas revisarlas.</span>
              </div>
            </div>
          )}

          {tab === 'edit' && (
            <div className="import-pane">
              <PositionEditor
                key={editorSeed.key}
                initialPlacement={editorSeed.placement}
                initialTurn={editorSeed.turn}
                initialOrientation={editorSeed.orientation}
                pieceSet={settings.pieceSet}
                theme={settings.boardTheme}
                coordinates={settings.showCoordinates}
                onApply={handleEditorApply}
                onCancel={() => setTab(scan ? 'image' : importFen ? 'fen' : 'image')}
              />
            </div>
          )}
        </section>

        {/* Columna derecha: vista previa + análisis */}
        <section className="panel import-preview" aria-label="Vista previa y análisis">
          {importFen ? (
            <>
              <header className="import-preview__head">
                <div>
                  <span className="eyebrow">Vista previa</span>
                  <h2>Análisis antes de abrir</h2>
                </div>
                <div className="import-preview__actions">
                  <div className="mini-segment" role="group" aria-label="Elegir turno">
                    {(['w', 'b'] as Color[]).map((side) => (
                      <button
                        key={side}
                        type="button"
                        className={model.turn === side ? 'is-active' : ''}
                        onClick={() => togglePreviewTurn(side)}
                        aria-pressed={model.turn === side}
                      >
                        <span className={`turn-dot turn-dot--${side}`} />
                        Mueven {side === 'w' ? 'blancas' : 'negras'}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={togglePreviewOrientation}
                    title="Si el tablero se detectó girado 180° (finales con peones muy avanzados), voltéalo aquí"
                  >
                    <FlipVertical2 aria-hidden="true" />
                    Voltear
                  </button>
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => void copyPreviewFen()}>
                    <Copy aria-hidden="true" />
                    FEN
                  </button>
                  <button type="button" className="btn btn--primary btn--sm" onClick={openPreviewInBoard}>
                    <ExternalLink aria-hidden="true" />
                    Abrir en tablero
                  </button>
                </div>
              </header>

              <div className="import-preview__body">
                <div className="import-preview__board-col">
                  <div className={`board-stage import-board-stage ${settings.showEvalBar ? '' : 'board-stage--no-bar'}`}>
                    {settings.showEvalBar && (
                      <EvalBar whitePawns={model.evalBarPawns} orientation={previewOrientation} />
                    )}
                    <ChessBoard
                      fen={importFen}
                      orientation={previewOrientation}
                      arrows={model.arrows}
                      interactive={false}
                      coordinates={settings.showCoordinates}
                      pieceSet={settings.pieceSet}
                      theme={settings.boardTheme}
                    />
                  </div>
                  <p className="import-preview__hint">
                    {scan
                      ? 'Revisa que las piezas coincidan con tu captura. Si algo no cuadra, abre la posición en el tablero y corrígela.'
                      : 'Puedes ajustar el turno arriba a la derecha antes de abrir la posición.'}
                  </p>
                </div>
                <div className="import-preview__analysis">
                  <AnalysisPanel
                    fen={importFen}
                    model={model}
                    history={[]}
                    snapshot={engine.snapshot}
                    status={engine.status}
                    isAnalyzing={engine.isAnalyzing}
                    engineError={engine.engineError}
                    onReconnect={engine.reconnect}
                    context="import"
                    pieceSet={settings.pieceSet}
                    showMoves={false}
                  />
                </div>
              </div>
            </>
          ) : scan && !reliable ? (
            <div className="import-empty import-empty--warn">
              <div className="import-empty__art" aria-hidden="true">
                <div className="import-empty__ring import-empty__ring--warn" />
                <span className="import-empty__icon import-empty__icon--warn">
                  <AlertTriangle />
                </span>
              </div>
              <span className="eyebrow">Revisión necesaria</span>
              <h2 className="serif import-empty__title">Este tablero necesita unos ajustes</h2>
              <p className="import-empty__lead">
                {scan.read.plausible
                  ? 'El modelo detectó el tablero, pero no está seguro de todas las piezas (tema o piezas poco habituales). No vamos a darte un análisis poco fiable: corrige las casillas que hagan falta y lo calculamos al instante.'
                  : 'La lectura no parece una posición jugable (por ejemplo, faltan reyes). Corrige las piezas a mano en el editor y pulsa «Aplicar y analizar».'}
              </p>
              <div className="import-empty__actions">
                <button type="button" className="btn btn--primary" onClick={openEditor}>
                  <Pencil aria-hidden="true" />
                  Corregir piezas a mano
                </button>
                <button type="button" className="btn btn--secondary" onClick={() => fileInputRef.current?.click()}>
                  <ImageUp aria-hidden="true" />
                  Elegir otra captura
                </button>
              </div>
            </div>
          ) : (
            <div className="import-empty">
              <div className="import-empty__art" aria-hidden="true">
                <div className="import-empty__ring" />
                <span className="import-empty__icon">
                  <ScanSearch />
                </span>
              </div>
              <span className="eyebrow">Todo en uno</span>
              <h2 className="serif import-empty__title">De la pantalla al análisis en segundos</h2>
              <p className="import-empty__lead">
                Sube una captura de cualquier sitio o app, pega un FEN o un PGN. Jaque reconoce el tablero, detecta
                la orientación y calcula la mejor jugada con Stockfish 19.
              </p>
              <ol className="import-steps">
                <li>
                  <span className="import-steps__num mono">01</span>
                  <span className="import-steps__icon">
                    <MonitorUp aria-hidden="true" />
                  </span>
                  <div>
                    <strong>Captura o comparte</strong>
                    <p>Pantalla completa, una pestaña, una foto o una imagen guardada.</p>
                  </div>
                </li>
                <li>
                  <span className="import-steps__num mono">02</span>
                  <span className="import-steps__icon">
                    <ScanSearch aria-hidden="true" />
                  </span>
                  <div>
                    <strong>Reconocimiento local</strong>
                    <p>Detecta las 64 casillas, las piezas y desde qué lado ves el tablero.</p>
                  </div>
                </li>
                <li>
                  <span className="import-steps__num mono">03</span>
                  <span className="import-steps__icon">
                    <Cpu aria-hidden="true" />
                  </span>
                  <div>
                    <strong>Mejor jugada al instante</strong>
                    <p>Evaluación, flecha, explicación y líneas alternativas en tiempo real.</p>
                  </div>
                </li>
              </ol>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
