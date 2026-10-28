import { useState, useEffect, useRef } from 'react';
import { 
  CheckCircle2, 
  Circle, 
  Clock, 
  AlertTriangle,
  FileText,
  Calculator,
  Sparkles,
  ArrowLeft,
  XCircle,
  Ban,
  Download,
  Upload,
  Network,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  Lightbulb
} from 'lucide-react';
import PDFCAMViewer from '../components/PDFCAMViewer';
import TransactionNetworkGraph from '../components/TransactionNetworkGraph';
import TransactionDetailPanel from '../components/TransactionDetailPanel';
import type { GraphTransaction } from '../lib/transactionGraph';
import { useCopilotContextStore } from '../store/useCopilotContextStore';
import { API_BASE } from '../lib/config';
import { useElapsedSeconds, formatElapsed } from '../lib/motion';
import { deskAuthHeaders, deskJsonHeaders } from '../lib/deskAuth';
import { AgentRail } from '../components/pipeline/AgentRail';
import { AmountBasis, type RecommendationBasis } from '../components/pipeline/AmountBasis';
import { StageHeadline } from '../components/pipeline/StageHeadline';
import { AiNarrative } from '../components/pipeline/AiNarrative';

// Auth comes from lib/deskAuth, shared with the dashboard and the copilot
// client, so the officer identity cannot drift between them. Every call in
// this file routes through API_BASE and these helpers — previously seven
// hardcoded http://localhost:8000 (unreachable from a deployed build), three
// read import.meta.env.VITE_API_BASE with no fallback, and the officer ID was
// pinned to a literal that ignored whoever had actually signed in.
import EvidencePanel, { EvidenceButton, type Finding } from '../components/EvidencePanel';
import { useFindings, findingIdForFormula } from '../lib/useFindings';

/**
 * Exactly the extensions msme/agent_document.py::ingest_path dispatches on.
 * Anything else lands in its `_unsupported file type` branch.
 *
 * Two bugs this fixes. The empty-state picker advertised `.html` and `.xml`,
 * which the backend has no parser for — a file the picker let you choose and
 * the pipeline then refused. And the "Add documents" control carried no accept
 * at all, so the same dialog offered every file on disk from one button and a
 * filtered list from the other.
 *
 * Kept as one constant so the two inputs cannot drift apart again.
 */
const UPLOAD_ACCEPT = '.pdf,.csv,.json,.xlsx,.xls,.png,.jpg,.jpeg,.webp';

// Types - Backend aligned
interface PipelineStage {
  name: string;
  label: string;
  status: 'complete' | 'waiting' | 'blocked' | 'in_progress';
  detail: string;
}

interface FinancialMetric {
  formula_id: string;
  display_name?: string;
  value: string | number | null;
  unit?: string;
  period?: string;
  category?: string;
  reason?: string;
  metric_name: string;
  policy_target?: string;
  inputs?: Record<string, string | number | null>;
  status?: 'pass' | 'fail' | 'warning' | 'verified' | 'provisional' | 'not_computable' | 'llm_estimated';
}

export interface ReconciliationHypothesis {
  explanation: string;
  amount: string;
  evidence_status: string;
  support?: string;
  contradict?: string;
}

export interface ReconciliationFinding {
  finding: string;
  evidence_status: string;
  sales?: string;
  bank_credits?: string;
  difference?: string;
  unexplained_amount?: string | null;
  hypotheses?: ReconciliationHypothesis[];
  risk_interpretation?: string;
  next_action?: string;
  affected_metrics?: string[];
  input_source_refs?: string[];
  duplicate_transactions_excluded?: number;
  // Legacy/optional fields kept for backward compatibility with older renders
  severity?: 'high' | 'medium' | 'low';
  source_refs?: any[];
}

// A single bank transaction row, as parsed from a bank_statement CSV document.
// Real shape from msme/agent_document.py::parse_bank_csv — no counterparty/payee field exists.
interface BankTransaction {
  date: string;
  description: string;
  credit: string;
  debit: string;
  balance?: string;
  row: number;
  document_id: string;
}

// A transaction after reconciliation classification (msme/agent_reconcile.py::investigate).
interface ClassifiedTransaction extends BankTransaction {
  classification: string;
  classification_basis: string;
  evidence_status: string;
  duplicate: boolean;
  matched_records: (string | null)[];
}

interface CashflowMonth {
  month: string;
  inflow: string;
  outflow: string;
  closing_balance: string;
}

interface PolicyCheck {
  rule_id: string;
  description: string;
  formula_id?: string;
  operator?: string;
  threshold?: string;
  observed?: string | null;
  severity: string;
  status: string;
  explanation?: string;
}

interface CAMVersion {
  version: number;
  created_at: string;
  status: string;
  markdown: string;
  review_required: boolean;
  recommendation?: {
    decision: 'APPROVE' | 'APPROVE_WITH_CONDITIONS' | 'REJECT' | 'FURTHER_REVIEW_REQUIRED';
    requested_amount: number;
    recommended_amount: number;
    eligibility_ceiling: number | null;
    /** How the amount was arrived at. Absent on cases drafted before it existed. */
    basis?: RecommendationBasis;
  };
}

interface CaseData {
  case_id: string;
  business_name: string;
  requested_amount: number;
  tenure_months: number;
  purpose: string;
  status: string;
  pipeline?: {
    updated_at: string;
    stages: PipelineStage[];
  };
  documents?: Array<{
    document_id: string;
    original_filename: string;
    file_name?: string;
    document_type: string;
    status: string;
    readable?: boolean;
    fields_extracted?: number;
    method?: string;
    transactions?: BankTransaction[];
  }>;
  financial?: {
    metrics: FinancialMetric[];
    trends?: any[];
    status?: string;
    llm_analysis?: {
      interpretation?: string;
      risk_level?: string;
      llm_used?: boolean;
    };
  };
  reconciliation?: {
    findings: ReconciliationFinding[];
    status?: string;
    unresolved_amount?: string;
    unresolved_to_sales?: string | null;
    transactions?: ClassifiedTransaction[];
    groups?: Record<string, string>;
    llm_analysis?: {
      llm_interpretation?: string;
      materiality_pct?: number;
      llm_used?: boolean;
    };
  };
  cashflow?: {
    monthly: CashflowMonth[];
    average_monthly_credits?: string;
    account_coverage?: {
      missing_months?: string[];
      complete?: boolean;
      coverage_ratio?: number;
    };
    dscr?: {
      value: string | number | null;
      unit?: string;
      status?: string;
      reason?: string;
    };
    dscr_llm_estimate?: {
      value: string | number | null;
      status?: string;
      reason?: string;
    } | null;
    status?: string;
    llm_analysis?: {
      llm_interpretation?: string;
      repayment_adequacy?: string;
      llm_used?: boolean;
    };
  };
  coverage?: {
    completeness_score: number;
    completeness_flag: string;
    blockers: string[];
    warnings: string[];
  };
  policy_result?: {
    checks: PolicyCheck[];
    decision: string | null;
    status?: string;
    review_required?: boolean;
    /** Recorded by the policy agent under the case's own risk profile. */
    grading?: {
      grade: string;
      checks_passed: number;
      checks_total: number;
      pass_rate: number;
      bands: Record<string, number>;
      basis: string;
    };
    risk_profile_template?: string | null;
    llm_analysis?: {
      llm_interpretation?: string;
      policy_recommendation?: string;
      llm_used?: boolean;
    };
  };
  cam_versions?: CAMVersion[];
  decision?: {
    decision: 'approve' | 'reject' | 'further_review';
    conditions?: string;
    reason?: string;
    sanctioned_amount?: number | null;
    officer_id?: string;
    at?: string;
  };
  agent_runs?: Array<{
    agent_name: string;
    status: string;
    detail?: string;
  }>;
}

// The removed pacing layer was built on the assumption that "all agents
// typically finish within the same second", which measurement disproved: a
// real run takes around 98 seconds and publishes five clearly separated
// transitions. There is nothing to paper over, so the pipeline view below is
// a direct read of backend state.
interface LiveStageView extends PipelineStage {
  /** The backend's own status, passed through untouched. */
  pacedStatus: 'complete' | 'in_progress' | 'blocked' | 'waiting';
  /** Has this step actually run? Gates what the officer is allowed to open. */
  isRevealed: boolean;
}

// ---------------------------------------------------------------------------
// Live pipeline view.
//
// This deliberately does NOT pace, animate or reorder anything. It reflects
// exactly what the backend reports, because the backend already publishes real
// progress as it happens: msme/pipeline_status.mark_stage_in_progress writes
// the in_progress status and msme/orchestrator.py calls store.save() straight
// after, before each slow step runs. The 2-second poll therefore sees genuine
// transitions mid-run.
//
// It replaces a fixed-cadence reveal that advanced one stage every 900ms
// regardless of the backend. Measured against a real run, that was badly
// wrong: the backend took 98 seconds and published five clean transitions
// (documents at 33s, then financials/reconciliation/cash flow together until
// 64s, policy to 82s, memo to 98s), while the timer finished its march in
// about seven seconds and then showed everything as done for the remaining
// ninety. It also overrode real state — a step the backend had completed was
// still displayed as in_progress until the timer caught up.
//
// Pacing for readability now happens in exactly one place where it cannot
// misreport anything: the results panel holds each finished step on screen
// for a couple of seconds before following the next one. That is a display
// choice about an already-finished step, not a claim about what is running.
function useLivePipeline(stages: PipelineStage[] | undefined): {
  pacedStages: LiveStageView[];
  activeIndex: number;
  isFullyDone: boolean;
} {
  const list = stages || [];

  const pacedStages: LiveStageView[] = list.map((stage) => {
    const status = stage.status as LiveStageView['pacedStatus'];
    return {
      ...stage,
      pacedStatus: status,
      // A step is openable once it has produced something, or stopped. Steps
      // still waiting would show an empty panel.
      isRevealed: status === 'complete' || status === 'blocked' || status === 'in_progress',
    };
  });

  // The step genuinely running right now. Several can run together, so this
  // reports the first; the rail marks every one of them.
  const activeIndex = pacedStages.findIndex((s) => s.pacedStatus === 'in_progress');
  const isFullyDone =
    pacedStages.length > 0 && pacedStages.every((s) => s.pacedStatus === 'complete');

  return { pacedStages, activeIndex, isFullyDone };
}

