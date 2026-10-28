// ---------------------------------------------------------------------------
// Officer identity and auth headers for the desk API.
//
// This lives in lib/ because three different layers need it — the dashboard
// data module, the copilot client, and the case page — and each previously
// kept its own hardcoded copy of `officer-1`. Once sign-in started issuing a
// real token, those copies disagreed with the backend: the token's subject is
// the identity actually recorded in the audit trail, while the UI went on
// naming whoever was hardcoded.
//
// Resolution order deliberately mirrors msme/desk_auth.py's
// officer_from_request(), which checks the Authorization header first and
// returns the token's `sub` immediately, only falling back to X-Officer-Id
// when no bearer token is present.
// ---------------------------------------------------------------------------

export const OFFICER_ROLE = 'officer';

const TOKEN_KEY = 'desk_token';
const LAST_OFFICER_KEY = 'msme_last_officer_id';
const DEFAULT_OFFICER_ID = 'officer-1';

export interface DeskTokenClaims {
  sub?: string;
  role?: string;
  iat?: number;
  exp?: number;
}

/**
 * Decode a JWT payload without verifying the signature. Display and
 * attribution only — the backend is the sole authority on validity.
 */
export function deskTokenClaims(token?: string | null): DeskTokenClaims | null {
  const raw = token ?? sessionStorage.getItem(TOKEN_KEY);
  if (!raw) return null;
  try {
    const payload = raw.split('.')[1];
    if (!payload) return null;
    const normalized = payload.replace(/-/g, '+').replace(/_/g, '/');
    const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=');
    return JSON.parse(atob(padded)) as DeskTokenClaims;
  } catch {
    return null;
  }
}

export function deskToken(): string | null {
  return sessionStorage.getItem(TOKEN_KEY);
}

export function setDeskToken(token: string): void {
  sessionStorage.setItem(TOKEN_KEY, token);
}

/** Remember the last signed-in ID so the sign-in form can prefill it. */
export function rememberOfficerId(officerId: string): void {
  localStorage.setItem(LAST_OFFICER_KEY, officerId);
}

/** The officer this session acts as, matching what the backend will conclude. */
export function currentOfficerId(): string {
  const sub = deskTokenClaims()?.sub;
  if (sub) return sub;
  return localStorage.getItem(LAST_OFFICER_KEY) || DEFAULT_OFFICER_ID;
}

/**
 * Auth headers without a Content-Type, so this is safe for FormData uploads
 * where the browser must set the multipart boundary itself.
 */
export function deskAuthHeaders(): Record<string, string> {
  const token = deskToken();
  return {
    'X-Officer-Id': currentOfficerId(),
    'X-Officer-Role': OFFICER_ROLE,
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

/** Auth headers plus JSON Content-Type, for normal JSON request bodies. */
export function deskJsonHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return { 'Content-Type': 'application/json', ...deskAuthHeaders(), ...extra };
}
