import type { LucideIcon } from 'lucide-react';
import {
  FileText,
  BarChart3,
  Search,
  TrendingUp,
  ShieldCheck,
  FileCheck2,
  UserCircle2,
} from 'lucide-react';

// ---------------------------------------------------------------------------
// The seven specialist agents, mirroring the backend exactly. Do not rename,
// reorder, omit or invent entries — this list tracks the numbered docstrings
// in msme/agent_*.py, which remain the source of truth for each agent's full
// contract:
//
//   01  msme/agent_document.py   Document Intelligence
//   02  msme/agent_financial.py  Financial Analysis
//   03  msme/agent_reconcile.py  Reconciliation & Investigation
//   04  msme/agent_cashflow.py   Cash Flow & Repayment
//   05  msme/agent_policy.py     Credit Risk & Policy
//   06  msme/agent_cam.py        Appraisal & Evidence (CAM)
//   07  msme/agent_assist.py     Personalization Assistant
//
// `description` is the one-line form shown in the orbit read-out. Earlier
// revisions also carried a `purpose` paragraph and a per-agent colour accent;
// both went unread by any component, and the accent in particular fought the
// single pale-yellow highlight the orbit now uses to mark the active node.
// ---------------------------------------------------------------------------

export interface AgentDefinition {
  id: string;
  /** Zero-padded, matching the backend's agent numbering. */
  number: string;
  name: string;
  description: string;
  icon: LucideIcon;
}

export const AGENTS: AgentDefinition[] = [
  {
    id: 'document-intelligence',
    number: '01',
    name: 'Document Intelligence',
    description: 'Reads the documents and keeps a reference back to every field it extracts.',
    icon: FileText,
  },
  {
    id: 'financial-analysis',
    number: '02',
    name: 'Financial Analysis',
    description: 'Computes ratios and trends from verified inputs, never from estimates.',
    icon: BarChart3,
  },
  {
    id: 'reconciliation-investigation',
    number: '03',
    name: 'Reconciliation & Investigation',
    description: 'Compares the books against each other and names what does not add up.',
    icon: Search,
  },
  {
    id: 'cashflow-repayment',
    number: '04',
    name: 'Cash Flow & Repayment',
    description: 'Assesses servicing capacity against observed credits, month by month.',
    icon: TrendingUp,
  },
  {
    id: 'credit-risk-policy',
    number: '05',
    name: 'Credit Risk & Policy',
    description: 'Applies the lender policy and reports pass, fail, or check missing.',
    icon: ShieldCheck,
  },
  {
    id: 'appraisal-evidence',
    number: '06',
    name: 'Appraisal & Evidence',
    description: 'Drafts the credit memo with every figure linked to its evidence.',
    icon: FileCheck2,
  },
  {
    id: 'personalization-assistant',
    number: '07',
    name: 'Officer Assistant',
    description: 'Answers questions on the open case and runs analysis on request.',
    icon: UserCircle2,
  },
];
