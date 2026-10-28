import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Search,
  ExternalLink,
  Upload,
  Trash2,
  Plus,
  RefreshCw,
  AlertCircle,
  FileText,
  X,
} from 'lucide-react';
import {
  deskFetch,
  deskUpload,
  listCases,
  rupees,
  timeAgo,
  stageLabel,
  currentOfficerId,
  AWAITING_DOCUMENTS,
  IN_PROGRESS,
  BLOCKED,
  AWAITING_DECISION,
  COMPLETED,
  type CaseSummary,
} from './deskApi';
import { StatusBadge } from './StatusBadge';
import { NewCaseModal } from './NewCaseModal';

type QuickFilter =
  | 'all'
  | 'pending_review'
  | 'missing_documents'
  | 'in_progress'
  | 'blocked'
  | 'completed';
type SortKey = 'updated' | 'created' | 'amount' | 'name';

// Status groups come from deskApi so Home, Analytics and this table cannot
// disagree about what a bucket means. Every real status belongs to exactly
// one filter here, so no case can be invisible under every filter but "All".
const QUICK_FILTERS: Array<{ id: QuickFilter; label: string; statuses: string[] | null }> = [
  { id: 'all', label: 'All cases', statuses: null },
  { id: 'pending_review', label: 'Awaiting decision', statuses: AWAITING_DECISION },
  { id: 'missing_documents', label: 'Needs documents', statuses: AWAITING_DOCUMENTS },
  { id: 'in_progress', label: 'In progress', statuses: IN_PROGRESS },
  { id: 'blocked', label: 'Blocked', statuses: BLOCKED },
  { id: 'completed', label: 'Completed', statuses: COMPLETED },
];

interface CaseManagementProps {
  onOpenCase: (caseId: string) => void;
}