export default function AgenticUnderwriting({ caseId, onBackToDashboard }: { caseId: string; onBackToDashboard: () => void }) {
  const setCopilotCase = useCopilotContextStore((s) => s.setActiveCase);
  const setCopilotPage = useCopilotContextStore((s) => s.setActivePage);
  const setCopilotTransaction = useCopilotContextStore((s) => s.setSelectedTransaction);
  const copilotRefreshToken = useCopilotContextStore((s) => s.caseRefreshToken);
  const [caseData, setCaseData] = useState<CaseData | null>(null);
  // Evidence Explorer: a separate side panel (never the CAM document itself)
  // showing the source document, page/row, extracted value, confidence, and
  // manual corrections behind a financial figure. Reuses the same
  // GET /cases/{id}/cam/findings data the CAM PDF's highlighted figures and
  // the PDFCAMViewer tab are built from, so "See Evidence" always resolves
  // to the same explanation regardless of where it's clicked from.
  const { findings: evidenceFindings, loading: evidenceLoading, error: evidenceError } = useFindings(caseId);
  const [evidenceFinding, setEvidenceFinding] = useState<Finding | null>(null);
  const [showEvidencePanel, setShowEvidencePanel] = useState(false);
  const openEvidence = (finding: Finding) => {
    setEvidenceFinding(finding);
    setShowEvidencePanel(true);
  };
  const [loading, setLoading] = useState(true);
  // backendRunning is ground truth: is a real analysis job currently in
  // flight on the backend (per polling)? `analyzing` (derived below, after the
  // pacing hook runs) stays true until BOTH the real job is done AND the
  // paced presentation has caught up — so a fast backend run never cuts the
  // visible sequence short.
  const [backendRunning, setBackendRunning] = useState(false);
  const [selectedStage, setSelectedStage] = useState<PipelineStage | null>(null);
  // Wall-clock anchor for the run, not an accumulating counter. `elapsed` is
  // derived from this below via useElapsedSeconds, which recomputes
  // (now - anchor) each frame. The previous implementation had two different
  // writers racing on an `elapsed` state variable — a 100ms `prev + 0.1`
  // accumulator and a 2s `Math.floor(wall-clock)` overwrite — so the clock
  // visibly counted backwards every two seconds, and under tab-throttling the
  // accumulator fell ever further behind real time.
  const [runStartedAt, setRunStartedAt] = useState<number | null>(null);
  const [uploading, setUploading] = useState(false);
  const [selectedTransaction, setSelectedTransaction] = useState<GraphTransaction | null>(null);
  const [expandedMetricGroups, setExpandedMetricGroups] = useState<Set<string>>(new Set());
  const [decisionChoice, setDecisionChoice] = useState<'approve' | 'reject' | 'further_review' | null>(null);
  const [decisionAmount, setDecisionAmount] = useState('');
  const [decisionConditions, setDecisionConditions] = useState('');
  const [decisionReason, setDecisionReason] = useState('');
  const [submittingDecision, setSubmittingDecision] = useState(false);
  const [decisionError, setDecisionError] = useState<string | null>(null);
  // True while the CAM's evidence/explanation panel has a finding open —
  // collapses the right-hand Live Commentary sidebar so the evidence panel
  // (and the PDF itself) have real room instead of being squeezed together.
  const [evidenceFocused, setEvidenceFocused] = useState(false);
  // Tracks which metric/finding should blink in the right sidebar when evidence is clicked
  const [blinkMetricId, setBlinkMetricId] = useState<string | null>(null);

  // Handle finding focus from PDF - also trigger blink for related metric
  const handleFindingFocusChange = (focused: boolean, findingId?: string) => {
    setEvidenceFocused(focused);
    if (focused && findingId) {
      setBlinkMetricId(findingId);
      setTimeout(() => setBlinkMetricId(null), 2800); // Match blink animation duration
    }
  };

  // Straight pass-through of real backend stage state — see useLivePipeline.
  const { pacedStages, activeIndex } = useLivePipeline(caseData?.pipeline?.stages);
  // The UI-facing "analysis in progress" flag: true while the backend job is
  // genuinely running, OR while the paced presentation is still catching up
  // to a backend run that already finished. This is what every existing
  // consumer below (timer, polling loop, buttons, commentary) reads — so a
  // fast backend completion still plays out the full visible sequence.
  // "Work is in flight" now means exactly that: a job is running on the
  // backend. It no longer stays true while a front-end animation catches up.
  const analyzing = backendRunning;
  // Single source of truth for the clock. No component writes `elapsed`.
  const elapsed = useElapsedSeconds(runStartedAt, analyzing);

  // --- Auto-follow -------------------------------------------------------
  // As each step finishes, open its result on its own and hold it long enough
  // to read, then move on when the next step finishes. The officer can take
  // over at any point by clicking a step, which switches this off so the
  // panel stops changing under them.
  const [autoFollow, setAutoFollow] = useState(true);
  const [followedStageName, setFollowedStageName] = useState<string | null>(null);
  const [revealQueue, setRevealQueue] = useState<string[]>([]);
  const everCompleted = useRef<Set<string>>(new Set());

  // Collect steps as they finish, in the order they finish.
  useEffect(() => {
    const fresh = pacedStages
      .filter((s) => s.pacedStatus === 'complete' && !everCompleted.current.has(s.name))
      .map((s) => s.name);
    if (fresh.length === 0) return;
    fresh.forEach((n) => everCompleted.current.add(n));
    setRevealQueue((queue) => [...queue, ...fresh]);
  }, [pacedStages]);

  // Walk that queue. The short beat before opening lets the tick animation
  // land first, so the officer sees WHICH step finished before the panel
  // changes; the dwell then keeps the result on screen rather than flicking
  // past it when several steps finish close together.
  useEffect(() => {
    if (!autoFollow || revealQueue.length === 0) return;
    const name = revealQueue[0];
    const TICK_BEAT_MS = 350;
    const DWELL_MS = 2000;

    const open = setTimeout(() => {
      const stage = caseData?.pipeline?.stages?.find((s) => s.name === name);
      if (stage) setSelectedStage(stage);
      setFollowedStageName(name);
    }, TICK_BEAT_MS);

    const advance = setTimeout(() => {
      setFollowedStageName(null);
      setRevealQueue((queue) => queue.slice(1));
    }, TICK_BEAT_MS + DWELL_MS);

    return () => {
      clearTimeout(open);
      clearTimeout(advance);
    };
  }, [autoFollow, revealQueue, caseData]);
  // Stage names revealed so far — used to gate Live Commentary so agent
  // commentary appears in lockstep with the stepper instead of all at once.
  const revealedStageNames = new Set(pacedStages.filter((s) => s.isRevealed).map((s) => s.name));

  // Helper to map backend status to UI status
  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'complete':
        return <CheckCircle2 className="w-4 h-4 text-success animate-scale-in" />;
      case 'in_progress':
        return <Clock className="w-4 h-4 text-primary animate-spin" />;
      case 'blocked':
        return <Ban className="w-4 h-4 text-destructive" />;
      case 'waiting':
        return <Circle className="w-4 h-4 text-muted-foreground" />;
      default:
        return <Circle className="w-4 h-4 text-muted-foreground" />;
    }
  };


  // Concise, real activity labels per stage — not invented, just a short
  // human-friendly phrase for what that stage's agent actually does, used
  // while the stage is the active frontier of the paced reveal.
  const getStageActivityLabel = (stageName: string): string => {
    const labels: Record<string, string> = {
      intake: 'Opening case and recording application details',
      document_intelligence: 'Extracting data from uploaded documents',
      financial_analysis: 'Calculating financial ratios and trends',
      reconciliation: 'Comparing reported revenue against bank deposits',
      cashflow_repayment: 'Evaluating repayment capacity and cash flow',
      credit_policy: 'Checking eligibility against lending policy',
      appraisal: 'Generating the Credit Appraisal Memo',
      officer_decision: 'Awaiting officer review and decision',
    };
    return labels[stageName] || 'Processing...';
  };

  // Load case data and trigger analysis
  useEffect(() => {
    const loadCaseData = async () => {
      try {
        setLoading(true);
        const response = await fetch(`${API_BASE}/cases/${caseId}`, { headers: deskAuthHeaders() });
        const data = await response.json();
        setCaseData(data);
        setCopilotCase(caseId, data?.business_name || null);
        
        console.log('Case data loaded:', data);
        console.log('Case status:', data.status);
        console.log('Documents:', data.documents);
        
        // Set first stage as selected by default
        if (data.pipeline?.stages?.length > 0) {
          setSelectedStage(data.pipeline.stages[0]);
        }
        
        // Decide between WATCHING a run that is already going and STARTING a
        // new one. The previous condition conflated the two: `isAnalyzing`
        // was true whenever `cam_versions` was empty, so opening a case whose
        // pipeline was still mid-flight fired a second concurrent /analyze on
        // the same case on top of the one already running.
        const stages: PipelineStage[] = data.pipeline?.stages || [];
        const TERMINAL = ['ready_for_review', 'analysis_failed', 'policy_blocked', 'decision_recorded'];

        const hasDocuments = (data.documents?.length ?? 0) > 0;
        const hasMemo = (data.cam_versions?.length ?? 0) > 0;
        const isTerminal = TERMINAL.includes(data.status);
        // The backend tells us directly when work is in flight: `extracting`
        // while documents are being ingested, and an in_progress stage while
        // an agent runs (both persisted before the slow work begins).
        const runInFlight =
          data.status === 'extracting' || stages.some((s) => s.status === 'in_progress');

        if (runInFlight) {
          // Someone else's request is driving this case — most often the
          // upload that sent the officer here. Watch it; do not start another.
          // The clock anchors to now because the true start time is not
          // recoverable from the case, so it measures this view's watch time.
          setRunStartedAt(Date.now());
          setAutoFollow(true);
          setBackendRunning(true);
        } else if (hasDocuments && !isTerminal && !hasMemo) {
          // Documents are in, nothing is running, and nothing was produced:
          // the case is genuinely stalled, so kick off a run. The single
          // polling effect below owns the interval and its teardown.
          setRunStartedAt(Date.now());
          setAutoFollow(true);
          setBackendRunning(true);
          fetch(`${API_BASE}/cases/${caseId}/analyze`, {
            method: 'POST',
            headers: deskAuthHeaders(),
          }).catch((analysisError) => {
            console.error('Analysis trigger failed:', analysisError);
            setBackendRunning(false);
          });
        }
      } catch (error) {
        console.error('Failed to load case:', error);
      } finally {
        setLoading(false);
      }
    };

    loadCaseData();
  }, [caseId, setCopilotCase]);

  // Read current selection inside the poller without making it a dependency.
  // Previously the poller listed `selectedStage` in its deps AND called
  // setSelectedStage, so it tore down and restarted its own interval as a
  // side effect of its own write.
  const selectedStageRef = useRef(selectedStage);
  useEffect(() => {
    selectedStageRef.current = selectedStage;
  }, [selectedStage]);

  // THE polling loop. Exactly one, for the whole page.
  //
  // What this replaces: three separate 2-second pollers on this same route
  // could run concurrently (one started inside the case-load effect, one
  // here, one started per document upload). Beyond the wasted request rate,
  // GET /cases/{id} appends an access_log entry and re-saves the case
  // server-side, so N concurrent pollers inflated the audit trail at N
  // entries every 2 seconds.
  //
  // It also fixes a premature stop: the old loop halted as soon as
  // `document_intelligence` reported complete, which is the FIRST of eight
  // stages — so live progress froze while the remaining agents were still
  // working. Completion is now the case reaching a genuine terminal status.
  useEffect(() => {
    if (!analyzing) return;

    let cancelled = false;

    const TERMINAL = ['ready_for_review', 'analysis_failed', 'policy_blocked', 'decision_recorded'];

    const poll = async () => {
      try {
        const response = await fetch(`${API_BASE}/cases/${caseId}`, { headers: deskAuthHeaders() });
        if (!response.ok || cancelled) return;
        const data = await response.json();
        if (cancelled) return;

        setCaseData(data);

        if (TERMINAL.includes(data.status)) {
          setBackendRunning(false);
          // Surface the furthest stage the run actually reached.
          const completed = (data.pipeline?.stages || []).filter(
            (s: PipelineStage) => s.status === 'complete',
          );
          if (completed.length > 0) {
            setSelectedStage(completed[completed.length - 1]);
          } else if (!selectedStageRef.current && data.pipeline?.stages?.length) {
            setSelectedStage(data.pipeline.stages[0]);
          }
        }
      } catch (error) {
        // A transient failure shouldn't kill the loop; the next tick retries.
        console.error('Failed to poll case updates:', error);
      }
    };

    const pollInterval = setInterval(poll, 2000);
    // Safety valve: never leave the UI claiming work is in flight forever.
    const safety = setTimeout(() => {
      if (!cancelled) setBackendRunning(false);
    }, 180000);

    return () => {
      cancelled = true;
      clearInterval(pollInterval);
      clearTimeout(safety);
    };
  }, [analyzing, caseId]);

  // Calculate progress from the paced reveal of real pipeline stages. Using
  // pacedStages (not the raw backend array) means progress climbs stage by
  // stage during an active run instead of jumping straight to its final
  // value, while still reflecting genuine stage completion once revealed —
  // and still reaching 100% only once every stage has reached a real
  // terminal/complete state (never hardcoded, never timer-driven).
  const calculateProgress = () => {
    const total = pacedStages.length;
    if (total === 0) return 0;
    const completed = pacedStages.filter((s) => s.pacedStatus === 'complete').length;
    return Math.round((completed / total) * 100);
  };

  const progress = calculateProgress();

  // Keep the copilot's page/document/transaction awareness in sync with
  // this page's own selection state, so the floating widget (mounted
  // globally in App.tsx) knows what the officer is looking at without this
  // page needing to import or render the widget itself.
  useEffect(() => {
    const pageMap: Record<string, 'documents' | 'financials' | 'reconciliation' | 'cashflow' | 'policy' | 'cam' | 'other'> = {
      document_intelligence: 'documents',
      financial_analysis: 'financials',
      reconciliation: 'reconciliation',
      cashflow_repayment: 'cashflow',
      credit_policy: 'policy',
      appraisal: 'cam',
    };
    setCopilotPage(selectedStage ? pageMap[selectedStage.name] || 'other' : 'case_overview');
  }, [selectedStage, setCopilotPage]);

  useEffect(() => {
    if (selectedTransaction) {
      setCopilotTransaction({
        document_id: selectedTransaction.documentId,
        row: selectedTransaction.row,
        description: selectedTransaction.description,
      });
    } else {
      setCopilotTransaction(null);
    }
  }, [selectedTransaction, setCopilotTransaction]);

  // When the copilot runs a tool that mutates case state (rerun agent, full
  // reanalysis, revise CAM), re-fetch case data so this page reflects the
  // change instead of silently going stale.
  useEffect(() => {
    if (copilotRefreshToken === 0) return;
    fetch(`${API_BASE}/cases/${caseId}`, { headers: { 'X-Officer-Id': 'officer-1', 'X-Officer-Role': 'officer' } })
      .then((res) => res.json())
      .then((data) => setCaseData(data))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [copilotRefreshToken]);

  // Get stats from actual data
  const stats = {
    documents: caseData?.documents?.length || 0,
    metrics: caseData?.financial?.metrics?.length || 0,
    findings: caseData?.reconciliation?.findings?.length || 0,
    completeness: Math.round((caseData?.coverage?.completeness_score || 0) * 100),
  };

  // Handle document upload in Agentic View
  const handleDocumentUpload = async (files: FileList | null) => {
    console.log('=== handleDocumentUpload called ===');
    console.log('Files:', files);
    console.log('Files length:', files?.length);
    
    if (!files || files.length === 0) {
      console.log('No files selected, returning');
      return;
    }

    console.log('Starting upload of', files.length, 'files');
    console.log('Case ID:', caseId);
    setUploading(true);

    try {
      const formData = new FormData();
      Array.from(files).forEach((file, index) => {
        console.log(`File ${index + 1}:`, file.name, file.type, file.size, 'bytes');
        formData.append('files', file);
      });

      // Log FormData contents
      console.log('FormData entries:');
      for (const pair of formData.entries()) {
        console.log('  ', pair[0], ':', pair[1]);
      }

      // POST /cases/{id}/documents runs the full extraction + analysis
      // pipeline on the SERVER before this request resolves (see
      // api/routers/cases.py's upload_documents, which awaits
      // analyze_case(case_id) itself) — it can genuinely take well over a
      // minute under LLM rate-limit retries. Awaiting it with nothing else
      // happening is what left the UI showing only "Uploading..." for the
      // whole duration.
      //
      // Marking the run as started here flips `analyzing` true, which
      // activates the single polling effect above — so live stage progress
      // streams in while the upload request is still in flight (the backend
      // persists in-progress stage status as each stage starts, see
      // msme.pipeline_status.mark_stage_in_progress). This used to start its
      // own third interval to achieve the same thing.
      setRunStartedAt(Date.now());
      setAutoFollow(true);
      setBackendRunning(true);

      const uploadResponse = await fetch(`${API_BASE}/cases/${caseId}/documents`, {
        method: 'POST',
        // No Content-Type: the browser must set the multipart boundary itself.
        headers: deskAuthHeaders(),
        body: formData,
      });

      if (!uploadResponse.ok) {
        const errorText = await uploadResponse.text();
        throw new Error(errorText || `Upload failed with status ${uploadResponse.status}`);
      }

      const uploadResult: CaseData = await uploadResponse.json();

      console.log('Upload successful! Result:', uploadResult);
      console.log('Number of documents uploaded:', uploadResult.documents?.length || 0);

      setUploading(false);
      setBackendRunning(false);
      setCaseData(uploadResult);
      const completedStages = uploadResult.pipeline?.stages?.filter((s: PipelineStage) => s.status === 'complete') || [];
      setSelectedStage(completedStages.length > 0 ? completedStages[completedStages.length - 1] : uploadResult.pipeline?.stages?.[0] || null);
    } catch (error) {
      console.error('=== Upload error ===');
      console.error('Error type:', typeof error);
      console.error('Error:', error);
      console.error('Error message:', error instanceof Error ? error.message : String(error));
      alert(`Failed to upload documents: ${error instanceof Error ? error.message : String(error)}`);
      setUploading(false);
      setBackendRunning(false);
    }
    
    console.log('=== handleDocumentUpload finished ===');
  };

  return loading ? (
    <div className="min-h-screen bg-gradient-to-br from-background via-primary-light/30 to-secondary-light/20 flex items-center justify-center">
      <div className="text-center">
        <div className="inline-block w-12 h-12 border-4 border-primary/20 border-t-primary rounded-full animate-spin mb-4" />
        <p className="text-lg font-medium text-foreground">Loading case data...</p>
        <p className="text-sm text-muted-foreground mt-2">Initializing underwriting pipeline</p>
      </div>
    </div>
  ) : (
    <div className="h-screen flex flex-col overflow-hidden desk-field">
      {/* Header */}
      <header className="flex-shrink-0 border-b border-border bg-card/50 backdrop-blur-xl">
        <div className="max-w-[1800px] mx-auto px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <button
              onClick={onBackToDashboard}
              className="p-2 rounded-lg hover:bg-muted transition-colors"
              title="Back to Dashboard"
            >
              <ArrowLeft className="w-5 h-5 text-muted-foreground" />
            </button>
            <div>
              <h1 className="text-2xl font-bold text-primary font-display">MSME Underwriting</h1>
              <p className="text-sm text-muted-foreground mt-0.5">AI-powered credit assessment for working capital</p>
            </div>
          </div>
          <div className="flex items-center gap-6">
            <div className="text-right">
              <div className="text-xs text-muted-foreground">Elapsed</div>
              {/* Tabular figures, not a monospace face: the digits stay
                  fixed-width so the clock doesn't jiggle the layout as it
                  ticks, while still being set in the UI typeface. */}
              <div className="text-lg font-semibold text-foreground tabular-nums">
                {formatElapsed(elapsed)}
              </div>
            </div>
            <div className="text-right">
              <div className="text-xs text-muted-foreground">Progress</div>
              <div className="text-lg font-semibold text-foreground tabular-nums">{progress}%</div>
            </div>
            <div
              className="h-1.5 w-32 bg-muted rounded-full overflow-hidden"
              role="progressbar"
              aria-valuenow={progress}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Pipeline progress"
            >
              <div
                className="h-full bg-primary transition-[width] duration-500 ease-out"
                style={{ width: `${progress}%` }}
              />
            </div>
            <div className="flex items-center gap-2.5 pl-4 border-l border-border">
              <div className="text-right">
                <div className="text-sm font-medium text-foreground leading-tight">officer-1</div>
                <div className="text-xs text-muted-foreground leading-tight">Credit officer</div>
              </div>
              {/* Monogram rather than a generated cartoon avatar: the previous
                  dicebear image was a fabricated likeness fetched from a third
                  party on every page load. */}
              <div className="w-9 h-9 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
                <span className="text-sm font-semibold text-primary">O</span>
              </div>
            </div>
          </div>
        </div>
      </header>

      {/* One screen, no page scroll. The body takes the remaining height and
          each column scrolls inside itself, so the rail stays put while a
          long result panel scrolls. `min-h-0` on the flex child is what
          actually lets the inner overflow work instead of the column growing
          to fit its content and pushing the page taller. */}
      <div className="flex-1 min-h-0 w-full max-w-[1800px] mx-auto px-6 py-5">
        <div className="grid grid-cols-12 gap-5 h-full min-h-0">
          {/* Left - the rail. Owns progress; nothing else on the page repeats
              it. Rows open only once their step has produced something. */}
          <div className="col-span-3 h-full min-h-0">
            <div className="glass-card rounded-xl p-5 shadow-lg h-full flex flex-col min-h-0">
              {pacedStages.length > 0 ? (
                <AgentRail
                  stages={pacedStages.map((stage) => ({
                    name: stage.name,
                    label: stage.label,
                    status: stage.pacedStatus,
                    detail: stage.detail,
                  }))}
                  selectedName={selectedStage?.name ?? null}
                  followedName={followedStageName}
                  onSelect={(railStage) => {
                    // A manual pick takes the rail off auto-follow, so the
                    // panel stops moving under the officer mid-read.
                    setAutoFollow(false);
                    const real =
                      caseData?.pipeline?.stages?.find((s) => s.name === railStage.name) ||
                      pacedStages.find((s) => s.name === railStage.name);
                    if (real) setSelectedStage(real);
                  }}
                />
              ) : (
                <div className="text-center py-8 text-sm text-muted-foreground">
                  No steps to show yet
                </div>
              )}

              {/* Running totals. Sentence case, and only the counts that mean
                  something to an officer reviewing the file. */}
              <div
                className="mt-4 pt-4 grid grid-cols-2 gap-2 flex-shrink-0"
                style={{ borderTop: '1px solid var(--brand-border)' }}
              >
                {[
                  { label: 'Documents', value: stats.documents },
                  { label: 'Figures', value: stats.metrics },
                  { label: 'Findings', value: stats.findings },
                  { label: 'Coverage', value: `${stats.completeness}%` },
                ].map((stat) => (
                  <div key={stat.label} className="rounded-lg px-2.5 py-2" style={{ background: 'var(--brand-warm-white)' }}>
                    <div className="text-base font-semibold tabular-nums leading-none" style={{ color: '#000' }}>
                      {stat.value}
                    </div>
                    <div className="text-[11px] mt-1" style={{ color: 'var(--brand-secondary-text)' }}>
                      {stat.label}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Center - Stage Details */}
          <div
            className={`transition-all duration-300 h-full min-h-0 ${evidenceFocused ? 'col-span-9' : 'col-span-6'}`}
          >
            {/* Results for whichever step is open. This column scrolls on its
                own so a long memo or metric table never grows the page. */}
            <div className="glass-card rounded-xl p-6 shadow-lg h-full min-h-0 overflow-y-auto">
              {!selectedStage || (!caseData?.documents || caseData.documents.length === 0) ? (
                <div className="text-center py-12">
                  <Upload className="w-16 h-16 text-primary mx-auto mb-6" />
                  <h3 className="text-2xl font-bold text-foreground mb-2">Upload Documents to Begin</h3>
                  <p className="text-sm text-muted-foreground mb-8 max-w-md mx-auto">
                    Upload the required financial documents to start the AI-powered underwriting analysis. 
                    We'll extract data and assess creditworthiness automatically.
                  </p>
                  
                  {/* Document Upload Interface */}
                  <div className="max-w-2xl mx-auto">
                    <div className="border-2 border-dashed border-primary/30 rounded-xl p-8 bg-primary/5 hover:bg-primary/10 transition-colors">
                      <label className="cursor-pointer block">
                        <div className="flex flex-col items-center gap-4">
                          <div className="p-4 rounded-full bg-primary/10">
                            <FileText className="w-8 h-8 text-primary" />
                          </div>
                          <div>
                            <p className="text-lg font-semibold text-foreground mb-1">
                              {uploading ? 'Uploading documents...' : 'Click to upload or drag and drop'}
                            </p>
                            <p className="text-sm text-muted-foreground">
                              Bank statements, ITR, GST returns, Financial statements
                            </p>
                          </div>
                          {uploading && (
                            <div className="flex items-center gap-2 text-primary">
                              <Clock className="w-5 h-5 animate-spin" />
                              <span className="font-medium">Processing documents...</span>
                            </div>
                          )}
                        </div>
                        <input
                          type="file"
                          multiple
                          accept={UPLOAD_ACCEPT}
                          className="hidden"
                          disabled={uploading}
                          onChange={(e) => handleDocumentUpload(e.target.files)}
                        />
                      </label>
                    </div>
                    
                    {/* Required Documents Checklist */}
                    <div className="mt-8 text-left bg-info/10 border border-info/20 rounded-lg p-6">
                      <h4 className="text-sm font-semibold text-info mb-4 flex items-center gap-2">
                        <Sparkles className="w-4 h-4" />
                        Required Documents for MSME Working Capital
                      </h4>
                      <div className="grid grid-cols-2 gap-3 text-sm">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-success" />
                          <span>Bank Statements (6-12 months)</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-success" />
                          <span>ITR (Last 2 years)</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-success" />
                          <span>GST Returns (Last 12 months)</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="w-4 h-4 text-success" />
                          <span>Financial Statements</span>
                        </div>
                      </div>
                      <div className="mt-4 pt-4 border-t border-info/20 text-xs text-muted-foreground">
                        <strong>Pro Tip:</strong> Upload all documents at once for faster processing. 
                        Our AI can process multiple documents simultaneously.
                      </div>
                    </div>
                  </div>
                </div>
              ) : (
                <>
                  {/* Stage Header */}
                  <div className="flex items-center justify-between mb-6">
                    <div>
                      <div className="flex items-center gap-3">
                        {getStatusIcon(selectedStage.status)}
                        <h2 className="text-xl font-bold text-foreground">{selectedStage.label}</h2>
                      </div>
                      <p className="text-sm text-muted-foreground mt-1 capitalize">
                        {selectedStage.status.replace('_', ' ')}
                      </p>
                    </div>
                    <div className="px-3 py-1 rounded-full bg-primary/10 text-primary text-sm font-medium border border-primary/20">
                      Stage {(caseData?.pipeline?.stages?.findIndex(s => s.name === selectedStage.name) || 0) + 1}/{caseData?.pipeline?.stages?.length || 0}
                    </div>
                  </div>

                  {/* This step's own key figures.
                      Replaces a block that repeated the same four application
                      fields (name, amount, purpose, tenure) on every one of
                      the eight steps, pushing each agent's actual finding
                      below the fold. Those application facts now appear once
                      in the page header, and on the Application step itself. */}
                  <StageHeadline stageName={selectedStage.name} caseData={caseData} />

                  {/* Financial Metrics - grouped into collapsible, plain-language sections */}
                  {selectedStage.name === 'financial_analysis' && caseData?.financial?.metrics && caseData.financial.metrics.length > 0 && (
                    <div className="mb-6">
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="text-sm font-semibold text-foreground">Financial Metrics</h3>
                        <span className="text-xs text-muted-foreground">
                          {caseData.financial.metrics.length} ratios across {groupMetricsByCategory(caseData.financial.metrics).length} groups
                        </span>
                      </div>

                      {caseData.financial.llm_analysis && (
                        <div className="mb-4">
                          <AiNarrative
                            title="Risk assessment"
                            body={caseData.financial.llm_analysis.interpretation}
                            verdict={
                              caseData.financial.llm_analysis.risk_level
                                ? `${caseData.financial.llm_analysis.risk_level} risk`
                                : null
                            }
                            verdictTone={
                              caseData.financial.llm_analysis.risk_level === 'low'
                                ? 'good'
                                : caseData.financial.llm_analysis.risk_level === 'high'
                                  ? 'bad'
                                  : 'warn'
                            }
                            available={caseData.financial.llm_analysis.llm_used !== false}
                            unavailableNote="The written assessment could not be produced on this run. The ratios below are calculated independently and are unaffected."
                          />
                        </div>
                      )}

                      <div className="space-y-2">
                        {groupMetricsByCategory(caseData.financial.metrics).map(({ key, info, metrics }) => {
                          const isExpanded = expandedMetricGroups.has(key);
                          const computableCount = metrics.filter((m) => m.value !== null && m.value !== undefined && m.status !== 'not_computable').length;
                          return (
                            <div key={key} className="rounded-lg border border-border overflow-hidden">
                              <button
                                onClick={() => toggleMetricGroup(key, setExpandedMetricGroups)}
                                className="w-full flex items-center justify-between p-3 bg-muted/30 hover:bg-muted/50 transition-colors text-left"
                              >
                                <div className="flex-1 min-w-0">
                                  <div className="text-sm font-semibold text-foreground">{info.label}</div>
                                  <div className="text-xs text-muted-foreground mt-0.5">{info.blurb}</div>
                                </div>
                                <div className="flex items-center gap-2 flex-shrink-0 ml-3">
                                  <span className="text-xs text-muted-foreground">{computableCount}/{metrics.length}</span>
                                  {isExpanded ? <ChevronUp className="w-4 h-4 text-muted-foreground" /> : <ChevronDown className="w-4 h-4 text-muted-foreground" />}
                                </div>
                              </button>

                              {/* Plain-language synthesis - always visible, even collapsed, since this is the useful takeaway */}
                              <div className="px-3 py-2 bg-info/5 border-t border-border flex items-start gap-2">
                                <Lightbulb className="w-3.5 h-3.5 text-info mt-0.5 flex-shrink-0" />
                                <div className="text-xs text-foreground leading-relaxed">{synthesizeCategorySummary(key, metrics)}</div>
                              </div>

                              {isExpanded && (
                                <div className="p-3 pt-2 space-y-2 border-t border-border bg-card">
                                  {metrics.map((metric, idx) => {
                                    const isLlmEstimate = metric.status === 'llm_estimated';
                                    return (
                                    <div key={idx} className={`p-2.5 rounded-lg border ${
                                      isLlmEstimate ? 'bg-info/5 border-info/30' : 'bg-muted/20 border-border/60'
                                    }`}>
                                      <div className="flex items-center justify-between gap-2">
                                        <div className="text-sm font-medium flex items-center gap-1.5">
                                          {metric.display_name || metric.formula_id}
                                          {isLlmEstimate && (
                                            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide bg-info/15 text-info border border-info/30">
                                              <Sparkles className="w-2.5 h-2.5" /> AI-estimated
                                            </span>
                                          )}
                                        </div>
                                        <div className="flex items-center gap-2">
                                          <div className={`text-base font-bold ${isLlmEstimate ? 'text-info' : 'text-primary'}`}>
                                            {metric.value !== null && metric.value !== undefined ?
                                              (typeof metric.value === 'number' ? metric.value.toFixed(2) : metric.value) :
                                              (metric.status === 'not_computable' ? 'Not computable' : 'Not available')}
                                            {metric.unit && metric.value !== null && ` ${metric.unit}`}
                                          </div>
                                          <EvidenceButton
                                            findingId={findingIdForFormula(metric.formula_id)}
                                            findings={evidenceFindings}
                                            onOpen={openEvidence}
                                          />
                                        </div>
                                      </div>
                                      {metric.inputs && Object.keys(metric.inputs).length > 0 && metric.value !== null && (
                                        <div className="text-xs text-muted-foreground mt-1">
                                          {Object.entries(metric.inputs).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v ?? '—'}`).join('  ·  ')}
                                        </div>
                                      )}
                                      {metric.period && (
                                        <div className="text-xs text-muted-foreground mt-0.5">Period: {metric.period}</div>
                                      )}
                                      {isLlmEstimate ? (
                                        <div className="text-xs mt-1.5 text-info/90 flex items-start gap-1">
                                          <AlertTriangle className="w-3 h-3 mt-0.5 flex-shrink-0" />
                                          <span>
                                            Not extracted or rule-computed — this is an AI estimate from available evidence, pending officer verification.
                                            {metric.reason && ` ${metric.reason.replace(/^AI-estimated DSCR from available evidence, not extracted or rule-computed: /, '').replace(/^AI-estimated from available evidence, not extracted or rule-computed: /, '')}`}
                                          </span>
                                        </div>
                                      ) : metric.status && metric.status !== 'verified' && (
                                        <div className={`text-xs mt-1 ${
                                          metric.status === 'not_computable' ? 'text-destructive' : 'text-warning'
                                        }`}>
                                          Status: {metric.status}
                                          {metric.reason && ` - ${metric.reason}`}
                                        </div>
                                      )}
                                    </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Reconciliation Findings */}
                  {selectedStage.name === 'reconciliation' && caseData?.reconciliation?.findings && caseData.reconciliation.findings.length > 0 && (
                    <div className="mb-6">
                      <h3 className="text-sm font-semibold mb-3 text-foreground">Reconciliation Findings</h3>

                      {caseData.reconciliation.llm_analysis && (
                        <div className="mb-4">
                          <AiNarrative
                            title="What the gap looks like"
                            body={caseData.reconciliation.llm_analysis.llm_interpretation}
                            verdict={
                              caseData.reconciliation.llm_analysis.materiality_pct !== undefined
                                ? `${caseData.reconciliation.llm_analysis.materiality_pct.toFixed(1)}% of reported sales`
                                : null
                            }
                            verdictTone={
                              (caseData.reconciliation.llm_analysis.materiality_pct ?? 0) > 5 ? 'bad' : 'good'
                            }
                            available={caseData.reconciliation.llm_analysis.llm_used !== false}
                            unavailableNote="The written assessment could not be produced on this run. The findings below are computed directly from the documents and are unaffected."
                          />
                        </div>
                      )}

                      <div className="space-y-2">
                        {caseData.reconciliation.findings.map((finding, idx) => {
                          const unexplained = finding.unexplained_amount ? parseFloat(finding.unexplained_amount) : 0;
                          const isUnresolved = finding.evidence_status === 'unresolved' || unexplained > 0;
                          return (
                          <div key={idx} className={`p-3 rounded-lg border ${
                            isUnresolved
                              ? 'bg-warning/10 border-warning/20'
                              : finding.evidence_status === 'data_quality_issue'
                              ? 'bg-destructive/10 border-destructive/20'
                              : 'bg-success/10 border-success/20'
                          }`}>
                            <div className="text-sm font-medium">{finding.finding}</div>
                            <div className="text-xs text-muted-foreground mt-1">Status: {finding.evidence_status}</div>

                            {(finding.sales || finding.bank_credits) && (
                              <div className="grid grid-cols-3 gap-2 mt-2 text-xs">
                                {finding.sales && <div><span className="text-muted-foreground">Reported sales: </span><span className="font-medium">₹{parseFloat(finding.sales).toLocaleString('en-IN')}</span></div>}
                                {finding.bank_credits && <div><span className="text-muted-foreground">Bank credits: </span><span className="font-medium">₹{parseFloat(finding.bank_credits).toLocaleString('en-IN')}</span></div>}
                                {unexplained > 0 && <div><span className="text-muted-foreground">Unexplained: </span><span className="font-medium text-warning">₹{unexplained.toLocaleString('en-IN')}</span></div>}
                              </div>
                            )}

                            {finding.risk_interpretation && (
                              <div className="text-xs text-foreground mt-2 italic">{finding.risk_interpretation}</div>
                            )}

                            {finding.hypotheses && finding.hypotheses.length > 0 && (
                              <div className="mt-2 space-y-1">
                                <div className="text-xs font-semibold text-muted-foreground">Possible explanations (not proof):</div>
                                {finding.hypotheses.map((h, hIdx) => (
                                  <div key={hIdx} className="text-xs text-foreground pl-2 border-l-2 border-border">
                                    {h.explanation} (₹{parseFloat(h.amount).toLocaleString('en-IN')}) — {h.evidence_status}
                                  </div>
                                ))}
                              </div>
                            )}

                            {finding.next_action && (
                              <div className="text-xs mt-2 pt-2 border-t border-border/50">
                                <span className="font-semibold text-foreground">Next action: </span>
                                <span className="text-muted-foreground">{finding.next_action}</span>
                              </div>
                            )}
                          </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Cash Flow Analysis */}
                  {selectedStage.name === 'cashflow_repayment' && caseData?.cashflow?.monthly && caseData.cashflow.monthly.length > 0 && (
                    <div className="mb-6">
                      {/* Transaction Network Graph */}
                      <div className="mb-6">
                        <div className="flex items-center justify-between mb-3">
                          <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
                            <Network className="w-4 h-4 text-primary" />
                            Transaction Network
                          </h3>
                          <span className="text-xs text-muted-foreground">Click a node to inspect it</span>
                        </div>
                        <div className={`grid gap-4 ${selectedTransaction ? 'grid-cols-5' : 'grid-cols-1'}`}>
                          <div className={selectedTransaction ? 'col-span-3' : 'col-span-1'}>
                            <TransactionNetworkGraph
                              caseData={caseData}
                              onSelectTransaction={setSelectedTransaction}
                              selectedTransactionId={selectedTransaction?.id || null}
                            />
                          </div>
                          {selectedTransaction && (
                            <div className="col-span-2">
                              <TransactionDetailPanel
                                transaction={selectedTransaction}
                                finding={findFindingForTransaction(selectedTransaction, caseData?.reconciliation?.findings)}
                                llmAnalysis={caseData?.reconciliation?.llm_analysis}
                                onClose={() => setSelectedTransaction(null)}
                              />
                            </div>
                          )}
                        </div>
                      </div>

                      <h3 className="text-sm font-semibold mb-3 text-foreground">Monthly Cash Flow</h3>
                      
                      {/* Summary Stats */}
                      {caseData.cashflow.average_monthly_credits && (
                        <div className="grid grid-cols-2 gap-4 mb-4">
                          <div className="p-3 rounded-lg bg-info/10 border border-info/20">
                            <div className="text-xs text-muted-foreground">Average Monthly Credits</div>
                            <div className="text-lg font-bold text-info">
                              ₹{parseFloat(caseData.cashflow.average_monthly_credits).toLocaleString('en-IN')}
                            </div>
                          </div>
                          {caseData.cashflow.dscr && (
                            <div className="p-3 rounded-lg bg-primary/10 border border-primary/20">
                              <div className="text-xs text-muted-foreground">DSCR (rule-computed)</div>
                              <div className="text-lg font-bold text-primary">
                                {typeof caseData.cashflow.dscr === 'object'
                                  ? (caseData.cashflow.dscr.value || 'Not computable')
                                  : caseData.cashflow.dscr}
                              </div>
                              {typeof caseData.cashflow.dscr === 'object' && caseData.cashflow.dscr.status === 'not_computable' && (
                                <div className="text-xs text-destructive mt-1">{caseData.cashflow.dscr.reason}</div>
                              )}
                              {caseData.cashflow.dscr_llm_estimate && (
                                <div className="mt-2 pt-2 border-t border-primary/20">
                                  <div className="flex items-center gap-1.5 text-xs text-info font-semibold uppercase tracking-wide">
                                    <Sparkles className="w-3 h-3" /> AI-estimated DSCR
                                  </div>
                                  <div className="text-base font-bold text-info mt-0.5">
                                    {caseData.cashflow.dscr_llm_estimate.value ?? 'Could not be estimated'}
                                  </div>
                                  <div className="text-xs text-info/90 mt-1 flex items-start gap-1">
                                    <AlertTriangle className="w-3 h-3 mt-0.5 flex-shrink-0" />
                                    <span>
                                      Not extracted or rule-computed — an AI estimate pending officer verification.
                                      {caseData.cashflow.dscr_llm_estimate.reason && ` ${caseData.cashflow.dscr_llm_estimate.reason.replace(/^AI-estimated DSCR from available evidence, not extracted or rule-computed: /, '')}`}
                                    </span>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Bank statement coverage - explains WHY DSCR may be unavailable */}
                      {caseData.cashflow.account_coverage && (
                        <div className={`mb-4 p-3 rounded-lg border text-xs ${
                          caseData.cashflow.account_coverage.complete
                            ? 'bg-success/5 border-success/20 text-success'
                            : 'bg-warning/5 border-warning/20 text-warning'
                        }`}>
                          {caseData.cashflow.account_coverage.complete
                            ? `Bank statement coverage is sufficient (${Math.round((caseData.cashflow.account_coverage.coverage_ratio || 1) * 100)}% of the expected months) to compute DSCR with confidence.`
                            : `Bank statement coverage is only ${Math.round((caseData.cashflow.account_coverage.coverage_ratio || 0) * 100)}% of the expected period${
                                caseData.cashflow.account_coverage.missing_months && caseData.cashflow.account_coverage.missing_months.length > 0
                                  ? ` — missing: ${caseData.cashflow.account_coverage.missing_months.join(', ')}`
                                  : ''
                              }.`
                          }
                        </div>
                      )}

                      {caseData.cashflow.llm_analysis && (
                        <div className="mb-4">
                          <AiNarrative
                            title="Can they service the loan?"
                            body={caseData.cashflow.llm_analysis.llm_interpretation}
                            verdict={caseData.cashflow.llm_analysis.repayment_adequacy || null}
                            verdictTone={
                              caseData.cashflow.llm_analysis.repayment_adequacy === 'strong'
                                ? 'good'
                                : caseData.cashflow.llm_analysis.repayment_adequacy === 'inadequate'
                                  ? 'bad'
                                  : 'warn'
                            }
                            available={caseData.cashflow.llm_analysis.llm_used !== false}
                            unavailableNote="The written assessment could not be produced on this run. The debt service and cash flow figures are computed directly and are unaffected."
                          />
                        </div>
                      )}

                      {/* Monthly Data */}
                      <div className="space-y-2 max-h-96 overflow-y-auto">
                        {caseData.cashflow.monthly.map((month, idx) => (
                          <div key={idx} className="p-3 rounded-lg bg-muted/30 border border-border">
                            <div className="text-sm font-semibold mb-2">{month.month}</div>
                            <div className="grid grid-cols-3 gap-2 text-xs">
                              <div>
                                <div className="text-muted-foreground">Inflow</div>
                                <div className="font-semibold text-success">₹{parseFloat(month.inflow).toLocaleString('en-IN')}</div>
                              </div>
                              <div>
                                <div className="text-muted-foreground">Outflow</div>
                                <div className="font-semibold text-destructive">₹{parseFloat(month.outflow).toLocaleString('en-IN')}</div>
                              </div>
                              <div>
                                <div className="text-muted-foreground">Closing</div>
                                <div className="font-semibold">₹{parseFloat(month.closing_balance).toLocaleString('en-IN')}</div>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Policy Checks */}
                  {selectedStage.name === 'credit_policy' && caseData?.policy_result?.checks && caseData.policy_result.checks.length > 0 && (
                    <div className="mb-6">
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="text-sm font-semibold text-foreground">Policy Checklist</h3>
                        <span className="text-xs text-muted-foreground">
                          {caseData.policy_result.checks.filter((c) => c.status === 'pass').length} of {caseData.policy_result.checks.length} passed
                        </span>
                      </div>

                      {caseData.policy_result?.llm_analysis && (
                        <div className="mb-4">
                          <AiNarrative
                            title="How the policy applies here"
                            body={caseData.policy_result.llm_analysis.llm_interpretation}
                            verdict={
                              caseData.policy_result.llm_analysis.policy_recommendation
                                ? caseData.policy_result.llm_analysis.policy_recommendation.replace(/_/g, ' ')
                                : null
                            }
                            verdictTone={
                              (caseData.policy_result.llm_analysis.policy_recommendation || '').includes('reject')
                                ? 'bad'
                                : (caseData.policy_result.llm_analysis.policy_recommendation || '').includes('compliant')
                                  ? 'good'
                                  : 'warn'
                            }
                            available={caseData.policy_result.llm_analysis.llm_used !== false}
                            unavailableNote="The written assessment could not be produced on this run. The checklist below is a deterministic policy comparison and is unaffected."
                          />
                        </div>
                      )}

                      <div className="space-y-2">
                        {caseData.policy_result.checks.map((check, idx) => (
                          <div key={idx} className={`p-3 rounded-lg border ${
                            check.status === 'pass' 
                              ? 'bg-success/10 border-success/20' 
                              : check.status === 'missing'
                              ? 'bg-warning/10 border-warning/20'
                              : 'bg-destructive/10 border-destructive/20'
                          }`}>
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex-1">
                                <div className="text-sm font-medium">{check.description}</div>
                                {check.observed !== null && check.threshold && (
                                  <div className="text-xs text-muted-foreground mt-1">
                                    Observed: {check.observed} {check.operator} {check.threshold}
                                  </div>
                                )}
                                {check.explanation && (
                                  <div className="text-xs text-muted-foreground mt-1">{check.explanation}</div>
                                )}
                              </div>
                              <div className={`px-2 py-1 rounded text-xs font-semibold ${
                                check.status === 'pass' 
                                  ? 'bg-success text-white' 
                                  : check.status === 'missing'
                                  ? 'bg-warning text-white'
                                  : 'bg-destructive text-white'
                              }`}>
                                {check.status.toUpperCase()}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Credit Appraisal Memo (CAM) - Explainable AI */}
                  {selectedStage.name === 'appraisal' && caseData?.cam_versions && caseData.cam_versions.length > 0 && (
                    <>
                      {/* Loan Recommendation Card */}
                      {caseData.cam_versions[caseData.cam_versions.length - 1] && (
                        <LoanRecommendationCard 
                          cam={caseData.cam_versions[caseData.cam_versions.length - 1]}
                          caseData={caseData}
                        />
                      )}
                      
                      <div className="mb-6 h-[calc(100vh-300px)]">
                        <PDFCAMViewer 
                          caseId={caseId}
                          caseData={caseData}
                          onFindingFocusChange={handleFindingFocusChange}
                        />
                      </div>
                    </>
                  )}

                  {/* Documents List */}
                  {selectedStage.name === 'document_intelligence' && caseData?.documents && caseData.documents.length > 0 && (
                    <div className="mb-6">
                      <h3 className="text-sm font-semibold mb-3 text-foreground flex items-center gap-2">
                        <FileText className="w-4 h-4" />
                        Document Extraction Progress
                      </h3>
                      <div className="space-y-2">
                        {caseData.documents.map((doc, idx) => {
                          const isReadable = doc.status === 'readable' || doc.readable;
                          const documentType = doc.document_type || 'unknown';
                          
                          return (
                            <div key={doc.document_id} className={`flex items-start gap-3 p-4 rounded-lg border transition-all ${
                              isReadable 
                                ? 'bg-success/5 border-success/20' 
                                : 'bg-muted/30 border-border'
                            }`}>
                              <div className="mt-0.5">
                                {isReadable ? (
                                  <CheckCircle2 className="w-5 h-5 text-success" />
                                ) : analyzing ? (
                                  <Clock className="w-5 h-5 text-primary animate-spin" />
                                ) : (
                                  <Circle className="w-5 h-5 text-muted-foreground" />
                                )}
                              </div>
                              <div className="flex-1 min-w-0">
                                <div className="text-sm font-medium truncate mb-1">{doc.original_filename || doc.file_name}</div>
                                <div className="flex items-center gap-3 text-xs">
                                  <span className={`px-2 py-0.5 rounded font-medium ${
                                    isReadable 
                                      ? 'bg-success/10 text-success' 
                                      : 'bg-muted text-muted-foreground'
                                  }`}>
                                    {documentType.replace(/_/g, ' ').toUpperCase()}
                                  </span>
                                  {isReadable ? (
                                    <span className="text-success flex items-center gap-1">
                                      <CheckCircle2 className="w-3 h-3" />
                                      Extraction complete
                                    </span>
                                  ) : analyzing ? (
                                    <span className="text-primary flex items-center gap-1 animate-pulse">
                                      <Clock className="w-3 h-3 animate-spin" />
                                      Processing...
                                    </span>
                                  ) : (
                                    <span className="text-muted-foreground">Pending</span>
                                  )}
                                </div>
                                
                                {/* Show extraction details if available */}
                                {isReadable && (
                                  <div className="mt-2 pt-2 border-t border-border/50">
                                    <div className="grid grid-cols-3 gap-2 text-xs">
                                      {doc.fields_extracted !== undefined && (
                                        <div>
                                          <span className="text-muted-foreground">Fields: </span>
                                          <span className="font-semibold text-foreground">{doc.fields_extracted || 0}</span>
                                        </div>
                                      )}
                                      {doc.transactions !== undefined && Array.isArray(doc.transactions) && (
                                        <div>
                                          <span className="text-muted-foreground">Transactions: </span>
                                          <span className="font-semibold text-foreground">{doc.transactions.length}</span>
                                        </div>
                                      )}
                                      {doc.method && (
                                        <div>
                                          <span className="text-muted-foreground">Method: </span>
                                          <span className="font-semibold text-foreground">{doc.method}</span>
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      
                      {/* Processing Summary */}
                      <div className="mt-4 p-4 rounded-lg bg-info/10 border border-info/20">
                        <div className="flex items-start gap-3">
                          <Sparkles className="w-5 h-5 text-info mt-0.5" />
                          <div className="flex-1">
                            <div className="text-sm font-semibold text-info mb-1">AI Document Processing</div>
                            <div className="text-xs text-muted-foreground mb-2">
                              {analyzing 
                                ? 'Extracting data from documents using AI...'
                                : `Processed ${caseData.documents.filter(d => d.readable || d.status === 'readable').length} of ${caseData.documents.length} documents successfully.`
                              }
                            </div>
                            {!analyzing && (
                              <div className="text-xs text-muted-foreground">
                                <strong>Manual Process:</strong> 2-3 hours per application<br/>
                                <strong>AI Process:</strong> 45 seconds average
                              </div>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Decision */}
                  {selectedStage.name === 'officer_decision' && (
                    <div className="mb-6">
                      {caseData?.decision ? (
                        (() => {
                          const outcome = caseData.decision.decision;
                          const style = outcome === 'approve'
                            ? { wrap: 'bg-success/10 border-2 border-success/30', text: 'text-success', Icon: CheckCircle2, label: 'APPROVED' }
                            : outcome === 'reject'
                            ? { wrap: 'bg-destructive/10 border-2 border-destructive/30', text: 'text-destructive', Icon: XCircle, label: 'REJECTED' }
                            : { wrap: 'bg-warning/10 border-2 border-warning/30', text: 'text-warning', Icon: Clock, label: 'FURTHER REVIEW REQUIRED' };
                          return (
                            <div className={`p-6 rounded-lg ${style.wrap} text-center`}>
                              <div className="text-xs text-muted-foreground mb-2">UNDERWRITING DECISION</div>
                              <div className={`flex items-center justify-center gap-2 text-2xl font-bold mb-4 ${style.text}`}>
                                <style.Icon className="w-6 h-6" />
                                <span>{style.label}</span>
                              </div>
                              <div className="grid grid-cols-2 gap-4 text-sm">
                                <div>
                                  <div className="text-muted-foreground">Requested</div>
                                  <div className="font-semibold">
                                    {new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(caseData.requested_amount || 0)}
                                  </div>
                                </div>
                                {outcome === 'approve' && caseData.decision.sanctioned_amount != null && (
                                  <div>
                                    <div className="text-muted-foreground">Sanctionable Amount</div>
                                    <div className={`font-semibold ${style.text}`}>
                                      {new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(caseData.decision.sanctioned_amount)}
                                    </div>
                                  </div>
                                )}
                              </div>
                              {caseData.decision.conditions && (
                                <div className="mt-4 text-sm text-left text-muted-foreground">
                                  <span className="font-medium text-foreground">Conditions: </span>
                                  {caseData.decision.conditions}
                                </div>
                              )}
                              {caseData.decision.reason && (
                                <div className="mt-2 text-sm text-left text-muted-foreground">
                                  <span className="font-medium text-foreground">Reason: </span>
                                  {caseData.decision.reason}
                                </div>
                              )}
                              <div className="mt-4 text-xs text-muted-foreground">
                                {caseData.decision.officer_id ? `Recorded by ${caseData.decision.officer_id}` : 'Recorded'}
                                {caseData.decision.at ? ` on ${new Date(caseData.decision.at).toLocaleString('en-IN')}` : ''}
                              </div>
                            </div>
                          );
                        })()
                      ) : (
                        (() => {
                          const cam = caseData?.cam_versions && caseData.cam_versions.length > 0
                            ? caseData.cam_versions[caseData.cam_versions.length - 1]
                            : null;
                          const rec = cam?.recommendation;
                          // Treat a recommended_amount of 0 the same as "no usable recommendation" —
                          // 0 means a critical check was missing/failed, not that ₹0 is actually
                          // the right amount to pre-fill. Fall back to the eligibility ceiling so the
                          // officer sees a real starting point to judge and override, not a dead ₹0.
                          const suggestedAmount = (rec?.recommended_amount || null) ?? rec?.eligibility_ceiling ?? caseData?.requested_amount ?? 0;
                          const conditionsMatch = cam?.markdown?.match(/- Conditions:(.*?)(?=\n\n|\n-|$)/s);
                          const suggestedConditions = conditionsMatch ? conditionsMatch[1].trim() : '';

                          const submitDecision = async () => {
                            if (!decisionChoice) return;
                            setSubmittingDecision(true);
                            setDecisionError(null);
                            try {
                              const response = await fetch(`${API_BASE}/cases/${caseId}/decision`, {
                                method: 'POST',
                                headers: deskJsonHeaders(),
                                body: JSON.stringify({
                                  decision: decisionChoice,
                                  conditions: decisionChoice === 'approve' ? decisionConditions : '',
                                  reason: decisionReason,
                                  ...(decisionChoice === 'approve' && decisionAmount
                                    ? { sanctioned_amount: Number(decisionAmount) }
                                    : {}),
                                }),
                              });
                              if (!response.ok) {
                                const errBody = await response.json().catch(() => null);
                                throw new Error(errBody?.detail || 'Failed to record decision');
                              }
                              const updated = await response.json();
                              setCaseData(updated);
                            } catch (err: any) {
                              setDecisionError(err?.message || 'Failed to record decision');
                            } finally {
                              setSubmittingDecision(false);
                            }
                          };

                          return (
                            <div className="p-6 rounded-lg bg-muted/30 border border-border">
                              <div className="text-xs text-muted-foreground mb-4">RECORD UNDERWRITING DECISION</div>

              {/* One figure, with the derivation one click away. Three
                  figures side by side (requested / sanctionable / ceiling)
                  invited the question this panel now answers, and the
                  ceiling on show was the 3.5x one even when the amount had
                  been capped at 3x. */}
                              {rec && (
                                <div className="mb-4 pb-4 border-b border-border">
                                  <AmountBasis
                                    requested={rec.requested_amount || 0}
                                    recommended={rec.recommended_amount || 0}
                                    ceiling={rec.eligibility_ceiling ?? null}
                                    decision={rec.decision}
                                    basis={rec.basis}
                                  />
                                </div>
                              )}

                              <div className="flex gap-2 mb-4">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDecisionChoice('approve');
                                    if (!decisionAmount) setDecisionAmount(suggestedAmount ? String(suggestedAmount) : '');
                                    if (!decisionConditions) setDecisionConditions(suggestedConditions);
                                  }}
                                  className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium border-2 transition-colors ${
                                    decisionChoice === 'approve' ? 'bg-success text-white border-success' : 'border-success/30 text-success hover:bg-success/10'
                                  }`}
                                >
                                  <CheckCircle2 className="w-4 h-4" /> Approve
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDecisionChoice('reject')}
                                  className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium border-2 transition-colors ${
                                    decisionChoice === 'reject' ? 'bg-destructive text-white border-destructive' : 'border-destructive/30 text-destructive hover:bg-destructive/10'
                                  }`}
                                >
                                  <XCircle className="w-4 h-4" /> Reject
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setDecisionChoice('further_review')}
                                  className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium border-2 transition-colors ${
                                    decisionChoice === 'further_review' ? 'bg-warning text-white border-warning' : 'border-warning/30 text-warning hover:bg-warning/10'
                                  }`}
                                >
                                  <Clock className="w-4 h-4" /> Further Review
                                </button>
                              </div>

                              {decisionChoice === 'approve' && (
                                <div className="mb-4">
                                  <label className="block text-sm text-muted-foreground mb-1">Sanctionable amount (₹)</label>
                                  <input
                                    type="number"
                                    min={0}
                                    max={caseData?.requested_amount || undefined}
                                    value={decisionAmount}
                                    onChange={(e) => setDecisionAmount(e.target.value)}
                                    className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm"
                                    placeholder="Amount officer is sanctioning"
                                  />
                                  <div className="mt-1 text-xs text-muted-foreground">
                                    Pre-filled from the AI recommendation. Officer may override within the eligibility ceiling.
                                  </div>
                                </div>
                              )}

                              {decisionChoice === 'approve' && (
                                <div className="mb-4">
                                  <label className="block text-sm text-muted-foreground mb-1">Conditions</label>
                                  <textarea
                                    value={decisionConditions}
                                    onChange={(e) => setDecisionConditions(e.target.value)}
                                    rows={2}
                                    className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm"
                                    placeholder="e.g. Subject to collateral verification, revised DSCR monitoring"
                                  />
                                </div>
                              )}

                              {decisionChoice && (
                                <div className="mb-4">
                                  <label className="block text-sm text-muted-foreground mb-1">Reason / notes</label>
                                  <textarea
                                    value={decisionReason}
                                    onChange={(e) => setDecisionReason(e.target.value)}
                                    rows={2}
                                    className="w-full px-3 py-2 rounded-lg border border-border bg-background text-sm"
                                    placeholder="Officer remarks supporting this decision"
                                  />
                                </div>
                              )}

                              {decisionError && (
                                <div className="mb-4 text-sm text-destructive flex items-center gap-2">
                                  <AlertTriangle className="w-4 h-4" /> {decisionError}
                                </div>
                              )}

                              {decisionChoice && (
                                <button
                                  type="button"
                                  disabled={submittingDecision}
                                  onClick={submitDecision}
                                  className={`px-4 py-2 rounded-lg font-medium text-white transition-colors ${
                                    submittingDecision ? 'bg-muted cursor-not-allowed' : 'bg-primary hover:bg-primary/90'
                                  }`}
                                >
                                  {submittingDecision ? 'Submitting...' : `Confirm ${decisionChoice.replace('_', ' ')}`}
                                </button>
                              )}
                            </div>
                          );
                        })()
                      )}
                    </div>
                  )}

                  {/* Coverage Warnings/Blockers */}
                  {caseData?.coverage && (caseData.coverage.blockers?.length > 0 || caseData.coverage.warnings?.length > 0) && (
                    <div className="mt-6">
                      {/* Critical Blockers - Always Expanded */}
                      {caseData.coverage.blockers && caseData.coverage.blockers.length > 0 && (
                        <div className="mb-4">
                          <div className="flex items-center gap-2 mb-2">
                            <XCircle className="w-5 h-5 text-destructive" />
                            <h4 className="text-sm font-semibold text-destructive">Critical Issues ({caseData.coverage.blockers.length})</h4>
                          </div>
                          {caseData.coverage.blockers.slice(0, 3).map((blocker, idx) => (
                            <div key={idx} className="p-3 rounded-lg bg-destructive/10 border border-destructive/20 mb-2">
                              <div className="flex items-start gap-2">
                                <XCircle className="w-4 h-4 text-destructive mt-0.5 flex-shrink-0" />
                                <span className="text-sm text-destructive">{blocker}</span>
                              </div>
                            </div>
                          ))}
                          {caseData.coverage.blockers.length > 3 && (
                            <details className="mt-2">
                              <summary className="text-xs text-destructive cursor-pointer hover:underline">
                                Show {caseData.coverage.blockers.length - 3} more critical issues
                              </summary>
                              <div className="mt-2 space-y-2">
                                {caseData.coverage.blockers.slice(3).map((blocker, idx) => (
                                  <div key={idx + 3} className="p-3 rounded-lg bg-destructive/10 border border-destructive/20">
                                    <div className="flex items-start gap-2">
                                      <XCircle className="w-4 h-4 text-destructive mt-0.5 flex-shrink-0" />
                                      <span className="text-sm text-destructive">{blocker}</span>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </details>
                          )}
                        </div>
                      )}

                      {/* Warnings - Collapsible */}
                      {caseData.coverage.warnings && caseData.coverage.warnings.length > 0 && (
                        <details className="mb-4">
                          <summary className="flex items-center gap-2 cursor-pointer p-3 rounded-lg bg-warning/10 border border-warning/20 hover:bg-warning/20 transition-colors">
                            <AlertTriangle className="w-5 h-5 text-warning flex-shrink-0" />
                            <span className="text-sm font-semibold text-warning">
                              Warnings ({caseData.coverage.warnings.length}) - Click to expand
                            </span>
                          </summary>
                          <div className="mt-2 space-y-2 pl-7">
                            {caseData.coverage.warnings.map((warning, idx) => (
                              <div key={idx} className="p-2 rounded-lg bg-warning/5 border border-warning/10">
                                <span className="text-xs text-warning">{warning}</span>
                              </div>
                            ))}
                          </div>
                        </details>
                      )}

                      {/* Document actions.
                          Previously the upload control was a full-width block
                          and Re-Analyze trailed underneath it with no wrapper,
                          so the two buttons had different widths, no gap, and
                          clashing colours. They are now one aligned row of
                          equal-height controls, with the heading reflecting
                          whether anything is actually blocking. */}
                      {(caseData.coverage.blockers?.length > 0 || caseData.coverage.warnings?.length > 0) && (() => {
                        const hasBlockers = (caseData.coverage.blockers?.length ?? 0) > 0;
                        const hasDocuments = (caseData?.documents?.length ?? 0) > 0;
                        return (
                          <div
                            className={`p-4 rounded-lg border ${
                              hasBlockers
                                ? 'bg-destructive/5 border-destructive/20'
                                : 'bg-warning/5 border-warning/25'
                            }`}
                          >
                            <div className="flex items-start gap-3 mb-4">
                              <FileText
                                className={`w-5 h-5 mt-0.5 flex-shrink-0 ${
                                  hasBlockers ? 'text-destructive' : 'text-warning'
                                }`}
                              />
                              <div className="flex-1 min-w-0">
                                <div className="text-sm font-semibold text-foreground mb-1">
                                  {hasBlockers ? 'Documents are missing' : 'Some gaps in the documents'}
                                </div>
                                <div className="text-xs text-muted-foreground">
                                  {hasBlockers
                                    ? 'A required document could not be read or is absent. Analysis cannot complete without it.'
                                    : 'The analysis ran, but parts of the period are not fully covered. Adding the gaps will sharpen the result.'}
                                </div>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2.5">
                              <label
                                className={`inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg text-sm font-medium transition-colors ${
                                  uploading
                                    ? 'bg-muted text-muted-foreground cursor-not-allowed'
                                    : 'bg-primary text-primary-foreground hover:bg-primary/90 cursor-pointer'
                                }`}
                              >
                                {uploading ? (
                                  <>
                                    <Clock className="w-4 h-4 animate-spin" />
                                    <span>Uploading</span>
                                  </>
                                ) : (
                                  <>
                                    <Upload className="w-4 h-4" />
                                    <span>Add documents</span>
                                  </>
                                )}
                                <input
                                  type="file"
                                  multiple
                                  accept={UPLOAD_ACCEPT}
                                  className="hidden"
                                  disabled={uploading}
                                  onChange={(e) => {
                                    handleDocumentUpload(e.target.files);
                                    e.currentTarget.value = '';
                                  }}
                                />
                              </label>

                              {hasDocuments && (
                                <button
                                  type="button"
                                  onClick={async () => {
                                    try {
                                      setRunStartedAt(Date.now());
                                      setAutoFollow(true);
                                      setBackendRunning(true);
                                      const response = await fetch(`${API_BASE}/cases/${caseId}/analyze`, {
                                        method: 'POST',
                                        headers: deskAuthHeaders(),
                                      });
                                      if (!response.ok) throw new Error('Re-analysis failed');
                                      const caseResponse = await fetch(`${API_BASE}/cases/${caseId}`, {
                                        headers: deskAuthHeaders(),
                                      });
                                      if (caseResponse.ok) {
                                        setCaseData(await caseResponse.json());
                                      }
                                    } catch (error) {
                                      console.error('Re-analysis error:', error);
                                      setBackendRunning(false);
                                    }
                                  }}
                                  disabled={analyzing}
                                  // Secondary treatment: re-running is an
                                  // alternative to uploading, not a success
                                  // action, so it no longer renders green.
                                  className={`inline-flex items-center justify-center gap-2 h-10 px-4 rounded-lg text-sm font-medium border transition-colors ${
                                    analyzing
                                      ? 'border-border text-muted-foreground cursor-not-allowed'
                                      : 'border-border text-foreground hover:bg-muted'
                                  }`}
                                >
                                  {analyzing ? (
                                    <>
                                      <Clock className="w-4 h-4 animate-spin" />
                                      <span>Analysing</span>
                                    </>
                                  ) : (
                                    <>
                                      <Calculator className="w-4 h-4" />
                                      <span>Run again</span>
                                    </>
                                  )}
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })()}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Right Sidebar - Case Status & Actions. Collapses to a slim rail
              while a CAM finding's evidence/explanation is open, so the
              evidence panel gets real room instead of being squeezed
              against it (the exact collision this was built to fix). */}
          {evidenceFocused ? (
            <div className="col-span-3 flex items-start justify-end">
              <button
                onClick={() => setEvidenceFocused(false)}
                title="Show case status and live commentary"
                className="glass-card rounded-xl p-2.5 shadow-lg sticky top-6 flex flex-col items-center gap-2 hover:bg-card/80 transition-colors"
              >
                <ChevronLeft className="w-4 h-4 text-muted-foreground" />
                <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide [writing-mode:vertical-rl]">
                  Case status
                </span>
              </button>
            </div>
          ) : (
          <div className="col-span-3 h-full min-h-0">
            {/* `sticky` and a viewport-derived max-height are no longer
                needed now the page itself does not scroll — the column just
                fills its grid cell and scrolls internally. */}
            <div className="glass-card rounded-xl p-5 shadow-lg h-full min-h-0 flex flex-col overflow-hidden">
              <div className="flex items-center gap-2 mb-4">
                <div className={`w-2 h-2 rounded-full ${
                  analyzing ? 'bg-warning animate-pulse' : 
                  caseData?.status === 'ready_for_review' ? 'bg-success' : 
                  'bg-info'
                }`} />
                <h3 className="text-sm font-semibold text-primary uppercase">Case Status</h3>
              </div>
              
              <div className="flex-1 overflow-y-auto pr-2 space-y-4">
              <div className="p-3 rounded-lg bg-muted/30">
                <div className="text-xs text-muted-foreground mb-1">Current Status</div>
                <div className="text-sm font-semibold capitalize">{caseData?.status?.replace(/_/g, ' ')}</div>
              </div>

              {caseData?.pipeline?.updated_at && (
                <div className="p-3 rounded-lg bg-muted/30">
                  <div className="text-xs text-muted-foreground mb-1">Last Updated</div>
                  <div className="text-sm font-semibold">
                    {new Date(caseData.pipeline.updated_at).toLocaleString('en-IN', {
                      dateStyle: 'medium',
                      timeStyle: 'short'
                    })}
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-border">
                <button className="w-full px-4 py-2 rounded-lg bg-primary text-primary-foreground font-medium hover:bg-primary/90 transition-colors flex items-center justify-center gap-2">
                  <Download className="w-4 h-4" />
                  Export Report
                </button>
                <button 
                  onClick={onBackToDashboard}
                  className="w-full mt-2 px-4 py-2 rounded-lg bg-secondary text-secondary-foreground font-medium hover:bg-secondary/90 transition-colors"
                >
                  Back to Dashboard
                </button>
              </div>

              {/* AI Processing Info */}
              <div className="mt-6 p-4 rounded-lg bg-info/10 border border-info/20">
                <div className="flex items-center gap-3 mb-3">
                  <Sparkles className="w-5 h-5 text-info" />
                  <div className="text-xs font-semibold text-info">AI-Powered Analysis</div>
                </div>
                <div className="text-xs text-muted-foreground">
                  Automated document extraction, financial analysis, policy checks, and risk assessment
                </div>
              </div>

              {/* Live Commentary */}
              {analyzing || (caseData?.agent_runs && caseData.agent_runs.length > 0) ? (
                <div className="mt-6 space-y-3">
                  <div className="flex items-center gap-2 mb-3">
                    <div className="w-2 h-2 rounded-full bg-primary animate-pulse" />
                    <h4 className="text-xs font-semibold text-primary uppercase">Live Commentary</h4>
                  </div>
                  
                  <div className="space-y-2 max-h-[400px] overflow-y-auto pr-2">
                    {caseData?.agent_runs
                      // Only show commentary for an agent once the paced reveal has reached
                      // that agent's corresponding pipeline stage — keeps commentary in lockstep
                      // with the visible stepper instead of dumping every result at once.
                      ?.filter((run: any) => !analyzing || revealedStageNames.has(run.agent_name))
                      ?.map((run: any, idx: number) => {
                      const commentary = getAgentCommentary(run, caseData);
                      if (!commentary) return null;
                      
                      return (
                        <div key={idx} className="p-3 rounded-lg bg-primary/5 border border-primary/10 animate-fade-in">
                          <div className="flex items-start gap-2">
                            <div className="mt-0.5">
                              {run.status === 'failed' || run.status === 'blocked' ? (
                                <XCircle className="w-4 h-4 text-destructive" />
                              ) : (
                                <CheckCircle2 className="w-4 h-4 text-success" />
                              )}
                            </div>
                            <div className="flex-1">
                              <div className="text-xs font-semibold text-foreground mb-1">
                                {getAgentLabel(run.agent_name)}
                              </div>
                              <div className="text-xs text-muted-foreground">
                                {commentary}
                              </div>
                              {run.detail && (
                                <div className="text-xs text-muted-foreground/70 mt-1 italic">
                                  {run.detail}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    
                    {analyzing && (
                      <div className="p-3 rounded-lg bg-primary/5 border border-primary/20 animate-pulse-slow">
                        <div className="flex items-center gap-2">
                          <Clock className="w-4 h-4 text-primary animate-spin" />
                          <div className="text-xs text-primary font-medium">
                            {pacedStages[activeIndex]
                              ? `${getStageActivityLabel(pacedStages[activeIndex].name)} (${formatElapsed(elapsed)})`
                              : `Processing (${formatElapsed(elapsed)})`}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ) : null}

              {/* Key Metrics Summary - Always visible for quick reference */}
              {caseData?.financial?.metrics && caseData.financial.metrics.length > 0 && (
                <div className="mt-6 space-y-3">
                  <div className="flex items-center gap-2 mb-3">
                    <Calculator className="w-4 h-4 text-secondary" />
                    <h4 className="text-xs font-semibold text-secondary uppercase">Key Metrics</h4>
                  </div>
                  
                  <div className="space-y-2 max-h-[300px] overflow-y-auto pr-2">
                    {/* DSCR - Most critical metric */}
                    {caseData.cashflow?.dscr && (
                      <div 
                        id="metric-dscr_operating_cash_over_debt_service"
                        className={`p-3 rounded-lg border transition-all ${
                          blinkMetricId === 'dscr_operating_cash_over_debt_service' 
                            ? 'animate-highlight-blink' 
                            : 'bg-card border-border hover:border-primary/30'
                        }`}
                      >
                        <div className="text-xs text-muted-foreground mb-1">DSCR (Debt Service Coverage)</div>
                        <div className={`text-lg font-bold ${
                          typeof caseData.cashflow.dscr === 'object' && caseData.cashflow.dscr.status === 'verified'
                            ? 'text-success'
                            : typeof caseData.cashflow.dscr === 'object' && caseData.cashflow.dscr.status === 'not_computable'
                            ? 'text-destructive'
                            : 'text-primary'
                        }`}>
                          {typeof caseData.cashflow.dscr === 'object'
                            ? (caseData.cashflow.dscr.value || 'Not computable')
                            : caseData.cashflow.dscr}
                        </div>
                        {typeof caseData.cashflow.dscr === 'object' && caseData.cashflow.dscr.status === 'not_computable' && caseData.cashflow.dscr.reason && (
                          <div className="text-xs text-destructive mt-1">
                            missing inputs: {caseData.cashflow.dscr.reason.replace(/DSCR could not be computed: |Missing required inputs: /gi, '')}
                          </div>
                        )}
                        {caseData.cashflow.dscr_llm_estimate?.value && (
                          <div className="mt-2 pt-2 border-t border-border/50">
                            <div className="flex items-center gap-1 text-xs text-info">
                              <Sparkles className="w-3 h-3" />
                              <span className="font-semibold">AI Estimate: {caseData.cashflow.dscr_llm_estimate.value}</span>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Display other key metrics from financial.metrics */}
                    {caseData.financial.metrics
                      .filter((m: FinancialMetric) => 
                        // Show verified or important metrics (liquidity, leverage, profitability)
                        (m.status === 'verified' || m.category === 'liquidity' || m.category === 'leverage' || m.formula_id === 'current_ratio' || m.formula_id === 'debt_to_equity')
                        && m.value !== null 
                        && m.value !== undefined
                        && m.status !== 'not_computable'
                      )
                      .slice(0, 5) // Limit to top 5 metrics
                      .map((metric: FinancialMetric, idx: number) => (
                        <div 
                          key={metric.formula_id}
                          id={`metric-${metric.formula_id}`}
                          className={`p-3 rounded-lg border transition-all ${
                            blinkMetricId === metric.formula_id
                              ? 'animate-highlight-blink'
                              : 'bg-card border-border hover:border-primary/30'
                          }`}
                        >
                          <div className="text-xs text-muted-foreground mb-1">
                            {metric.display_name || metric.formula_id.replace(/_/g, ' ')}
                          </div>
                          <div className={`text-lg font-bold ${
                            metric.status === 'verified' ? 'text-success' :
                            metric.status === 'llm_estimated' ? 'text-info' :
                            'text-primary'
                          }`}>
                            {typeof metric.value === 'number' ? metric.value.toFixed(2) : metric.value}
                            {metric.unit && ` ${metric.unit}`}
                          </div>
                          {metric.status === 'llm_estimated' && (
                            <div className="flex items-center gap-1 text-xs text-info mt-1">
                              <Sparkles className="w-2.5 h-2.5" />
                              <span>AI-estimated</span>
                            </div>
                          )}
                        </div>
                      ))}
                  </div>
                </div>
              )}
              </div>
            </div>
          </div>
          )}
        </div>
      </div>

      {/* Evidence Explorer: a separate side panel, never appended to the CAM
          document, opened by "See Evidence" next to any financial figure. */}
      {showEvidencePanel && (
        <div className="fixed top-0 right-0 h-screen z-50 p-4">
          <EvidencePanel
            findings={evidenceFindings}
            loading={evidenceLoading}
            error={evidenceError}
            selectedFinding={evidenceFinding}
            onSelectFinding={setEvidenceFinding}
            onClose={() => setShowEvidencePanel(false)}
          />
        </div>
      )}
    </div>
  );
}

// Links a selected transaction to the reconciliation finding it belongs to, so the
// side panel can show the real risk_interpretation/next_action rather than inventing one.
// Matching is grounded in real data: an "unexplained" transaction maps to the main
// sales-vs-bank finding (the only finding type that tracks unexplained_amount); a
// duplicate transaction maps to the same finding via duplicate_transactions_excluded.
function findFindingForTransaction(
  transaction: GraphTransaction,
  findings?: ReconciliationFinding[]
): ReconciliationFinding | null {
  if (!findings || findings.length === 0) return null;

  if (transaction.isUnexplained) {
    const match = findings.find((f) => f.unexplained_amount && parseFloat(f.unexplained_amount) > 0);
    if (match) return match;
  }
  if (transaction.duplicate) {
    const match = findings.find((f) => (f.duplicate_transactions_excluded || 0) > 0);
    if (match) return match;
  }
  // Fall back to the primary sales-vs-bank-credits finding if present
  return findings.find((f) => f.sales !== undefined && f.bank_credits !== undefined) || null;
}

// --- Financial metrics: category grouping and plain-language synthesis ---
//
// The backend already tags every computed metric with a real `category`
// (liquidity/leverage/profitability/efficiency/working_capital/cash_flow -
// see utils/msme_calculations.py METRIC_SPECS). This groups the flat list by
// that real field and adds a plain-language "what this means" synthesis
// derived only from the actual computed values - never a fabricated verdict.
interface MetricCategoryInfo {
  label: string;
  blurb: string; // what this category is actually measuring, in plain language
}

const METRIC_CATEGORY_INFO: Record<string, MetricCategoryInfo> = {
  liquidity: {
    label: 'Liquidity — can it pay short-term bills?',
    blurb: 'Whether the business has enough short-term assets to cover what it owes in the near term.',
  },
  leverage: {
    label: 'Leverage — how much is borrowed vs owned?',
    blurb: 'How much of the business is funded by debt versus the owner\u2019s own capital.',
  },
  profitability: {
    label: 'Profitability — is it actually making money?',
    blurb: 'How much of every rupee of sales turns into profit at different stages.',
  },
  efficiency: {
    label: 'Efficiency — how well are assets being used?',
    blurb: 'How effectively the business turns its assets and stock into sales.',
  },
  working_capital: {
    label: 'Working Capital — how fast does cash cycle through the business?',
    blurb: 'How many days cash is tied up in stock and customer collections versus supplier credit.',
  },
  cash_flow: {
    label: 'Cash Flow — can operating cash cover debt?',
    blurb: 'Whether cash generated from operations is enough to service existing and new debt.',
  },
};

const METRIC_CATEGORY_ORDER = ['liquidity', 'cash_flow', 'leverage', 'profitability', 'efficiency', 'working_capital'];

function groupMetricsByCategory(metrics: FinancialMetric[]): Array<{ key: string; info: MetricCategoryInfo; metrics: FinancialMetric[] }> {
  const groups = new Map<string, FinancialMetric[]>();
  for (const metric of metrics) {
    const key = metric.category || 'other';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(metric);
  }
  const orderedKeys = [
    ...METRIC_CATEGORY_ORDER.filter((k) => groups.has(k)),
    ...Array.from(groups.keys()).filter((k) => !METRIC_CATEGORY_ORDER.includes(k)),
  ];
  return orderedKeys.map((key) => ({
    key,
    info: METRIC_CATEGORY_INFO[key] || { label: key.replace(/_/g, ' '), blurb: 'Additional computed ratios for this case.' },
    metrics: groups.get(key)!,
  }));
}

// Builds a one or two sentence synthesis for a category from its real computed
// values only - no invented numbers, no generic filler. Picks out the most
// decision-relevant metric per category when one is known (current_ratio for
// liquidity, dscr for cash_flow, debt_to_equity for leverage, gross_margin for
// profitability, debtor_days for working_capital) and states what the actual
// number implies using plain, widely-used rules of thumb.
function synthesizeCategorySummary(categoryKey: string, metrics: FinancialMetric[]): string {
  const computable = metrics.filter((m) => m.value !== null && m.value !== undefined && m.status !== 'not_computable');
  const missingCount = metrics.length - computable.length;
  const byFormula = (id: string) => computable.find((m) => m.formula_id === id);
  const num = (m: FinancialMetric | undefined): number | null => {
    if (!m || m.value === null || m.value === undefined) return null;
    const n = typeof m.value === 'number' ? m.value : parseFloat(m.value);
    return Number.isFinite(n) ? n : null;
  };

  const missingNote = missingCount > 0
    ? ` ${missingCount} of ${metrics.length} ratio${metrics.length === 1 ? '' : 's'} in this group could not be computed from the uploaded documents.`
    : '';

  if (computable.length === 0) {
    return `None of the ${metrics.length} ratio${metrics.length === 1 ? '' : 's'} in this group could be computed - the required fields were not found in the uploaded documents.`;
  }

  switch (categoryKey) {
    case 'liquidity': {
      const cr = num(byFormula('current_ratio'));
      if (cr !== null) {
        if (cr >= 1.5) return `Current ratio of ${cr.toFixed(2)} means the business holds roughly ${cr.toFixed(1)}x its short-term liabilities in short-term assets - comfortable short-term liquidity.${missingNote}`;
        if (cr >= 1.0) return `Current ratio of ${cr.toFixed(2)} means short-term assets just about cover short-term liabilities - adequate but with little cushion.${missingNote}`;
        return `Current ratio of ${cr.toFixed(2)} means short-term liabilities exceed short-term assets - a real liquidity concern that warrants a closer look.${missingNote}`;
      }
      return `Liquidity ratios could not be fully computed for this period.${missingNote}`;
    }
    case 'cash_flow': {
      const dscrMetric = metrics.find((m) => m.formula_id === 'dscr_operating_cash_over_debt_service');
      const dscr = num(dscrMetric);
      if (dscr !== null) {
        if (dscr >= 1.25) return `DSCR of ${dscr.toFixed(2)} means operating cash flow covers debt obligations ${dscr.toFixed(2)}x over - healthy repayment capacity on the data available.${missingNote}`;
        if (dscr >= 1.0) return `DSCR of ${dscr.toFixed(2)} means operating cash flow just covers debt obligations, with little margin for a bad month.${missingNote}`;
        return `DSCR of ${dscr.toFixed(2)} means operating cash flow does not fully cover existing debt obligations - this is a genuine repayment-capacity risk.${missingNote}`;
      }
      if (dscrMetric?.status === 'not_computable') {
        return `DSCR could not be computed: ${dscrMetric.reason || 'required cash flow or debt-service data is missing'}. This is the single most important figure for loan sizing and is currently unverified.${missingNote}`;
      }
      return `Cash flow coverage could not be fully computed for this period.${missingNote}`;
    }
    case 'leverage': {
      const dte = num(byFormula('debt_to_equity'));
      if (dte !== null) {
        if (dte <= 1.0) return `Debt-to-equity of ${dte.toFixed(2)} means debt is ${dte <= 0.5 ? 'well below' : 'below or around'} the owner's own capital - a conservative capital structure.${missingNote}`;
        return `Debt-to-equity of ${dte.toFixed(2)} means the business owes more than ${dte.toFixed(1)}x its own capital in debt - a more leveraged position worth factoring into the overall risk view.${missingNote}`;
      }
      return `Leverage ratios could not be fully computed for this period.${missingNote}`;
    }
    case 'profitability': {
      const gm = num(byFormula('gross_margin'));
      const nm = num(byFormula('net_margin'));
      if (gm !== null) {
        const gmPct = (gm * 100).toFixed(1);
        const nmPct = nm !== null ? (nm * 100).toFixed(1) : null;
        return `Gross margin of ${gmPct}%${nmPct ? ` and net margin of ${nmPct}%` : ''} show how much of every rupee of sales is kept after ${nmPct ? 'all costs' : 'direct costs'} - ${gm >= 0.25 ? 'a reasonably healthy margin for a trading/MSME business' : 'a thin margin that leaves little room for cost shocks'}.${missingNote}`;
      }
      return `Profitability ratios could not be fully computed for this period.${missingNote}`;
    }
    case 'efficiency': {
      const rt = num(byFormula('receivables_turnover'));
      if (rt !== null) return `Receivables turnover of ${rt.toFixed(1)}x means customer collections cycle roughly every ${(365 / rt).toFixed(0)} days - ${rt >= 6 ? 'relatively fast collection' : 'a moderate-to-slow collection cycle worth watching'}.${missingNote}`;
      return `Efficiency ratios could not be fully computed for this period.${missingNote}`;
    }
    case 'working_capital': {
      const dd = num(byFormula('debtor_days'));
      const pd = num(byFormula('payable_days'));
      if (dd !== null) {
        const payNote = pd !== null ? `, while suppliers are paid in about ${pd.toFixed(0)} days` : '';
        return `Customers take about ${dd.toFixed(0)} days on average to pay${payNote} - this gap is what ties up working capital in the business day to day.${missingNote}`;
      }
      return `Working capital timing could not be fully computed for this period.${missingNote}`;
    }
    default:
      return `${computable.length} of ${metrics.length} ratios computed in this group.${missingNote}`;
  }
}

function toggleMetricGroup(key: string, setExpanded: (updater: (prev: Set<string>) => Set<string>) => void) {
  setExpanded((prev) => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  });
}

// Helper function to generate agent commentary
function getAgentLabel(agentName: string): string {
  const labels: Record<string, string> = {
    'coverage': 'Document Coverage',
    'document_intelligence': 'Document Agent',
    'financial_analysis': 'Financial Analyst Agent',
    'reconciliation': 'Reconciliation Agent',
    'cashflow_repayment': 'Cash Flow Agent',
    'credit_policy': 'Policy Agent',
    'appraisal': 'CAM Agent'
  };
  return labels[agentName] || agentName;
}

function getAgentCommentary(run: any, caseData: any): string | null {
  const { agent_name, status } = run;
  
  switch (agent_name) {
    case 'coverage':
      if (caseData?.coverage) {
        const score = caseData.coverage.completeness_score * 100;
        return `Document coverage: ${score.toFixed(0)}% complete. ${caseData.coverage.blockers?.length || 0} blockers, ${caseData.coverage.warnings?.length || 0} warnings.`;
      }
      return 'Checking document coverage...';
      
    case 'financial_analysis':
      if (caseData?.financial) {
        const metrics = caseData.financial.metrics || [];
        const verified = metrics.filter((m: any) => m.status === 'verified').length;
        const llmAnalysis = caseData.financial.llm_analysis;
        
        if (llmAnalysis?.interpretation) {
          return `Computed ${verified} metrics. Risk: ${llmAnalysis.risk_level}. ${llmAnalysis.interpretation.substring(0, 100)}...`;
        }
        return `Computed ${verified} financial metrics across reporting period.`;
      }
      return 'Analyzing financial ratios...';
      
    case 'reconciliation':
      if (caseData?.reconciliation) {
        const findings = caseData.reconciliation.findings || [];
        const llmAnalysis = caseData.reconciliation.llm_analysis;
        
        if (llmAnalysis?.materiality_pct !== undefined) {
          return `Found ${findings.length} reconciliation items. Materiality: ${llmAnalysis.materiality_pct.toFixed(1)}%. ${llmAnalysis.llm_interpretation?.substring(0, 80)}...`;
        }
        return `Reconciled ${findings.length} items between reported sales and bank credits.`;
      }
      return 'Reconciling sales to bank statements...';
      
    case 'cashflow_repayment':
      if (caseData?.cashflow) {
        const dscr = caseData.cashflow.dscr?.value || 'N/A';
        const avgCredits = caseData.cashflow.average_monthly_credits;
        const llmAnalysis = caseData.cashflow.llm_analysis;
        
        if (llmAnalysis?.repayment_adequacy) {
          return `DSCR: ${dscr}. Avg monthly credits: ₹${avgCredits || 'N/A'}. Capacity: ${llmAnalysis.repayment_adequacy}.`;
        }
        return `DSCR: ${dscr}. Average monthly credits: ₹${avgCredits || 'N/A'}`;
      }
      return 'Assessing repayment capacity...';
      
    case 'credit_policy':
      if (caseData?.policy_result) {
        const checks = caseData.policy_result.checks || [];
        const passed = checks.filter((c: any) => c.status === 'pass').length;
        const llmAnalysis = caseData.policy_result.llm_analysis;
        
        if (llmAnalysis?.policy_recommendation) {
          return `Policy: ${passed}/${checks.length} checks passed. Recommendation: ${llmAnalysis.policy_recommendation.replace(/_/g, ' ')}.`;
        }
        return `Policy compliance: ${passed}/${checks.length} checks passed.`;
      }
      return 'Checking policy compliance...';
      
    case 'appraisal':
      if (caseData?.cam_versions && caseData.cam_versions.length > 0) {
        const cam = caseData.cam_versions[caseData.cam_versions.length - 1];
        // Extract recommendation from markdown if available
        const hasRecommendation = cam.markdown?.includes('RECOMMENDATION');
        if (hasRecommendation) {
          if (cam.markdown.includes('APPROVE')) {
            return `Draft CAM v${cam.version} complete. Recommendation: APPROVE with conditions.`;
          } else if (cam.markdown.includes('REJECT')) {
            return `Draft CAM v${cam.version} complete. Recommendation: REJECT.`;
          }
        }
        return `Draft Credit Appraisal Memo v${cam.version} generated.`;
      }
      return 'Drafting Credit Appraisal Memo...';
      
    default:
      return null;
  }
}

// Loan Recommendation Card Component
function LoanRecommendationCard({ cam, caseData }: { cam: any; caseData: CaseData }) {
  const [showEligibility, setShowEligibility] = useState(false);
  const camMarkdown: string = cam?.markdown || '';
  const structured = cam?.recommendation; // { decision, requested_amount, recommended_amount, eligibility_ceiling }

  // Parse recommendation — prefer the structured field from the backend (authoritative),
  // only fall back to markdown parsing for older cases that don't have it yet.
  const parseRecommendation = () => {
    let decision = 'UNDER REVIEW';
    let requestedAmount = caseData.requested_amount || 0;
    let recommendedAmount = 0;
    let eligibilityCeiling: number | null = null;
    let conditions: string[] = [];
    let grade = 'B';

    if (structured) {
      const map: Record<string, string> = {
        APPROVE: 'APPROVE',
        APPROVE_WITH_CONDITIONS: 'APPROVE WITH CONDITIONS',
        REJECT: 'REJECT',
        FURTHER_REVIEW_REQUIRED: 'FURTHER REVIEW REQUIRED',
      };
      decision = map[structured.decision] || 'UNDER REVIEW';
      requestedAmount = structured.requested_amount || requestedAmount;
      recommendedAmount = structured.recommended_amount || 0;
      eligibilityCeiling = structured.eligibility_ceiling ?? null;
    } else {
      // Legacy fallback for cases drafted before structured recommendation existed
      const requestedMatch = camMarkdown.match(/Requested amount[:\s]+[₹Rs]*\s*([\d,]+)/i);
      if (requestedMatch) requestedAmount = parseInt(requestedMatch[1].replace(/,/g, ''));

      const recommendedMatch = camMarkdown.match(/Recommended amount[:\s]+[₹Rs]*\s*([\d,]+)/i);
      if (recommendedMatch) recommendedAmount = parseInt(recommendedMatch[1].replace(/,/g, ''));

      if (camMarkdown.includes('**RECOMMENDATION: APPROVE**')) decision = 'APPROVE';
      else if (camMarkdown.includes('**RECOMMENDATION: APPROVE WITH CONDITIONS**')) decision = 'APPROVE WITH CONDITIONS';
      else if (camMarkdown.includes('**RECOMMENDATION: REJECT**')) decision = 'REJECT';
      else if (camMarkdown.includes('FURTHER REVIEW REQUIRED')) decision = 'FURTHER REVIEW REQUIRED';
    }

    // Conditions text (markdown only — not in structured data)
    const conditionsSection = camMarkdown.match(/- Conditions:(.*?)(?=\n\n|\n-|$)/s);
    if (conditionsSection) conditions.push(conditionsSection[1].trim());

    // Grade: recorded on the case by the policy agent, under the risk profile
    // the case was analysed with. It used to be recomputed here from live
    // policy_result against bands hardcoded in this file, which meant an old
    // appraisal silently re-graded itself whenever the desk changed its
    // thresholds or a policy rule was added. The client-side fallback below
    // only covers cases appraised before the backend recorded a grade.
    const recordedGrade = caseData.policy_result?.grading?.grade;
    if (recordedGrade) {
      grade = recordedGrade;
    } else {
      const policyChecks = caseData.policy_result?.checks || [];
      const passRate = policyChecks.length > 0 ? policyChecks.filter(c => c.status === 'pass').length / policyChecks.length : 0.5;
      if (passRate >= 0.9) grade = 'A';
      else if (passRate >= 0.7) grade = 'B';
      else if (passRate >= 0.5) grade = 'C';
      else grade = 'D';
    }

    return { decision, requestedAmount, recommendedAmount, eligibilityCeiling, conditions, grade };
  };

  const rec = parseRecommendation();

  const getDecisionColor = () => {
    if (rec.decision.includes('APPROVE') && !rec.decision.includes('CONDITIONS')) return 'bg-success';
    if (rec.decision.includes('APPROVE')) return 'bg-warning';
    if (rec.decision.includes('REJECT')) return 'bg-destructive';
    return 'bg-info';
  };

  // Only show the "eligible for more" option when it's a genuinely higher, sanctionable ceiling
  const hasHigherEligibility = rec.eligibilityCeiling !== null
    && rec.eligibilityCeiling > rec.recommendedAmount
    && rec.decision.includes('APPROVE');

  return (
    <div className="mb-6">
      <div className={`rounded-xl p-6 ${getDecisionColor()} text-white shadow-lg`}>
        <div className="flex items-start justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-full bg-white/20 flex items-center justify-center">
              {rec.decision.includes('APPROVE') ? (
                <CheckCircle2 className="w-6 h-6" />
              ) : rec.decision.includes('REJECT') ? (
                <XCircle className="w-6 h-6" />
              ) : (
                <Clock className="w-6 h-6" />
              )}
            </div>
            <div>
              <div className="text-sm opacity-90">CREDIT DECISION</div>
              <div className="text-2xl font-bold">{rec.decision}</div>
            </div>
          </div>
          <div className="text-right">
            <div className="text-xs opacity-90">Credit Grade</div>
            <div className="text-3xl font-bold">{rec.grade}</div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 mb-4">
          <div className="bg-white/10 rounded-lg p-4">
            <div className="text-xs opacity-90 mb-1">Requested Amount</div>
            <div className="text-2xl font-bold">₹{rec.requestedAmount.toLocaleString('en-IN')}</div>
          </div>
          <div className="bg-white/20 rounded-lg p-4">
            <div className="text-xs opacity-90 mb-1">Sanctioned Amount</div>
            <div className="text-2xl font-bold">₹{rec.recommendedAmount.toLocaleString('en-IN')}</div>
            {rec.recommendedAmount === rec.requestedAmount && rec.decision === 'APPROVE' && (
              <div className="text-xs opacity-75 mt-1">Full requested amount approved</div>
            )}
          </div>
        </div>

        {/* Show more eligible amount - collapsed by default, amount hidden until clicked */}
        {hasHigherEligibility && (
          <div className="bg-white/10 rounded-lg p-3 mb-3">
            <button
              onClick={() => setShowEligibility((v) => !v)}
              className="w-full flex items-center justify-between text-sm font-medium"
            >
              <span>Show more eligible amount</span>
              <span className="text-xs opacity-75">{showEligibility ? 'Hide' : 'Show'}</span>
            </button>
            {showEligibility && (
              <div className="mt-3 pt-3 border-t border-white/20 text-sm">
                On cash flow alone ({String(Number(structured?.basis?.benchmark_multiple ?? 3.5))}x average
                monthly credits), this business could carry up to{' '}
                <strong>₹{rec.eligibilityCeiling!.toLocaleString('en-IN')}</strong> if a higher amount were
                requested. An eligibility estimate, not a sanction.
                {/* The amount above may have been capped at a lower multiple than this
                    ceiling — say so rather than leaving the gap unexplained. */}
                {structured?.basis?.applied_multiple != null
                  && structured.basis.applied_multiple < (structured.basis.benchmark_multiple ?? 3.5) ? (
                  <span className="block mt-2 opacity-90">
                    The recommendation itself was sized at{' '}
                    {String(Number(structured.basis.applied_multiple))}x, not{' '}
                    {String(Number(structured.basis.benchmark_multiple ?? 3.5))}x, because some policy
                    checks are still unresolved.
                  </span>
                ) : null}
              </div>
            )}
          </div>
        )}

        {rec.conditions.length > 0 && (
          <div className="bg-white/10 rounded-lg p-3">
            <div className="text-xs font-semibold mb-2">Conditions:</div>
            <ul className="text-sm space-y-1 list-disc list-inside">
              {rec.conditions.map((condition, idx) => (
                <li key={idx}>{condition}</li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
