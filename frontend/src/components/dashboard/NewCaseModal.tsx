import { useEffect, useMemo, useState } from 'react';
import { X, AlertCircle, Check } from 'lucide-react';
import { deskFetch } from './deskApi';

// ---------------------------------------------------------------------------
// New MSME working-capital application.
//
// Launched from both the Home dashboard and Case Management. Posts to
// POST /cases, which requires business_name, period_start and period_end
// (api/routers/cases.py::create_case), then hands the new case_id back so the
// caller can send the officer straight into the case to upload documents.
//
// Entry is optimised for the two fields officers actually get wrong:
//
//  * Requested amount — a bare number box gives no way to tell 500000 from
//    5000000 at a glance. It now echoes the value back in Indian digit
//    grouping and in words, with lakh/crore shortcuts.
//
//  * Bank statement period — these two dates are not cosmetic. They feed
//    months_between() in msme/agent_document.py, which becomes the set of
//    months the pipeline EXPECTS to find in the uploaded statement. If they
//    don't match the statements actually on hand, msme/agent_cashflow.py
//    reports the difference as missing months and withholds DSCR (it wants
//    >=70% coverage). Presets make the common cases one click and the month
//    count is shown so a mismatch is obvious before the case is created.
// ---------------------------------------------------------------------------

interface NewCaseForm {
  business_name: string;
  business_identifier: string;
  requested_amount: string;
  facility_type: string;
  purpose: string;
  tenure_months: string;
  period_start: string;
  period_end: string;
  policy_version: string;
}

/** Indian financial year runs 1 April to 31 March. */
function financialYearFor(date: Date): { start: string; end: string; label: string } {
  const year = date.getMonth() >= 3 ? date.getFullYear() : date.getFullYear() - 1;
  return {
    start: `${year}-04-01`,
    end: `${year + 1}-03-31`,
    label: `FY ${year}\u2013${String(year + 1).slice(2)}`,
  };
}

/** The last 12 complete months, ending with the month before today. */
function trailingTwelveMonths(today: Date): { start: string; end: string } {
  const endMonth = new Date(today.getFullYear(), today.getMonth(), 0); // last day of prev month
  const startMonth = new Date(endMonth.getFullYear(), endMonth.getMonth() - 11, 1);
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { start: iso(startMonth), end: iso(endMonth) };
}

/** Inclusive month count, matching months_between() on the backend. */
function monthSpan(start: string, end: string): number | null {
  if (!start || !end) return null;
  const s = new Date(start);
  const e = new Date(end);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return null;
  const months = (e.getFullYear() - s.getFullYear()) * 12 + (e.getMonth() - s.getMonth()) + 1;
  return months > 0 ? months : null;
}

const AMOUNT_PRESETS = [
  { label: '₹1L', value: 100_000 },
  { label: '₹5L', value: 500_000 },
  { label: '₹10L', value: 1_000_000 },
  { label: '₹25L', value: 2_500_000 },
  { label: '₹50L', value: 5_000_000 },
  { label: '₹1Cr', value: 10_000_000 },
];

const TENURE_PRESETS = [6, 12, 18, 24, 36];

const PURPOSE_SUGGESTIONS = [
  'Inventory purchase',
  'Raw material procurement',
  'Receivables financing',
  'Seasonal working capital',
];

/** Digit grouping used for money in India: ₹5,00,000 rather than ₹500,000. */
function groupedRupees(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(value);
}

/** Short spoken form, so 500000 reads unambiguously as "5 lakh". */
function amountInWords(value: number): string {
  const trim = (n: number) => String(Number(n.toFixed(2)));
  if (value >= 10_000_000) return `${trim(value / 10_000_000)} crore`;
  if (value >= 100_000) return `${trim(value / 100_000)} lakh`;
  if (value >= 1_000) return `${trim(value / 1_000)} thousand`;
  return '';
}

const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
const PAN_PATTERN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;

interface NewCaseModalProps {
  open: boolean;
  onClose: () => void;
  /** Called with the new case_id once the backend has created it. */
  onCreated: (caseId: string) => void;
}

