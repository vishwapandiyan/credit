import { useState, useEffect } from 'react';
import { 
  CheckCircle2, 
  Circle, 
  Clock, 
  AlertTriangle,
  TrendingUp,
  FileText,
  Shield,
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
  Lightbulb
} from 'lucide-react';
import PDFCAMViewer from '../components/PDFCAMViewer';
import TransactionNetworkGraph from '../components/TransactionNetworkGraph';
import TransactionDetailPanel from '../components/TransactionDetailPanel';
import type { GraphTransaction } from '../lib/transactionGraph';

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
  status?: 'pass' | 'fail' | 'warning' | 'verified' | 'provisional' | 'not_computable';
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
    llm_analysis?: {
      llm_interpretation?: string;
      policy_recommendation?: string;
      llm_used?: boolean;
    };
  };
  cam_versions?: CAMVersion[];
  decision?: {
    decision: string;
    recommended_limit?: number;
    comments?: string;
  };
  agent_runs?: Array<{
    agent_name: string;
    status: string;
    detail?: string;
  }>;
}

export default function AgenticUnderwriting({ caseId, onBackToDashboard }: { caseId: string; onBackToDashboard: () => void }) {
  const [caseData, setCaseData] = useState<CaseData | null>(null);
  const [loading, setLoading] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [selectedStage, setSelectedStage] = useState<PipelineStage | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [revealedAgents, setRevealedAgents] = useState<Set<string>>(new Set());
  const [selectedTransaction, setSelectedTransaction] = useState<GraphTransaction | null>(null);
  const [expandedMetricGroups, setExpandedMetricGroups] = useState<Set<string>>(new Set());

  // Helper to map backend status to UI status
  const getStatusIcon = (status: string) => {
    switch (status) {
      case 'complete':
        return <CheckCircle2 className="w-4 h-4 text-success" />;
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

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'complete':
        return 'bg-success/10 border-success/20';
      case 'in_progress':
        return 'bg-primary/10 border-primary/20';
      case 'blocked':
        return 'bg-destructive/10 border-destructive/20';
      case 'waiting':
        return 'bg-muted border-border';
      default:
        return 'bg-muted border-border';
    }
  };

  // Load case data and trigger analysis
  useEffect(() => {
    const loadCaseData = async () => {
      try {
        setLoading(true);
        const response = await fetch(`http://localhost:8000/cases/${caseId}`, {
          headers: {
            'X-Officer-Id': 'officer-1',
            'X-Officer-Role': 'officer',
          }
        });
        const data = await response.json();
        setCaseData(data);
        
        console.log('Case data loaded:', data);
        console.log('Case status:', data.status);
        console.log('Documents:', data.documents);
        
        // Set first stage as selected by default
        if (data.pipeline?.stages?.length > 0) {
          setSelectedStage(data.pipeline.stages[0]);
        }
        
        // Check if we have documents but status is still needs_documents or documents stage is not complete
        const hasDocuments = data.documents && data.documents.length > 0;
        const isAnalyzing = data.status && (
          data.status.includes('analyzing') || 
          data.status === 'needs_documents' ||
          !data.cam_versions ||
          data.cam_versions.length === 0
        );
        const documentStageComplete = data.pipeline?.stages?.find((s: PipelineStage) => s.name === 'document_intelligence')?.status === 'complete';
        
        console.log('Has documents:', hasDocuments);
        console.log('Document stage complete:', documentStageComplete);
        console.log('Is analyzing:', isAnalyzing);
        
        // Trigger analysis if we have documents but analysis hasn't run yet
        if (hasDocuments && (!documentStageComplete || isAnalyzing)) {
          console.log('Triggering analysis...');
          setAnalyzing(true);
          setElapsed(0); // Reset timer when starting analysis
          setRevealedAgents(new Set()); // Reset revealed agents for progressive reveal
          
          // Start polling for real-time updates
          const startTime = Date.now();
          const pollInterval = setInterval(async () => {
            try {
              const pollResponse = await fetch(`http://localhost:8000/cases/${caseId}`, {
                headers: {
                  'X-Officer-Id': 'officer-1',
                  'X-Officer-Role': 'officer',
                }
              });
              const pollData = await pollResponse.json();
              
              // Progressive reveal: Check for newly completed agents
              const completedAgents = pollData.agent_runs?.filter((r: any) => r.status === 'success').map((r: any) => r.agent_name) || [];
              setRevealedAgents((prev) => {
                const updated = new Set(prev);
                completedAgents.forEach((agentName: string) => {
                  if (!prev.has(agentName)) {
                    // New agent completed - reveal with delay
                    setTimeout(() => {
                      setRevealedAgents((p) => new Set([...p, agentName]));
                    }, 2000); // 2 second delay before revealing
                  } else {
                    updated.add(agentName);
                  }
                });
                return updated;
              });
              
              setCaseData(pollData);
              
              // Update elapsed time
              setElapsed(Math.floor((Date.now() - startTime) / 1000));
              
              // Check if analysis is complete
              const isComplete = pollData.status === 'ready_for_review' || 
                                pollData.status === 'analysis_failed' ||
                                pollData.status === 'policy_blocked';
              
              if (isComplete) {
                console.log('Analysis complete, status:', pollData.status);
                clearInterval(pollInterval);
                setAnalyzing(false);
                
                // Select the last completed stage or first stage
                const completedStages = pollData.pipeline?.stages?.filter((s: PipelineStage) => s.status === 'complete') || [];
                if (completedStages.length > 0) {
                  setSelectedStage(completedStages[completedStages.length - 1]);
                }
              }
            } catch (pollError) {
              console.error('Polling error:', pollError);
            }
          }, 2000); // Poll every 2 seconds
          
          // Trigger the actual analysis
          try {
            fetch(`http://localhost:8000/cases/${caseId}/analyze`, {
              method: 'POST',
              headers: {
                'X-Officer-Id': 'officer-1',
                'X-Officer-Role': 'officer',
              }
            }).catch(err => console.error('Analysis trigger failed:', err));
          } catch (analysisError) {
            console.error('Analysis failed:', analysisError);
            setAnalyzing(false);
          }
          
          // Safety: stop polling after 2 minutes
          setTimeout(() => {
            clearInterval(pollInterval);
            setAnalyzing(false);
          }, 120000);
        }
      } catch (error) {
        console.error('Failed to load case:', error);
      } finally {
        setLoading(false);
      }
    };

    loadCaseData();
  }, [caseId]);

  // Timer only runs during analysis
  useEffect(() => {
    if (!analyzing) return; // Don't run timer if not analyzing
    
    const timer = setInterval(() => {
      setElapsed(prev => prev + 0.1);
    }, 100);

    return () => clearInterval(timer);
  }, [analyzing]); // Depend on analyzing state

  // Poll for case updates while analyzing
  useEffect(() => {
    if (!analyzing) return;

    const pollInterval = setInterval(async () => {
      try {
        const response = await fetch(`http://localhost:8000/cases/${caseId}`, {
          headers: {
            'X-Officer-Id': 'officer-1',
            'X-Officer-Role': 'officer',
          }
        });
        const data = await response.json();
        setCaseData(data);
        
        // Check if analysis is complete (document stage should be complete)
        const documentStageComplete = data.pipeline?.stages?.find((s: PipelineStage) => s.name === 'document_intelligence')?.status === 'complete';
        
        if (documentStageComplete) {
          console.log('Analysis completed, stopping polling');
          setAnalyzing(false);
          
          // Update selected stage if needed
          if (data.pipeline?.stages?.length > 0 && !selectedStage) {
            setSelectedStage(data.pipeline.stages[0]);
          }
        }
      } catch (error) {
        console.error('Failed to poll case updates:', error);
      }
    }, 2000); // Poll every 2 seconds

    return () => clearInterval(pollInterval);
  }, [analyzing, caseId, selectedStage]);

  // Calculate progress from pipeline
  const calculateProgress = () => {
    if (!caseData?.pipeline?.stages) return 0;
    const completed = caseData.pipeline.stages.filter(s => s.status === 'complete').length;
    return Math.round((completed / caseData.pipeline.stages.length) * 100);
  };

  const progress = calculateProgress();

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

      const token = sessionStorage.getItem('desk_token');
      const headers: Record<string, string> = {
        'X-Officer-Id': 'officer-1',
        'X-Officer-Role': 'officer',
      };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      const uploadUrl = `http://localhost:8000/cases/${caseId}/documents`;
      console.log('Upload URL:', uploadUrl);
      console.log('Headers:', headers);
      
      const uploadResponse = await fetch(uploadUrl, {
        method: 'POST',
        headers: headers,
        body: formData,
      });

      console.log('Upload response status:', uploadResponse.status);
      console.log('Upload response ok:', uploadResponse.ok);

      if (!uploadResponse.ok) {
        const errorText = await uploadResponse.text();
        console.error('Upload failed with error:', errorText);
        throw new Error(errorText || `Upload failed with status ${uploadResponse.status}`);
      }

      const uploadResult = await uploadResponse.json();
      console.log('Upload successful! Result:', uploadResult);
      console.log('Number of documents uploaded:', uploadResult.documents?.length || 0);
      
      setUploading(false);
      console.log('Triggering analysis...');
      
      // Trigger analysis after upload
      setAnalyzing(true);
      setElapsed(0);
      setRevealedAgents(new Set()); // Reset for progressive reveal
      
      const analyzeResponse = await fetch(`http://localhost:8000/cases/${caseId}/analyze`, {
        method: 'POST',
        headers: {
          'X-Officer-Id': 'officer-1',
          'X-Officer-Role': 'officer',
        }
      });

      console.log('Analyze response status:', analyzeResponse.status);
      
      if (!analyzeResponse.ok) {
        console.error('Analysis trigger failed');
      } else {
        console.log('Analysis triggered successfully');
      }

      console.log('Waiting 2 seconds for analysis to start...');
      await new Promise(resolve => setTimeout(resolve, 2000));

      console.log('Reloading case data...');
      // Reload case data
      const updatedResponse = await fetch(`http://localhost:8000/cases/${caseId}`, {
        headers: {
          'X-Officer-Id': 'officer-1',
          'X-Officer-Role': 'officer',
        }
      });
      const updatedData = await updatedResponse.json();
      console.log('Updated case data received');
      console.log('  Status:', updatedData.status);
      console.log('  Documents count:', updatedData.documents?.length || 0);
      console.log('  Pipeline stages:', updatedData.pipeline?.stages?.length || 0);
      
      setCaseData(updatedData);
      
      if (updatedData.pipeline?.stages?.length > 0) {
        setSelectedStage(updatedData.pipeline.stages[0]);
      }
    } catch (error) {
      console.error('=== Upload error ===');
      console.error('Error type:', typeof error);
      console.error('Error:', error);
      console.error('Error message:', error instanceof Error ? error.message : String(error));
      alert(`Failed to upload documents: ${error instanceof Error ? error.message : String(error)}`);
      setUploading(false);
      setAnalyzing(false);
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
    <div className="min-h-screen bg-gradient-to-br from-background via-primary-light/30 to-secondary-light/20">
      {/* Header */}
      <header className="border-b border-border bg-card/50 backdrop-blur-xl">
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
              <div className="text-lg font-bold text-primary font-mono">{elapsed.toFixed(1)}s</div>
            </div>
            <div className="text-right">
              <div className="text-xs text-muted-foreground">Progress</div>
              <div className="text-lg font-bold text-primary">{progress}%</div>
            </div>
            <div className="h-2 w-32 bg-muted rounded-full overflow-hidden">
              <div 
                className="h-full bg-gradient-to-r from-primary to-secondary transition-all duration-300"
                style={{ width: `${progress}%` }}
              />
            </div>
            <div className="flex items-center gap-2">
              <img 
                src="https://api.dicebear.com/7.x/avataaars/svg?seed=officer" 
                alt="Officer"
                className="w-10 h-10 rounded-full border-2 border-primary/20"
              />
              <div className="text-right">
                <div className="text-sm font-medium">Officer 1</div>
                <div className="text-xs text-muted-foreground">Underwriting</div>
              </div>
            </div>
          </div>
        </div>
      </header>

      <div className="max-w-[1800px] mx-auto px-6 py-6">
        <div className="grid grid-cols-12 gap-6">
          {/* Left Sidebar - Pipeline Stages */}
          <div className="col-span-3">
            <div className="glass-card rounded-xl p-5 shadow-lg">
              <h2 className="text-sm font-semibold text-primary mb-4 flex items-center gap-2">
                <Sparkles className="w-4 h-4" />
                Underwriting Pipeline
              </h2>
              <div className="space-y-2">
                {caseData?.pipeline?.stages?.map((stage, idx) => (
                  <button
                    key={stage.name}
                    onClick={() => setSelectedStage(stage)}
                    disabled={!stage}
                    className={`w-full text-left p-3 rounded-lg border transition-all ${
                      selectedStage?.name === stage.name 
                        ? 'bg-primary/10 border-primary/30' 
                        : getStatusColor(stage.status)
                    } hover:shadow-md`}
                  >
                    <div className="flex items-center gap-3">
                      {getStatusIcon(stage.status)}
                      <div className="flex-1 min-w-0">
                        <div className="font-medium text-sm truncate">{stage.label}</div>
                        <div className="text-xs text-muted-foreground capitalize">{stage.status.replace('_', ' ')}</div>
                      </div>
                    </div>
                  </button>
                )) || (
                  <div className="text-center py-8 text-sm text-muted-foreground">
                    No pipeline stages available
                  </div>
                )}
              </div>

              {/* Stats */}
              <div className="mt-6 pt-6 border-t border-border space-y-3">
                {[
                  { label: 'DOCUMENTS', value: stats.documents, icon: FileText, color: 'text-primary' },
                  { label: 'METRICS', value: stats.metrics, icon: Calculator, color: 'text-secondary' },
                  { label: 'FINDINGS', value: stats.findings, icon: Shield, color: 'text-accent' },
                  { label: 'COMPLETENESS', value: `${stats.completeness}%`, icon: TrendingUp, color: 'text-info' },
                ].map((stat) => (
                  <div key={stat.label} className="flex items-center justify-between p-2 rounded-lg bg-muted/30">
                    <div className="flex items-center gap-2">
                      <stat.icon className={`w-4 h-4 ${stat.color}`} />
                      <span className="text-xs font-medium text-muted-foreground">{stat.label}</span>
                    </div>
                    <span className="text-lg font-bold text-primary">{stat.value}</span>
                  </div>
                ))}
              </div>

              {analyzing && (
                <div className="mt-4 p-3 rounded-lg bg-primary/10 border border-primary/20">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-primary animate-spin" />
                    <span className="text-sm text-primary font-medium">Analysis in progress...</span>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Center - Stage Details */}
          <div className="col-span-6">
            <div className="glass-card rounded-xl p-6 shadow-lg">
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
                          accept=".pdf,.csv,.json,.html,.xml"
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

                  {/* Case Details */}
                  <div className="grid grid-cols-2 gap-4 mb-6 p-4 rounded-lg bg-muted/30">
                    <div>
                      <div className="text-xs text-muted-foreground mb-1">Business Name</div>
                      <div className="font-semibold">{caseData?.business_name || '—'}</div>
                    </div>
                    <div>
                      <div className="text-xs text-muted-foreground mb-1">Working Capital Amount</div>
                      <div className="font-semibold text-primary">
                        {caseData?.requested_amount 
                          ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(caseData.requested_amount)
                          : '—'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-muted-foreground mb-1">Loan Purpose</div>
                      <div className="font-semibold text-sm">{caseData?.purpose || 'Working Capital'}</div>
                    </div>
                    <div>
                      <div className="text-xs text-muted-foreground mb-1">Repayment Tenure</div>
                      <div className="font-semibold">{caseData?.tenure_months || 12} Months</div>
                    </div>
                  </div>

                  {/* Stage Detail */}
                  {selectedStage.detail && (
                    <div className={`mb-6 p-4 rounded-lg border ${
                      selectedStage.status === 'blocked' 
                        ? 'bg-destructive/10 border-destructive/20' 
                        : selectedStage.status === 'complete'
                        ? 'bg-success/10 border-success/20'
                        : 'bg-info/10 border-info/20'
                    }`}>
                      <div className="flex items-start gap-3">
                        {selectedStage.status === 'blocked' && <AlertTriangle className="w-5 h-5 text-destructive mt-0.5" />}
                        {selectedStage.status === 'complete' && <CheckCircle2 className="w-5 h-5 text-success mt-0.5" />}
                        {selectedStage.status === 'waiting' && <Clock className="w-5 h-5 text-info mt-0.5" />}
                        <div className="flex-1">
                          <div className="text-sm font-medium text-foreground">{selectedStage.detail}</div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Financial Metrics - grouped into collapsible, plain-language sections */}
                  {selectedStage.name === 'financial_analysis' && caseData?.financial?.metrics && caseData.financial.metrics.length > 0 && (
                    <div className="mb-6">
                      <div className="flex items-center justify-between mb-3">
                        <h3 className="text-sm font-semibold text-foreground">Financial Metrics</h3>
                        <span className="text-xs text-muted-foreground">
                          {caseData.financial.metrics.length} ratios across {groupMetricsByCategory(caseData.financial.metrics).length} groups
                        </span>
                      </div>

                      {/* AI interpretation - full text, not truncated. Falls back honestly if the LLM call failed. */}
                      {caseData.financial.llm_analysis && (
                        <div className="mb-4 p-3 rounded-lg bg-primary/5 border border-primary/15">
                          <div className="flex items-start gap-2">
                            <Sparkles className="w-4 h-4 text-primary mt-0.5 flex-shrink-0" />
                            <div>
                              <div className="text-xs font-semibold text-primary mb-1 flex items-center gap-2">
                                AI Risk Assessment
                                {caseData.financial.llm_analysis.llm_used !== false && caseData.financial.llm_analysis.risk_level && (
                                  <span className={`px-1.5 py-0.5 rounded text-[10px] uppercase font-bold ${
                                    caseData.financial.llm_analysis.risk_level === 'high' ? 'bg-destructive/15 text-destructive'
                                    : caseData.financial.llm_analysis.risk_level === 'low' ? 'bg-success/15 text-success'
                                    : 'bg-warning/15 text-warning'
                                  }`}>
                                    {caseData.financial.llm_analysis.risk_level} risk
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-foreground leading-relaxed">
                                {caseData.financial.llm_analysis.llm_used === false
                                  ? 'AI interpretation is temporarily unavailable (the model provider was unreachable or rate-limited). The computed ratios above are unaffected - only this narrative summary is missing. Try re-analyzing the case in a few minutes.'
                                  : caseData.financial.llm_analysis.interpretation}
                              </div>
                            </div>
                          </div>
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
                                  {metrics.map((metric, idx) => (
                                    <div key={idx} className="p-2.5 rounded-lg bg-muted/20 border border-border/60">
                                      <div className="flex items-center justify-between">
                                        <div className="text-sm font-medium">{metric.display_name || metric.formula_id}</div>
                                        <div className="text-base font-bold text-primary">
                                          {metric.value !== null && metric.value !== undefined ?
                                            (typeof metric.value === 'number' ? metric.value.toFixed(2) : metric.value) :
                                            'N/A'}
                                          {metric.unit && metric.value !== null && ` ${metric.unit}`}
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
                                      {metric.status && metric.status !== 'verified' && (
                                        <div className={`text-xs mt-1 ${
                                          metric.status === 'not_computable' ? 'text-destructive' : 'text-warning'
                                        }`}>
                                          Status: {metric.status}
                                          {metric.reason && ` - ${metric.reason}`}
                                        </div>
                                      )}
                                    </div>
                                  ))}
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

                      {/* AI interpretation - full text. Falls back honestly if the LLM call failed. */}
                      {caseData.reconciliation.llm_analysis && (
                        <div className="mb-4 p-3 rounded-lg bg-primary/5 border border-primary/15">
                          <div className="flex items-start gap-2">
                            <Sparkles className="w-4 h-4 text-primary mt-0.5 flex-shrink-0" />
                            <div>
                              <div className="text-xs font-semibold text-primary mb-1 flex items-center gap-2">
                                AI Discrepancy Assessment
                                {caseData.reconciliation.llm_analysis.llm_used !== false && caseData.reconciliation.llm_analysis.materiality_pct !== undefined && (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-muted text-muted-foreground">
                                    {caseData.reconciliation.llm_analysis.materiality_pct.toFixed(1)}% of reported sales
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-foreground leading-relaxed">
                                {caseData.reconciliation.llm_analysis.llm_used === false
                                  ? 'AI interpretation is temporarily unavailable (the model provider was unreachable or rate-limited). The findings above are computed directly from the data and are unaffected. Try re-analyzing the case in a few minutes.'
                                  : caseData.reconciliation.llm_analysis.llm_interpretation}
                              </div>
                            </div>
                          </div>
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
                              <div className="text-xs text-muted-foreground">DSCR</div>
                              <div className="text-lg font-bold text-primary">
                                {typeof caseData.cashflow.dscr === 'object' 
                                  ? (caseData.cashflow.dscr.value || 'N/A')
                                  : caseData.cashflow.dscr}
                              </div>
                              {typeof caseData.cashflow.dscr === 'object' && caseData.cashflow.dscr.status === 'not_computable' && (
                                <div className="text-xs text-destructive mt-1">{caseData.cashflow.dscr.reason}</div>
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

                      {/* AI interpretation - full text. Falls back honestly if the LLM call failed. */}
                      {caseData.cashflow.llm_analysis && (
                        <div className="mb-4 p-3 rounded-lg bg-primary/5 border border-primary/15">
                          <div className="flex items-start gap-2">
                            <Sparkles className="w-4 h-4 text-primary mt-0.5 flex-shrink-0" />
                            <div>
                              <div className="text-xs font-semibold text-primary mb-1 flex items-center gap-2">
                                AI Repayment Capacity Assessment
                                {caseData.cashflow.llm_analysis.llm_used !== false && caseData.cashflow.llm_analysis.repayment_adequacy && (
                                  <span className={`px-1.5 py-0.5 rounded text-[10px] uppercase font-bold ${
                                    caseData.cashflow.llm_analysis.repayment_adequacy === 'strong' ? 'bg-success/15 text-success'
                                    : caseData.cashflow.llm_analysis.repayment_adequacy === 'inadequate' ? 'bg-destructive/15 text-destructive'
                                    : 'bg-warning/15 text-warning'
                                  }`}>
                                    {caseData.cashflow.llm_analysis.repayment_adequacy}
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-foreground leading-relaxed">
                                {caseData.cashflow.llm_analysis.llm_used === false
                                  ? 'AI interpretation is temporarily unavailable (the model provider was unreachable or rate-limited). The DSCR and cash flow figures above are computed directly and are unaffected. Try re-analyzing the case in a few minutes.'
                                  : caseData.cashflow.llm_analysis.llm_interpretation}
                              </div>
                            </div>
                          </div>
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

                      {/* AI interpretation - full text. Falls back honestly if the LLM call failed. */}
                      {caseData.policy_result?.llm_analysis && (
                        <div className="mb-4 p-3 rounded-lg bg-primary/5 border border-primary/15">
                          <div className="flex items-start gap-2">
                            <Sparkles className="w-4 h-4 text-primary mt-0.5 flex-shrink-0" />
                            <div>
                              <div className="text-xs font-semibold text-primary mb-1 flex items-center gap-2">
                                AI Policy Interpretation
                                {caseData.policy_result.llm_analysis.llm_used !== false && caseData.policy_result.llm_analysis.policy_recommendation && (
                                  <span className="px-1.5 py-0.5 rounded text-[10px] uppercase font-bold bg-muted text-muted-foreground">
                                    {caseData.policy_result.llm_analysis.policy_recommendation.replace(/_/g, ' ')}
                                  </span>
                                )}
                              </div>
                              <div className="text-xs text-foreground leading-relaxed">
                                {caseData.policy_result.llm_analysis.llm_used === false
                                  ? 'AI interpretation is temporarily unavailable (the model provider was unreachable or rate-limited). The checklist above reflects the real deterministic policy comparison and is unaffected. Try re-analyzing the case in a few minutes.'
                                  : caseData.policy_result.llm_analysis.llm_interpretation}
                              </div>
                            </div>
                          </div>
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
                  {selectedStage.name === 'officer_decision' && caseData?.decision && (
                    <div className="mb-6">
                      <div className="p-6 rounded-lg bg-success/10 border-2 border-success/30 text-center">
                        <div className="text-xs text-muted-foreground mb-2">UNDERWRITING DECISION</div>
                        <div className="text-2xl font-bold text-success mb-4 uppercase">{caseData.decision.decision}</div>
                        {caseData.decision.recommended_limit && (
                          <div className="grid grid-cols-2 gap-4 text-sm">
                            <div>
                              <div className="text-muted-foreground">Requested</div>
                              <div className="font-semibold">
                                {new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(caseData.requested_amount)}
                              </div>
                            </div>
                            <div>
                              <div className="text-muted-foreground">Recommended</div>
                              <div className="font-semibold text-success">
                                {new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(caseData.decision.recommended_limit)}
                              </div>
                            </div>
                          </div>
                        )}
                        {caseData.decision.comments && (
                          <div className="mt-4 text-sm text-left text-muted-foreground">
                            {caseData.decision.comments}
                          </div>
                        )}
                      </div>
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

                      {/* Upload Missing Documents */}
                      {(caseData.coverage.blockers?.length > 0 || caseData.coverage.warnings?.length > 0) && (
                        <div className="p-4 rounded-lg bg-info/10 border border-info/20">
                          <div className="flex items-start gap-3 mb-3">
                            <FileText className="w-5 h-5 text-info mt-0.5 flex-shrink-0" />
                            <div className="flex-1">
                              <div className="text-sm font-semibold text-info mb-1">Upload Missing Documents</div>
                              <div className="text-xs text-muted-foreground">
                                Upload the required documents to continue analysis. Critical documents must be provided.
                              </div>
                            </div>
                          </div>
                          <label className={`flex items-center justify-center gap-2 px-4 py-2 rounded-lg font-medium transition-colors cursor-pointer ${
                            uploading 
                              ? 'bg-muted text-muted-foreground cursor-not-allowed' 
                              : 'bg-primary text-primary-foreground hover:bg-primary/90'
                          }`}>
                            {uploading ? (
                              <>
                                <Clock className="w-4 h-4 animate-spin" />
                                <span>Uploading...</span>
                              </>
                            ) : (
                              <>
                                <Upload className="w-4 h-4" />
                                <span>Upload Documents</span>
                              </>
                            )}
                            <input
                              type="file"
                              multiple
                              className="hidden"
                              disabled={uploading}
                              onChange={(e) => handleDocumentUpload(e.target.files)}
                            />
                          </label>

                          {/* Re-Analyze Button */}
                          {caseData?.documents && caseData.documents.length > 0 && (
                            <button
                              onClick={async () => {
                                try {
                                  setAnalyzing(true);
                                  setElapsed(0);
                                  const response = await fetch(`${import.meta.env.VITE_API_BASE}/cases/${caseId}/analyze`, {
                                    method: 'POST',
                                    headers: {
                                      'X-Officer-Id': 'officer-1',
                                      'X-Officer-Role': 'officer',
                                    },
                                  });
                                  if (!response.ok) throw new Error('Re-analysis failed');
                                  console.log('Re-analysis triggered successfully');
                                  // Reload case data
                                  const caseResponse = await fetch(`${import.meta.env.VITE_API_BASE}/cases/${caseId}`, {
                                    headers: {
                                      'X-Officer-Id': 'officer-1',
                                      'X-Officer-Role': 'officer',
                                    },
                                  });
                                  if (caseResponse.ok) {
                                    const updatedCase = await caseResponse.json();
                                    setCaseData(updatedCase);
                                  }
                                } catch (error) {
                                  console.error('Re-analysis error:', error);
                                  alert('Failed to trigger re-analysis');
                                  setAnalyzing(false);
                                }
                              }}
                              disabled={analyzing}
                              className={`flex items-center gap-2 px-4 py-2 rounded-lg font-medium transition-colors ${
                                analyzing
                                  ? 'bg-muted text-muted-foreground cursor-not-allowed'
                                  : 'bg-success text-white hover:bg-success/90'
                              }`}
                            >
                              {analyzing ? (
                                <>
                                  <Clock className="w-4 h-4 animate-spin" />
                                  <span>Analyzing...</span>
                                </>
                              ) : (
                                <>
                                  <Calculator className="w-4 h-4" />
                                  <span>Re-Analyze</span>
                                </>
                              )}
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </div>

          {/* Right Sidebar - Case Status & Actions */}
          <div className="col-span-3">
            <div className="glass-card rounded-xl p-5 shadow-lg sticky top-6">
              <div className="flex items-center gap-2 mb-4">
                <div className={`w-2 h-2 rounded-full ${
                  analyzing ? 'bg-warning animate-pulse' : 
                  caseData?.status === 'ready_for_review' ? 'bg-success' : 
                  'bg-info'
                }`} />
                <h3 className="text-sm font-semibold text-primary uppercase">Case Status</h3>
              </div>
              
              <div className="mb-4 p-3 rounded-lg bg-muted/30">
                <div className="text-xs text-muted-foreground mb-1">Current Status</div>
                <div className="text-sm font-semibold capitalize">{caseData?.status?.replace(/_/g, ' ')}</div>
              </div>

              {caseData?.pipeline?.updated_at && (
                <div className="mb-4 p-3 rounded-lg bg-muted/30">
                  <div className="text-xs text-muted-foreground mb-1">Last Updated</div>
                  <div className="text-sm font-semibold">
                    {new Date(caseData.pipeline.updated_at).toLocaleString('en-IN', {
                      dateStyle: 'medium',
                      timeStyle: 'short'
                    })}
                  </div>
                </div>
              )}

              <div className="mt-6 pt-6 border-t border-border">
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
                      ?.filter((run: any) => revealedAgents.has(run.agent_name) || !analyzing) // Show all if not analyzing, otherwise only revealed
                      ?.map((run: any, idx: number) => {
                      const commentary = getAgentCommentary(run, caseData);
                      if (!commentary) return null;
                      
                      return (
                        <div key={idx} className="p-3 rounded-lg bg-primary/5 border border-primary/10 animate-fadeIn">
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
                      <div className="p-3 rounded-lg bg-primary/5 border border-primary/20 animate-pulse">
                        <div className="flex items-center gap-2">
                          <Clock className="w-4 h-4 text-primary animate-spin" />
                          <div className="text-xs text-primary font-medium">
                            Processing... {elapsed}s elapsed
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </div>
      </div>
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

    // Grade: based on policy compliance
    const policyChecks = caseData.policy_result?.checks || [];
    const passRate = policyChecks.length > 0 ? policyChecks.filter(c => c.status === 'pass').length / policyChecks.length : 0.5;
    if (passRate >= 0.9) grade = 'A';
    else if (passRate >= 0.7) grade = 'B';
    else if (passRate >= 0.5) grade = 'C';
    else grade = 'D';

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
                Based on cash flow analysis (3.5x average monthly credits), this business may be
                eligible for up to <strong>₹{rec.eligibilityCeiling!.toLocaleString('en-IN')}</strong> if
                a higher amount is requested. This is an eligibility estimate, not a sanction.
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
