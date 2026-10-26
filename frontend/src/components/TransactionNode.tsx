import { Handle, Position } from '@xyflow/react';
import { AlertTriangle, ArrowDownCircle, ArrowUpCircle } from 'lucide-react';
import type { GraphNodeData } from '../lib/transactionGraph';

export default function TransactionNode({ data }: { data: GraphNodeData }) {
  const { transaction, anomaly } = data;
  const isAnomaly = anomaly !== 'none';
  const isCredit = transaction.credit > 0;
  const amount = isCredit ? transaction.credit : transaction.debit;

  return (
    <div
      className={`rounded-lg border px-3 py-2 shadow-sm min-w-[160px] max-w-[200px] transition-shadow hover:shadow-md ${
        isAnomaly
          ? 'bg-destructive/10 border-destructive/50'
          : 'bg-card border-border'
      }`}
    >
      <Handle type="target" position={Position.Left} className="!bg-muted-foreground/40 !w-2 !h-2" />
      <Handle type="source" position={Position.Right} className="!bg-muted-foreground/40 !w-2 !h-2" />

      <div className="flex items-center gap-1.5 mb-1">
        {isAnomaly ? (
          <AlertTriangle className="w-3.5 h-3.5 text-destructive flex-shrink-0" />
        ) : isCredit ? (
          <ArrowDownCircle className="w-3.5 h-3.5 text-success flex-shrink-0" />
        ) : (
          <ArrowUpCircle className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
        )}
        <span className={`text-xs font-semibold truncate ${isAnomaly ? 'text-destructive' : 'text-foreground'}`}>
          {transaction.date || 'No date'}
        </span>
      </div>

      <div className={`text-sm font-bold ${isAnomaly ? 'text-destructive' : isCredit ? 'text-success' : 'text-foreground'}`}>
        ₹{amount.toLocaleString('en-IN')}
      </div>

      <div className="text-[10px] text-muted-foreground truncate mt-0.5" title={transaction.description}>
        {transaction.description || 'No description'}
      </div>

      {isAnomaly && (
        <div className="text-[10px] font-medium text-destructive mt-1 uppercase tracking-wide">
          {anomaly === 'duplicate' ? 'Duplicate' : 'Unexplained'}
        </div>
      )}
    </div>
  );
}
