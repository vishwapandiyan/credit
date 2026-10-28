import { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, Repeat, UserRoundCheck, Upload, SearchCheck, FileSignature } from 'lucide-react';
import { LandingNavbar } from '../components/landing/LandingNavbar';
import { AgentOrbit } from '../components/landing/AgentOrbit';
import { AgentShowcaseControls } from '../components/landing/AgentShowcaseControls';
import { HeroWaves } from '../components/landing/HeroWaves';
import { FeatureStrip } from '../components/landing/FeatureStrip';
import { UseCases } from '../components/landing/UseCases';
import { DemoRequestModal } from '../components/landing/DemoRequestModal';
import { AGENTS } from '../components/landing/agents';
import { AUTO_ADVANCE_MS } from '../components/landing/orbitTiming';
import { useReducedMotion } from '../lib/motion';

// ---------------------------------------------------------------------------
// Marketing surface for the underwriting desk.
//
// Structure is two fields with an animated seam: a deep ink hero where glass
// panels have something to refract, and the warm-white body for reading. That
// division is what gives the page depth — the previous version placed every
// element on one flat cream background at the same elevation, so nothing could
// read as foreground and no amount of borders fixed it.
//
// Copy and ornament deliberately avoid the house style of generated pages:
// no tracked-out caps eyebrow above the headline, no single phrase recoloured
// inside it, no arrow glued to button labels, and no row of identical cards
// repeated down the page. Hierarchy comes from scale, weight and elevation.
// ---------------------------------------------------------------------------

