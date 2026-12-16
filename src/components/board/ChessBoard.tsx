import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import type { Move, Square } from 'chess.js';
import type { BoardOrientation, BoardThemeId, Color, PieceSetId } from '../../types';
import { BOARD_THEMES, pieceUrl } from '../../lib/themes';
import { inspectPosition, safeChess } from '../../lib/chess/position';

const FILES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;

export interface BoardArrow {
  from: string;
  to: string;
  tone: 'accent' | 'amber' | 'muted';
}

export interface BoardMoveInput {
  from: string;
  to: string;
  promotion?: 'q' | 'r' | 'b' | 'n';
}

interface ChessBoardProps {
  fen: string;
  orientation: BoardOrientation;
  lastMove?: { from: string; to: string } | null;
  arrows?: BoardArrow[];
  interactive?: boolean;
  onMove?: (move: BoardMoveInput) => void;
  coordinates?: boolean;
  pieceSet: PieceSetId;
  theme: BoardThemeId;
  className?: string;
}

interface SquareView {
  square: string;
  fileIdx: number;
  rankIdx: number;
  isLight: boolean;
  piece: { color: Color; type: string } | null;
  displayRow: number;
  displayCol: number;
}

interface PromotionState {
  from: string;
  to: string;
  color: Color;
  options: Array<'q' | 'r' | 'b' | 'n'>;
}

interface DragState {
  from: string;
  color: Color;
  type: string;
  startX: number;
  startY: number;
  active: boolean;
  pointerId: number;
}

interface DragVisual {
  from: string;
  color: Color;
  type: string;
  x: number;
  y: number;
  size: number;
}

function squareToCoords(square: string, orientation: BoardOrientation): { x: number; y: number } {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  const col = orientation === 'white' ? file : 7 - file;
  const row = orientation === 'white' ? 7 - rank : rank;
  return { x: col + 0.5, y: row + 0.5 };
}

function buildArrowPath(from: string, to: string, orientation: BoardOrientation, width: number) {
  const a = squareToCoords(from, orientation);
  const b = squareToCoords(to, orientation);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;

  const start = { x: a.x + ux * 0.08, y: a.y + uy * 0.08 };
  const headLen = Math.max(0.24, width * 2.2);
  const headHalf = Math.max(0.13, width * 1.25);
  const tip = { x: b.x - ux * 0.12, y: b.y - uy * 0.12 };
  const base = { x: tip.x - ux * headLen, y: tip.y - uy * headLen };

  return {
    line: { x1: start.x, y1: start.y, x2: base.x + ux * 0.02, y2: base.y + uy * 0.02 },
    head: [
      `${tip.x.toFixed(3)},${tip.y.toFixed(3)}`,
      `${(base.x + px * headHalf).toFixed(3)},${(base.y + py * headHalf).toFixed(3)}`,
      `${(base.x - px * headHalf).toFixed(3)},${(base.y - py * headHalf).toFixed(3)}`,
    ].join(' '),
  };
}

