import type { AnalysisModel } from '../../hooks/useAnalysisModel';
import type { EngineSnapshot, EngineStatus, MoveRecord, PieceSetId } from '../../types';
import { RecommendationCard } from './RecommendationCard';
import { WhyPanel } from './WhyPanel';
import { EngineLines } from './EngineLines';
import { MoveList } from './MoveList';

export interface AnalysisPanelProps {
  fen: string;
  model: AnalysisModel;
  history: MoveRecord[];
  snapshot: EngineSnapshot | null;
  status: EngineStatus;
  isAnalyzing: boolean;
  engineError: string | null;
  onReconnect: () => void;
  context: 'live' | 'board' | 'import';
  pieceSet: PieceSetId;
  showMoves?: boolean;
}

export function AnalysisPanel({
  fen,
  model,
  history,
  snapshot,
  status,
  isAnalyzing,
  engineError,
  onReconnect,
  context,
  pieceSet,
  showMoves = true,
}: AnalysisPanelProps) {
  const fresh = snapshot && snapshot.fen === fen ? snapshot : null;
  const lines = fresh?.lines ?? [];

  return (
    <div className="analysis-stack">
      <RecommendationCard
        fen={fen}
        model={model}
        snapshot={snapshot}
        status={status}
        isAnalyzing={isAnalyzing}
        engineError={engineError}
        onReconnect={onReconnect}
        context={context}
        pieceSet={pieceSet}
      />
      <WhyPanel explanation={model.explanation} />
      <EngineLines
        lines={lines}
        turn={model.turn}
        playerSide={model.playerSide}
        selectedIndex={model.selectedIndex}
        onSelect={model.setSelectedIndex}
        snapshot={fresh}
        isAnalyzing={isAnalyzing}
        status={status}
        terminal={model.info.isGameOver}
      />
      {showMoves && <MoveList history={history} />}
    </div>
  );
}
