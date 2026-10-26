import { useMemo, useCallback } from 'react';
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  type Node,
  type Edge,
  type NodeMouseHandler,
  BackgroundVariant,
  MarkerType,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { AlertTriangle, Network } from 'lucide-react';
import {
  buildGraphTransactions,
  buildGraphEdges,
  classifyAnomaly,
  type GraphTransaction,
  type GraphNodeData,
} from '../lib/transactionGraph';
import TransactionNode from './TransactionNode';

const nodeTypes = { transaction: TransactionNode };

interface TransactionNetworkGraphProps {
  caseData: {
    documents?: Array<{ document_id: string; transactions?: any[] }>;
    reconciliation?: { transactions?: any[] };
  };
  onSelectTransaction: (txn: GraphTransaction) => void;
  selectedTransactionId?: string | null;
}

// Simple deterministic grid layout, grouped by month, so the graph stays readable
// without pulling in a heavy layout engine for what is fundamentally a chronological list.
function layoutNodes(transactions: GraphTransaction[]): Node<GraphNodeData>[] {
  const COLS = 6;
  const X_GAP = 220;
  const Y_GAP = 110;

  return transactions.map((txn, idx) => {
    const col = idx % COLS;
    const row = Math.floor(idx / COLS);
    const anomaly = classifyAnomaly(txn);
    return {
      id: txn.id,
      type: 'transaction',
      position: { x: col * X_GAP, y: row * Y_GAP },
      data: { transaction: txn, anomaly },
    };
  });
}

export default function TransactionNetworkGraph({ caseData, onSelectTransaction, selectedTransactionId }: TransactionNetworkGraphProps) {
  const transactions = useMemo(() => buildGraphTransactions(caseData), [caseData]);
  const anomalyCount = useMemo(
    () => transactions.filter((t) => classifyAnomaly(t) !== 'none').length,
    [transactions]
  );

  const nodes = useMemo<Node<GraphNodeData>[]>(() => {
    const laidOut = layoutNodes(transactions);
    return laidOut.map((n) => ({
      ...n,
      selected: n.id === selectedTransactionId,
      style: n.id === selectedTransactionId
        ? { filter: 'drop-shadow(0 0 0 2px hsl(var(--primary)))' }
        : undefined,
    }));
  }, [transactions, selectedTransactionId]);

  const edges = useMemo<Edge[]>(() => {
    const graphEdges = buildGraphEdges(transactions);
    return graphEdges.map((e) => ({
      id: e.id,
      source: e.source,
      target: e.target,
      label: e.label,
      animated: e.kind === 'duplicate_pair',
      style: {
        stroke: e.kind === 'duplicate_pair' ? 'hsl(var(--destructive))' : 'hsl(var(--muted-foreground) / 0.4)',
        strokeWidth: e.kind === 'duplicate_pair' ? 2 : 1,
        strokeDasharray: e.kind === 'same_classification_group' ? '4 3' : undefined,
      },
      labelStyle: { fontSize: 10, fill: 'hsl(var(--muted-foreground))' },
      markerEnd: e.kind === 'duplicate_pair' ? { type: MarkerType.ArrowClosed, color: 'hsl(var(--destructive))' } : undefined,
    }));
  }, [transactions]);

  const handleNodeClick: NodeMouseHandler<Node<GraphNodeData>> = useCallback(
    (_event, node) => {
      if (node.data?.transaction) {
        onSelectTransaction(node.data.transaction);
      }
    },
    [onSelectTransaction]
  );

  if (transactions.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-16 text-center">
        <Network className="w-10 h-10 text-muted-foreground mb-3" />
        <p className="text-sm font-medium text-foreground">No transaction data available</p>
        <p className="text-xs text-muted-foreground mt-1">
          Upload a bank statement (CSV) to see the transaction network.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-lg border border-border overflow-hidden">
      {/* Legend */}
      <div className="flex items-center justify-between px-4 py-2 bg-muted/30 border-b border-border">
        <div className="flex items-center gap-4 text-xs">
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-card border border-border inline-block" />
            <span className="text-muted-foreground">Normal transaction</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded-sm bg-destructive/20 border border-destructive/50 inline-block" />
            <span className="text-muted-foreground">Flagged anomaly</span>
          </div>
        </div>
        {anomalyCount > 0 && (
          <div className="flex items-center gap-1.5 text-xs font-medium text-destructive">
            <AlertTriangle className="w-3.5 h-3.5" />
            {anomalyCount} flagged of {transactions.length} transactions
          </div>
        )}
      </div>

      <div style={{ height: 420 }}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          nodeTypes={nodeTypes}
          onNodeClick={handleNodeClick}
          fitView
          fitViewOptions={{ padding: 0.2 }}
          proOptions={{ hideAttribution: true }}
          minZoom={0.3}
          maxZoom={2}
        >
          <Background variant={BackgroundVariant.Dots} gap={16} size={1} color="hsl(var(--border))" />
          <Controls showInteractive={false} />
          <MiniMap
            pannable
            zoomable
            style={{ backgroundColor: 'hsl(var(--card))' }}
            maskColor="hsl(var(--muted) / 0.6)"
            nodeColor={(n) => {
              const data = n.data as unknown as GraphNodeData;
              return data?.anomaly !== 'none' ? 'hsl(var(--destructive))' : 'hsl(var(--border))';
            }}
          />
        </ReactFlow>
      </div>
    </div>
  );
}
