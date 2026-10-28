import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Landmark,
  Eye,
  EyeOff,
  AlertCircle,
  ShieldCheck,
  FileCheck,
  UserRoundCheck,
  Loader2,
} from 'lucide-react';
import { API_BASE } from '../lib/config';
import { setDeskToken, rememberOfficerId } from '../lib/deskAuth';
import { HeroWaves } from '../components/landing/HeroWaves';

// ---------------------------------------------------------------------------
// Officer sign-in.
//
// This screen used to be purely decorative: it accepted any input and called
// straight through, while a working token endpoint sat unused. It now posts to
// POST /desk/login (api/routers/cases.py), which validates the password and
// returns a signed JWT. The token is stored as `desk_token`, which
// components/dashboard/deskApi.ts and the case page already send as
// `Authorization: Bearer` in preference to the officer headers — so a real
// sign-in genuinely upgrades the session from header-only auth to a token.
//
// Failure is reported honestly rather than waved through. In a dev build only,
// an explicitly labelled fallback remains for continuing on header auth, since
// msme/desk_auth.py accepts officer headers while APP_ENV=development. That
// escape hatch is gated on import.meta.env.DEV so it never reaches a
// production bundle, where header auth would be rejected anyway.
// ---------------------------------------------------------------------------

const LAST_OFFICER_KEY = 'msme_last_officer_id';

interface OfficerSignInProps {
  onSignedIn: () => void;
  onBack: () => void;
}