export function CaseManagement({ onOpenCase }: CaseManagementProps) {
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('updated');
  const [showCreate, setShowCreate] = useState(false);
  const [uploadingId, setUploadingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CaseSummary | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setCases(await listCases());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reach the underwriting desk API');
      setCases([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    const active = QUICK_FILTERS.find((f) => f.id === quickFilter);

    return cases
      .filter((item) => {
        const matchesSearch =
          !term ||
          item.business_name.toLowerCase().includes(term) ||
          (item.business_identifier || '').toLowerCase().includes(term) ||
          item.case_id.toLowerCase().includes(term);
        const matchesFilter = !active?.statuses || active.statuses.includes(item.status);
        return matchesSearch && matchesFilter;
      })
      .sort((a, b) => {
        if (sortKey === 'name') return a.business_name.localeCompare(b.business_name);
        if (sortKey === 'amount') return Number(b.requested_amount || 0) - Number(a.requested_amount || 0);
        const field = sortKey === 'created' ? 'created_at' : 'updated_at';
        const at = a[field] || a.created_at;
        const bt = b[field] || b.created_at;
        return (bt ? new Date(bt).getTime() : 0) - (at ? new Date(at).getTime() : 0);
      });
  }, [cases, search, quickFilter, sortKey]);

  const handleUpload = async (caseId: string, files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingId(caseId);
    setActionError(null);
    // POST /cases/{id}/documents runs the whole pipeline server-side before it
    // responds — around 98 seconds on a real file. Awaiting it here meant the
    // officer sat on the dashboard watching "Uploading…" for the entire run and
    // only landed on the case once everything had already finished, so they
    // never saw the agents work.
    //
    // Start the upload and move to the case immediately instead. The request
    // keeps running, and the case page polls for the live stage transitions
    // the backend publishes as each agent starts.
    deskUpload(`/cases/${caseId}/documents`, files).catch((err) => {
      console.error('Upload failed', err);
    });
    setUploadingId(null);
    onOpenCase(caseId);
  };

  const handleDelete = async (caseId: string, reason: string) => {
    setActionError(null);
    try {
      await deskFetch(`/cases/${caseId}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason }),
      });
      setPendingDelete(null);
      await load();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not delete the application');
    }
  };

  const header = (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 className="font-display font-semibold text-lg text-foreground">Case management</h3>
        <p className="text-sm text-muted-foreground mt-0.5">
          Search, filter and act on every application
        </p>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center gap-2 px-3 py-2.5 rounded-lg border border-border text-sm font-medium text-foreground hover:bg-muted transition-colors disabled:opacity-60"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
        <button
          type="button"
          onClick={() => setShowCreate(true)}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 transition-colors"
        >
          <Plus className="w-4 h-4" />
          New application
        </button>
      </div>
    </div>
  );

  const modals = (
    <>
      <NewCaseModal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        onCreated={(caseId) => {
          void load();
          onOpenCase(caseId);
        }}
      />
      <DeleteCaseModal
        key={pendingDelete?.case_id ?? 'no-delete-target'}
        target={pendingDelete}
        onCancel={() => setPendingDelete(null)}
        onConfirm={handleDelete}
      />
    </>
  );

  if (loading) {
    return (
      <div className="p-6 space-y-4">
        {header}
        <div className="bg-card rounded-lg border border-border p-5 animate-pulse">
          <div className="h-10 bg-muted rounded-lg mb-4" />
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-14 bg-muted/60 rounded-lg" />
            ))}
          </div>
        </div>
        {modals}
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-6 space-y-4">
        {header}
        <div className="bg-card rounded-lg border border-destructive/30 p-10 text-center">
          <AlertCircle className="w-10 h-10 text-destructive mx-auto mb-3" />
          <p className="font-medium text-foreground mb-1">Couldn't load cases</p>
          <p className="text-sm text-muted-foreground mb-5">{error}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:bg-primary/90 transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
            Try again
          </button>
        </div>
        {modals}
      </div>
    );
  }

  return (
    <div className="p-6 space-y-4">
      {header}

      {actionError && (
        <div className="flex items-start gap-2 p-3 rounded-lg bg-destructive/10 border border-destructive/20">
          <AlertCircle className="w-4 h-4 text-destructive flex-shrink-0 mt-0.5" />
          <p className="text-sm text-destructive flex-1">{actionError}</p>
          <button
            type="button"
            onClick={() => setActionError(null)}
            aria-label="Dismiss"
            className="text-destructive/70 hover:text-destructive"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search + sort */}
      <div className="flex flex-col md:flex-row gap-3">
        <div className="flex-1 relative">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search business name, GST/PAN or case ID…"
            aria-label="Search cases"
            className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-card border border-border focus:outline-none focus:ring-2 focus:ring-primary/50 text-sm"
          />
        </div>
        <select
          value={sortKey}
          onChange={(e) => setSortKey(e.target.value as SortKey)}
          aria-label="Sort cases"
          className="px-4 py-2.5 rounded-lg bg-card border border-border focus:outline-none focus:ring-2 focus:ring-primary/50 text-sm md:min-w-[190px]"
        >
          <option value="updated">Sort: last updated</option>
          <option value="created">Sort: date created</option>
          <option value="amount">Sort: requested amount</option>
          <option value="name">Sort: business name</option>
        </select>
      </div>

      {/* Quick filters — counts come from the real case list */}
      <div className="flex flex-wrap gap-2">
        {QUICK_FILTERS.map((filter) => {
          const count = filter.statuses
            ? cases.filter((c) => filter.statuses!.includes(c.status)).length
            : cases.length;
          const isActive = quickFilter === filter.id;
          return (
            <button
              key={filter.id}
              type="button"
              onClick={() => setQuickFilter(filter.id)}
              aria-pressed={isActive}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border transition-colors ${
                isActive
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'bg-card text-foreground border-border hover:bg-muted'
              }`}
            >
              {filter.label}
              <span className={isActive ? 'opacity-80' : 'text-muted-foreground'}>{count}</span>
            </button>
          );
        })}
      </div>

      <p className="text-sm text-muted-foreground">
        Showing {visible.length} of {cases.length} applications
      </p>

      {visible.length === 0 ? (
        <div className="desk-panel rounded-lg p-12 text-center">
          <FileText className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
          <p className="text-lg font-medium text-foreground mb-1">
            {cases.length === 0 ? 'No applications yet' : 'No cases match'}
          </p>
          <p className="text-sm text-muted-foreground mb-6">
            {cases.length === 0
              ? 'Create a working capital application to start underwriting.'
              : 'Try a different search term or clear the filter.'}
          </p>
          {cases.length === 0 ? (
            <button
              type="button"
              onClick={() => setShowCreate(true)}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 transition-colors"
            >
              <Plus className="w-4 h-4" />
              New application
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setQuickFilter('all');
              }}
              className="px-4 py-2.5 rounded-lg border border-border text-sm font-medium text-foreground hover:bg-muted transition-colors"
            >
              Clear filters
            </button>
          )}
        </div>
      ) : (
        <div className="desk-panel rounded-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <caption className="sr-only">MSME working capital applications</caption>
              {/* Sentence case, not tracked-out caps. Caps labels cost
                  legibility on a screen an officer scans all day, and the
                  hairline rule below already separates header from body. */}
              <thead className="border-b border-border">
                <tr>
                  {[
                    { label: 'Application', align: 'text-left' },
                    { label: 'GST / PAN', align: 'text-left' },
                    { label: 'Requested', align: 'text-right' },
                    { label: 'Stage', align: 'text-left' },
                    { label: 'Status', align: 'text-left' },
                    { label: 'Sanctioned', align: 'text-right' },
                    { label: 'Last activity', align: 'text-left' },
                    { label: 'Actions', align: 'text-left' },
                  ].map((heading) => (
                    <th
                      key={heading.label}
                      scope="col"
                      className={`px-4 py-2.5 text-xs font-semibold text-muted-foreground whitespace-nowrap ${heading.align}`}
                    >
                      {heading.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {visible.map((item) => (
                  <tr key={item.case_id} className="hover:bg-muted/20 transition-colors">
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={() => onOpenCase(item.case_id)}
                        className="text-left group"
                      >
                        <span className="block font-medium text-sm text-foreground group-hover:text-primary transition-colors">
                          {item.business_name}
                        </span>
                        {/* `tenure_months` is always present from the store
                            (it coerces an int on create), so no fallback — the
                            previous `?? 12` could only ever have shown a wrong
                            number, since the backend default is 36. */}
                        <span className="block text-xs text-muted-foreground mt-0.5 tabular-nums">
                          {item.tenure_months} months
                        </span>
                      </button>
                    </td>
                    <td className="px-4 py-3 text-sm text-muted-foreground whitespace-nowrap">
                      {item.business_identifier || '—'}
                    </td>
                    <td className="px-4 py-3 text-sm font-medium text-foreground whitespace-nowrap text-right tabular-nums">
                      {rupees(item.requested_amount)}
                    </td>
                    <td className="px-4 py-3 text-sm text-muted-foreground whitespace-nowrap">
                      {stageLabel(item.status)}
                    </td>
                    <td className="px-4 py-3">
                      <StatusBadge status={item.status} decision={item.decision} />
                    </td>
                    <td className="px-4 py-3 text-sm whitespace-nowrap text-right tabular-nums">
                      {item.decision?.decision === 'approve' && item.decision.sanctioned_amount != null ? (
                        <span className="font-medium text-success">
                          {rupees(item.decision.sanctioned_amount)}
                        </span>
                      ) : item.decision?.decision === 'reject' ? (
                        // The backend stores null for any non-approve outcome,
                        // so printing ₹0 here claimed a zero-rupee sanction had
                        // been recorded. Name the outcome instead.
                        <span className="text-muted-foreground">Not sanctioned</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-sm text-muted-foreground whitespace-nowrap">
                      {timeAgo(item.updated_at || item.created_at)}
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenCase(item.case_id)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-primary/10 text-primary border border-primary/20 hover:bg-primary/20 transition-colors text-xs font-medium whitespace-nowrap"
                        >
                          Open
                          <ExternalLink className="w-3 h-3" />
                        </button>

                        <label
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
                            uploadingId === item.case_id
                              ? 'opacity-60 cursor-wait border-border'
                              : 'cursor-pointer border-border hover:bg-muted'
                          }`}
                          title="Upload documents and run analysis"
                        >
                          <Upload className="w-3 h-3" />
                          {uploadingId === item.case_id ? 'Uploading…' : 'Upload'}
                          <input
                            type="file"
                            multiple
                            className="hidden"
                            disabled={uploadingId === item.case_id}
                            onChange={(e) => {
                              void handleUpload(item.case_id, e.target.files);
                              e.target.value = '';
                            }}
                          />
                        </label>

                        <button
                          type="button"
                          onClick={() => setPendingDelete(item)}
                          title="Delete application"
                          aria-label={`Delete ${item.business_name}`}
                          className="inline-flex items-center justify-center w-7 h-7 rounded-lg text-destructive border border-destructive/20 hover:bg-destructive/10 transition-colors"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {modals}
    </div>
  );
}

/**
 * Deletion requires a reason — the backend rejects the request with 422
 * without one, and it is written into the audit trail along with the actor.
 */
function DeleteCaseModal({
  target,
  onCancel,
  onConfirm,
}: {
  target: CaseSummary | null;
  onCancel: () => void;
  onConfirm: (caseId: string, reason: string) => Promise<void>;
}) {
  // The parent remounts this via a `key` tied to the case id, so local state
  // starts clean for each case without needing a reset effect.
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);

  if (!target) return null;

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!reason.trim()) return;
    setBusy(true);
    await onConfirm(target.case_id, reason.trim());
    setBusy(false);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="delete-case-title"
      onClick={onCancel}
    >
      {/* Transient overlays carry a slightly larger radius than page surfaces,
          so a dialog reads as lifted off the document rather than as another
          panel in it. */}
      <form
        onSubmit={submit}
        onClick={(e) => e.stopPropagation()}
        className="bg-card rounded-xl border border-border p-6 w-full max-w-md"
      >
        <h2 id="delete-case-title" className="font-display text-lg font-bold text-foreground mb-1.5">
          Delete this application?
        </h2>
        <p className="text-sm text-muted-foreground mb-4">
          <strong className="text-foreground">{target.business_name}</strong> will be removed from
          the desk. This is recorded in the audit trail against {currentOfficerId()} and cannot be
          undone.
        </p>

        <label htmlFor="delete-reason" className="block text-sm font-medium text-foreground mb-1.5">
          Reason <span className="text-destructive">*</span>
        </label>
        <input
          id="delete-reason"
          type="text"
          required
          autoFocus
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder="e.g. Duplicate application"
          className="w-full px-3 py-2 rounded-lg bg-background border border-border focus:outline-none focus:ring-2 focus:ring-destructive/40 text-sm mb-5"
        />

        <div className="flex gap-3">
          <button
            type="submit"
            disabled={busy || !reason.trim()}
            className="flex-1 px-4 py-2.5 rounded-lg bg-destructive text-destructive-foreground font-medium hover:bg-destructive/90 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {busy ? 'Deleting…' : 'Delete application'}
          </button>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="px-4 py-2.5 rounded-lg bg-muted text-foreground font-medium hover:bg-muted/80 transition-colors disabled:opacity-60"
          >
            Cancel
          </button>
        </div>
      </form>
    </div>
  );
}
