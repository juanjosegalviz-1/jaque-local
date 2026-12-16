import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { Check, Eraser, FlipVertical2, Grid2x2X, RotateCcw } from 'lucide-react';
import type { BoardOrientation, BoardThemeId, Color, PieceSetId } from '../../types';
import { START_PLACEMENT } from '../../types';
import { BOARD_THEMES, PIECE_NAMES_ES, pieceUrl } from '../../lib/themes';
import {
  compressPlacement,
  expandPlacement,
  validatePlacementToFen,
} from '../../lib/chess/position';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const WHITE_PIECES = ['K', 'Q', 'R', 'B', 'N', 'P'] as const;
const BLACK_PIECES = ['k', 'q', 'r', 'b', 'n', 'p'] as const;

interface PositionEditorProps {
  initialPlacement?: string;
  initialTurn?: Color;
  initialOrientation?: BoardOrientation;
  pieceSet: PieceSetId;
  theme: BoardThemeId;
  coordinates?: boolean;
  onApply: (fen: string) => void;
  onCancel?: () => void;
}

function initialCells(placement?: string): string[] {
  const parsed = placement ? expandPlacement(placement) : null;
  if (parsed) return parsed;
  return expandPlacement(START_PLACEMENT) ?? new Array<string>(64).fill('');
}