export default function OfficerSignIn({ onSignedIn, onBack }: OfficerSignInProps) {
  // Remembering the ID is a real convenience on a tool used every day; the
  // password is never stored.
  const [officerId, setOfficerId] = useState(
    () => localStorage.getItem(LAST_OFFICER_KEY) || 'officer-1',
  );
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canFallback, setCanFallback] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onBack();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onBack]);

  const enter = () => {
    rememberOfficerId(officerId.trim());
    onSignedIn();
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!officerId.trim()) {
      setError('Enter your officer ID.');
      return;
    }

    setSubmitting(true);
    setError(null);
    setCanFallback(false);

    try {
      const response = await fetch(`${API_BASE}/desk/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ officer_id: officerId.trim(), password }),
      });

      if (response.ok) {
        const body = (await response.json()) as { token?: string };
        if (body.token) {
          // Stored for the session only. Every desk call picks it up from here
          // and the backend then attributes work to the token's subject.
          setDeskToken(body.token);
        }
        enter();
        return;
      }

      // 503 means the backend has no officer password configured at all, which
      // is a deployment state rather than a user mistake — say so plainly.
      const detail = await response
        .json()
        .then((b: { detail?: string }) => b.detail)
        .catch(() => null);

      setError(
        response.status === 503
          ? detail || 'Officer login is not configured on this backend.'
          : detail || 'That officer ID and password were not recognised.',
      );
      setCanFallback(import.meta.env.DEV);
    } catch {
      setError(`Could not reach the desk API at ${API_BASE}.`);
      setCanFallback(import.meta.env.DEV);
    } finally {
      setSubmitting(false);
    }
  };

  // Focus is expressed with an outline rather than Tailwind's ring utilities,
  // because the ring colour variable would have to be injected inline and the
  // outline is what shows reliably against a translucent glass fill.
  const inputClass =
    'w-full px-3.5 py-2.5 rounded-xl text-sm transition-colors focus:outline focus:outline-2 focus:outline-offset-0';

  const inputStyle: React.CSSProperties = {
    background: 'rgba(255,252,245,0.07)',
    border: '1px solid rgba(255,252,245,0.18)',
    color: 'var(--brand-warm-white)',
    outlineColor: 'var(--brand-pale-yellow)',
  };

  return (
    <div className="ink-field ink-grain min-h-screen flex flex-col relative overflow-hidden">
      <div className="relative z-10 flex-1 flex flex-col">
        {/* Back */}
        <div className="max-w-[1180px] w-full mx-auto px-6 pt-7">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-sm transition-colors hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 rounded"
            style={{ color: 'rgba(255,252,245,0.6)', outlineColor: 'var(--brand-pale-yellow)' }}
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back
          </button>
        </div>

        {/* Two columns: orientation on the left, the form on the right. The
            single centred card this replaced left most of the viewport empty
            and said nothing about what the officer was signing in to. */}
        <div className="flex-1 max-w-[1180px] w-full mx-auto px-6 py-10 md:py-16">
          <div className="grid lg:grid-cols-[minmax(0,1fr)_minmax(0,420px)] gap-12 lg:gap-16 items-center h-full">
            {/* Orientation */}
            <div className="hidden lg:block">
              <span
                className="inline-grid place-items-center w-11 h-11 rounded-xl mb-8"
                style={{ background: 'var(--brand-deep-red)' }}
              >
                <Landmark className="w-5 h-5" style={{ color: 'var(--brand-pale-yellow)' }} />
              </span>

              <h1
                className="font-bold leading-[1.05] mb-5"
                style={{
                  fontSize: 'clamp(2rem, 3.4vw, 3rem)',
                  letterSpacing: '-0.03em',
                  color: 'var(--brand-warm-white)',
                }}
              >
                The underwriting desk
              </h1>
              <p
                className="text-base leading-relaxed mb-10"
                style={{ color: 'rgba(255,252,245,0.68)', maxWidth: '30rem' }}
              >
                Working capital appraisal for MSME lending. Every action you take here is recorded
                against your officer ID in the case audit trail.
              </p>

              <ul className="space-y-4">
                {[
                  {
                    icon: FileCheck,
                    title: 'Evidence stays attached',
                    copy: 'Figures keep a reference to the document they came from.',
                  },
                  {
                    icon: UserRoundCheck,
                    title: 'Decisions carry your name',
                    copy: 'Approvals, rejections and referrals are attributed to you.',
                  },
                  {
                    icon: ShieldCheck,
                    title: 'Access is logged',
                    copy: 'Opening a case writes an entry to its access log.',
                  },
                ].map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.title} className="flex items-start gap-3">
                      <Icon
                        className="w-4 h-4 flex-shrink-0 mt-0.5"
                        style={{ color: 'var(--brand-pale-yellow)' }}
                      />
                      <span className="leading-snug">
                        <span
                          className="block text-sm font-semibold"
                          style={{ color: 'var(--brand-warm-white)' }}
                        >
                          {item.title}
                        </span>
                        <span className="block text-xs mt-0.5" style={{ color: 'rgba(255,252,245,0.55)' }}>
                          {item.copy}
                        </span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>

            {/* Form */}
            <div className="glass rounded-2xl p-7 md:p-8 w-full mx-auto max-w-md">
              {/* Shown only on small screens, where the left column is hidden
                  and the card would otherwise carry no branding. */}
              <span
                className="lg:hidden inline-grid place-items-center w-10 h-10 rounded-xl mb-5"
                style={{ background: 'var(--brand-deep-red)' }}
              >
                <Landmark className="w-4 h-4" style={{ color: 'var(--brand-pale-yellow)' }} />
              </span>

              <h2
                className="text-xl font-semibold mb-1.5"
                style={{ color: 'var(--brand-warm-white)' }}
              >
                Sign in
              </h2>
              <p className="text-sm mb-7" style={{ color: 'rgba(255,252,245,0.6)' }}>
                Credit officers only.
              </p>

              <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                <div>
                  <label
                    htmlFor="officer-id"
                    className="block text-xs font-medium mb-1.5"
                    style={{ color: 'rgba(255,252,245,0.72)' }}
                  >
                    Officer ID
                  </label>
                  <input
                    id="officer-id"
                    type="text"
                    autoFocus
                    autoComplete="username"
                    spellCheck={false}
                    value={officerId}
                    onChange={(e) => setOfficerId(e.target.value)}
                    placeholder="officer-1"
                    className={inputClass}
                    style={inputStyle}
                  />
                </div>

                <div>
                  <label
                    htmlFor="officer-password"
                    className="block text-xs font-medium mb-1.5"
                    style={{ color: 'rgba(255,252,245,0.72)' }}
                  >
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="officer-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className={`${inputClass} pr-11`}
                      style={inputStyle}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 grid place-items-center w-8 h-8 rounded-lg transition-colors hover:bg-white/10"
                      style={{ color: 'rgba(255,252,245,0.6)' }}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {error && (
                  <div
                    className="flex items-start gap-2 p-3 rounded-xl"
                    style={{
                      background: 'rgba(185,31,14,0.18)',
                      border: '1px solid rgba(255,252,245,0.16)',
                    }}
                    role="alert"
                  >
                    <AlertCircle
                      className="w-4 h-4 flex-shrink-0 mt-0.5"
                      style={{ color: 'var(--brand-pale-yellow)' }}
                    />
                    <p className="text-sm" style={{ color: 'var(--brand-warm-white)' }}>
                      {error}
                    </p>
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full grid place-items-center px-4 py-3 rounded-xl font-semibold text-sm sheen transition-transform hover:-translate-y-0.5 disabled:opacity-60 disabled:cursor-not-allowed disabled:hover:translate-y-0"
                  style={{ background: 'var(--brand-pale-yellow)', color: '#2A0703' }}
                >
                  {submitting ? (
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Signing in
                    </span>
                  ) : (
                    'Sign in'
                  )}
                </button>
              </form>

              {/* Only offered after a real attempt failed, and only in a dev
                  build. Labelled for what it is rather than hidden behind
                  friendly wording. */}
              {canFallback && (
                <div
                  className="mt-5 pt-5"
                  style={{ borderTop: '1px solid rgba(255,252,245,0.14)' }}
                >
                  <p className="text-xs mb-3" style={{ color: 'rgba(255,252,245,0.6)' }}>
                    Development build. You can continue without a token, using officer headers
                    only. The backend accepts these while running in development.
                  </p>
                  <button
                    type="button"
                    onClick={enter}
                    className="w-full px-4 py-2.5 rounded-xl text-sm font-medium glass-quiet transition-colors hover:bg-white/10"
                    style={{ color: 'var(--brand-warm-white)' }}
                  >
                    Continue without a token
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Same seam as the landing page, so arriving here reads as the same
            product rather than a separate screen. */}
        <HeroWaves />
      </div>
    </div>
  );
}