export function NewCaseModal({ open, onClose, onCreated }: NewCaseModalProps) {
  const thisFy = useMemo(() => financialYearFor(new Date()), []);
  const lastFy = useMemo(
    () => financialYearFor(new Date(new Date().getFullYear() - 1, new Date().getMonth(), 1)),
    [],
  );
  const ttm = useMemo(() => trailingTwelveMonths(new Date()), []);

  const emptyForm = useMemo<NewCaseForm>(
    () => ({
      business_name: '',
      business_identifier: '',
      requested_amount: '',
      // The desk underwrites working capital only; both of these are fixed to
      // match the policy the backend loads, so they are stated rather than asked.
      facility_type: 'working_capital',
      // Deliberately blank. This used to be pre-filled with a generic line,
      // which meant most cases were created carrying boilerplate nobody read.
      purpose: '',
      tenure_months: '12',
      // The last 12 COMPLETE months, not the current financial year. Defaulting
      // to the live FY asks for months that have not happened yet — mid-year
      // that guarantees the pipeline reports the remaining months as gaps and
      // withholds the debt-service figure, which is the exact failure this
      // field causes when it is set carelessly.
      period_start: ttm.start,
      period_end: ttm.end,
      policy_version: 'working_capital_v1',
    }),
    [ttm],
  );

  const [form, setForm] = useState<NewCaseForm>(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showErrors, setShowErrors] = useState(false);

  // Escape closes the dialog, matching the backdrop click.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeAndReset();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  function closeAndReset() {
    setForm(emptyForm);
    setError(null);
    setShowErrors(false);
    setSubmitting(false);
    onClose();
  }

  const set = <K extends keyof NewCaseForm>(key: K, value: NewCaseForm[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const amountNumber = Number(form.requested_amount.replace(/[^0-9]/g, ''));
  const hasAmount = form.requested_amount.trim() !== '' && amountNumber > 0;
  const tenureNumber = Number.parseInt(form.tenure_months, 10);
  const span = monthSpan(form.period_start, form.period_end);
  const identifier = form.business_identifier.trim().toUpperCase();

  // Validation is derived, not stored, so it can never go stale.
  const fieldErrors = {
    business_name: form.business_name.trim() ? null : 'Enter the registered business name.',
    requested_amount: hasAmount ? null : 'Enter the amount the business has asked for.',
    tenure_months:
      Number.isFinite(tenureNumber) && tenureNumber >= 1
        ? null
        : 'Enter the repayment period in months.',
    purpose: form.purpose.trim() ? null : 'Describe what the facility will be used for.',
    period: span ? null : 'The end date must fall on or after the start date.',
  };

  // Optional field, so a malformed value is a warning rather than a blocker.
  const identifierHint =
    identifier && !GSTIN_PATTERN.test(identifier) && !PAN_PATTERN.test(identifier)
      ? "This doesn't look like a 15-character GSTIN or a 10-character PAN. It will still be saved."
      : null;

  const blocking = Object.values(fieldErrors).some(Boolean);

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (blocking) {
      setShowErrors(true);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const created = await deskFetch<{ case_id: string }>('/cases', {
        method: 'POST',
        body: JSON.stringify({
          ...form,
          business_name: form.business_name.trim(),
          business_identifier: identifier,
          purpose: form.purpose.trim(),
          // Send digits only; the field accepts grouped input for readability.
          requested_amount: String(amountNumber),
          tenure_months: tenureNumber,
        }),
      });
      setForm(emptyForm);
      setSubmitting(false);
      onClose();
      onCreated(created.case_id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the application');
      setSubmitting(false);
    }
  };

  const inputBase =
    'w-full px-3 py-2 rounded-lg bg-background border text-sm focus:outline-none focus:ring-2 focus:ring-primary/40';
  const inputClass = (hasError: boolean) =>
    `${inputBase} ${hasError ? 'border-destructive' : 'border-border'}`;

  const chip = (active: boolean) =>
    `px-2.5 py-1 rounded-md text-xs font-medium border transition-colors ${
      active
        ? 'bg-primary text-primary-foreground border-primary'
        : 'bg-background text-foreground border-border hover:bg-muted'
    }`;

  // Warn when the chosen window runs past the last complete month, because no
  // statement can exist for those months and they will be counted as gaps.
  const futureMonths = (() => {
    if (!form.period_end) return 0;
    const end = new Date(form.period_end);
    const lastComplete = new Date(ttm.end);
    if (Number.isNaN(end.getTime()) || end <= lastComplete) return 0;
    return (
      (end.getFullYear() - lastComplete.getFullYear()) * 12 +
      (end.getMonth() - lastComplete.getMonth())
    );
  })();

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="new-case-title"
      onClick={closeAndReset}
    >
      <div
        className="bg-card rounded-xl border border-border w-full max-w-2xl max-h-[90vh] overflow-y-auto"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 p-6 pb-4 sticky top-0 bg-card border-b border-border">
          <div>
            <h2 id="new-case-title" className="text-xl font-bold text-foreground">
              New application
            </h2>
            <p className="text-sm text-muted-foreground mt-0.5">
              Working capital facility. You'll upload documents next.
            </p>
          </div>
          <button
            type="button"
            onClick={closeAndReset}
            aria-label="Close"
            className="w-8 h-8 rounded-lg flex items-center justify-center hover:bg-muted transition-colors flex-shrink-0"
          >
            <X className="w-4 h-4 text-muted-foreground" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5" noValidate>
          {error && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-destructive/10 border border-destructive/20">
              <AlertCircle className="w-4 h-4 text-destructive flex-shrink-0 mt-0.5" />
              <p className="text-sm text-destructive">{error}</p>
            </div>
          )}

          {/* Who */}
          <div className="grid sm:grid-cols-2 gap-4">
            <Field
              id="nc-name"
              label="Business name"
              required
              error={showErrors ? fieldErrors.business_name : null}
            >
              <input
                id="nc-name"
                type="text"
                autoFocus
                autoComplete="organization"
                value={form.business_name}
                onChange={(e) => set('business_name', e.target.value)}
                placeholder="Example Traders Pvt Ltd"
                className={inputClass(Boolean(showErrors && fieldErrors.business_name))}
              />
            </Field>

            <Field id="nc-ident" label="GSTIN or PAN" hint="Optional" error={null}>
              <input
                id="nc-ident"
                type="text"
                value={form.business_identifier}
                onChange={(e) => set('business_identifier', e.target.value.toUpperCase())}
                placeholder="29ABCDE1234F1Z5"
                spellCheck={false}
                className={`${inputBase} border-border tabular-nums`}
              />
              {identifierHint && (
                <p className="text-xs text-warning mt-1.5">{identifierHint}</p>
              )}
            </Field>
          </div>

          {/* How much */}
          <Field
            id="nc-amount"
            label="Requested amount"
            required
            error={showErrors ? fieldErrors.requested_amount : null}
          >
            <div className="relative">
              <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground pointer-events-none">
                ₹
              </span>
              <input
                id="nc-amount"
                type="text"
                inputMode="numeric"
                value={form.requested_amount}
                onChange={(e) => set('requested_amount', e.target.value.replace(/[^0-9]/g, ''))}
                placeholder="500000"
                className={`${inputClass(Boolean(showErrors && fieldErrors.requested_amount))} pl-7 tabular-nums`}
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5 mt-2">
              {AMOUNT_PRESETS.map((preset) => (
                <button
                  key={preset.value}
                  type="button"
                  onClick={() => set('requested_amount', String(preset.value))}
                  className={chip(amountNumber === preset.value)}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            {/* Reads the number back so 500000 can't be mistaken for 5000000. */}
            <p className="text-xs mt-2 min-h-[1rem]">
              {hasAmount ? (
                <span className="text-foreground tabular-nums">
                  {groupedRupees(amountNumber)}
                  {amountInWords(amountNumber) && (
                    <span className="text-muted-foreground"> ({amountInWords(amountNumber)})</span>
                  )}
                </span>
              ) : (
                <span className="text-muted-foreground">Type a figure or pick a shortcut.</span>
              )}
            </p>
          </Field>

          {/* How long */}
          <Field
            id="nc-tenure"
            label="Repayment period"
            required
            error={showErrors ? fieldErrors.tenure_months : null}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {TENURE_PRESETS.map((months) => (
                <button
                  key={months}
                  type="button"
                  onClick={() => set('tenure_months', String(months))}
                  className={chip(tenureNumber === months)}
                >
                  {months} months
                </button>
              ))}
              <span className="text-xs text-muted-foreground ml-1">or</span>
              <input
                id="nc-tenure"
                type="number"
                min="1"
                max="120"
                value={form.tenure_months}
                onChange={(e) => set('tenure_months', e.target.value)}
                aria-label="Repayment period in months"
                className={`${inputClass(Boolean(showErrors && fieldErrors.tenure_months))} w-20 tabular-nums`}
              />
              <span className="text-xs text-muted-foreground">months</span>
            </div>
          </Field>

          {/* Why */}
          <Field
            id="nc-purpose"
            label="Purpose"
            required
            error={showErrors ? fieldErrors.purpose : null}
          >
            <textarea
              id="nc-purpose"
              rows={2}
              value={form.purpose}
              onChange={(e) => set('purpose', e.target.value)}
              placeholder="What the money will be used for"
              className={inputClass(Boolean(showErrors && fieldErrors.purpose))}
            />
            <div className="flex flex-wrap items-center gap-1.5 mt-2">
              {PURPOSE_SUGGESTIONS.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  onClick={() => set('purpose', suggestion)}
                  className={chip(form.purpose === suggestion)}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </Field>

          {/* Statement period — consequential, so it explains itself */}
          <div className="rounded-lg border border-border p-4">
            <div className="flex items-baseline justify-between gap-3 mb-1">
              <h3 className="text-sm font-medium text-foreground">Bank statement period</h3>
              {span && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {span} {span === 1 ? 'month' : 'months'} expected
                </span>
              )}
            </div>
            <p className="text-xs text-muted-foreground mb-3">
              The months the pipeline will look for in the statement you upload. If this is wider
              than the statement you actually have, the missing months are reported as gaps and the
              debt-service figure is withheld.
            </p>

            {/* "Last 12 months" leads because it is the only preset guaranteed
                to consist entirely of months that have already ended. */}
            <div className="flex flex-wrap items-center gap-1.5 mb-3">
              {[
                { label: 'Last 12 months', start: ttm.start, end: ttm.end },
                { label: thisFy.label, start: thisFy.start, end: thisFy.end },
                { label: lastFy.label, start: lastFy.start, end: lastFy.end },
              ].map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    set('period_start', preset.start);
                    set('period_end', preset.end);
                  }}
                  className={chip(
                    form.period_start === preset.start && form.period_end === preset.end,
                  )}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="nc-start" className="block text-xs text-muted-foreground mb-1">
                  From
                </label>
                <input
                  id="nc-start"
                  type="date"
                  value={form.period_start}
                  onChange={(e) => set('period_start', e.target.value)}
                  className={`${inputBase} ${fieldErrors.period && showErrors ? 'border-destructive' : 'border-border'} tabular-nums`}
                />
              </div>
              <div>
                <label htmlFor="nc-end" className="block text-xs text-muted-foreground mb-1">
                  To
                </label>
                <input
                  id="nc-end"
                  type="date"
                  value={form.period_end}
                  onChange={(e) => set('period_end', e.target.value)}
                  className={`${inputBase} ${fieldErrors.period && showErrors ? 'border-destructive' : 'border-border'} tabular-nums`}
                />
              </div>
            </div>
            {showErrors && fieldErrors.period && (
              <p className="text-xs text-destructive mt-2">{fieldErrors.period}</p>
            )}

            {futureMonths > 0 && !fieldErrors.period && (
              <p className="text-xs text-warning mt-2">
                This window runs {futureMonths} {futureMonths === 1 ? 'month' : 'months'} past the
                last completed month. No statement can cover those months, so they will be reported
                as gaps.
              </p>
            )}
          </div>

          {/* What gets applied without being asked */}
          <p className="text-xs text-muted-foreground flex items-start gap-1.5">
            <Check className="w-3.5 h-3.5 text-success flex-shrink-0 mt-0.5" />
            Working capital facility under policy {form.policy_version}, applied automatically.
          </p>

          {showErrors && blocking && (
            <div className="flex items-start gap-2 p-3 rounded-lg bg-destructive/10 border border-destructive/20">
              <AlertCircle className="w-4 h-4 text-destructive flex-shrink-0 mt-0.5" />
              <p className="text-sm text-destructive">
                Fill in the highlighted fields to continue.
              </p>
            </div>
          )}

          <div className="flex gap-3 pt-1">
            <button
              type="submit"
              disabled={submitting}
              className="flex-1 px-4 py-2.5 rounded-lg bg-primary text-primary-foreground font-medium hover:bg-primary/90 transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {submitting ? 'Creating…' : 'Create application'}
            </button>
            <button
              type="button"
              onClick={closeAndReset}
              disabled={submitting}
              className="px-4 py-2.5 rounded-lg bg-muted text-foreground font-medium hover:bg-muted/80 transition-colors disabled:opacity-60"
            >
              Cancel
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/** Label, optional hint, control, and the field's error message in one place. */
function Field({
  id,
  label,
  required,
  hint,
  error,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  hint?: string;
  error: string | null;
  children: React.ReactNode;
}) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2 mb-1.5">
        <label htmlFor={id} className="text-sm font-medium text-foreground">
          {label}
          {required && <span className="text-destructive"> *</span>}
        </label>
        {hint && <span className="text-xs text-muted-foreground">{hint}</span>}
      </div>
      {children}
      {error && (
        <p className="text-xs text-destructive mt-1.5" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
