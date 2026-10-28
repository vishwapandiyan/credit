import { CheckCircle2, Clock, AlertCircle, FilePlus } from 'lucide-react';
import { statusPresentation, type CaseDecision } from './deskApi';

const ICONS: Record<string, typeof Clock> = {
  Intake: FilePlus,
  'Ready for review': CheckCircle2,
  Approved: CheckCircle2,
  'Decision recorded': CheckCircle2,
  'Needs documents': Clock,
  Analyzing: Clock,
  'Further review': Clock,
  'Analysis failed': AlertCircle,
  'Policy blocked': AlertCircle,
  Rejected: AlertCircle,
};

interface StatusBadgeProps {
  status: string;
  decision?: CaseDecision | null;
  size?: 'sm' | 'md';
}

export function StatusBadge({ status, decision, size = 'md' }: StatusBadgeProps) {
  const presentation = statusPresentation(status, decision);
  const Icon = ICONS[presentation.label] || Clock;
  const sizeClass = size === 'sm' ? 'px-2 py-0.5 text-[10px] gap-1' : 'px-2.5 py-1 text-xs gap-1.5';
  const iconClass = size === 'sm' ? 'w-2.5 h-2.5' : 'w-3 h-3';

  return (
    <span
      className={`inline-flex items-center rounded-full font-medium border whitespace-nowrap ${presentation.bg} ${presentation.text} ${sizeClass}`}
    >
      <Icon className={`${iconClass} flex-shrink-0`} />
      {presentation.label}
    </span>
  );
}
