import { useEffect, useState } from 'react';
import { API_BASE } from './config';
import type { Finding } from '../components/EvidencePanel';

function authHeaders(): HeadersInit {
  return {
    'X-Officer-Id': 'officer-1',
    'X-Officer-Role': 'officer',
  };
}

/**
 * Fetches the explainable findings for a case via the existing
 * GET /cases/{case_id}/cam/findings endpoint. Shared by every "See
 * Evidence" entry point in the app so there is exactly one network call
 * per case, not one per metric card.
 */
export function useFindings(caseId: string | null) {
  const [findings, setFindings] = useState<Finding[]>([]);
  const [loading, setLoading] = useState(Boolean(caseId));
  const [error, setError] = useState('');

  useEffect(() => {
    if (!caseId) {
      return;
    }
    let cancelled = false;
    Promise.resolve()
      .then(() => {
        if (cancelled) return Promise.reject(new Error('cancelled'));
        setLoading(true);
        setError('');
        return fetch(`${API_BASE}/cases/${caseId}/cam/findings`, { headers: authHeaders() });
      })
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load findings: ${res.statusText}`);
        return res.json();
      })
      .then((data) => {
        if (!cancelled) setFindings(data.findings || []);
      })
      .catch((err) => {
        if (!cancelled && err?.message !== 'cancelled') {
          setError(err instanceof Error ? err.message : 'Failed to load explanations');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [caseId]);

  return { findings, loading, error };
}

export function findingIdForFormula(formulaId: string): string {
  return `metric-${formulaId}`;
}
