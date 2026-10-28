import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Sparkles, Info } from 'lucide-react';

// ---------------------------------------------------------------------------
// The model's written assessment for a stage.
//
// These narratives come back as markdown — `### 1. Overall Risk Profile`,
// `**Low to Moderate**`, bullet lists — and were previously dropped into a
// plain <div>, so the officer read the raw syntax instead of the content. That
// is the single biggest reason the panels looked like dumped model output
// rather than a credit report.
//
// Rendered here with react-markdown (already a dependency, used by the
// copilot), with heading levels scaled down: a model-emitted `###` is a
// subsection inside this card, not a page heading, so it must not render at
// document scale.
//
// The verdict badge is kept separate from the prose. It is a real field the
// agent returns (risk_level, repayment_adequacy, policy_recommendation), and
// an officer scanning the page should get the verdict without reading the
// paragraph.
// ---------------------------------------------------------------------------

interface AiNarrativeProps {
  /** Section heading, e.g. "Risk assessment". */
  title: string;
  /** Markdown body from the agent. */
  body?: string;
  /** Short verdict the agent returned alongside the prose. */
  verdict?: string | null;
  /** How much attention the verdict deserves. */
  verdictTone?: 'good' | 'warn' | 'bad' | 'neutral';
  /** False when the model call did not succeed. */
  available?: boolean;
  /** Shown instead of the body when unavailable. */
  unavailableNote?: string;
}

const TONE: Record<string, { bg: string; fg: string }> = {
  good: { bg: 'hsl(78 35% 40% / 0.14)', fg: 'hsl(78 35% 30%)' },
  warn: { bg: 'hsl(50 80% 55% / 0.2)', fg: 'hsl(35 70% 32%)' },
  bad: { bg: 'hsl(6 86% 39% / 0.12)', fg: 'var(--brand-deep-red)' },
  neutral: { bg: 'var(--brand-border)', fg: 'var(--brand-secondary-text)' },
};

export function AiNarrative({
  title,
  body,
  verdict,
  verdictTone = 'neutral',
  available = true,
  unavailableNote,
}: AiNarrativeProps) {
  const tone = TONE[verdictTone] || TONE.neutral;
  const hasBody = Boolean((body || '').trim());

  return (
    <section
      className="rounded-xl border p-4"
      style={{ background: 'hsl(6 86% 39% / 0.025)', borderColor: 'hsl(6 86% 39% / 0.14)' }}
    >
      <header className="flex items-center justify-between gap-3 mb-2.5">
        <h4 className="flex items-center gap-2 text-sm font-semibold" style={{ color: '#000' }}>
          <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--brand-deep-red)' }} />
          {title}
        </h4>
        {verdict && available && (
          <span
            className="px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap"
            style={{ background: tone.bg, color: tone.fg }}
          >
            {verdict}
          </span>
        )}
      </header>

      {!available || !hasBody ? (
        <div className="flex items-start gap-2">
          <Info
            className="w-3.5 h-3.5 flex-shrink-0 mt-0.5"
            style={{ color: 'var(--brand-secondary-text)' }}
          />
          <p className="text-sm leading-relaxed" style={{ color: 'var(--brand-secondary-text)' }}>
            {unavailableNote ||
              'The written assessment is unavailable for this run. The calculated figures are unaffected.'}
          </p>
        </div>
      ) : (
        <div className="ai-prose text-sm leading-relaxed" style={{ color: '#1a1a1a' }}>
          <ReactMarkdown
            remarkPlugins={[remarkGfm]}
            components={{
              // Model headings are subsections of this card. Scaled down so a
              // `###` does not render at document heading size.
              h1: ({ children }) => <h5 className="ai-prose-heading">{children}</h5>,
              h2: ({ children }) => <h5 className="ai-prose-heading">{children}</h5>,
              h3: ({ children }) => <h5 className="ai-prose-heading">{children}</h5>,
              h4: ({ children }) => <h5 className="ai-prose-heading">{children}</h5>,
              h5: ({ children }) => <h5 className="ai-prose-heading">{children}</h5>,
              h6: ({ children }) => <h5 className="ai-prose-heading">{children}</h5>,
              p: ({ children }) => <p className="ai-prose-p">{children}</p>,
              ul: ({ children }) => <ul className="ai-prose-ul">{children}</ul>,
              ol: ({ children }) => <ol className="ai-prose-ol">{children}</ol>,
              li: ({ children }) => <li className="ai-prose-li">{children}</li>,
              strong: ({ children }) => <strong className="ai-prose-strong">{children}</strong>,
              // Figures inside the narrative get tabular digits so they line
              // up with the computed values elsewhere on the page.
              code: ({ children }) => <code className="ai-prose-code tabular-nums">{children}</code>,
              a: ({ children, href }) => (
                <a href={href} className="ai-prose-link" target="_blank" rel="noreferrer">
                  {children}
                </a>
              ),
              table: ({ children }) => (
                <div className="overflow-x-auto my-2">
                  <table className="ai-prose-table">{children}</table>
                </div>
              ),
            }}
          >
            {body as string}
          </ReactMarkdown>
        </div>
      )}
    </section>
  );
}
