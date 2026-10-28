import { useCallback, useEffect, useState } from 'react';
import { Shield, RefreshCw, AlertCircle, LogOut, Info } from 'lucide-react';
import { API_BASE } from '../../lib/config';
import { deskFetch, currentOfficerId, OFFICER_ROLE } from './deskApi';

// ---------------------------------------------------------------------------
// Officer profile.
//
// This desk has no officer-directory endpoint, so the only authoritative
// identity facts available on the client are:
//   * the X-Officer-Id / X-Officer-Role headers every request is signed with
//     (msme/desk_auth.py::officer_from_request)
//   * GET /desk/preferences  -> officer_id, preferred_metrics, detail_level
//   * the desk_token JWT in sessionStorage, if /desk/login has been used,
//     whose sub / role / iat / exp claims are readable client-side
//
// Fields a real HR/identity system would supply (name, email, department,
// join date) are NOT invented here — they render as "Not available" with an
// explanation, so nothing on this screen is fabricated.
// ---------------------------------------------------------------------------

interface Preferences {
  officer_id: string;
  preferred_metrics: string[];
  detail_level: string;
}

interface TokenClaims {
  sub?: string;
  role?: string;
  iat?: number;
  exp?: number;
}

/** Decode a JWT payload without verifying it — display only, never trusted. */
function decodeTokenClaims(token: string): TokenClaims | null {
  try {
    const payload = token.split('.')[1];
    if (!payload) return null;
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
    return JSON.parse(atob(padded)) as TokenClaims;
  } catch {
    return null;
  }
}

