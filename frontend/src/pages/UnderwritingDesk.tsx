import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ClipboardList,
  FileSearch,
  GitBranch,
  Landmark,
  Menu,
  Scale,
  ScrollText,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { API_BASE } from '../lib/config';

type CaseSummary = {
  case_id: string;
  business_name: string;
  status: string;
  facility_type?: string;
  policy_version?: string;
  created_at?: string;
};

type PipelineStage = { name: string; label: string; status: string; detail: string };

type DeskField = {
  field_id: string;
  document_id?: string;
  key: string;
  value: string;
  original_value: string;
  status: string;
  page?: number;
  row?: number;
  method?: string;
  period?: string;
  confidence?: number;
};

type Metric = {
  formula_id: string;
  display_name?: string;
  value?: string | null;
  unit?: string;
  status?: string;
  period?: string;
  reason?: string;
  category?: string;
  formula_version?: string;
};

type DeskCase = {
  case_id: string;
  business_name: string;
  business_identifier?: string;
  status: string;
  policy_version: string;
  facility_type?: string;
  purpose?: string;
  period_start?: string;
  period_end?: string;
  requested_amount: string;
  tenure_months: number;
  interest_rate?: string;
  created_at?: string;
  coverage?: { 
    blockers?: string[]; 
    warnings?: string[];
    missing_months?: string[]; 
    missing_documents?: string[];
    completeness_score?: number;
    completeness_flag?: string;
    doc_completeness?: number;
    month_completeness?: number;
  };
  documents?: Array<{ document_id: string; file_name: string; document_type: string; readable: boolean; method?: string; prompt_injection_detected?: boolean }>;
  fields?: DeskField[];
  financial?: {
    metrics?: Metric[];
    trends?: Array<Record<string, string>>;
    benchmark?: { limitation?: string; source?: string; comparisons?: Array<Record<string, string>> } | null;
    benchmark_reason?: string;
    not_computable?: Array<{ formula_id: string; period?: string; reason?: string }>;
  };
  reconciliation?: { findings?: Array<Record<string, unknown>>; unresolved_amount?: string };
  policy_result?: { checks?: Array<Record<string, string>>; decision?: string | null; policy_version?: string };
  cashflow?: {
    dscr?: { status?: string; value?: string | null; reason?: string; formula_id?: string };
    monthly?: Array<{ month: string; inflow: string; outflow: string; closing_balance?: string | null }>;
    scenarios?: Array<Record<string, string>>;
    average_monthly_credits?: string | null;
    inflow_variability?: string | null;
    existing_obligations?: Array<Record<string, string>>;
    emi_to_average_monthly_credits?: Record<string, string>;
    limitations?: string[];
  };
  cam_versions?: Array<{ version: number; markdown: string; change_summary?: string; created_at?: string }>;
  decision?: { decision: string; officer_id: string; reason?: string } | null;
  pipeline?: { stages: PipelineStage[]; updated_at?: string };
  audit?: Array<{ at?: string; actor?: string; action?: string; detail?: unknown }>;
  agent_runs?: Array<{ at?: string; agent_name?: string; status?: string; detail?: string }>;
  assist_log?: Array<{ at?: string; request?: string; tool?: string; reply?: string }>;
  bureau?: { score?: number | null; status?: string; reason?: string };
};

type Section =
  | 'applications'
  | 'overview'
  | 'documents'
  | 'financials'
  | 'investigation'
  | 'repayment'
  | 'policy'
  | 'memo'
  | 'agents'
  | 'audit'
  | 'assistant';

const ASSIST_EXAMPLES = [
  'Explain why bank credits exceed reported sales.',
  'Add debtor days and cash conversion cycle.',
  'Compare gross margin with the previous period.',
  'Show a 30 lakh versus 40 lakh repayment scenario.',
  'Explain the failed policy checks.',
];

const NAV: Array<{ id: Section; label: string; icon: typeof Landmark; needsCase?: boolean }> = [
  { id: 'applications', label: 'Applications', icon: ClipboardList },
  { id: 'overview', label: 'Workspace', icon: Landmark, needsCase: true },
  { id: 'agents', label: 'Agent workflow', icon: GitBranch, needsCase: true },
  { id: 'documents', label: 'Documents', icon: FileSearch, needsCase: true },
  { id: 'financials', label: 'Financial analysis', icon: Scale, needsCase: true },
  { id: 'investigation', label: 'Discrepancies', icon: FileSearch, needsCase: true },
  { id: 'repayment', label: 'Repayment', icon: Wallet, needsCase: true },
  { id: 'policy', label: 'Policy', icon: ShieldCheck, needsCase: true },
  { id: 'memo', label: 'Appraisal memo', icon: ScrollText, needsCase: true },
  { id: 'audit', label: 'Audit trail', icon: ClipboardList, needsCase: true },
  { id: 'assistant', label: 'Officer assistant', icon: GitBranch, needsCase: true },
];

const AGENTS = [
  { number: 1, stage: 'document_intelligence', name: 'Document intelligence', text: 'Extracts fields and keeps the source page or row. Extraction is not the same as verification.' },
  { number: 2, stage: 'financial_analysis', name: 'Financial analysis', text: 'Calculates ratios from extracted fields. A missing input stays not computable.' },
  { number: 3, stage: 'reconciliation', name: 'Reconciliation', text: 'Compares reported sales with bank credits. Narration matches stay hypotheses.' },
  { number: 4, stage: 'cashflow_repayment', name: 'Cash flow and repayment', text: 'Monthly movement, DSCR when coverage is complete, and EMI scenarios.' },
  { number: 5, stage: 'credit_policy', name: 'Credit policy', text: 'Applies the case policy version. The checklist is not a lending decision.' },
  { number: 6, stage: 'appraisal', name: 'Appraisal memo', text: 'Appends a draft memo from the structured results. It does not sanction the loan.' },
];

function deskHeaders(extra: HeadersInit = {}) {
  const token = sessionStorage.getItem('desk_token');
  return {
    'Content-Type': 'application/json',
    'X-Officer-Id': 'officer-1',
    'X-Officer-Role': 'officer',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

function clearDeskToken() {
  sessionStorage.removeItem('desk_token');
  window.dispatchEvent(new Event('desk-signed-out'));
}

async function deskFetch(path: string, options: RequestInit = {}, retried = false) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: deskHeaders(options.headers || {}),
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : {};
  if (response.status === 401 && !retried && sessionStorage.getItem('desk_token')) {
    clearDeskToken();
    return deskFetch(path, options, true);
  }
  if (!response.ok) {
    throw new Error(typeof body.detail === 'string' ? body.detail : response.statusText);
  }
  return body;
}

function rupees(value?: string | null) {
  if (!value) return '—';
  const amount = Number(value);
  if (!Number.isFinite(amount)) return value;
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount);
}

