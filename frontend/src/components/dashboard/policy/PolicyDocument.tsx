import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  FileText,
  Loader2,
  Play,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { DeskApiError, deskFetch } from '../deskApi';
import {
  type PolicyCheckResult,
  type PolicyPayload,
  type ValidationError,
  SEVERITY_LABEL,
  SEVERITY_STYLE,
  timeAgo,
} from './types';

// ---------------------------------------------------------------------------
// The rule document the credit policy agent executes.
//
// The desk previously ran one policy, read from a single file on the server.
// This is where a lender manages them: see the rules in force, write a new
// document in plain language and have it drafted, upload one, check it, and
// put it in force.
//
// Three safeguards, because this is the most consequential control on the
// desk — it decides what every future application is tested against:
//
//   * Validation is deterministic and runs before anything is stored. A rule
//     naming a metric the engine cannot compute is rejected with the line
//     number, not discovered when an analysis throws.
//   * Drafting and activating are separate steps. A document a model wrote,
//     or a file that merely parsed, lands as a draft that a person activates.
//   * Activated versions are frozen and kept. Cases judged under them stay
//     readable against the exact rules that judged them.
// ---------------------------------------------------------------------------

type Mode = 'none' | 'write' | 'upload';

export function PolicyDocument() {
  const [data, setData] = useState<PolicyPayload | null>(null);
  const [mode, setMode] = useState<Mode>('none');
  const [showRules, setShowRules] = useState(false);

  const [instruction, setInstruction] = useState('');
  const [drafting, setDrafting] = useState(false);
  const [text, setText] = useState('');
  const [check, setCheck] = useState<PolicyCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await deskFetch<PolicyPayload>('/desk/policies'));
    } catch (err) {
      setFailure(err instanceof Error ? err.message : 'Could not load policies');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Validation runs as the document is edited, debounced, so problems surface
  // while typing rather than on submit.
  const timer = useRef<number | null>(null);
  useEffect(() => {
    if (!text.trim()) {
      setCheck(null);
      return;
    }
    setChecking(true);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      deskFetch<PolicyCheckResult>('/desk/policies/validate', {
        method: 'POST',
        body: JSON.stringify({ yaml_text: text }),
      })
        .then(setCheck)
        .catch(() => setCheck(null))
        .finally(() => setChecking(false));
    }, 500);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [text]);

  const draft = async () => {
    setDrafting(true);
    setFailure(null);
    try {
      const result = await deskFetch<PolicyCheckResult>('/desk/policies/draft', {
        method: 'POST',
        body: JSON.stringify({ instruction }),
      });
      if (result.yaml_text) {
        setText(result.yaml_text);
        setCheck(result);
      } else {
        setFailure(result.error || 'Drafting produced nothing.');
      }
    } catch (err) {
      setFailure(err instanceof Error ? err.message : 'Drafting failed');
    } finally {
      setDrafting(false);
    }
  };

  const onFile = async (files: FileList | null) => {
    const file = files?.[0];
    if (!file) return;
    setFailure(null);
    try {
      setText(await file.text());
      setMode('upload');
    } catch {
      setFailure('Could not read that file.');
    }
  };

  const act = async (label: string, run: () => Promise<unknown>) => {
    setBusy(label);
    setFailure(null);
    setNotice(null);
    try {
      await run();
      await load();
    } catch (err) {
      const detail = err instanceof DeskApiError ? err.detail : null;
      if (Array.isArray(detail)) {
        setCheck((previous) => ({
          errors: detail as ValidationError[],
          summary: previous?.summary ?? null,
          diff: previous?.diff ?? null,
        }));
        setFailure('The document was rejected. See the problems listed.');
      } else {
        setFailure(err instanceof Error ? err.message : 'That did not work');
      }
    } finally {
      setBusy(null);
    }
  };

  const saveDraft = () =>
    act('save', async () => {
      const result = await deskFetch<{ policy_version: string }>('/desk/policies', {
        method: 'POST',
        body: JSON.stringify({
          yaml_text: text,
          source: mode === 'write' ? 'authored' : 'uploaded',
          note: instruction.slice(0, 120) || null,
        }),
      });
      setNotice(`Saved ${result.policy_version} as a draft. Activate it when you are ready.`);
      setText('');
      setCheck(null);
      setInstruction('');
      setMode('none');
    });

  const activate = (version: string) =>
    act('activate', async () => {
      const result = await deskFetch<{
        active: string;
        adopted: Array<{ label: string; from: number; to: number }>;
        clamped: Array<{ message: string }>;
      }>(`/desk/policies/${encodeURIComponent(version)}/activate`, { method: 'POST' });
      const parts = [`${result.active} is now in force for new cases.`];
      if (result.adopted.length) {
        parts.push(
          `Sliders moved to match the document: ${result.adopted
            .map((a) => `${a.label} ${a.from} to ${a.to}`)
            .join(', ')}.`,
        );
      }
      result.clamped.forEach((c) => parts.push(c.message));
      setNotice(parts.join(' '));
      // The thresholds just moved, so the rest of the console is stale.
      window.dispatchEvent(new CustomEvent('msme:policy-activated'));
    });

  const remove = (version: string) =>
    act('delete', async () => {
      await deskFetch(`/desk/policies/${encodeURIComponent(version)}`, { method: 'DELETE' });
      setNotice(`Removed ${version}.`);
    });

  if (!data) {
    return (
      <div className="flex items-center gap-2 text-[13px]" style={{ color: 'var(--brand-secondary-text)' }}>
        <Loader2 className="w-4 h-4 animate-spin" />
        Loading policy documents
      </div>
    );
  }

  const active = data.active_document;
  const canEdit = data.can_edit;
  const errors = check?.errors ?? [];
  const valid = Boolean(check?.summary) && errors.length === 0;

  return (
    <div className="space-y-4">
      {/* --- What is in force ------------------------------------------- */}
      <div
        className="rounded-lg border p-3"
        style={{ borderColor: 'var(--brand-border)', background: 'var(--brand-card-white)' }}
      >
        <div className="flex items-start justify-between gap-3 flex-wrap">
          <div className="flex items-start gap-2.5 min-w-0">
            <FileText className="w-4 h-4 mt-0.5 flex-shrink-0" style={{ color: 'var(--brand-deep-red)' }} />
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[14px] font-semibold">{data.active}</span>
                <span
                  className="text-[10px] font-semibold px-1.5 py-0.5 rounded"
                  style={{ background: 'var(--brand-sage-green)', color: '#000' }}
                >
                  in force
                </span>
                {active?.source === 'builtin' && (
                  <span className="text-[11px]" style={{ color: 'var(--brand-secondary-text)' }}>
                    shipped default
                  </span>
                )}
              </div>
              {active?.summary && (
                <div className="text-[12px] mt-0.5" style={{ color: 'var(--brand-secondary-text)' }}>
                  {active.summary.facility.replace(/_/g, ' ')} · {active.summary.rule_count} rules,{' '}
                  {active.summary.hard_checks} hard · needs{' '}
                  {active.summary.required_documents.map((d) => d.replace(/_/g, ' ')).join(', ')}
                </div>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowRules((v) => !v)}
            aria-expanded={showRules}
            className="flex items-center gap-1 text-[12px] font-medium px-2 py-1 rounded hover:bg-primary/5 flex-shrink-0"
          >
            {showRules ? 'Hide rules' : 'See rules'}
            <ChevronDown
              className="w-3.5 h-3.5 transition-transform duration-200"
              style={{ transform: showRules ? 'rotate(180deg)' : 'none' }}
            />
          </button>
        </div>

        {showRules && active?.summary && (
          <div className="mt-3 pt-3 border-t space-y-1.5" style={{ borderColor: 'var(--brand-border)' }}>
            {active.summary.rules.map((rule) => (
              <div key={rule.id} className="flex items-baseline gap-2.5 text-[12.5px]">
                <span
                  className="text-[10px] font-medium px-1.5 py-0.5 rounded flex-shrink-0 w-20 text-center"
                  style={SEVERITY_STYLE[rule.severity]
                    ? { background: SEVERITY_STYLE[rule.severity].bg, color: SEVERITY_STYLE[rule.severity].fg }
                    : undefined}
                >
                  {SEVERITY_LABEL[rule.severity] ?? rule.severity}
                </span>
                <span className="flex-1 min-w-0">{rule.description}</span>
                <span
                  className="flex-shrink-0 font-medium"
                  style={{ fontVariantNumeric: 'tabular-nums' }}
                >
                  {rule.metric.replace(/_/g, ' ')} {rule.operator} {rule.threshold}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {notice && (
        <div
          className="flex items-start gap-2 p-2.5 rounded text-[12.5px]"
          style={{ background: 'hsl(78 35% 40% / 0.12)' }}
        >
          <CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0" style={{ color: 'hsl(78 35% 28%)' }} />
          <span>{notice}</span>
        </div>
      )}

      {failure && (
        <div
          className="flex items-start gap-2 p-2.5 rounded text-[12.5px]"
          style={{ background: 'hsl(6 86% 39% / 0.07)', color: 'var(--brand-deep-red)' }}
        >
          <AlertCircle className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <span>{failure}</span>
        </div>
      )}

      {/* --- Create a new document ------------------------------------- */}
      {canEdit && (
        <div>
          {mode === 'none' ? (
            <div className="flex gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setMode('write')}
                className="flex items-center gap-1.5 text-[13px] font-medium px-3 py-1.5 rounded border"
                style={{ borderColor: 'var(--brand-border)', background: 'var(--brand-card-white)' }}
              >
                <Sparkles className="w-3.5 h-3.5" style={{ color: 'var(--brand-deep-red)' }} />
                Write a new policy
              </button>
              <label
                className="flex items-center gap-1.5 text-[13px] font-medium px-3 py-1.5 rounded border cursor-pointer"
                style={{ borderColor: 'var(--brand-border)', background: 'var(--brand-card-white)' }}
              >
                <Upload className="w-3.5 h-3.5" style={{ color: 'var(--brand-deep-red)' }} />
                Upload a policy file
                <input
                  type="file"
                  accept=".yaml,.yml,.json,.txt"
                  className="hidden"
                  onChange={(e) => {
                    void onFile(e.target.files);
                    e.currentTarget.value = '';
                  }}
                />
              </label>
            </div>
          ) : (
            <div
              className="rounded-lg border p-3 space-y-3"
              style={{ borderColor: 'var(--brand-border)', background: 'var(--brand-card-white)' }}
            >
              {mode === 'write' && (
                <div>
                  <label className="block text-[12.5px] mb-1.5">
                    Describe the policy in your own words. It will be drafted into rules for you to
                    check.
                  </label>
                  <div className="flex gap-2">
                    <textarea
                      value={instruction}
                      onChange={(e) => setInstruction(e.target.value)}
                      rows={2}
                      placeholder="e.g. Tighten for a downturn: debt service cover at least 1.5, current ratio 1.4, cap debt to equity at 1.5, require bank statements, GST returns and ITR."
                      className="flex-1 text-[13px] px-2.5 py-2 rounded border"
                      style={{ borderColor: 'var(--brand-border)' }}
                    />
                    <button
                      type="button"
                      onClick={() => void draft()}
                      disabled={drafting || !instruction.trim()}
                      className="flex items-center gap-1.5 text-[13px] font-medium px-3 rounded text-white self-stretch disabled:opacity-50"
                      style={{ background: 'var(--brand-deep-red)' }}
                    >
                      {drafting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5" />
                      )}
                      Draft
                    </button>
                  </div>
                </div>
              )}

              <div>
                <div className="flex items-baseline justify-between gap-2 mb-1.5">
                  <label className="text-[12.5px]">
                    {mode === 'upload' ? 'Uploaded document' : 'Rule document'}
                  </label>
                  <span className="text-[11px]" style={{ color: 'var(--brand-secondary-text)' }}>
                    {checking ? 'checking…' : valid ? 'valid' : errors.length ? `${errors.length} problems` : ''}
                  </span>
                </div>
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={12}
                  spellCheck={false}
                  placeholder="policy_version: my_policy_v1&#10;facility: working_capital&#10;required_documents:&#10;  - bank_statement&#10;rules:&#10;  - id: min_dscr&#10;    ..."
                  className="w-full text-[12.5px] px-2.5 py-2 rounded border"
                  style={{
                    borderColor: errors.length ? 'var(--brand-deep-red)' : 'var(--brand-border)',
                    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
                    lineHeight: 1.5,
                  }}
                />
              </div>

              {errors.length > 0 && (
                <div className="space-y-1">
                  {errors.slice(0, 8).map((error, index) => (
                    <div
                      key={`${error.field}-${index}`}
                      className="flex items-start gap-1.5 text-[12px]"
                      style={{ color: 'var(--brand-deep-red)' }}
                    >
                      <AlertCircle className="w-3.5 h-3.5 mt-0.5 flex-shrink-0" />
                      <span>
                        {error.field && <code className="font-semibold">{error.field}</code>}{' '}
                        {error.message}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {check?.summary && check.diff && (
                <div className="p-2.5 rounded space-y-1.5" style={{ background: 'var(--brand-warm-white)' }}>
                  <div className="text-[12.5px] font-semibold">
                    {check.summary.policy_version} · {check.summary.rule_count} rules,{' '}
                    {check.summary.hard_checks} hard
                  </div>
                  <div className="text-[11px]" style={{ color: 'var(--brand-secondary-text)' }}>
                    Against {check.diff.against} now in force:
                  </div>
                  <div className="space-y-0.5 text-[12px]">
                    {check.diff.added.map((rule) => (
                      <div key={`a-${rule.id}`}>
                        <span style={{ color: 'hsl(78 35% 28%)' }}>added</span> {rule.id} —{' '}
                        {rule.description}
                      </div>
                    ))}
                    {check.diff.removed.map((rule) => (
                      <div key={`r-${rule.id}`}>
                        <span style={{ color: 'var(--brand-deep-red)' }}>removed</span> {rule.id}
                      </div>
                    ))}
                    {check.diff.changed.map((rule) => (
                      <div key={`c-${rule.id}`} className="flex items-baseline gap-1.5 flex-wrap">
                        <span style={{ color: 'hsl(35 72% 30%)' }}>changed</span>
                        <span>{rule.id}</span>
                        {Object.entries(rule.moves).map(([field, move]) => (
                          <span
                            key={field}
                            className="flex items-center gap-1"
                            style={{ fontVariantNumeric: 'tabular-nums' }}
                          >
                            {field} {move.from}
                            <ArrowRight className="w-2.5 h-2.5" />
                            <span className="font-semibold">{move.to}</span>
                          </span>
                        ))}
                      </div>
                    ))}
                    {check.diff.documents_added.length > 0 && (
                      <div>
                        <span style={{ color: 'hsl(78 35% 28%)' }}>now requires</span>{' '}
                        {check.diff.documents_added.join(', ')}
                      </div>
                    )}
                    {check.diff.documents_removed.length > 0 && (
                      <div>
                        <span style={{ color: 'hsl(35 72% 30%)' }}>no longer requires</span>{' '}
                        {check.diff.documents_removed.join(', ')}
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => void saveDraft()}
                  disabled={!valid || busy !== null}
                  className="flex items-center gap-1.5 text-[13px] font-medium px-3 py-1.5 rounded text-white disabled:opacity-50"
                  style={{ background: 'var(--brand-deep-red)' }}
                >
                  {busy === 'save' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  Save as draft
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('none');
                    setText('');
                    setCheck(null);
                    setInstruction('');
                  }}
                  className="text-[13px] px-3 py-1.5 rounded border"
                  style={{ borderColor: 'var(--brand-border)' }}
                >
                  Cancel
                </button>
                <span className="text-[11px]" style={{ color: 'var(--brand-secondary-text)' }}>
                  Saved as a draft. It judges nothing until you activate it.
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* --- All documents -------------------------------------------- */}
      <div>
        <div className="text-[12px] font-semibold mb-1.5" style={{ color: 'var(--brand-secondary-text)' }}>
          Documents on this desk
        </div>
        <div className="space-y-0.5">
          {data.documents.map((doc) => (
            <div
              key={doc.policy_version}
              className="flex items-center gap-2.5 py-1.5 px-2 rounded text-[12.5px]"
              style={{ background: doc.is_active ? 'hsl(6 86% 39% / 0.04)' : undefined }}
            >
              <span className="font-medium w-40 flex-shrink-0 truncate">{doc.policy_version}</span>
              <span className="w-20 flex-shrink-0" style={{ color: 'var(--brand-secondary-text)' }}>
                {doc.source}
              </span>
              <span className="flex-1 min-w-0 truncate" style={{ color: 'var(--brand-secondary-text)' }}>
                {doc.is_active
                  ? 'in force'
                  : doc.ever_activated
                    ? 'used previously · frozen'
                    : 'draft'}
                {doc.created_by ? ` · ${doc.created_by}` : ''}
                {doc.created_at ? ` · ${timeAgo(doc.created_at)}` : ''}
              </span>

              {canEdit && !doc.is_active && (
                <button
                  type="button"
                  onClick={() => void activate(doc.policy_version)}
                  disabled={busy !== null}
                  className="flex items-center gap-1 text-[12px] font-medium px-2 py-0.5 rounded border flex-shrink-0 disabled:opacity-50"
                  style={{ borderColor: 'var(--brand-border)' }}
                >
                  <Play className="w-3 h-3" />
                  Activate
                </button>
              )}
              {canEdit && !doc.is_active && !doc.ever_activated && doc.source !== 'builtin' && (
                <button
                  type="button"
                  onClick={() => void remove(doc.policy_version)}
                  disabled={busy !== null}
                  aria-label={`Remove ${doc.policy_version}`}
                  className="p-1 rounded hover:bg-primary/10 flex-shrink-0 disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" style={{ color: 'var(--brand-secondary-text)' }} />
                </button>
              )}
            </div>
          ))}
        </div>
        <p className="text-[11px] mt-2" style={{ color: 'var(--brand-secondary-text)' }}>
          Activating a document affects cases opened from then on. Cases already judged keep the
          version that judged them, and a version that has been in force is never altered or removed.
        </p>
      </div>
    </div>
  );
}
