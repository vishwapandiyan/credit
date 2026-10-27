import { useState, useEffect } from 'react';
import { 
  Plus, 
  Upload, 
  FileText, 
  TrendingUp, 
  Clock,
  CheckCircle2,
  AlertCircle,
  Search,
  Filter,
  Download,
  Trash2
} from 'lucide-react';
import { API_BASE } from '../lib/config';

// Types
interface CaseSummary {
  case_id: string;
  business_name: string;
  business_identifier?: string;
  status: string;
  requested_amount: string;
  tenure_months?: number;  // Added
  facility_type?: string;
  policy_version?: string;
  created_at?: string;
  updated_at?: string;
  decision?: {
    decision: 'approve' | 'reject' | 'further_review';
    conditions?: string;
    reason?: string;
    sanctioned_amount?: number | null;
    officer_id?: string;
    at?: string;
  } | null;
}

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

// Helper Functions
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

async function deskFetch(path: string, options: RequestInit = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: deskHeaders(options.headers || {}),
  });
  const text = await response.text();
  const body = text ? JSON.parse(text) : {};
  if (!response.ok) {
    throw new Error(typeof body.detail === 'string' ? body.detail : response.statusText);
  }
  return body;
}

function rupees(value?: string | null) {
  if (!value) return '—';
  const amount = Number(value);
  if (!Number.isFinite(amount)) return value;
  return new Intl.NumberFormat('en-IN', { 
    style: 'currency', 
    currency: 'INR', 
    maximumFractionDigits: 0 
  }).format(amount);
}

function formatDate(dateString?: string) {
  if (!dateString) return '—';
  return new Date(dateString).toLocaleDateString('en-IN', {
    year: 'numeric',
    month: 'short',
    day: 'numeric'
  });
}

// Status Badge Component
function StatusBadge({ status, decision }: { status: string; decision?: CaseSummary['decision'] }) {
  const getStatusConfig = (s: string) => {
    const statusMap: Record<string, { bg: string; text: string; icon: any; label?: string }> = {
      'ready_for_review': { bg: 'bg-success/10 border-success/20', text: 'text-success', icon: CheckCircle2 },
      'needs_documents': { bg: 'bg-warning/10 border-warning/20', text: 'text-warning', icon: AlertCircle },
      'analyzing_with_warnings': { bg: 'bg-info/10 border-info/20', text: 'text-info', icon: Clock },
      'analysis_failed': { bg: 'bg-destructive/10 border-destructive/20', text: 'text-destructive', icon: AlertCircle },
      'policy_blocked': { bg: 'bg-destructive/10 border-destructive/20', text: 'text-destructive', icon: AlertCircle },
      'decision_recorded': { bg: 'bg-success/10 border-success/20', text: 'text-success', icon: CheckCircle2, label: 'decision recorded' },
    };
    return statusMap[s] || { bg: 'bg-muted border-border', text: 'text-muted-foreground', icon: Clock };
  };

  // When a decision has been recorded, the badge should reflect the actual outcome
  // (approve/reject/further_review), not the generic "decision_recorded" status string.
  if (status === 'decision_recorded' && decision?.decision) {
    const outcomeMap: Record<string, { bg: string; text: string; icon: any; label: string }> = {
      approve: { bg: 'bg-success/10 border-success/20', text: 'text-success', icon: CheckCircle2, label: 'approved' },
      reject: { bg: 'bg-destructive/10 border-destructive/20', text: 'text-destructive', icon: AlertCircle, label: 'rejected' },
      further_review: { bg: 'bg-warning/10 border-warning/20', text: 'text-warning', icon: Clock, label: 'further review' },
    };
    const config = outcomeMap[decision.decision] || getStatusConfig(status);
    const Icon = config.icon;
    return (
      <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${config.bg} ${config.text}`}>
        <Icon className="w-3.5 h-3.5" />
        {config.label}
      </div>
    );
  }

  const config = getStatusConfig(status);
  const Icon = config.icon;

  return (
    <div className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium border ${config.bg} ${config.text}`}>
      <Icon className="w-3.5 h-3.5" />
      {config.label || status.replace(/_/g, ' ')}
    </div>
  );
}