function scrollToSection(href: string) {
  document.querySelector(href)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

export default function MsmeLandingPage({ onEnter }: { onEnter: () => void }) {
  const [activeIndex, setActiveIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const reducedMotion = useReducedMotion();
  const total = AGENTS.length;

  const goTo = useCallback((index: number) => {
    setActiveIndex(((index % total) + total) % total);
  }, [total]);

  // Auto-advance the agent read-out, independent of the orbit's own rotation.
  // Pauses while the pointer is over the showcase and never runs at all when
  // reduced motion is requested.
  useEffect(() => {
    if (paused || reducedMotion) return;
    const id = setInterval(() => setActiveIndex((prev) => (prev + 1) % total), AUTO_ADVANCE_MS);
    return () => clearInterval(id);
  }, [paused, reducedMotion, total]);

  return (
    <div id="top" style={{ backgroundColor: 'var(--brand-warm-white)' }}>
      <LandingNavbar onSignIn={onEnter} onRequestDemo={() => setDemoOpen(true)} />

      {/* ---------------- Hero: ink field + glass ---------------- */}
      <section className="ink-field ink-grain relative overflow-hidden">
        <div className="relative z-10 max-w-[1320px] mx-auto px-6 pt-[128px] pb-8 md:pt-[150px] md:pb-10">
          <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,540px)] gap-14 lg:gap-10 items-center">
            {/* Left: the claim */}
            <div>
              <h1
                className="font-bold leading-[1.02] mb-7"
                style={{
                  fontSize: 'clamp(2.6rem, 5.2vw, 4.6rem)',
                  letterSpacing: '-0.035em',
                  color: 'var(--brand-warm-white)',
                }}
              >
                Seven agents read the file.
                <span className="block mt-2" style={{ color: 'rgba(255,252,245,0.52)' }}>
                  One officer signs it.
                </span>
              </h1>

              <p
                className="text-lg leading-relaxed mb-9"
                style={{ color: 'rgba(255,252,245,0.74)', maxWidth: '34rem' }}
              >
                MSME working-capital appraisal where every figure traces back to a document, the
                arithmetic is reproducible, and the decision stays with the person accountable
                for it.
              </p>

              <div className="flex flex-wrap items-center gap-3 mb-12">
                <button
                  type="button"
                  onClick={() => setDemoOpen(true)}
                  className="px-6 py-3.5 rounded-xl font-semibold text-sm sheen transition-transform hover:-translate-y-0.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4"
                  style={{
                    background: 'var(--brand-pale-yellow)',
                    color: '#2A0703',
                    outlineColor: 'var(--brand-pale-yellow)',
                  }}
                >
                  Book a walkthrough
                </button>
                <button
                  type="button"
                  onClick={() => scrollToSection('#how-it-works')}
                  className="px-6 py-3.5 rounded-xl font-medium text-sm glass-quiet transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4"
                  style={{ color: 'var(--brand-warm-white)', outlineColor: 'var(--brand-pale-yellow)' }}
                >
                  See how it works
                </button>
              </div>

              {/* Trust strip on glass */}
              <ul className="glass rounded-2xl p-5 grid sm:grid-cols-3 gap-5 sm:gap-4">
                {[
                  { icon: ShieldCheck, label: 'Evidence-linked', sub: 'Figures cite their source' },
                  { icon: Repeat, label: 'Reproducible', sub: 'Same inputs, same answer' },
                  { icon: UserRoundCheck, label: 'Human-signed', sub: 'No automatic approvals' },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.label} className="flex items-start gap-2.5">
                      <Icon
                        className="w-4 h-4 flex-shrink-0 mt-0.5"
                        style={{ color: 'var(--brand-pale-yellow)' }}
                      />
                      <span className="leading-tight">
                        <span
                          className="block text-[13px] font-semibold"
                          style={{ color: 'var(--brand-warm-white)' }}
                        >
                          {item.label}
                        </span>
                        <span className="block text-[11px]" style={{ color: 'rgba(255,252,245,0.55)' }}>
                          {item.sub}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* Right: the orbit */}
            <div
              id="agents"
              className="flex flex-col items-center gap-7 scroll-mt-28"
              onMouseEnter={() => setPaused(true)}
              onMouseLeave={() => setPaused(false)}
            >
              <AgentOrbit activeIndex={activeIndex} onSelect={goTo} paused={paused} />
              <AgentShowcaseControls
                activeIndex={activeIndex}
                onSelect={goTo}
                onPrev={() => goTo(activeIndex - 1)}
                onNext={() => goTo(activeIndex + 1)}
              />
            </div>
          </div>
        </div>

        {/* The seam. Sits flush at the bottom of the ink field so the warm
            body genuinely washes up into it. */}
        <div className="relative z-10 -mb-px">
          <HeroWaves />
        </div>
      </section>

      {/* ---------------- How it works: a real sequence ---------------- */}
      <section id="how-it-works" className="max-w-[1320px] mx-auto px-6 pt-20 md:pt-28 scroll-mt-20">
        <div className="max-w-2xl mb-14">
          <h2
            className="font-semibold leading-[1.1] mb-4"
            style={{ fontSize: 'clamp(1.75rem, 3vw, 2.6rem)', color: '#000' }}
          >
            Three steps, in this order
          </h2>
          <p className="text-lg leading-relaxed" style={{ color: 'var(--brand-secondary-text)' }}>
            The desk will not skip ahead. A ratio is never published before the inputs behind it
            have been verified.
          </p>
        </div>

        {/* Numbered because this genuinely is a sequence — each step depends
            on the one before it. */}
        <ol className="grid md:grid-cols-3 gap-6">
          {[
            {
              icon: Upload,
              step: '1',
              title: 'Documents come in',
              copy: 'Bank statements, GST returns, ITR filings, invoices. Fields are extracted and each one keeps a reference back to where it was read.',
            },
            {
              icon: SearchCheck,
              step: '2',
              title: 'The books are reconciled',
              copy: 'Sources are compared against one another. Disagreements are investigated and named, never averaged into a single tidy figure.',
            },
            {
              icon: FileSignature,
              step: '3',
              title: 'A memo is drafted',
              copy: 'Verified facts, ratios, risks and open questions assembled into a credit appraisal the officer edits, signs, or sends back.',
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <li
                key={item.step}
                className="lift-card rounded-2xl border p-7"
                style={{ background: 'var(--brand-card-white)', borderColor: 'var(--brand-border)' }}
              >
                <div className="flex items-center gap-3 mb-5">
                  <span
                    className="grid place-items-center w-9 h-9 rounded-lg text-sm font-semibold tabular-nums"
                    style={{ background: 'var(--brand-deep-red)', color: 'var(--brand-warm-white)' }}
                  >
                    {item.step}
                  </span>
                  <Icon className="w-4 h-4" style={{ color: 'var(--brand-secondary-text)' }} />
                </div>
                <h3 className="font-semibold text-base mb-2" style={{ color: '#000' }}>
                  {item.title}
                </h3>
                <p className="text-sm leading-relaxed" style={{ color: 'var(--brand-secondary-text)' }}>
                  {item.copy}
                </p>
              </li>
            );
          })}
        </ol>
      </section>

      <FeatureStrip />
      <UseCases />

      {/* ---------------- Limits ---------------- */}
      <section id="limits" className="max-w-[1320px] mx-auto px-6 pb-20 md:pb-28 scroll-mt-20">
        <div
          className="rounded-2xl border p-8 md:p-12"
          style={{ background: 'var(--brand-card-white)', borderColor: 'var(--brand-border)' }}
        >
          <h2
            className="font-semibold leading-[1.15] mb-3"
            style={{ fontSize: 'clamp(1.5rem, 2.4vw, 2rem)', color: '#000' }}
          >
            Three things this is deliberately not
          </h2>
          <p className="text-base mb-10 max-w-2xl" style={{ color: 'var(--brand-secondary-text)' }}>
            Worth saying plainly, because the category is full of claims to the contrary.
          </p>

          <div className="grid md:grid-cols-3 gap-y-9 gap-x-10">
            {[
              {
                title: 'Not an auto-approval engine',
                copy: 'Policy checks report pass, fail or missing. No case reaches approved without an officer recording that decision against their name.',
              },
              {
                title: 'Not a black box',
                copy: 'Every number in the memo links back to the document, page and formula it came from. If it cannot be traced, it is not published.',
              },
              {
                title: 'Not a forecasting tool',
                copy: 'Repayment scenarios are EMI arithmetic against observed bank credits. They are labelled as scenarios, because that is what they are.',
              },
            ].map((item, i, arr) => (
              <div
                key={item.title}
                className={i < arr.length - 1 ? 'md:border-r md:pr-10' : ''}
                style={{ borderColor: 'var(--brand-border)' }}
              >
                <h3 className="font-semibold text-base mb-2.5" style={{ color: '#000' }}>
                  {item.title}
                </h3>
                <p className="text-sm leading-relaxed" style={{ color: 'var(--brand-secondary-text)' }}>
                  {item.copy}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------------- Closing call ---------------- */}
      <section id="contact" className="max-w-[1320px] mx-auto px-6 pb-20 md:pb-28">
        <div className="ink-field rounded-3xl overflow-hidden relative">
          <div className="relative z-10 px-8 py-14 md:px-16 md:py-20 text-center">
            <h2
              className="font-bold leading-[1.08] mb-5 mx-auto"
              style={{
                fontSize: 'clamp(1.9rem, 3.6vw, 3rem)',
                letterSpacing: '-0.03em',
                color: 'var(--brand-warm-white)',
                maxWidth: '26rem',
              }}
            >
              Bring a real file. We will work it.
            </h2>
            <p
              className="text-base leading-relaxed mb-9 mx-auto"
              style={{ color: 'rgba(255,252,245,0.7)', maxWidth: '34rem' }}
            >
              A walkthrough runs on an actual case, end to end: documents in, reconciliation,
              cash flow, policy checks, draft memo. Roughly thirty minutes.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => setDemoOpen(true)}
                className="px-6 py-3.5 rounded-xl font-semibold text-sm sheen transition-transform hover:-translate-y-0.5"
                style={{ background: 'var(--brand-pale-yellow)', color: '#2A0703' }}
              >
                Book a walkthrough
              </button>
              <button
                type="button"
                onClick={onEnter}
                className="px-6 py-3.5 rounded-xl font-medium text-sm glass-quiet transition-colors hover:bg-white/10"
                style={{ color: 'var(--brand-warm-white)' }}
              >
                Open the desk
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* ---------------- Footer ---------------- */}
      <footer className="border-t" style={{ borderColor: 'var(--brand-border)' }}>
        <div
          className="max-w-[1320px] mx-auto px-6 py-8 flex flex-col sm:flex-row items-center justify-between gap-3 text-sm"
          style={{ color: 'var(--brand-secondary-text)' }}
        >
          <span>MSME Underwriting Desk — working capital facility review</span>
          <span>Internal tool for credit officers</span>
        </div>
      </footer>

      <DemoRequestModal open={demoOpen} onClose={() => setDemoOpen(false)} />
    </div>
  );
}