function formatEpoch(seconds?: number): string | null {
  if (!seconds) return null;
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

interface ProfileSectionProps {
  officerId: string;
  onLogout: () => void;
}

export function ProfileSection({ officerId, onLogout }: ProfileSectionProps) {
  const [prefs, setPrefs] = useState<Preferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const token = sessionStorage.getItem('desk_token');
  const claims = token ? decodeTokenClaims(token) : null;

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setPrefs(await deskFetch<Preferences>('/desk/preferences'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load officer preferences');
      setPrefs(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // The identity the backend will actually attribute actions to.
  const effectiveId = claims?.sub || prefs?.officer_id || officerId;
  const effectiveRole = claims?.role || OFFICER_ROLE;

  return (
    <div className="p-6 space-y-6 max-w-3xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="font-display font-semibold text-lg text-foreground">My profile</h3>
          <p className="text-sm text-muted-foreground mt-0.5">
            Identity this desk attributes your actions to
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3 py-2.5 rounded-lg border border-border text-sm font-medium text-foreground hover:bg-muted transition-colors disabled:opacity-60"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {/* Identity */}
      <section className="desk-panel rounded-lg p-6">
        <div className="flex items-center gap-4 mb-6">
          <div className="w-14 h-14 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
            <span className="text-xl font-bold text-primary">
              {effectiveId.charAt(0).toUpperCase()}
            </span>
          </div>
          <div className="min-w-0">
            <h4 className="font-display font-semibold text-lg text-foreground truncate">
              {effectiveId}
            </h4>
            <p className="text-sm text-muted-foreground capitalize">{effectiveRole}</p>
          </div>
        </div>

        <dl className="divide-y divide-border">
          <Row label="Officer ID" value={effectiveId} source="Request header / token subject" />
          <Row label="Role" value={effectiveRole} source="Request header / token claim" />
          <Row
            label="Audit attribution"
            value={currentOfficerId()}
            source="Written to case audit + access logs"
          />
          <Row
            label="Display name"
            value={null}
            source="No officer directory endpoint on this backend"
          />
          <Row
            label="Email"
            value={null}
            source="No officer directory endpoint on this backend"
          />
          <Row
            label="Department"
            value={null}
            source="No officer directory endpoint on this backend"
          />
        </dl>
      </section>

      {/* Session / auth */}
      <section className="desk-panel rounded-lg p-6">
        <h4 className="font-display font-semibold text-base text-foreground mb-4">
          Session &amp; authentication
        </h4>
        <dl className="divide-y divide-border">
          <Row
            label="Method"
            value={token ? 'Bearer token (/desk/login)' : 'Officer headers (development)'}
            source={
              token
                ? 'desk_token present in sessionStorage'
                : 'X-Officer-Id / X-Officer-Role on every request'
            }
          />
          <Row label="API base" value={API_BASE} source="VITE_API_BASE / build default" />
          <Row
            label="Token issued"
            value={formatEpoch(claims?.iat)}
            source={token ? 'JWT iat claim' : 'No bearer token in this session'}
          />
          <Row
            label="Token expires"
            value={formatEpoch(claims?.exp)}
            source={token ? 'JWT exp claim' : 'No bearer token in this session'}
          />
        </dl>

        {!token && (
          <div className="flex items-start gap-2.5 mt-4 p-3 rounded-lg bg-muted/50 border border-border">
            <Info className="w-4 h-4 text-muted-foreground flex-shrink-0 mt-0.5" />
            <p className="text-sm text-muted-foreground">
              This session is authenticated by officer headers, which{' '}
              <code className="text-xs">msme/desk_auth.py</code> only accepts while{' '}
              <code className="text-xs">APP_ENV=development</code>. Any other environment requires a
              bearer token from <code className="text-xs">/desk/login</code>.
            </p>
          </div>
        )}
      </section>

      {/* Preferences — a real, writable backend record */}
      <section className="desk-panel rounded-lg p-6">
        <h4 className="font-display font-semibold text-base text-foreground mb-1">
          Desk preferences
        </h4>
        <p className="text-xs text-muted-foreground mb-4">
          From <code className="text-xs">GET /desk/preferences</code>
        </p>

        {loading ? (
          <div className="space-y-2 animate-pulse">
            <div className="h-10 bg-muted/60 rounded" />
            <div className="h-10 bg-muted/60 rounded" />
          </div>
        ) : error ? (
          <div className="flex items-start gap-2 p-3 rounded-lg bg-destructive/10 border border-destructive/20">
            <AlertCircle className="w-4 h-4 text-destructive flex-shrink-0 mt-0.5" />
            <p className="text-sm text-destructive">{error}</p>
          </div>
        ) : (
          <dl className="divide-y divide-border">
            <Row label="Detail level" value={prefs?.detail_level ?? null} source="Saved preference" />
            <Row
              label="Preferred metrics"
              value={
                prefs?.preferred_metrics.length
                  ? prefs.preferred_metrics.join(', ')
                  : null
              }
              source={
                prefs && prefs.preferred_metrics.length === 0
                  ? 'None selected — all metrics shown'
                  : 'Saved preference'
              }
            />
          </dl>
        )}
      </section>

      {/* Permissions — grounded in the routes this role can actually call */}
      <section className="desk-panel rounded-lg p-6">
        <div className="flex items-start gap-3">
          <Shield className="w-5 h-5 text-primary flex-shrink-0 mt-0.5" />
          <div>
            <h4 className="font-display font-semibold text-base text-foreground mb-2">
              What this role can do
            </h4>
            <ul className="text-sm text-muted-foreground space-y-1.5 list-disc pl-4">
              <li>Create applications and upload documents for extraction</li>
              <li>Run analysis, correct extracted fields, and request assist queries</li>
              <li>Record an approve / reject / further-review decision</li>
              <li>Set retention or legal hold, and delete a case with a logged reason</li>
            </ul>
            <p className="text-xs text-muted-foreground mt-3">
              Every one of these is written to the case audit trail against your officer ID. The
              system never records a decision on your behalf.
            </p>
          </div>
        </div>
      </section>

      {/* Secondary logout — the primary one lives in the sidebar */}
      <section className="desk-panel rounded-lg p-6">
        <h4 className="font-display font-semibold text-base text-foreground mb-1">End session</h4>
        <p className="text-sm text-muted-foreground mb-4">
          Clears your desk token and session flag, then returns to the sign-in screen.
        </p>
        <button
          type="button"
          onClick={onLogout}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg border border-destructive/30 text-destructive text-sm font-medium hover:bg-destructive/10 transition-colors"
        >
          <LogOut className="w-4 h-4" />
          Log out
        </button>
      </section>
    </div>
  );
}

/** A labelled row that renders an explicit unavailable state for null values. */
function Row({
  label,
  value,
  source,
}: {
  label: string;
  value: string | null;
  source: string;
}) {
  return (
    <div className="flex items-start justify-between gap-4 py-3">
      <dt className="text-sm text-muted-foreground flex-shrink-0">{label}</dt>
      <dd className="text-right min-w-0">
        {value === null ? (
          <span className="text-sm text-muted-foreground italic">Not available</span>
        ) : (
          <span className="text-sm font-medium text-foreground break-words">{value}</span>
        )}
        <span className="block text-[11px] text-muted-foreground mt-0.5">{source}</span>
      </dd>
    </div>
  );
}