export function ChessBoard({
  fen,
  orientation,
  lastMove,
  arrows = [],
  interactive = false,
  onMove,
  coordinates = true,
  pieceSet,
  theme,
  className = '',
}: ChessBoardProps) {
  const chess = useMemo(() => safeChess(fen), [fen]);
  const info = useMemo(() => inspectPosition(fen), [fen]);
  const themeSpec = BOARD_THEMES[theme] ?? BOARD_THEMES.tournament;

  const [selected, setSelected] = useState<string | null>(null);
  const [targets, setTargets] = useState<Move[]>([]);
  const [promotion, setPromotion] = useState<PromotionState | null>(null);
  const [dragVisual, setDragVisual] = useState<DragVisual | null>(null);
  const [hoverSquare, setHoverSquare] = useState<string | null>(null);

  const boardRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);

  const clearSelection = useCallback(() => {
    setSelected(null);
    setTargets([]);
  }, []);

  // Reiniciar selección cuando cambia la posición o la orientación.
  useEffect(() => {
    clearSelection();
    setPromotion(null);
    setDragVisual(null);
    dragRef.current = null;
  }, [fen, orientation, clearSelection]);

  // Cancelar con Escape.
  useEffect(() => {
    if (!promotion && !selected) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPromotion(null);
        clearSelection();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [promotion, selected, clearSelection]);

  const squares: SquareView[] = useMemo(() => {
    const board = chess?.board() ?? null;
    const list: SquareView[] = [];
    for (let displayRow = 0; displayRow < 8; displayRow++) {
      for (let displayCol = 0; displayCol < 8; displayCol++) {
        const rankIdx = orientation === 'white' ? displayRow : 7 - displayRow; // 0 = rank 8
        const fileIdx = orientation === 'white' ? displayCol : 7 - displayCol;
        const square = `${FILES[fileIdx]}${8 - rankIdx}`;
        const cell = board ? board[rankIdx]?.[fileIdx] : null;
        list.push({
          square,
          fileIdx,
          rankIdx,
          // a1 es oscura y h1 clara: con rankIdx 0 = octava fila, la paridad clara es par.
          isLight: (fileIdx + rankIdx) % 2 === 0,
          piece: cell ? { color: cell.color, type: cell.type } : null,
          displayRow,
          displayCol,
        });
      }
    }
    return list;
  }, [chess, orientation]);

  const targetSet = useMemo(() => new Set<string>(targets.map((m) => m.to)), [targets]);
  const capturesSet = useMemo(
    () => new Set<string>(targets.filter((m) => Boolean(m.captured) || m.flags.includes('e')).map((m) => m.to)),
    [targets],
  );

  const selectSquare = useCallback(
    (square: string) => {
      if (!chess) return;
      const piece = chess.get(square as Square);
      if (!piece || piece.color !== chess.turn()) {
        clearSelection();
        return;
      }
      const moves = chess.moves({ square: square as Square, verbose: true }) as Move[];
      setSelected(square);
      setTargets(moves);
    },
    [chess, clearSelection],
  );

  const attemptMove = useCallback(
    (from: string, to: string): boolean => {
      const candidates = targets.filter((m) => m.from === from && m.to === to);
      if (!candidates.length) return false;
      const promotions = candidates.filter((m) => m.promotion);
      if (promotions.length) {
        const piece = chess?.get(from as Square);
        setPromotion({
          from,
          to,
          color: (piece?.color ?? chess?.turn() ?? 'w') as Color,
          options: promotions.map((m) => m.promotion as 'q' | 'r' | 'b' | 'n'),
        });
        clearSelection();
        return true;
      }
      clearSelection();
      onMove?.({ from, to });
      return true;
    },
    [targets, chess, clearSelection, onMove],
  );

  const handleSquarePointerDown = (e: ReactPointerEvent<HTMLButtonElement>, sq: SquareView) => {
    if (!interactive || !chess || promotion) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    // Segundo clic sobre una casilla legal: ejecutar jugada.
    if (selected && targetSet.has(sq.square)) {
      e.preventDefault();
      attemptMove(selected, sq.square);
      return;
    }

    if (sq.piece) {
      const piece = chess.get(sq.square as Square);
      if (!piece) return;
      if (piece.color !== chess.turn()) {
        // Clic sobre pieza propia (del lado que no mueve) o pieza bloqueada.
        if (selected && !targetSet.has(sq.square)) clearSelection();
        return;
      }
      e.preventDefault();
      if (selected === sq.square) {
        // Ya estaba seleccionada: se mantiene para arrastrar o deseleccionar al soltar.
        if (!dragRef.current) {
          dragRef.current = {
            from: sq.square,
            color: piece.color as Color,
            type: piece.type,
            startX: e.clientX,
            startY: e.clientY,
            active: false,
            pointerId: e.pointerId,
          };
        }
      } else {
        selectSquare(sq.square);
        dragRef.current = {
          from: sq.square,
          color: piece.color as Color,
          type: piece.type,
          startX: e.clientX,
          startY: e.clientY,
          active: false,
          pointerId: e.pointerId,
        };
      }
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        /* algunos navegadores no permiten capturar; el flujo por clic sigue funcionando */
      }
      return;
    }

    if (selected) clearSelection();
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    if (!drag.active) {
      if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 6) return;
      drag.active = true;
      const rect = boardRef.current?.getBoundingClientRect();
      const size = rect ? rect.width / 8 : 48;
      setDragVisual({ from: drag.from, color: drag.color, type: drag.type, x: e.clientX, y: e.clientY, size });
    } else {
      setDragVisual((prev) => (prev ? { ...prev, x: e.clientX, y: e.clientY } : prev));
    }
    setHoverSquare(null);
  };

  const finishDrag = (e: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    const wasActive = drag.active;
    setDragVisual(null);
    setHoverSquare(null);
    if (!wasActive) return; // fue un clic simple: la selección permanece
    if (cancelled) {
      clearSelection();
      return;
    }
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const squareEl = el?.closest?.('[data-square]') as HTMLElement | null;
    const target = squareEl?.dataset.square ?? null;
    if (target && target !== drag.from && targetSet.has(target)) {
      attemptMove(drag.from, target);
    } else {
      clearSelection();
    }
  };

  const handleSquareKeyboard = (sq: SquareView) => {
    if (!interactive || !chess || promotion) return;
    if (selected && targetSet.has(sq.square)) {
      attemptMove(selected, sq.square);
      return;
    }
    if (sq.piece && sq.piece.color === chess.turn()) {
      if (selected === sq.square) clearSelection();
      else selectSquare(sq.square);
      return;
    }
    if (selected) clearSelection();
  };

  const choosePromotion = (piece: 'q' | 'r' | 'b' | 'n') => {
    if (!promotion) return;
    const { from, to } = promotion;
    setPromotion(null);
    onMove?.({ from, to, promotion: piece });
  };

  const rootStyle = {
    '--sq-light': themeSpec.light,
    '--sq-dark': themeSpec.dark,
    '--coord-light': themeSpec.coordLight,
    '--coord-dark': themeSpec.coordDark,
  } as CSSProperties;

  const checkSquare = info.inCheck ? info.kingSquare : null;
  const draggingFrom = dragVisual?.from ?? null;

  return (
    <div
      ref={boardRef}
      className={`chessboard ${className}`}
      style={rootStyle}
      data-orientation={orientation}
      data-interactive={interactive ? 'true' : 'false'}
      onPointerMove={handlePointerMove}
      onPointerUp={(e) => finishDrag(e, false)}
      onPointerCancel={(e) => finishDrag(e, true)}
    >
      <div className="chessboard__grid" role="grid" aria-label="Tablero de ajedrez">
        {squares.map((sq) => {
          const isSelected = selected === sq.square;
          const isTarget = targetSet.has(sq.square);
          const isCapture = capturesSet.has(sq.square);
          const isLast = lastMove && (lastMove.from === sq.square || lastMove.to === sq.square);
          const isCheck = checkSquare === sq.square;
          const isMovable = interactive && sq.piece && chess && sq.piece.color === chess.turn();
          const isDragging = draggingFrom === sq.square;
          const isHover = dragVisual && hoverSquare === sq.square;
          const showRank = coordinates && sq.displayCol === 0;
          const showFile = coordinates && sq.displayRow === 7;
          const pieceName = sq.piece ? `${sq.piece.type.toUpperCase()}${sq.piece.color}` : '';

          return (
            <button
              key={sq.square}
              type="button"
              role="gridcell"
              className={[
                'square',
                sq.isLight ? 'is-light' : 'is-dark',
                isSelected ? 'is-selected' : '',
                isTarget ? 'is-target' : '',
                isTarget && isCapture ? 'is-capture' : '',
                isLast ? 'is-last' : '',
                isCheck ? 'is-check' : '',
                isMovable ? 'is-movable' : '',
                isDragging ? 'is-dragging' : '',
                isHover ? 'is-hover' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              data-square={sq.square}
              aria-label={`${sq.square}${sq.piece ? `, ${sq.piece.color === 'w' ? 'blancas' : 'negras'} ${sq.piece.type}` : ', vacía'}`}
              aria-pressed={selected === sq.square || undefined}
              disabled={!interactive || Boolean(promotion)}
              onPointerDown={(e) => handleSquarePointerDown(e, sq)}
              onClick={(e) => {
                if (e.detail === 0) handleSquareKeyboard(sq);
              }}
              onPointerEnter={() => {
                if (dragRef.current?.active) setHoverSquare(sq.square);
              }}
            >
              {showRank && <span className="coord coord--rank">{sq.square[1]}</span>}
              {showFile && <span className="coord coord--file">{sq.square[0]}</span>}
              {sq.piece && (
                <img
                  className="piece-img"
                  src={pieceUrl(pieceSet, sq.piece.color, sq.piece.type)}
                  alt=""
                  draggable={false}
                  data-piece={pieceName}
                />
              )}
            </button>
          );
        })}
      </div>

      {arrows.length > 0 && (
        <svg className="chessboard__arrows" viewBox="0 0 8 8" aria-hidden="true">
          {[...arrows].reverse().map((arrow, index) => {
            const primary = arrow.tone !== 'muted';
            const color =
              arrow.tone === 'accent'
                ? themeSpec.bestArrow
                : arrow.tone === 'amber'
                  ? themeSpec.rivalArrow
                  : themeSpec.secondArrow;
            const width = primary ? 0.155 : 0.085;
            const path = buildArrowPath(arrow.from, arrow.to, orientation, width);
            return (
              <g key={`${arrow.from}-${arrow.to}-${arrow.tone}-${index}`} className="board-arrow">
                <line
                  className="board-arrow__line board-arrow__line--under"
                  x1={path.line.x1}
                  y1={path.line.y1}
                  x2={path.line.x2}
                  y2={path.line.y2}
                  stroke="rgba(0,0,0,0.38)"
                  strokeWidth={width + 0.07}
                />
                <polygon
                  className="board-arrow__head board-arrow__head--under"
                  points={path.head}
                  fill="rgba(0,0,0,0.38)"
                  transform={`translate(${(path.line.x2 - path.line.x1) * 0.008} ${(path.line.y2 - path.line.y1) * 0.008})`}
                />
                <line
                  className="board-arrow__line"
                  x1={path.line.x1}
                  y1={path.line.y1}
                  x2={path.line.x2}
                  y2={path.line.y2}
                  stroke={color}
                  strokeWidth={width}
                  pathLength={1}
                />
                <polygon className="board-arrow__head" points={path.head} fill={color} />
              </g>
            );
          })}
        </svg>
      )}

      {promotion && (
        <div className="promotion" role="dialog" aria-label="Elegir pieza para coronar">
          <div className="promotion__card">
            <span className="promotion__title">Corona a</span>
            <div className="promotion__options">
              {promotion.options.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  className="promotion__option"
                  onClick={() => choosePromotion(opt)}
                  aria-label={`Coronar ${opt === 'q' ? 'dama' : opt === 'r' ? 'torre' : opt === 'b' ? 'alfil' : 'caballo'}`}
                >
                  <img src={pieceUrl(pieceSet, promotion.color, opt)} alt="" draggable={false} />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {dragVisual &&
        createPortal(
          <div
            className="drag-piece"
            style={{
              left: dragVisual.x,
              top: dragVisual.y,
              width: dragVisual.size,
              height: dragVisual.size,
            }}
            aria-hidden="true"
          >
            <img src={pieceUrl(pieceSet, dragVisual.color, dragVisual.type)} alt="" draggable={false} />
          </div>,
          document.body,
        )}
    </div>
  );
}
