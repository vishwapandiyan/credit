// Shapes returned by /desk/risk-profile and friends. Mirrors
// msme/risk_profile.py — kept in one place so the console's panels cannot
// drift from each other or from the backend.

export interface Knob {
  key: string;
  label: string;
  group: string;
  unit: 'ratio' | 'multiple' | 'percent';
  default: number;
  minimum: number;
  maximum: number;
  step: number;
  stricter: 'up' | 'down';
  raising: string;
  lowering: string;
  affects: string[];
  rationale: string;
  /** Policy rule ids this knob re-thresholds. */
  rules: string[];
  /** Pipeline stages that read it. */
  agents: string[];
  /** formula_ids whose acceptability it decides. */
  formulas: string[];
  /** Gates whether a figure is computed at all, not just accepted. */
  gates_computation: boolean;
  value: number;
  is_default: boolean;
  deviation: string | null;
}

export interface Template {
  id: string;
  name: string;
  summary: string;
  posture: string;
  values: Record<string, number>;
}

export interface GradingLadder {
  bands: Array<{ grade: string; min_pass_rate: number }>;
  outcomes: Array<{ passed: number; of: number; rate: number; grade: string }>;
  unreachable_grades: string[];
  rule_count: number;
}

export interface ActiveProfile {
  template: string;
  values: Record<string, number>;
  version: number;
  updated_at: string | null;
  updated_by: string | null;
  note: string | null;
}

export interface HistoryEntry {
  version: number;
  template: string;
  values: Record<string, number>;
  changed: string[];
  changed_from: Record<string, number>;
  previous_template: string;
  previous_version: number;
  at: string;
  by: string;
  note: string | null;
}

export interface ConfigPayload {
  active: ActiveProfile;
  templates: Template[];
  knobs: Knob[];
  groups: string[];
  grading: GradingLadder;
  policy_version: string | null;
  can_edit: boolean;
  permission_note: string;
  history: HistoryEntry[];
}

export interface AffectedCheck {
  rule_id: string;
  metric: string;
  description: string;
  operator: string | null;
  severity: string | null;
  formula_id: string | null;
  threshold_from: string | null;
  threshold_to: string | null;
  via: string[];
  gated: boolean;
}

export interface Affected {
  changed_knobs: Array<{
    key: string;
    label: string;
    group: string;
    from: number;
    to: number;
    unit: Knob['unit'];
    stricter: boolean;
  }>;
  checks: AffectedCheck[];
  agents: Array<{ name: string; label: string }>;
  formulas: string[];
  formulas_unchanged: boolean;
}

export interface Impact {
  cases_considered: number;
  cases_changed: number;
  totals: { decision_changes: number; grade_changes: number; amount_changes: number };
  net_amount_change: number;
  changes: Array<{
    case_id: string;
    business_name: string;
    decision_from: string | null;
    decision_to: string | null;
    grade_from: string | null;
    grade_to: string | null;
    amount_from: number | null;
    amount_to: number | null;
  }>;
  direction: { summary: string; stricter: string[]; looser: string[] };
  limitations: string[];
}

export interface ValidationError {
  field: string | null;
  message: string;
}

export interface PreviewPayload {
  values: Record<string, number>;
  errors: ValidationError[];
  knobs: Knob[];
  grading: GradingLadder;
  affected: Affected;
  impact: Impact | null;
}

// --- Formatting -------------------------------------------------------------

export function formatValue(unit: Knob['unit'], value: number): string {
  if (unit === 'percent') return `${Math.round(value * 100)}%`;
  if (unit === 'multiple') return `${Number(value.toFixed(2))}x`;
  return value.toFixed(2);
}

/**
 * The number as an administrator types it. Percent knobs are stored as a
 * fraction but entered as whole percent, because "70" is what a credit policy
 * document says, not "0.7".
 */
export function toInput(unit: Knob['unit'], value: number): number {
  return unit === 'percent' ? Math.round(value * 100) : value;
}

export function fromInput(unit: Knob['unit'], entered: number): number {
  return unit === 'percent' ? entered / 100 : entered;
}

export function inputStep(knob: Knob): number {
  return knob.unit === 'percent' ? Math.max(1, Math.round(knob.step * 100)) : knob.step;
}

export function inputSuffix(unit: Knob['unit']): string {
  if (unit === 'percent') return '%';
  if (unit === 'multiple') return 'x';
  return '';
}

export function shortMoney(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '+';
  if (abs >= 1_00_00_000) return `${sign}₹${Number((abs / 1_00_00_000).toFixed(2))} Cr`;
  if (abs >= 1_00_000) return `${sign}₹${Number((abs / 1_00_000).toFixed(1))} L`;
  return `${sign}₹${abs.toLocaleString('en-IN')}`;
}

export const DECISION_LABEL: Record<string, string> = {
  APPROVE: 'Approve',
  APPROVE_WITH_CONDITIONS: 'Approve with conditions',
  REJECT: 'Reject',
  FURTHER_REVIEW_REQUIRED: 'Further review',
};

export function timeAgo(iso: string | null): string {
  if (!iso) return 'never';
  const then = new Date(iso).getTime();
  if (!Number.isFinite(then)) return 'unknown';
  const mins = Math.floor((Date.now() - then) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 31) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}