// Main Dashboard Component
export default function Dashboard({ onNavigateToAgentic }: { onNavigateToAgentic: (caseId: string) => void }) {
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterStatus, setFilterStatus] = useState<string>('all');
  const [selectedCase, setSelectedCase] = useState<string | null>(null);
  const [uploadingTo, setUploadingTo] = useState<string | null>(null);

  // Initial form state - MSME Working Capital fixed
  const [formData, setFormData] = useState<NewCaseForm>({
    business_name: '',
    business_identifier: '',
    requested_amount: '',
    facility_type: 'working_capital', // Fixed for MSME
    purpose: 'MSME working capital requirement',
    tenure_months: '12',
    period_start: '2024-04-01',
    period_end: '2025-03-31',
    policy_version: 'working_capital_v1'
  });

  // Load cases
  useEffect(() => {
    loadCases();
  }, []);

  const loadCases = async () => {
    try {
      setLoading(true);
      const data = await deskFetch('/cases');  // Changed from /desk/cases
      // API returns { cases: [...] }, not just an array
      setCases(Array.isArray(data) ? data : data.cases || []);
    } catch (error) {
      console.error('Failed to load cases:', error);
      setCases([]); // Set empty array on error
    } finally {
      setLoading(false);
    }
  };

  // Create new case
  const handleCreateCase = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const newCase = await deskFetch('/cases', {  // Changed from /desk/cases
        method: 'POST',
        body: JSON.stringify({
          ...formData,
          requested_amount: formData.requested_amount,
          tenure_months: parseInt(formData.tenure_months, 10),
        }),
      });
      
      setShowCreateForm(false);
      setSelectedCase(newCase.case_id);
      await loadCases();
      
      // Reset form
      setFormData({
        business_name: '',
        business_identifier: '',
        requested_amount: '',
        facility_type: 'working_capital', // Fixed for MSME
        purpose: 'MSME working capital requirement',
        tenure_months: '12',
        period_start: '2024-04-01',
        period_end: '2025-03-31',
        policy_version: 'working_capital_v1'
      });
      
      // AUTO-NAVIGATE: Redirect to underwriting page to upload documents
      onNavigateToAgentic(newCase.case_id);
    } catch (error) {
      alert(`Failed to create case: ${error}`);
    }
  };

  // Upload documents and navigate to Agentic View
  const handleUploadDocuments = async (caseId: string, files: FileList | null) => {
    if (!files || files.length === 0) return;

    try {
      setUploadingTo(caseId);
      const formData = new FormData();
      Array.from(files).forEach(file => formData.append('files', file));

      // Don't set Content-Type - let browser set it with boundary for FormData
      const token = sessionStorage.getItem('desk_token');
      const headers: Record<string, string> = {
        'X-Officer-Id': 'officer-1',
        'X-Officer-Role': 'officer',
      };
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }

      const response = await fetch(`${API_BASE}/cases/${caseId}/documents`, {
        method: 'POST',
        headers: headers,
        body: formData,
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || response.statusText);
      }

      console.log('Documents uploaded successfully');
      
      // Navigate to Agentic View after successful upload
      onNavigateToAgentic(caseId);
    } catch (error) {
      console.error('Upload error:', error);
      alert(`Failed to upload documents: ${error}`);
    } finally {
      setUploadingTo(null);
    }
  };

  // Delete case
  const handleDeleteCase = async (caseId: string, businessName: string) => {
    const reason = prompt(`Please provide a reason for deleting "${businessName}":`, 'Case deleted by officer');
    
    if (reason === null) {
      return; // User cancelled
    }
    
    if (!reason.trim()) {
      alert('Deletion reason is required');
      return;
    }

    if (!confirm(`Are you sure you want to delete the application for "${businessName}"? This action cannot be undone.`)) {
      return;
    }

    try {
      await deskFetch(`/cases/${caseId}`, {
        method: 'DELETE',
        body: JSON.stringify({ reason: reason.trim() }),
      });
      
      // Refresh the case list
      await loadCases();
      
      // Clear selected case if it was deleted
      if (selectedCase === caseId) {
        setSelectedCase(null);
      }
    } catch (error) {
      alert(`Failed to delete case: ${error}`);
    }
  };

  // Filter cases
  const filteredCases = cases.filter(c => {
    const matchesSearch = c.business_name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                          c.business_identifier?.toLowerCase().includes(searchTerm.toLowerCase());
    const matchesFilter = filterStatus === 'all' || c.status === filterStatus;
    return matchesSearch && matchesFilter;
  });

  // Statistics
  const stats = {
    total: cases.length,
    ready: cases.filter(c => c.status === 'ready_for_review').length,
    pending: cases.filter(c => c.status === 'needs_documents' || c.status === 'analyzing_with_warnings').length,
    failed: cases.filter(c => c.status === 'analysis_failed' || c.status === 'policy_blocked').length,
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-background via-primary-light/30 to-secondary-light/20">
      {/* Header */}
      <header className="border-b border-border bg-card/50 backdrop-blur-xl sticky top-0 z-10">
        <div className="max-w-[1800px] mx-auto px-6 py-4">
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-2xl font-bold text-primary font-display">MSME Loan Dashboard</h1>
              <p className="text-sm text-muted-foreground mt-0.5">Working Capital Applications</p>
            </div>
            <button
              onClick={() => setShowCreateForm(true)}
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground font-medium hover:bg-primary/90 transition-colors flex items-center gap-2"
            >
              <Plus className="w-4 h-4" />
              New MSME Application
            </button>
          </div>

          {/* Statistics */}
          <div className="grid grid-cols-4 gap-4 mt-6">
            {[
              { label: 'Total Cases', value: stats.total, icon: FileText, color: 'text-primary' },
              { label: 'Ready for Review', value: stats.ready, icon: CheckCircle2, color: 'text-success' },
              { label: 'In Progress', value: stats.pending, icon: Clock, color: 'text-warning' },
              { label: 'Needs Attention', value: stats.failed, icon: AlertCircle, color: 'text-destructive' },
            ].map((stat, idx) => (
              <div key={idx} className="glass-card rounded-xl p-4 border border-border/50">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="text-xs text-muted-foreground mb-1">{stat.label}</div>
                    <div className="text-2xl font-bold text-foreground">{stat.value}</div>
                  </div>
                  <stat.icon className={`w-8 h-8 ${stat.color}`} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div className="max-w-[1800px] mx-auto px-6 py-6">
        {/* Search and Filter */}
        <div className="flex gap-4 mb-6">
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <input
              type="text"
              placeholder="Search by company name or identifier..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 rounded-lg bg-card border border-border focus:outline-none focus:ring-2 focus:ring-primary/50"
            />
          </div>
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="px-4 py-2 rounded-lg bg-card border border-border focus:outline-none focus:ring-2 focus:ring-primary/50"
          >
            <option value="all">All Status</option>
            <option value="ready_for_review">Ready for Review</option>
            <option value="needs_documents">Needs Documents</option>
            <option value="analyzing_with_warnings">In Progress</option>
            <option value="analysis_failed">Failed</option>
          </select>
        </div>

        {/* Cases Table */}
        {loading ? (
          <div className="glass-card rounded-xl p-12 text-center">
            <div className="inline-block w-8 h-8 border-4 border-primary/20 border-t-primary rounded-full animate-spin" />
            <p className="mt-4 text-muted-foreground">Loading applications...</p>
          </div>
        ) : filteredCases.length === 0 ? (
          <div className="glass-card rounded-xl p-12 text-center">
            <FileText className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
            <p className="text-lg font-medium text-foreground mb-2">No MSME applications yet</p>
            <p className="text-sm text-muted-foreground mb-6">Create your first working capital application to get started</p>
            <button
              onClick={() => setShowCreateForm(true)}
              className="px-4 py-2 rounded-lg bg-primary text-primary-foreground font-medium hover:bg-primary/90 transition-colors inline-flex items-center gap-2"
            >
              <Plus className="w-4 h-4" />
              Create MSME Application
            </button>
          </div>
        ) : (
          <div className="glass-card rounded-xl overflow-hidden">
            <table className="w-full">
              <thead className="bg-muted/30 border-b border-border">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">Company</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">GST/PAN</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">Loan Amount</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">Tenure</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">Status</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">Sanctionable</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">Created</th>
                  <th className="px-6 py-3 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {filteredCases.map((caseItem) => (
                  <tr 
                    key={caseItem.case_id} 
                    className="hover:bg-muted/20 transition-colors cursor-pointer"
                    onClick={() => onNavigateToAgentic(caseItem.case_id)}
                  >
                    <td className="px-6 py-4 whitespace-nowrap">
                      <div className="font-medium text-foreground">{caseItem.business_name}</div>
                      <div className="text-xs text-muted-foreground">MSME Working Capital</div>
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-muted-foreground">
                      {caseItem.business_identifier || '—'}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm font-medium text-primary">
                      {rupees(caseItem.requested_amount)}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-muted-foreground">
                      {caseItem.tenure_months || 12} months
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <StatusBadge status={caseItem.status} decision={caseItem.decision} />
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                      {caseItem.decision?.decision === 'approve' && caseItem.decision.sanctioned_amount != null ? (
                        <span className="font-medium text-success">{rupees(String(caseItem.decision.sanctioned_amount))}</span>
                      ) : caseItem.decision?.decision === 'reject' ? (
                        <span className="text-destructive">₹0</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm text-muted-foreground">
                      {formatDate(caseItem.created_at)}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap text-sm">
                      <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
                        <label 
                          className="cursor-pointer inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-secondary/10 text-secondary border border-secondary/20 hover:bg-secondary/20 transition-colors"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          {uploadingTo === caseItem.case_id ? 'Uploading...' : 'Upload'}
                          <input
                            type="file"
                            multiple
                            className="hidden"
                            onChange={(e) => handleUploadDocuments(caseItem.case_id, e.target.files)}
                            disabled={uploadingTo === caseItem.case_id}
                          />
                        </label>
                        <button
                          onClick={() => handleDeleteCase(caseItem.case_id, caseItem.business_name)}
                          className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-destructive/10 text-destructive border border-destructive/20 hover:bg-destructive/20 transition-colors"
                          title="Delete application"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          Delete
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create Case Modal */}
      {showCreateForm && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4 z-50">
          <div className="glass-card rounded-xl p-6 max-w-2xl w-full max-h-[90vh] overflow-y-auto">
            <h2 className="text-xl font-bold text-foreground mb-1">New MSME Application</h2>
            <p className="text-sm text-muted-foreground mb-4">Working Capital Loan Application</p>
            <form onSubmit={handleCreateCase} className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">Business Name *</label>
                  <input
                    type="text"
                    required
                    value={formData.business_name}
                    onChange={(e) => setFormData({ ...formData, business_name: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-card border border-border focus:outline-none focus:ring-2 focus:ring-primary/50"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">Identifier (GST/PAN)</label>
                  <input
                    type="text"
                    value={formData.business_identifier}
                    onChange={(e) => setFormData({ ...formData, business_identifier: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-card border border-border focus:outline-none focus:ring-2 focus:ring-primary/50"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">Requested Amount *</label>
                  <input
                    type="number"
                    required
                    value={formData.requested_amount}
                    onChange={(e) => setFormData({ ...formData, requested_amount: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-card border border-border focus:outline-none focus:ring-2 focus:ring-primary/50"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">Tenure (Months) *</label>
                  <input
                    type="number"
                    required
                    value={formData.tenure_months}
                    onChange={(e) => setFormData({ ...formData, tenure_months: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-card border border-border focus:outline-none focus:ring-2 focus:ring-primary/50"
                  />
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-foreground mb-1">Purpose *</label>
                <textarea
                  required
                  value={formData.purpose}
                  onChange={(e) => setFormData({ ...formData, purpose: e.target.value })}
                  rows={3}
                  placeholder="E.g., Working capital for inventory purchase, raw material procurement, operational expenses..."
                  className="w-full px-3 py-2 rounded-lg bg-card border border-border focus:outline-none focus:ring-2 focus:ring-primary/50"
                />
                <p className="text-xs text-muted-foreground mt-1">Describe how the loan will be used</p>
              </div>
              
              {/* Hidden field - always working capital for MSME */}
              <input type="hidden" value="working_capital" />

              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">Period Start</label>
                  <input
                    type="date"
                    value={formData.period_start}
                    onChange={(e) => setFormData({ ...formData, period_start: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-card border border-border focus:outline-none focus:ring-2 focus:ring-primary/50"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-foreground mb-1">Period End</label>
                  <input
                    type="date"
                    value={formData.period_end}
                    onChange={(e) => setFormData({ ...formData, period_end: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg bg-card border border-border focus:outline-none focus:ring-2 focus:ring-primary/50"
                  />
                </div>
              </div>

              <div className="flex gap-3 pt-4">
                <button
                  type="submit"
                  className="flex-1 px-4 py-2 rounded-lg bg-primary text-primary-foreground font-medium hover:bg-primary/90 transition-colors"
                >
                  Create Application
                </button>
                <button
                  type="button"
                  onClick={() => setShowCreateForm(false)}
                  className="px-4 py-2 rounded-lg bg-muted text-foreground hover:bg-muted/80 transition-colors"
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
