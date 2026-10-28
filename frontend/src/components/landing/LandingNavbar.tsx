import { useEffect, useState } from 'react';
import { Menu, X, Hexagon } from 'lucide-react';

const NAV_LINKS = [
  { label: 'How it works', href: '#how-it-works' },
  { label: 'The agents', href: '#agents' },
  { label: 'Where it helps', href: '#use-cases' },
  { label: 'Limits', href: '#limits' },
];

function scrollToSection(href: string) {
  document.querySelector(href)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

interface LandingNavbarProps {
  onSignIn: () => void;
  onRequestDemo: () => void;
}

/**
 * Sits transparent over the ink hero and picks up a glass backing once the
 * page scrolls, so the bar never competes with the headline at rest but
 * stays readable over the warm-white body below.
 */
export function LandingNavbar({ onSignIn, onRequestDemo }: LandingNavbarProps) {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    // Passive listener: this only toggles a class and must not block scrolling.
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setMobileOpen(false);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [mobileOpen]);

  return (
    <header
      className={`fixed top-0 inset-x-0 z-50 transition-all duration-300 ${
        scrolled ? 'glass-quiet' : ''
      }`}
      style={scrolled ? { background: 'rgba(42,7,3,0.72)' } : undefined}
    >
      <nav
        className="max-w-[1320px] mx-auto px-6 h-[76px] flex items-center justify-between gap-6"
        aria-label="Main"
      >
        <a href="#top" className="flex items-center gap-2.5 flex-shrink-0" aria-label="Home">
          <span
            className="grid place-items-center w-9 h-9 rounded-xl"
            style={{ background: 'var(--brand-deep-red)' }}
          >
            <Hexagon
              className="w-4 h-4"
              style={{ color: 'var(--brand-pale-yellow)' }}
              fill="var(--brand-pale-yellow)"
              fillOpacity={0.22}
            />
          </span>
          <span className="leading-tight">
            <span
              className="block text-[13px] font-semibold tracking-tight"
              style={{ color: 'var(--brand-warm-white)' }}
            >
              MSME Underwriting Desk
            </span>
            <span className="block text-[10px]" style={{ color: 'rgba(255,252,245,0.5)' }}>
              Credit appraisal, evidence first
            </span>
          </span>
        </a>

        <ul className="hidden lg:flex items-center gap-7">
          {NAV_LINKS.map((link) => (
            <li key={link.href}>
              <button
                type="button"
                onClick={() => scrollToSection(link.href)}
                className="text-[13px] font-medium transition-colors hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 rounded"
                style={{ color: 'rgba(255,252,245,0.72)', outlineColor: 'var(--brand-pale-yellow)' }}
              >
                {link.label}
              </button>
            </li>
          ))}
        </ul>

        <div className="hidden md:flex items-center gap-2.5 flex-shrink-0">
          <button
            type="button"
            onClick={onSignIn}
            className="px-4 py-2 rounded-xl text-sm font-medium glass-quiet transition-colors hover:bg-white/10"
            style={{ color: 'var(--brand-warm-white)' }}
          >
            Sign in
          </button>
          <button
            type="button"
            onClick={onRequestDemo}
            className="px-4 py-2 rounded-xl text-sm font-semibold sheen transition-transform hover:-translate-y-0.5"
            style={{ background: 'var(--brand-pale-yellow)', color: '#2A0703' }}
          >
            Book a walkthrough
          </button>
        </div>

        <button
          type="button"
          className="md:hidden grid place-items-center w-9 h-9 rounded-xl glass-quiet flex-shrink-0"
          style={{ color: 'var(--brand-warm-white)' }}
          onClick={() => setMobileOpen((v) => !v)}
          aria-expanded={mobileOpen}
          aria-label="Toggle navigation"
        >
          {mobileOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
        </button>
      </nav>

      {mobileOpen && (
        <div className="md:hidden px-6 pb-5" style={{ background: 'rgba(42,7,3,0.94)' }}>
          <ul className="space-y-1 pt-2">
            {NAV_LINKS.map((link) => (
              <li key={link.href}>
                <button
                  type="button"
                  onClick={() => {
                    scrollToSection(link.href);
                    setMobileOpen(false);
                  }}
                  className="w-full text-left px-2 py-2.5 rounded-lg text-sm font-medium hover:bg-white/5"
                  style={{ color: 'rgba(255,252,245,0.85)' }}
                >
                  {link.label}
                </button>
              </li>
            ))}
          </ul>
          <div className="flex gap-2.5 mt-4">
            <button
              type="button"
              onClick={onSignIn}
              className="flex-1 px-4 py-2.5 rounded-xl text-sm font-medium glass-quiet"
              style={{ color: 'var(--brand-warm-white)' }}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={onRequestDemo}
              className="flex-1 px-4 py-2.5 rounded-xl text-sm font-semibold"
              style={{ background: 'var(--brand-pale-yellow)', color: '#2A0703' }}
            >
              Book a walkthrough
            </button>
          </div>
        </div>
      )}
    </header>
  );
}