function labelStatus(status?: string) {
  return (status || 'unavailable').replaceAll('_', ' ');
}

function StatusMark({ status }: { status?: string }) {
  const text = labelStatus(status);
  const tone = status === 'complete' || status === 'verified' || status === 'pass' || status === 'ready_for_review'
    ? 'border-emerald-400/40 text-emerald-200'
    : status === 'blocked' || status === 'fail' || status === 'exception' || status === 'analysis_failed'
      ? 'border-amber-400/40 text-amber-200'
      : status === 'provisional' || status === 'warning' || status === 'needs_documents'
        ? 'border-amber-400/30 text-amber-100'
        : 'border-white/15 text-zinc-300';
  return <span className={`inline-flex items-center rounded border px-2 py-0.5 text-xs capitalize ${tone}`}>{text}</span>;
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="rounded-lg border border-white/10 bg-zinc-900/60">
      <h3 className="border-b border-white/10 px-4 py-2 text-sm font-medium">{title}</h3>
      <div className="p-4">{children}</div>
    </section>
  );
}

export default function UnderwritingDesk() {
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [current, setCurrent] = useState<DeskCase | null>(null);
  const [section, setSection] = useState<Section>('applications');
  const [navOpen, setNavOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortKey, setSortKey] = useState<'business_name' | 'status' | 'created_at'>('created_at');
  const [page, setPage] = useState(0);
  const [message, setMessage] = useState('');
  const [reason, setReason] = useState('');
  const [reply, setReply] = useState('');
  const [assistStatus, setAssistStatus] = useState('');
  const [selectedFieldId, setSelectedFieldId] = useState('');
  const [selectedAgent, setSelectedAgent] = useState<number | null>(null);
  const [selectedMetric, setSelectedMetric] = useState('');
  const [camIndex, setCamIndex] = useState(0);
  const [password, setPassword] = useState('');
  const [signedIn, setSignedIn] = useState(Boolean(sessionStorage.getItem('desk_token')));
  const [excerpt, setExcerpt] = useState<{ kind?: string; text?: string; file_name?: string; page?: number } | null>(null);
  const [sourceUrl, setSourceUrl] = useState('');
  const [preferred, setPreferred] = useState('debtor_days');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [pendingDecision, setPendingDecision] = useState<string | null>(null);
  const [showMissing, setShowMissing] = useState(false);
  const [form, setForm] = useState({
    business_name: 'Example Traders',
    business_identifier: 'GSTINEXAMPLE',
    requested_amount: '5000000',
    tenure_months: '36',
    purpose: 'Working capital',
    period_start: '2024-01-01',
    period_end: '2024-03-31',
  });

  async function refreshList() {
    const body = await deskFetch('/cases');
    setCases(body.cases || []);
  }

  useEffect(() => {
    refreshList().catch((err) => setError(err.message)).finally(() => setLoadingList(false));
  }, []);

  useEffect(() => {
    const onSignedOut = () => setSignedIn(false);
    window.addEventListener('desk-signed-out', onSignedOut);
    return () => window.removeEventListener('desk-signed-out', onSignedOut);
  }, []);

  async function openCase(caseId: string) {
    setError('');
    setBusy(true);
    try {
      const body = await deskFetch(`/cases/${caseId}`);
      setCurrent(body);
      setReply('');
      setAssistStatus('');
      setSelectedFieldId('');
      setSelectedAgent(null);
      setCamIndex(Math.max((body.cam_versions || []).length - 1, 0));
      setSection('overview');
      setNavOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not open the case');
    } finally {
      setBusy(false);
    }
  }

  async function createCase() {
    setBusy(true);
    setError('');
    try {
      const created = await deskFetch('/cases', { method: 'POST', body: JSON.stringify(form) });
      setCurrent(created);
      setSection('overview');
      await refreshList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the case');
    } finally {
      setBusy(false);
    }
  }

  async function loadSample(scenario: string) {
    if (!current) return;
    setBusy(true);
    setError('');
    try {
      const body = await deskFetch(`/cases/${current.case_id}/samples/${scenario}`, { method: 'POST' });
      setCurrent(body);
      setCamIndex(Math.max((body.cam_versions || []).length - 1, 0));
      await refreshList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sample failed');
    } finally {
      setBusy(false);
    }
  }

  async function uploadFiles(fileList: FileList | null) {
    if (!current || !fileList?.length) return;
    setBusy(true);
    setError('');
    try {
      const data = new FormData();
      Array.from(fileList).forEach((file) => data.append('files', file));
      const response = await fetch(`${API_BASE}/cases/${current.case_id}/documents`, {
        method: 'POST',
        headers: {
          'X-Officer-Id': 'officer-1',
          'X-Officer-Role': 'officer',
          ...(sessionStorage.getItem('desk_token') ? { Authorization: `Bearer ${sessionStorage.getItem('desk_token')}` } : {}),
        },
        body: data,
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.detail || 'Upload failed');
      setCurrent(body);
      setSection('documents');
      await refreshList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setBusy(false);
    }
  }

  async function analyze() {
    if (!current) return;
    setBusy(true);
    setError('');
    try {
      const body = await deskFetch(`/cases/${current.case_id}/analyze`, { method: 'POST' });
      setCurrent(body);
      setCamIndex(Math.max((body.cam_versions || []).length - 1, 0));
      await refreshList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Analysis failed');
    } finally {
      setBusy(false);
    }
  }

  async function correct(fieldId: string, value: string) {
    setBusy(true);
    setError('');
    try {
      const corrected = await deskFetch(`/cases/${current?.case_id}/fields/${fieldId}/correct`, {
        method: 'POST',
        body: JSON.stringify({ value, reason: 'Officer correction from the desk' }),
      });
      setCurrent(corrected);
      setCamIndex(Math.max((corrected.cam_versions || []).length - 1, 0));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Correction failed');
    } finally {
      setBusy(false);
    }
  }

  async function ask() {
    if (!current || !message.trim() || busy) return;
    setBusy(true);
    setError('');
    setAssistStatus('running');
    try {
      const body = await deskFetch(`/cases/${current.case_id}/assist`, {
        method: 'POST',
        body: JSON.stringify({ message }),
      });
      setReply(body.reply);
      setAssistStatus(body.plan?.tool === 'refuse' ? 'refused' : body.plan?.tool === 'clarify' ? 'needs clarification' : 'completed');
      setCurrent(body.case);
      setCamIndex(Math.max((body.case?.cam_versions || []).length - 1, 0));
      setMessage('');
    } catch (err) {
      setAssistStatus('failed');
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      setBusy(false);
    }
  }

  async function decide(decision: string) {
    if (!current) return;
    setBusy(true);
    try {
      setCurrent(await deskFetch(`/cases/${current.case_id}/decision`, {
        method: 'POST',
        body: JSON.stringify({ decision, reason, conditions: '' }),
      }));
      setPendingDecision(null);
      await refreshList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record the decision');
    } finally {
      setBusy(false);
    }
  }

  async function signIn() {
    setError('');
    const response = await fetch(`${API_BASE}/desk/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ officer_id: 'officer-1', password }),
    });
    const body = await response.json();
    if (!response.ok) {
      setError(body.detail || 'Login failed');
      return;
    }
    sessionStorage.setItem('desk_token', body.token);
    setSignedIn(true);
  }

  async function savePreferences() {
    setBusy(true);
    try {
      await deskFetch('/desk/preferences', {
        method: 'PUT',
        body: JSON.stringify({ preferred_metrics: preferred.split(',').map((item) => item.trim()).filter(Boolean), detail_level: 'standard' }),
      });
      setMessage('Add my usual ratios');
      setSection('assistant');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save preferences');
    } finally {
      setBusy(false);
    }
  }

  async function attachBenchmark() {
    if (!current) return;
    setBusy(true);
    try {
      const body = await deskFetch(`/cases/${current.case_id}/benchmarks/sample`, { method: 'POST' });
      setCurrent(body);
      setCamIndex(Math.max((body.cam_versions || []).length - 1, 0));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Benchmark was not attached');
    } finally {
      setBusy(false);
    }
  }

  async function removeCase() {
    if (!current || !reason.trim()) {
      setError('Enter a reason before deleting the case');
      return;
    }
    if (!window.confirm('Delete this case? The reason is kept. This does not sanction or disburse a loan.')) return;
    setBusy(true);
    try {
      await deskFetch(`/cases/${current.case_id}`, { method: 'DELETE', body: JSON.stringify({ reason }) });
      setCurrent(null);
      setSection('applications');
      await refreshList();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the case');
    } finally {
      setBusy(false);
    }
  }

  async function downloadCam() {
    if (!current) return;
    setBusy(true);
    setError('');
    try {
      const response = await fetch(`${API_BASE}/cases/${current.case_id}/cam/pdf`, { headers: deskHeaders() });
      if (!response.ok) throw new Error('No draft memo yet');
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `cam-${current.case_id}.pdf`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not download the memo');
    } finally {
      setBusy(false);
    }
  }

  const versions = current?.cam_versions || [];
  const cam = versions[Math.min(camIndex, Math.max(versions.length - 1, 0))];
  const findings = (current?.reconciliation?.findings || []) as Array<Record<string, unknown>>;
  const period = current ? `${current.period_start}/${current.period_end}` : '';
  const metrics = (current?.financial?.metrics || []).filter((item) => item.value && (item.period === period || String(item.period || '').includes('..')));
  const missingMetrics = (current?.financial?.metrics || []).filter((item) => item.status === 'not_computable' && (item.period === period || !item.period));
  const selected = (current?.fields || []).find((field) => field.field_id === selectedFieldId);
  const selectedDocument = (current?.documents || []).find((document) => document.document_id === selected?.document_id);
  const stages = current?.pipeline?.stages || [];

  const filtered = useMemo(() => {
    const text = query.trim().toLowerCase();
    const rows = cases.filter((item) => {
      const matchesText = !text || item.business_name.toLowerCase().includes(text) || item.case_id.toLowerCase().includes(text);
      const matchesStatus = statusFilter === 'all' || item.status === statusFilter;
      return matchesText && matchesStatus;
    });
    rows.sort((left, right) => String(right[sortKey] || '').localeCompare(String(left[sortKey] || '')));
    if (sortKey === 'business_name') rows.reverse();
    return rows;
  }, [cases, query, statusFilter, sortKey]);

  const pageSize = 8;
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visible = filtered.slice(page * pageSize, page * pageSize + pageSize);
  const statuses = Array.from(new Set(cases.map((item) => item.status)));
  const counts = {
    total: cases.length,
    review: cases.filter((item) => item.status === 'ready_for_review').length,
    recorded: cases.filter((item) => item.status === 'decision_recorded').length,
    blocked: cases.filter((item) => ['needs_documents', 'policy_blocked', 'analysis_failed'].includes(item.status)).length,
  };

  useEffect(() => {
    if (!current || !selected?.document_id) {
      setExcerpt(null);
      setSourceUrl('');
      return;
    }
    let cancelled = false;
    let objectUrl = '';
    deskFetch(`/cases/${current.case_id}/documents/${selected.document_id}/excerpt`)
      .then((body) => { if (!cancelled) setExcerpt(body); })
      .catch(() => { if (!cancelled) setExcerpt(null); });
    fetch(`${API_BASE}/cases/${current.case_id}/documents/${selected.document_id}/file`, { headers: deskHeaders() })
      .then((response) => response.blob())
      .then((blob) => {
        objectUrl = URL.createObjectURL(blob);
        if (!cancelled) setSourceUrl(objectUrl);
      })
      .catch(() => { if (!cancelled) setSourceUrl(''); });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [current?.case_id, selected?.document_id]);

  function go(next: Section) {
    if (next !== 'applications' && !current) return;
    setSection(next);
    setNavOpen(false);
  }

  const activeAgent = AGENTS.find((agent) => agent.number === selectedAgent);
  const activeStage = stages.find((stage) => stage.name === activeAgent?.stage);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <div className="flex min-h-screen">
        {navOpen && <button className="fixed inset-0 z-20 bg-black/50 lg:hidden" type="button" aria-label="Close navigation" onClick={() => setNavOpen(false)} />}
        <aside className={`${navOpen ? 'translate-x-0' : '-translate-x-full'} fixed z-30 flex h-full flex-col border-r border-white/10 bg-zinc-950 motion-safe:transition-transform lg:static lg:translate-x-0 ${collapsed ? 'w-16' : 'w-64'}`}>
          <div className="flex items-center justify-between border-b border-white/10 px-3 py-3">
            {!collapsed && <p className="text-sm font-semibold">MSME desk</p>}
            <button className="rounded border border-white/10 p-1" type="button" aria-label={collapsed ? 'Expand navigation' : 'Collapse navigation'} onClick={() => setCollapsed((value) => !value)}>
              <Menu size={16} />
            </button>
          </div>
          <nav className="flex-1 space-y-1 overflow-auto p-2" aria-label="Desk sections">
            {NAV.map((item) => {
              const Icon = item.icon;
              const disabled = item.needsCase && !current;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  className={`flex w-full items-center gap-2 rounded px-2 py-2 text-left text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-emerald-300 ${active ? 'bg-white/10' : 'hover:bg-white/5'} ${disabled ? 'cursor-not-allowed text-zinc-600' : ''}`}
                  type="button"
                  disabled={disabled}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => go(item.id)}
                >
                  <Icon size={16} aria-hidden />
                  {!collapsed && <span>{item.label}</span>}
                </button>
              );
            })}
          </nav>
          {!collapsed && <p className="border-t border-white/10 p-3 text-xs text-zinc-500">{cases.length === 1 ? '1 application on this desk' : `${cases.length} applications on this desk`}</p>}
        </aside>

        <div className="min-w-0 flex-1">
          <header className="flex flex-wrap items-center gap-3 border-b border-white/10 px-4 py-3">
            <button className="rounded border border-white/10 p-1 lg:hidden" type="button" aria-label="Open navigation" onClick={() => setNavOpen(true)}>
              <Menu size={16} />
            </button>
            <div className="min-w-0 flex-1">
              <p className="text-xs text-zinc-400">Applications{current && section !== 'applications' ? ` / ${current.business_name}` : ''}</p>
              <h1 className="truncate text-base font-semibold">{section === 'applications' ? 'Loan applications' : current?.business_name || 'Workspace'}</h1>
            </div>
            {current && <span className="hidden font-mono text-xs text-zinc-500 sm:inline">{current.case_id.slice(0, 8)}</span>}
            <input className="w-36 rounded border border-white/10 bg-zinc-900 px-2 py-1 text-sm" placeholder="Password" type="password" aria-label="Officer password" value={password} onChange={(event) => setPassword(event.target.value)} />
            <button className="rounded border border-white/10 px-2 py-1 text-sm" type="button" onClick={signIn}>Sign in</button>
            <span className="text-xs text-zinc-400">{signedIn ? 'Signed in as officer-1' : 'Development header accepted'}</span>
          </header>

          <main className="space-y-4 p-4">
            {error && <p className="rounded border border-red-400/40 bg-red-950/40 px-3 py-2 text-sm" role="alert">{error}</p>}
            {busy && <p className="text-sm text-zinc-300" role="status">{assistStatus === 'running' ? 'Assistant request is running.' : 'Request in progress. Agent cards update when the response returns.'}</p>}

            {section === 'applications' && (
              <>
                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                  {[
                    ['Applications', counts.total, 'Cases stored on this desk'],
                    ['Ready for review', counts.review, 'Analysis finished, decision not implied'],
                    ['Decision recorded', counts.recorded, 'Officer decision stored'],
                    ['Blocked', counts.blocked, 'Missing documents, policy, or a failed analysis'],
                  ].map(([title, value, note]) => (
                    <article key={String(title)} className="rounded-lg border border-white/10 px-4 py-3">
                      <p className="text-xs text-zinc-400">{title}</p>
                      <p className="text-2xl font-semibold">{loadingList ? '…' : value}</p>
                      <p className="text-xs text-zinc-500">{note}</p>
                    </article>
                  ))}
                </div>
                <form className="grid gap-2 rounded-lg border border-white/10 p-3 md:grid-cols-6" onSubmit={(event) => { event.preventDefault(); createCase(); }}>
                  <input className="rounded border border-white/10 bg-zinc-900 px-3 py-2 md:col-span-2" aria-label="Business name" placeholder="Business name" value={form.business_name} onChange={(event) => setForm({ ...form, business_name: event.target.value })} />
                  <input className="rounded border border-white/10 bg-zinc-900 px-3 py-2" aria-label="Requested amount" placeholder="Amount" value={form.requested_amount} onChange={(event) => setForm({ ...form, requested_amount: event.target.value })} />
                  <input className="rounded border border-white/10 bg-zinc-900 px-3 py-2" aria-label="Period start" type="date" value={form.period_start} onChange={(event) => setForm({ ...form, period_start: event.target.value })} />
                  <input className="rounded border border-white/10 bg-zinc-900 px-3 py-2" aria-label="Period end" type="date" value={form.period_end} onChange={(event) => setForm({ ...form, period_end: event.target.value })} />
                  <button className="rounded bg-emerald-500 px-3 py-2 text-sm font-medium text-zinc-950" disabled={busy} type="submit">Create case</button>
                </form>
                <div className="flex flex-wrap gap-2">
                  <input className="min-w-48 flex-1 rounded border border-white/10 bg-zinc-900 px-3 py-2 text-sm" aria-label="Search applications" placeholder="Search name or case id" value={query} onChange={(event) => { setQuery(event.target.value); setPage(0); }} />
                  <select className="rounded border border-white/10 bg-zinc-900 px-2 py-2 text-sm" aria-label="Filter by status" value={statusFilter} onChange={(event) => { setStatusFilter(event.target.value); setPage(0); }}>
                    <option value="all">All statuses</option>
                    {statuses.map((status) => <option key={status} value={status}>{labelStatus(status)}</option>)}
                  </select>
                  <select className="rounded border border-white/10 bg-zinc-900 px-2 py-2 text-sm" aria-label="Sort applications" value={sortKey} onChange={(event) => setSortKey(event.target.value as typeof sortKey)}>
                    <option value="created_at">Newest</option>
                    <option value="business_name">Business name</option>
                    <option value="status">Status</option>
                  </select>
                </div>
                <div className="overflow-auto rounded-lg border border-white/10">
                  <table className="w-full min-w-[640px] text-left text-sm">
                    <thead className="text-zinc-400"><tr><th className="p-3">Business</th><th>Case</th><th>Facility</th><th>Status</th><th>Opened</th><th></th></tr></thead>
                    <tbody>
                      {loadingList && <tr><td className="p-3 text-zinc-500" colSpan={6}>Loading applications…</td></tr>}
                      {!loadingList && visible.length === 0 && <tr><td className="p-3 text-zinc-500" colSpan={6}>No applications match this search. Create a case to start an appraisal.</td></tr>}
                      {visible.map((item) => (
                        <tr key={item.case_id} className="border-t border-white/5">
                          <td className="p-3 font-medium">{item.business_name}</td>
                          <td className="font-mono text-xs">{item.case_id.slice(0, 8)}</td>
                          <td>{item.facility_type || '—'}</td>
                          <td><StatusMark status={item.status} /></td>
                          <td className="text-zinc-400">{item.created_at?.slice(0, 10) || '—'}</td>
                          <td><button className="rounded border border-white/10 px-2 py-1" type="button" onClick={() => openCase(item.case_id)}>Open</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <p className="text-zinc-500">{filtered.length} shown</p>
                  <div className="flex gap-2">
                    <button className="rounded border border-white/10 px-2 py-1" type="button" disabled={page === 0} onClick={() => setPage((value) => value - 1)}>Previous</button>
                    <span className="self-center text-zinc-400">{page + 1} / {pageCount}</span>
                    <button className="rounded border border-white/10 px-2 py-1" type="button" disabled={page + 1 >= pageCount} onClick={() => setPage((value) => value + 1)}>Next</button>
                  </div>
                </div>
                <p className="text-xs text-zinc-500">Recent activity is stored on each case. Open an application to read its audit trail. Processing time is not measured.</p>
              </>
            )}

            {current && section !== 'applications' && (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <StatusMark status={current.status} />
                  <span className="text-sm text-zinc-400">{rupees(current.requested_amount)} · {current.facility_type || 'working capital'} · {current.period_start} to {current.period_end}</span>
                  <span className="text-xs text-zinc-500">{current.policy_version}</span>
                  
                  {/* Completeness Indicator */}
                  {current.coverage?.completeness_score !== undefined && (
                    <div className="flex items-center gap-2 rounded border border-white/10 px-2 py-1">
                      <span className="text-xs font-medium">
                        Completeness: {Math.round((current.coverage.completeness_score || 0) * 100)}%
                      </span>
                      <div className="h-2 w-24 overflow-hidden rounded-full bg-zinc-800">
                        <div 
                          className={`h-full transition-all ${
                            (current.coverage.completeness_score || 0) >= 0.9 ? 'bg-emerald-500' :
                            (current.coverage.completeness_score || 0) >= 0.7 ? 'bg-blue-500' :
                            (current.coverage.completeness_score || 0) >= 0.5 ? 'bg-amber-500' : 'bg-red-500'
                          }`}
                          style={{ width: `${(current.coverage.completeness_score || 0) * 100}%` }}
                        />
                      </div>
                      <span className="text-xs text-zinc-500 capitalize">
                        {(current.coverage.completeness_flag || 'unknown').replace('_', ' ')}
                      </span>
                    </div>
                  )}
                  
                  <button className="rounded border border-white/10 px-2 py-1 text-xs" type="button" onClick={() => loadSample('mismatch')} disabled={busy}>Mismatch sample</button>
                  <button className="rounded border border-white/10 px-2 py-1 text-xs" type="button" onClick={() => loadSample('missing_month')} disabled={busy}>Missing month</button>
                  <button className="rounded border border-white/10 px-2 py-1 text-xs" type="button" onClick={() => loadSample('low_confidence')} disabled={busy}>Low confidence</button>
                  <label className="cursor-pointer rounded border border-white/10 px-2 py-1 text-xs">
                    Upload
                    <input className="hidden" type="file" multiple onChange={(event) => uploadFiles(event.target.files)} />
                  </label>
                  <button className="rounded bg-emerald-500 px-2 py-1 text-xs font-medium text-zinc-950" type="button" onClick={analyze} disabled={busy}>Run analysis</button>
                </div>
                
                {/* Critical Blockers */}
                {(current.coverage?.blockers || []).length > 0 && (
                  <div className="rounded border border-red-400/30 bg-red-950/20 p-3">
                    <h4 className="mb-2 text-sm font-semibold text-red-400">🚫 Critical Issues (Must Fix)</h4>
                    <ul className="space-y-1 text-sm">
                      {current.coverage?.blockers?.map((blocker) => <li key={blocker}>{blocker}</li>)}
                    </ul>
                  </div>
                )}
                
                {/* Warnings - Non-blocking */}
                {(current.coverage?.warnings || []).length > 0 && (current.coverage?.blockers || []).length === 0 && (
                  <div className="rounded border border-amber-400/30 bg-amber-950/20 p-3">
                    <h4 className="mb-2 text-sm font-semibold text-amber-400">⚠️ Warnings (Can Proceed with Partial Data)</h4>
                    <ul className="space-y-1 text-sm text-zinc-300">
                      {current.coverage?.warnings?.slice(0, 5).map((warning) => <li key={warning}>{warning}</li>)}
                      {(current.coverage?.warnings?.length || 0) > 5 && (
                        <li className="text-xs italic text-zinc-500">... and {(current.coverage?.warnings?.length || 0) - 5} more warnings</li>
                      )}
                    </ul>
                    <p className="mt-2 text-xs text-amber-400/80">
                      Analysis will proceed with available data. Results may have reduced confidence.
                    </p>
                  </div>
                )}
                <ol className="grid gap-2 sm:grid-cols-4 xl:grid-cols-8">
                  {stages.map((stage) => (
                    <li key={stage.name} className="rounded border border-white/10 px-2 py-2 text-xs">
                      <span className="block font-medium">{stage.label}</span>
                      <StatusMark status={stage.status} />
                      {stage.detail && <span className="mt-1 block text-zinc-500">{stage.detail}</span>}
                    </li>
                  ))}
                </ol>
              </>
            )}

            {current && section === 'overview' && (
              <div className="grid gap-3 lg:grid-cols-2">
                <Panel title="Application">
                  <dl className="grid grid-cols-2 gap-2 text-sm">
                    <dt className="text-zinc-500">Business</dt><dd>{current.business_name}</dd>
                    <dt className="text-zinc-500">Identifier</dt><dd>{current.business_identifier || 'Not provided'}</dd>
                    <dt className="text-zinc-500">Purpose</dt><dd>{current.purpose || 'Not provided'}</dd>
                    <dt className="text-zinc-500">Tenure</dt><dd>{current.tenure_months} months</dd>
                    <dt className="text-zinc-500">Interest assumption</dt><dd>{current.interest_rate || 'Not provided'}</dd>
                    <dt className="text-zinc-500">Opened</dt><dd>{current.created_at || 'Not provided'}</dd>
                  </dl>
                  <p className="mt-3 text-sm text-zinc-400">The desk prepares a draft memo. The officer records the decision. The system does not sanction or disburse.</p>
                </Panel>
                <Panel title="Needs attention">
                  <ul className="space-y-1 text-sm">
                    {/* Critical Blockers */}
                    {(current.coverage?.blockers || []).map((item) => (
                      <li key={item} className="text-red-400 font-medium">🚫 {item}</li>
                    ))}
                    
                    {/* Warnings */}
                    {(current.coverage?.warnings || []).length > 0 && (current.coverage?.blockers || []).length === 0 && (
                      <>
                        {current.coverage?.warnings?.slice(0, 3).map((item) => (
                          <li key={item} className="text-amber-400">⚠️ {item}</li>
                        ))}
                        {(current.coverage?.warnings?.length || 0) > 3 && (
                          <li className="text-xs italic text-zinc-500">+ {(current.coverage?.warnings?.length || 0) - 3} more warnings</li>
                        )}
                      </>
                    )}
                    
                    {/* Reconciliation findings */}
                    {findings.filter((item) => item.evidence_status === 'unresolved' || item.evidence_status === 'data_quality_issue').map((item) => (
                      <li key={String(item.finding)}>{String(item.finding)} — {labelStatus(String(item.evidence_status))}</li>
                    ))}
                    {!current.decision && <li>Officer decision is not recorded.</li>}
                    {(current.coverage?.blockers || []).length === 0 && 
                     (current.coverage?.warnings || []).length === 0 && 
                     findings.length === 0 && 
                     current.decision && 
                     <li className="text-emerald-400">✓ No open issues. Case is complete.</li>}
                    {(current.coverage?.blockers || []).length === 0 && 
                     (current.coverage?.warnings || []).length > 0 && 
                     <li className="text-amber-400">⚠️ Case has warnings but can proceed.</li>}
                  </ul>
                </Panel>
              </div>
            )}

            {current && section === 'agents' && (
              <div className="space-y-3">
                <Panel title="Orchestrator">
                  <p className="text-sm">One graph runs coverage, then financial analysis, reconciliation, and cash flow together, then policy, then the memo. {busy ? 'A request is in progress.' : 'Cards show the last saved stage status.'}</p>
                  <p className="mt-2 text-sm text-zinc-400">Updated {current.pipeline?.updated_at || 'when analysis last finished'}.</p>
                </Panel>
                <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                  {AGENTS.map((agent) => {
                    const stage = stages.find((item) => item.name === agent.stage);
                    return (
                      <button key={agent.number} className="rounded-lg border border-white/10 p-3 text-left hover:bg-white/5" type="button" onClick={() => setSelectedAgent(agent.number)}>
                        <p className="text-xs text-zinc-500">Agent {agent.number}</p>
                        <p className="font-medium">{agent.name}</p>
                        <p className="mt-1 text-sm text-zinc-400">{agent.text}</p>
                        <div className="mt-2"><StatusMark status={stage?.status || 'waiting'} /></div>
                        {stage?.detail && <p className="mt-1 text-xs text-zinc-500">{stage.detail}</p>}
                      </button>
                    );
                  })}
                  <button className="rounded-lg border border-white/10 p-3 text-left hover:bg-white/5" type="button" onClick={() => setSection('assistant')}>
                    <p className="text-xs text-zinc-500">Agent 7</p>
                    <p className="font-medium">Officer assistant</p>
                    <p className="mt-1 text-sm text-zinc-400">Available throughout the case. It plans inside an allowlist and does not sit in the analysis sequence.</p>
                    <div className="mt-2"><StatusMark status={assistStatus || ((current.assist_log || []).length ? 'completed' : 'waiting')} /></div>
                  </button>
                </div>
                {activeAgent && (
                  <Panel title={`Agent ${activeAgent.number} detail`}>
                    <button className="float-right" type="button" aria-label="Close agent detail" onClick={() => setSelectedAgent(null)}><X size={16} /></button>
                    <p className="text-sm">{activeAgent.text}</p>
                    <p className="mt-2 text-sm">Status: {labelStatus(activeStage?.status)}. {activeStage?.detail}</p>
                    {(current.agent_runs || []).filter((run) => (run.agent_name || '').includes(activeAgent.stage.split('_')[0])).slice(-3).map((run) => (
                      <p key={`${run.at}-${run.agent_name}`} className="mt-1 text-xs text-zinc-400">{run.at} · {run.agent_name} · {run.status} · {run.detail}</p>
                    ))}
                  </Panel>
                )}
              </div>
            )}

            {current && section === 'documents' && (
              <div className="grid gap-3 xl:grid-cols-2">
                <div className="space-y-3">
                  <Panel title="Documents">
                    {(current.documents || []).length === 0 && <p className="text-sm text-zinc-400">No documents yet. Upload a bank statement, GST return, and ITR, or load a sample.</p>}
                    <ul className="space-y-2 text-sm">
                      {(current.documents || []).map((document) => (
                        <li key={document.document_id} className="flex flex-wrap items-center justify-between gap-2 border-b border-white/5 pb-2">
                          <span>{document.file_name}</span>
                          <span className="text-zinc-400">{document.document_type} · {document.readable ? 'Readable' : 'Not readable'}{document.prompt_injection_detected ? ' · Injection text flagged' : ''}</span>
                        </li>
                      ))}
                    </ul>
                  </Panel>
                  <div className="overflow-auto rounded-lg border border-white/10">
                    <table className="w-full min-w-[640px] text-left text-sm">
                      <thead className="text-zinc-400"><tr><th className="p-2">Field</th><th>Value</th><th>Status</th><th>Page</th><th></th></tr></thead>
                      <tbody>
                        {(current.fields || []).length === 0 && <tr><td className="p-2 text-zinc-500" colSpan={5}>No extracted fields.</td></tr>}
                        {(current.fields || []).map((field) => (
                          <tr key={field.field_id} className="border-t border-white/5">
                            <td className="p-2"><button className="underline" type="button" onClick={() => setSelectedFieldId(field.field_id)}>{field.key}</button></td>
                            <td>{field.value}</td>
                            <td><StatusMark status={field.status} /></td>
                            <td>{field.page || '—'}</td>
                            <td><button className="underline" type="button" onClick={() => { const value = window.prompt('Corrected value', field.value); if (value != null) correct(field.field_id, value); }}>Correct</button></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
                <Panel title="Evidence">
                  {!selected && <p className="text-sm text-zinc-400">Select a field to open its source. A low-confidence value stays provisional.</p>}
                  {selected && (
                    <div className="space-y-2 text-sm">
                      <p>{selected.key} = {selected.value}</p>
                      <p><StatusMark status={selected.status} /> {selected.confidence != null ? ` · confidence ${selected.confidence}` : ''}</p>
                      <p>Document {selectedDocument?.file_name || selected.document_id} · page {selected.page || excerpt?.page || '—'} · row {selected.row || '—'} · method {selected.method || '—'}</p>
                      <p>Original value {selected.original_value}.</p>
                      {excerpt?.text && <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-zinc-950 p-2 text-xs">{excerpt.text}</pre>}
                      {sourceUrl && excerpt?.kind === 'pdf' && <iframe className="h-80 w-full rounded border border-white/10" src={`${sourceUrl}#page=${selected.page || 1}`} title="Source document" />}
                      {sourceUrl && excerpt?.kind === 'image' && <img className="max-h-80 rounded border border-white/10" src={sourceUrl} alt={excerpt.file_name || 'Source document'} />}
                      {sourceUrl && excerpt?.kind !== 'pdf' && excerpt?.kind !== 'image' && <a className="underline" href={sourceUrl} download={excerpt?.file_name || 'source'}>Open stored file</a>}
                    </div>
                  )}
                </Panel>
              </div>
            )}

            {current && section === 'financials' && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <button className="rounded border border-white/10 px-3 py-1" type="button" onClick={attachBenchmark} disabled={busy}>Attach sample benchmark</button>
                  <span className="text-zinc-400">{current.financial?.benchmark?.limitation || current.financial?.benchmark_reason || 'No sourced benchmark is attached.'}</span>
                </div>
                <p className="text-sm text-zinc-400">Bureau score is not available. No live bureau feed is enabled.</p>
                {(current.financial?.benchmark?.comparisons || []).map((item) => (
                  <p key={item.formula_id} className="text-sm">Peer comparison {item.formula_id}: case {item.case_value || 'not available'} versus sample {item.benchmark_value} ({item.status}). Not a live market feed.</p>
                ))}
                {!current.financial && <p className="text-sm text-zinc-400">Financial analysis has not been published. Coverage or policy may still be blocking it.</p>}
                <div className="overflow-auto rounded-lg border border-white/10">
                  <table className="w-full min-w-[720px] text-left text-sm">
                    <thead className="text-zinc-400"><tr><th className="p-2">Metric</th><th>Value</th><th>Period</th><th>Status</th></tr></thead>
                    <tbody>
                      {metrics.length === 0 && <tr><td className="p-2 text-zinc-500" colSpan={4}>No computed metrics for this period.</td></tr>}
                      {metrics.map((item) => (
                        <tr key={`${item.formula_id}-${item.period}`} className="cursor-pointer border-t border-white/5" onClick={() => setSelectedMetric(item.formula_id === selectedMetric ? '' : item.formula_id)}>
                          <td className="p-2">{item.display_name || item.formula_id}</td>
                          <td>{item.value} {item.unit}</td>
                          <td className="text-xs text-zinc-400">{item.period}</td>
                          <td><StatusMark status={item.status} /></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {selectedMetric && (
                  <p className="text-sm text-zinc-300">Formula `{selectedMetric}` version v1. Source references are stored on the metric row returned by analysis.</p>
                )}
                <button className="text-sm underline" type="button" onClick={() => setShowMissing((value) => !value)}>{showMissing ? 'Hide' : 'Show'} metrics that are not computable ({missingMetrics.length})</button>
                {showMissing && (
                  <ul className="max-h-64 overflow-auto text-sm text-zinc-400">
                    {missingMetrics.map((item) => <li key={`${item.formula_id}-${item.period}`}>{item.display_name || item.formula_id}: {item.reason || 'not computable'}</li>)}
                  </ul>
                )}
                {(current.financial?.trends || []).length > 0 && (
                  <Panel title="Trends">
                    <ul className="space-y-1 text-sm">
                      {current.financial?.trends?.map((trend) => (
                        <li key={trend.formula_id}>{trend.display_name}: {trend.from_period} {trend.from_value} → {trend.to_period} {trend.to_value} ({trend.change})</li>
                      ))}
                    </ul>
                  </Panel>
                )}
              </div>
            )}

            {current && section === 'investigation' && (
              <div className="space-y-3">
                {findings.length === 0 && <p className="text-sm text-zinc-400">No discrepancy has been published. That can mean analysis has not run, or reported sales were not extracted.</p>}
                {findings.map((finding) => {
                  const hypotheses = (finding.hypotheses as Array<Record<string, string>> | undefined) || [];
                  return (
                    <Panel key={String(finding.finding)} title={String(finding.finding)}>
                      <div className="grid gap-2 text-sm sm:grid-cols-4">
                        <p>Reported sales<br /><strong>{String(finding.sales ?? '—')}</strong></p>
                        <p>Bank credits<br /><strong>{String(finding.bank_credits ?? '—')}</strong></p>
                        <p>Difference<br /><strong>{String(finding.difference ?? '—')}</strong></p>
                        <p>Unexplained<br /><strong>{String(finding.unexplained_amount ?? '—')}</strong></p>
                      </div>
                      <p className="mt-2 text-sm"><StatusMark status={String(finding.evidence_status)} /> {String(finding.risk_interpretation || '')}</p>
                      <p className="mt-1 text-sm">Next: {String(finding.next_action || 'No next action was recorded.')}</p>
                      {hypotheses.map((item) => (
                        <div key={item.explanation} className="mt-2 rounded border border-white/10 p-2 text-sm">
                          <p>Hypothesis · {item.explanation} · {item.amount}</p>
                          <p><StatusMark status={item.evidence_status} /></p>
                          <p className="text-zinc-400">Support: {item.support}</p>
                          <p className="text-zinc-400">Contradicts if: {item.contradict}</p>
                        </div>
                      ))}
                    </Panel>
                  );
                })}
              </div>
            )}

            {current && section === 'repayment' && (
              <div className="space-y-3">
                <Panel title="DSCR">
                  <p className="text-sm">DSCR {current.cashflow?.dscr?.value || labelStatus(current.cashflow?.dscr?.status)}{current.cashflow?.dscr?.reason ? ` — ${current.cashflow.dscr.reason}` : ''}</p>
                  <p className="mt-1 text-xs text-zinc-500">Formula {current.cashflow?.dscr?.formula_id || 'dscr_operating_cash_over_debt_service'}. Bank credits are not treated as revenue.</p>
                </Panel>
                <div className="overflow-auto rounded-lg border border-white/10">
                  <table className="w-full text-left text-sm">
                    <thead className="text-zinc-400"><tr><th className="p-2">Month</th><th>Inflow</th><th>Outflow</th><th>Closing balance</th></tr></thead>
                    <tbody>
                      {(current.cashflow?.monthly || []).length === 0 && <tr><td className="p-2 text-zinc-500" colSpan={4}>No monthly cash movement is stored.</td></tr>}
                      {(current.cashflow?.monthly || []).map((row) => (
                        <tr key={row.month} className="border-t border-white/5"><td className="p-2">{row.month}</td><td>{row.inflow}</td><td>{row.outflow}</td><td>{row.closing_balance || '—'}</td></tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-sm">Average monthly credits {current.cashflow?.average_monthly_credits || 'not computed'}. Inflow spread {current.cashflow?.inflow_variability || 'not computed'}.</p>
                {(current.cashflow?.existing_obligations || []).map((item) => (
                  <p key={item.amount} className="text-sm">Existing obligation {item.amount}. {item.note}</p>
                ))}
                {(current.cashflow?.scenarios || []).map((scenario) => (
                  <p key={scenario.label} className="text-sm">Scenario {scenario.label}: EMI {scenario.value || scenario.status}. {scenario.assumption}</p>
                ))}
                {current.cashflow?.emi_to_average_monthly_credits && (
                  <p className="text-sm">Requested EMI / average monthly credits: {current.cashflow.emi_to_average_monthly_credits.value || current.cashflow.emi_to_average_monthly_credits.status}. {current.cashflow.emi_to_average_monthly_credits.assumption || current.cashflow.emi_to_average_monthly_credits.reason}</p>
                )}
                {(current.cashflow?.limitations || []).map((item) => <p key={item} className="text-xs text-zinc-500">{item}</p>)}
              </div>
            )}

            {current && section === 'policy' && (
              <Panel title={`Policy ${current.policy_result?.policy_version || current.policy_version}`}>
                <p className="mb-3 text-sm text-zinc-400">These checks do not approve or reject the facility. Decision on the policy result: {current.policy_result?.decision ?? 'none'}.</p>
                {!current.policy_result?.checks?.length && <p className="text-sm">No policy checklist has been run.</p>}
                <div className="overflow-auto">
                  <table className="w-full min-w-[720px] text-left text-sm">
                    <thead className="text-zinc-400"><tr><th className="p-2">Rule</th><th>Threshold</th><th>Observed</th><th>Result</th><th>Explanation</th></tr></thead>
                    <tbody>
                      {(current.policy_result?.checks || []).map((check) => (
                        <tr key={check.rule_id} className="border-t border-white/5">
                          <td className="p-2">{check.rule_id}<br /><span className="text-xs text-zinc-500">{check.description}</span></td>
                          <td>{check.operator} {check.threshold}</td>
                          <td>{check.observed || 'Not computed'}</td>
                          <td><StatusMark status={check.status} /></td>
                          <td>{check.explanation}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            )}

            {current && section === 'memo' && (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-2 text-xs">
                  {versions.length === 0 && <p className="text-sm text-zinc-400">No draft memo. A memo is appended only after coverage, analysis, and policy succeed.</p>}
                  {versions.map((version, index) => (
                    <button key={version.version} className={`rounded border px-2 py-1 ${index === camIndex ? 'border-emerald-400/50' : 'border-white/10'}`} type="button" onClick={() => setCamIndex(index)}>CAM v{version.version}</button>
                  ))}
                  {versions.length > 0 && <button className="rounded border border-white/10 px-2 py-1" type="button" onClick={downloadCam} disabled={busy}>Download PDF</button>}
                </div>
                {cam && <p className="text-xs text-zinc-500">{cam.change_summary} {cam.created_at ? `· ${cam.created_at}` : ''}</p>}
                {cam && <pre className="max-h-[32rem] overflow-auto whitespace-pre-wrap rounded-lg border border-white/10 bg-zinc-900/40 p-4 text-sm leading-6">{cam.markdown}</pre>}
              </div>
            )}

            {current && section === 'audit' && (
              <ol className="space-y-2">
                {(current.audit || []).length === 0 && <li className="text-sm text-zinc-400">No audit events are stored on this case.</li>}
                {(current.audit || []).map((event, index) => (
                  <li key={`${event.at}-${index}`} className="rounded border border-white/10 px-3 py-2 text-sm">
                    <p>{event.at || 'Time not stored'} · {event.actor || 'unknown actor'} · {event.action}</p>
                  </li>
                ))}
              </ol>
            )}

            {current && section === 'assistant' && (
              <div className="space-y-3">
                <p className="text-sm text-zinc-400">Questions stay on case {current.case_id.slice(0, 8)}. A refusal leaves the case unchanged.</p>
                <div className="flex flex-wrap gap-2 text-xs">
                  {ASSIST_EXAMPLES.map((example) => (
                    <button key={example} className="rounded border border-white/10 px-2 py-1" type="button" onClick={() => setMessage(example)}>{example}</button>
                  ))}
                </div>
                <div className="flex gap-2">
                  <input className="flex-1 rounded border border-white/10 bg-zinc-900 px-3 py-2" aria-label="Assistant request" placeholder="Ask for a metric, scenario, or investigation" value={message} onChange={(event) => setMessage(event.target.value)} />
                  <button className="rounded bg-white px-3 py-2 text-sm text-zinc-950" type="button" onClick={ask} disabled={busy || !message.trim()}>Ask</button>
                </div>
                {assistStatus && <p className="text-xs uppercase tracking-wide text-zinc-400">Request {assistStatus}</p>}
                {reply && <p className="rounded border border-white/10 p-3 text-sm">{reply}</p>}
                <div className="flex flex-wrap gap-2 text-sm">
                  <input className="min-w-48 rounded border border-white/10 bg-zinc-900 px-2 py-1" aria-label="Preferred formula ids" placeholder="Preferred formula ids" value={preferred} onChange={(event) => setPreferred(event.target.value)} />
                  <button className="rounded border border-white/10 px-3 py-2" type="button" onClick={savePreferences} disabled={busy}>Save preferences</button>
                </div>
              </div>
            )}

            {current && section !== 'applications' && (
              <div className="flex flex-wrap items-center gap-2 border-t border-white/10 pt-3 text-sm">
                <input className="min-w-64 flex-1 rounded border border-white/10 bg-zinc-900 px-3 py-2" aria-label="Decision reason" placeholder="Reason for the officer decision or deletion" value={reason} onChange={(event) => setReason(event.target.value)} />
                <button className="rounded border border-white/10 px-3 py-2" type="button" onClick={() => setPendingDecision('approve')}>Record approve</button>
                <button className="rounded border border-white/10 px-3 py-2" type="button" onClick={() => setPendingDecision('reject')}>Record reject</button>
                <button className="rounded border border-white/10 px-3 py-2" type="button" onClick={() => setPendingDecision('further_review')}>Further review</button>
                <button className="rounded border border-red-400/40 px-3 py-2" type="button" onClick={removeCase}>Delete case</button>
                {current.decision && <span className="text-zinc-400">Recorded: {current.decision.decision}{current.decision.reason ? ` — ${current.decision.reason}` : ''}</span>}
              </div>
            )}
            {pendingDecision && (
              <div className="rounded border border-white/10 p-3 text-sm">
                <p>Record {labelStatus(pendingDecision)}? This stores the officer’s decision. It does not sanction, reject on the system’s behalf, or disburse.</p>
                <div className="mt-2 flex gap-2">
                  <button className="rounded bg-emerald-500 px-3 py-1 text-zinc-950" type="button" onClick={() => decide(pendingDecision)} disabled={busy}>Confirm</button>
                  <button className="rounded border border-white/10 px-3 py-1" type="button" onClick={() => setPendingDecision(null)}>Cancel</button>
                </div>
              </div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}
