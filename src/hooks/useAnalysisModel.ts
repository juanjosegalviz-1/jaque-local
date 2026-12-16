import { useEffect, useMemo, useState } from 'react';
import type { AppSettings, Color, EngineLine, EngineSnapshot, EngineStatus } from '../types';
import type { BoardArrow } from '../components/board/ChessBoard';
import { inspectPosition, type PositionInfo } from '../lib/chess/position';
import {
  describeAdvantage,
  formatScore,
  scoreForPerspective,
  scoreToWhitePawns,
} from '../lib/chess/analysis';
import { buildExplanation, type Explanation } from '../lib/chess/explain';
import { lookupOpening, type OpeningEntry } from '../lib/chess/openings';
import { formatOpeningLabel, translateOpeningName } from '../lib/openingNamesEs';
import { parseUci } from '../lib/chess/pv';
import { winChanceForPlayer } from '../lib/chess/verdugo';

export interface UseAnalysisModelArgs {
  fen: string;
  snapshot: EngineSnapshot | null;
  playerSide: Color;
  settings: AppSettings;
  context: 'live' | 'board' | 'import';
  engineStatus?: EngineStatus;
  isAnalyzing?: boolean;
}

export interface AnalysisModel {
  info: PositionInfo;
  turn: Color;
  playerSide: Color;
  isUserTurn: boolean;
  bestLine: EngineLine | null;
  selectedLine: EngineLine | null;
  selectedIndex: number;
  setSelectedIndex: (index: number) => void;
  opening: OpeningEntry | null;
  openingLabel: string | null;
  explanation: Explanation | null;
  arrows: BoardArrow[];
  evalBarPawns: number | null;
  evalTextPlayer: string | null;
  scorePlayerPawns: number | null;
  /** Probabilidad estimada de victoria del jugador (0..1) según WDL de Stockfish, o null. */
  winChancePlayer: number | null;
  advantageLabel: string | null;
  advantageUserLabel: string | null;
  advantageTone: 'accent' | 'red' | 'neutral';
}

export function useAnalysisModel({
  fen,
  snapshot,
  playerSide,
  settings,
  context,
  engineStatus,
  isAnalyzing,
}: UseAnalysisModelArgs): AnalysisModel {
  const info = useMemo(() => inspectPosition(fen), [fen]);
  const turn = info.turn;
  const [selectedIndex, setSelectedIndex] = useState(0);

  useEffect(() => {
    setSelectedIndex(0);
  }, [fen]);

  const freshSnapshot = snapshot && snapshot.fen === fen ? snapshot : null;
  const lines = freshSnapshot?.lines ?? [];
  const safeIndex = Math.min(selectedIndex, Math.max(0, lines.length - 1));
  const bestLine = lines[0] ?? null;
  const selectedLine = lines[safeIndex] ?? null;

  const opening = useMemo(() => {
    if (!info.valid) return null;
    try {
      return lookupOpening(fen);
    } catch {
      return null;
    }
  }, [fen, info.valid]);

  const openingLabel = useMemo(
    () => (opening ? formatOpeningLabel(opening.eco, opening.name) : null),
    [opening],
  );

  const explanation = useMemo<Explanation | null>(() => {
    if (!bestLine || !info.valid || info.isGameOver) return null;
    const bestUci = bestLine.pv[0];
    const bestSan = bestLine.pvSan[0];
    if (!bestUci || !bestSan) return null;
    try {
      return buildExplanation({
        fen,
        bestSan,
        bestUci,
        score: bestLine.score,
        whitePawns: scoreToWhitePawns(bestLine.score, turn),
        lines: lines.map((l) => ({ multipv: l.multipv, pvSan: l.pvSan, score: l.score })),
        playerSide,
        openingName: opening ? translateOpeningName(opening.name) : undefined,
        isBook: Boolean(opening),
        sideToMove: turn,
      });
    } catch {
      return null;
    }
  }, [fen, bestLine, lines, info.valid, info.isGameOver, playerSide, openingLabel, opening, turn]);

  const arrows = useMemo<BoardArrow[]>(() => {
    if (!info.valid || info.isGameOver) return [];
    const result: BoardArrow[] = [];
    const primaryTone: BoardArrow['tone'] = turn === playerSide ? 'accent' : 'amber';
    const lineArrow = (line: EngineLine | null, tone: BoardArrow['tone']): BoardArrow | null => {
      const uci = line?.pv[0];
      if (!uci) return null;
      try {
        const move = parseUci(uci);
        return { from: move.from, to: move.to, tone };
      } catch {
        return null;
      }
    };
    if (settings.showBestArrow && selectedLine) {
      const arrow = lineArrow(selectedLine, primaryTone);
      if (arrow) result.push(arrow);
    }
    if (settings.showSecondArrow && lines.length > 1) {
      const secondaryIndex = safeIndex === 0 ? 1 : 0;
      const secondary = lineArrow(lines[secondaryIndex] ?? null, 'muted');
      if (secondary && !result.some((a) => a.from === secondary.from && a.to === secondary.to)) {
        result.push(secondary);
      }
    }
    return result;
  }, [info.valid, info.isGameOver, turn, playerSide, settings.showBestArrow, settings.showSecondArrow, selectedLine, lines, safeIndex]);

  const evalBarPawns = useMemo<number | null>(() => {
    if (!info.valid) return null;
    if (info.isGameOver) {
      if (info.isCheckmate) return info.winner === 'w' ? 100 : -100;
      return 0;
    }
    if (!bestLine) return null;
    return scoreToWhitePawns(bestLine.score, turn);
  }, [info, bestLine, turn]);

  const evalTextPlayer = bestLine ? formatScore(bestLine.score, turn, playerSide) : null;
  const scorePlayerPawns = bestLine ? scoreForPerspective(bestLine.score, turn, playerSide) : null;
  const winChancePlayer = bestLine ? winChanceForPlayer(bestLine.wdl, turn, playerSide) : null;

  const { advantageLabel, advantageUserLabel, advantageTone } = useMemo(() => {
    if (!bestLine) {
      return { advantageLabel: null, advantageUserLabel: null, advantageTone: 'neutral' as const };
    }
    const white = scoreToWhitePawns(bestLine.score, turn);
    const adv = describeAdvantage(white);
    const leader: Color | null = Math.abs(white) < 0.3 ? null : white > 0 ? 'w' : 'b';
    if (!leader) {
      return { advantageLabel: adv.label, advantageUserLabel: 'Posición igualada', advantageTone: 'neutral' as const };
    }
    const userAhead = leader === playerSide;
    return {
      advantageLabel: adv.label,
      advantageUserLabel: userAhead ? 'A tu favor' : 'A favor del rival',
      advantageTone: userAhead ? ('accent' as const) : ('red' as const),
    };
  }, [bestLine, turn, playerSide]);

  return {
    info,
    turn,
    playerSide,
    isUserTurn: turn === playerSide,
    bestLine,
    selectedLine,
    selectedIndex: safeIndex,
    setSelectedIndex,
    opening,
    openingLabel,
    explanation,
    arrows,
    evalBarPawns,
    evalTextPlayer,
    scorePlayerPawns,
    winChancePlayer,
    advantageLabel,
    advantageUserLabel,
    advantageTone,
  };
}
