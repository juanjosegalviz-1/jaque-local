import { ArrowRight, GitBranch } from 'lucide-react';
import type { Explanation } from '../../lib/chess/explain';

interface WhyPanelProps {
  explanation: Explanation | null;
}

function planText(plan: string): string {
  return plan.replace(/^(Plan principal|Continuación prevista|Continuacion prevista)\s*:\s*/i, '');
}

export function WhyPanel({ explanation }: WhyPanelProps) {
  if (!explanation) return null;
  const bullets = explanation.bullets.slice(0, 4);
  if (!explanation.headline && !bullets.length && !explanation.plan) return null;

  return (
    <section className="why-section" aria-label="Explicación de la jugada">
      <header className="section-head">
        <div className="section-head__title">
          <h3>Por qué</h3>
        </div>
      </header>

      {explanation.headline && <p className="why-headline">{explanation.headline}</p>}

      {bullets.length > 0 && (
        <ul className="why-list">
          {bullets.map((bullet, index) => (
            <li key={`${index}-${bullet}`}>
              <span className="why-bullet-icon" aria-hidden="true">
                <ArrowRight />
              </span>
              <span>{bullet}</span>
            </li>
          ))}
        </ul>
      )}

      {explanation.plan && (
        <div className="why-plan">
          <span className="why-plan__icon" aria-hidden="true">
            <GitBranch />
          </span>
          <div className="why-plan__body">
            <span className="why-plan__label">Línea prevista</span>
            <p className="why-plan__text mono">{planText(explanation.plan)}</p>
          </div>
        </div>
      )}
    </section>
  );
}