export function PositionEditor({
  initialPlacement,
  initialTurn = 'w',
  initialOrientation = 'white',
  pieceSet,
  theme,
  coordinates = true,
  onApply,
  onCancel,
}: PositionEditorProps) {
  const [cells, setCells] = useState<string[]>(() => initialCells(initialPlacement));
  const [turn, setTurn] = useState<Color>(initialTurn);
  const [orientation, setOrientation] = useState<BoardOrientation>(initialOrientation);
  const [tool, setTool] = useState<string>('P');
  const [error, setError] = useState<string | null>(null);

  // Reiniciar el editor cuando cambia la posición de partida propuesta.
  useEffect(() => {
    setCells(initialCells(initialPlacement));
    setTurn(initialTurn);
    setOrientation(initialOrientation);
    setError(null);
  }, [initialPlacement, initialTurn, initialOrientation]);

  const themeSpec = BOARD_THEMES[theme] ?? BOARD_THEMES.tournament;
  const rootStyle = {
    '--sq-light': themeSpec.light,
    '--sq-dark': themeSpec.dark,
    '--coord-light': themeSpec.coordLight,
    '--coord-dark': themeSpec.coordDark,
  } as CSSProperties;

  const squares = useMemo(() => {
    const list: Array<{
      square: string;
      index: number;
      isLight: boolean;
      piece: string;
      displayRow: number;
      displayCol: number;
    }> = [];
    for (let displayRow = 0; displayRow < 8; displayRow++) {
      for (let displayCol = 0; displayCol < 8; displayCol++) {
        const rankIdx = orientation === 'white' ? displayRow : 7 - displayRow; // 0 = rank 8
        const fileIdx = orientation === 'white' ? displayCol : 7 - displayCol;
        const index = rankIdx * 8 + fileIdx;
        list.push({
          square: `${FILES[fileIdx]}${8 - rankIdx}`,
          index,
          isLight: (fileIdx + rankIdx) % 2 === 0,
          piece: cells[index] ?? '',
          displayRow,
          displayCol,
        });
      }
    }
    return list;
  }, [cells, orientation]);

  const place = (index: number) => {
    setError(null);
    setCells((prev) => {
      const next = [...prev];
      next[index] = tool;
      return next;
    });
  };

  const handleApply = () => {
    const placement = compressPlacement(cells);
    const validation = validatePlacementToFen(placement, turn);
    if (!validation.ok || !validation.fen) {
      setError(validation.error ?? 'La posición no es válida.');
      return;
    }
    setError(null);
    onApply(validation.fen);
  };

  const paletteRow = (pieces: readonly string[], color: Color) => (
    <div className="editor-palette__row" role="group" aria-label={color === 'w' ? 'Piezas blancas' : 'Piezas negras'}>
      <span className="editor-palette__label">{color === 'w' ? 'Blancas' : 'Negras'}</span>
      <div className="editor-palette__pieces">
        {pieces.map((code) => {
          const type = code.toLowerCase();
          const selected = tool === code;
          return (
            <button
              key={code}
              type="button"
              className={`editor-tool ${selected ? 'is-active' : ''}`}
              onClick={() => setTool(code)}
              aria-pressed={selected}
              title={`${PIECE_NAMES_ES[type]} ${color === 'w' ? 'blanco' : 'negro'}`}
              aria-label={`${PIECE_NAMES_ES[type]} ${color === 'w' ? 'blanco' : 'negro'}`}
            >
              <img src={pieceUrl(pieceSet, color, type)} alt="" draggable={false} />
            </button>
          );
        })}
      </div>
    </div>
  );

  return (
    <div className="editor">
      <p className="editor__hint">
        Elige una pieza y toca la casilla donde va. Usa el borrador para vaciar casillas. También puedes hacer clic
        derecho sobre una casilla para borrarla.
      </p>

      <div className="editor-board-wrap">
        <div className="chessboard editor-board" style={rootStyle} data-orientation={orientation}>
          <div className="chessboard__grid" role="grid" aria-label="Editor de posición">
            {squares.map((sq) => (
              <button
                key={sq.square}
                type="button"
                role="gridcell"
                className={`square ${sq.isLight ? 'is-light' : 'is-dark'}`}
                data-square={sq.square}
                aria-label={`${sq.square}${sq.piece ? `, ${sq.piece}` : ', vacía'}`}
                onClick={() => place(sq.index)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setCells((prev) => {
                    const next = [...prev];
                    next[sq.index] = '';
                    return next;
                  });
                  setError(null);
                }}
              >
                {coordinates && sq.displayCol === 0 && <span className="coord coord--rank">{sq.square[1]}</span>}
                {coordinates && sq.displayRow === 7 && <span className="coord coord--file">{sq.square[0]}</span>}
                {sq.piece && (
                  <img
                    className="piece-img"
                    src={pieceUrl(pieceSet, sq.piece === sq.piece.toUpperCase() ? 'w' : 'b', sq.piece.toLowerCase())}
                    alt=""
                    draggable={false}
                  />
                )}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="editor-palette">
        {paletteRow(WHITE_PIECES, 'w')}
        {paletteRow(BLACK_PIECES, 'b')}
        <div className="editor-palette__row editor-palette__row--eraser">
          <span className="editor-palette__label">Borrar</span>
          <div className="editor-palette__pieces">
            <button
              type="button"
              className={`editor-tool editor-tool--eraser ${tool === '' ? 'is-active' : ''}`}
              onClick={() => setTool('')}
              aria-pressed={tool === ''}
              title="Borrador: quita la pieza de la casilla"
              aria-label="Borrador"
            >
              <Eraser aria-hidden="true" />
            </button>
          </div>
        </div>
      </div>

      <div className="editor-controls">
        <div className="editor-control">
          <span className="editor-control__label">Mueven</span>
          <div className="mini-segment" role="group" aria-label="Turno">
            {(['w', 'b'] as Color[]).map((side) => (
              <button
                key={side}
                type="button"
                className={turn === side ? 'is-active' : ''}
                onClick={() => setTurn(side)}
                aria-pressed={turn === side}
              >
                <span className={`turn-dot turn-dot--${side}`} />
                {side === 'w' ? 'Blancas' : 'Negras'}
              </button>
            ))}
          </div>
        </div>
        <div className="editor-controls__row">
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
          >
            <FlipVertical2 aria-hidden="true" />
            Voltear
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => {
              setCells(new Array<string>(64).fill(''));
              setError(null);
            }}
          >
            <Grid2x2X aria-hidden="true" />
            Vaciar
          </button>
          <button
            type="button"
            className="btn btn--secondary btn--sm"
            onClick={() => {
              setCells(initialCells(START_PLACEMENT));
              setTurn('w');
              setError(null);
            }}
          >
            <RotateCcw aria-hidden="true" />
            Inicio
          </button>
        </div>
      </div>

      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}

      <div className="editor-actions">
        {onCancel && (
          <button type="button" className="btn btn--ghost" onClick={onCancel}>
            Cancelar
          </button>
        )}
        <button type="button" className="btn btn--primary editor-actions__apply" onClick={handleApply}>
          <Check aria-hidden="true" />
          Aplicar y analizar
        </button>
      </div>
    </div>
  );
}
