// Tracks what the officer is currently looking at, so the floating copilot
// (mounted once, globally, in App.tsx) stays aware of the active
// borrower/application, page, selected document, transaction, and analysis
// result without prop-drilling through every page component.
//
// This store holds UI-selection state only — never financial values, policy
// results, or CAM content. Those are always fetched fresh from the backend
// (see lib/copilotClient.ts) so the copilot never treats cached UI state as
// an authoritative source of truth.
import { create } from 'zustand';

export type CopilotPage = 'dashboard' | 'case_overview' | 'documents' | 'financials' | 'reconciliation' | 'cashflow' | 'policy' | 'cam' | 'other';

interface SelectedDocument {
  document_id: string;
  file_name: string;
}

interface SelectedTransaction {
  document_id: string;
  row: number;
  description?: string;
}

interface SelectedFinding {
  finding_id: string;
  label?: string;
}

interface CopilotContextState {
  activeCaseId: string | null;
  businessName: string | null;
  activePage: CopilotPage;
  selectedDocument: SelectedDocument | null;
  selectedTransaction: SelectedTransaction | null;
  selectedFinding: SelectedFinding | null;
  // bumped whenever the copilot performs an action that changes case
  // state (tool run, confirmation executed) so pages can re-fetch case
  // data without the copilot needing to know about each page's own state.
  caseRefreshToken: number;

  setActiveCase: (caseId: string | null, businessName?: string | null) => void;
  setActivePage: (page: CopilotPage) => void;
  setSelectedDocument: (doc: SelectedDocument | null) => void;
  setSelectedTransaction: (txn: SelectedTransaction | null) => void;
  setSelectedFinding: (finding: SelectedFinding | null) => void;
  bumpCaseRefresh: () => void;
}

export const useCopilotContextStore = create<CopilotContextState>((set) => ({
  activeCaseId: null,
  businessName: null,
  activePage: 'dashboard',
  selectedDocument: null,
  selectedTransaction: null,
  selectedFinding: null,
  caseRefreshToken: 0,

  setActiveCase: (caseId, businessName = null) => set({ activeCaseId: caseId, businessName }),
  setActivePage: (page) => set({ activePage: page }),
  setSelectedDocument: (doc) => set({ selectedDocument: doc }),
  setSelectedTransaction: (txn) => set({ selectedTransaction: txn }),
  setSelectedFinding: (finding) => set({ selectedFinding: finding }),
  bumpCaseRefresh: () => set((s) => ({ caseRefreshToken: s.caseRefreshToken + 1 })),
}));
