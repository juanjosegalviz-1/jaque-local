import type { BoardThemeId, PieceSetId } from '../types';

export interface BoardTheme {
  id: BoardThemeId;
  name: string;
  light: string;
  dark: string;
  coordLight: string;
  coordDark: string;
  border: string;
  bestArrow: string;
  rivalArrow: string;
  secondArrow: string;
}

export const BOARD_THEMES: Record<BoardThemeId, BoardTheme> = {
  tournament: {
    id: 'tournament',
    name: 'Torneo',
    light: '#ebe6d6',
    dark: '#3f6f5a',
    coordLight: '#3f6f5a',
    coordDark: '#ebe6d6',
    border: 'rgba(235, 230, 214, 0.16)',
    bestArrow: '#c8f56a',
    rivalArrow: '#ffb65c',
    secondArrow: 'rgba(243, 241, 232, 0.55)',
  },
  midnight: {
    id: 'midnight',
    name: 'Noche',
    light: '#9aa5b5',
    dark: '#3b4758',
    coordLight: '#3b4758',
    coordDark: '#e6ebf2',
    border: 'rgba(214, 224, 238, 0.18)',
    bestArrow: '#c8f56a',
    rivalArrow: '#ffb65c',
    secondArrow: 'rgba(243, 241, 232, 0.55)',
  },
  paper: {
    id: 'paper',
    name: 'Papel',
    light: '#f2e8d5',
    dark: '#b9855c',
    coordLight: '#8d603d',
    coordDark: '#fbf3e4',
    border: 'rgba(255, 243, 224, 0.18)',
    bestArrow: '#b6ec4f',
    rivalArrow: '#ffb65c',
    secondArrow: 'rgba(255, 250, 240, 0.6)',
  },
  ocean: {
    id: 'ocean',
    name: 'Océano',
    light: '#e3edf3',
    dark: '#4f7fa3',
    coordLight: '#3e6a8a',
    coordDark: '#ecf4f9',
    border: 'rgba(214, 232, 244, 0.2)',
    bestArrow: '#d3ff72',
    rivalArrow: '#ffbd66',
    secondArrow: 'rgba(243, 241, 232, 0.55)',
  },
};

export const PIECE_SETS: Array<{ id: PieceSetId; name: string; note: string }> = [
  { id: 'maestro', name: 'Maestro', note: 'Líneas finas, lectura nítida' },
  { id: 'cburnett', name: 'Clásico', note: 'El set de torneo de siempre' },
];

export function pieceUrl(pieceSet: PieceSetId, color: 'w' | 'b', type: string): string {
  return `/pieces/${pieceSet}/${color}${type.toUpperCase()}.svg`;
}

export const PIECE_NAMES_ES: Record<string, string> = {
  p: 'peón',
  n: 'caballo',
  b: 'alfil',
  r: 'torre',
  q: 'dama',
  k: 'rey',
};

export const PIECE_GLYPHS: Record<string, string> = {
  p: '♟',
  n: '♞',
  b: '♝',
  r: '♜',
  q: '♛',
  k: '♚',
};
