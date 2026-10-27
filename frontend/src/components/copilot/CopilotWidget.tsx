import { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Bot,
  X,
  Minus,
  Send,
  Loader2,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Clock,
  Ban,
  FileSearch,
  RefreshCw,
  Scale,
  FileEdit,
  History,
  ShieldAlert,
} from 'lucide-react';
import { useCopilotContextStore } from '../../store/useCopilotContextStore';
import { copilotClient, type CopilotMessage, type CopilotMessageResult, type CopilotTask } from '../../lib/copilotClient';

type TurnStatus = 'idle' | 'running' | 'completed' | 'failed' | 'cancelled' | 'needs_confirmation';

interface Turn {
  id: string;
  role: 'officer' | 'copilot' | 'system';
  content: string;
  at: string;
  status?: TurnStatus;
  evidenceRefs?: string[];
  pendingTool?: string;
  pendingArgs?: Record<string, unknown>;
  isStale?: boolean;
}

const QUICK_ACTIONS: { label: string; message: string; icon: typeof FileSearch }[] = [
  { label: 'Missing documents', message: 'What documents are still missing before I can complete my review?', icon: FileSearch },
  { label: 'Rerun analysis', message: 'Reanalyze the complete application.', icon: RefreshCw },
  { label: 'Investigate discrepancy', message: 'Investigate this unexplained bank credit.', icon: ShieldAlert },
  { label: 'Compare DSCR', message: 'Compare the current DSCR with the previous run.', icon: Scale },
  { label: 'Revise CAM', message: 'Update the CAM with the latest verified findings.', icon: FileEdit },
];

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return new Date(iso).toLocaleDateString();
}

function StatusBadge({ status }: { status: TurnStatus }) {
  const map: Record<TurnStatus, { icon: typeof Clock; cls: string; label: string }> = {
    idle: { icon: Clock, cls: 'text-muted-foreground', label: 'Idle' },
    running: { icon: Loader2, cls: 'text-primary animate-spin', label: 'Running' },
    completed: { icon: CheckCircle2, cls: 'text-success', label: 'Completed' },
    failed: { icon: XCircle, cls: 'text-destructive', label: 'Failed' },
    cancelled: { icon: Ban, cls: 'text-muted-foreground', label: 'Cancelled' },
    needs_confirmation: { icon: AlertTriangle, cls: 'text-warning', label: 'Needs confirmation' },
  };
  const { icon: Icon, cls, label } = map[status] || map.idle;
  return (
    <span className={`inline-flex items-center gap-1 text-[11px] font-semibold ${cls}`}>
      <Icon className="w-3 h-3" /> {label}
    </span>
  );
}

export default function CopilotWidget() {
  const { activeCaseId, businessName, activePage, selectedDocument, selectedTransaction, selectedFinding, bumpCaseRefresh } =
    useCopilotContextStore();

  const [open, setOpen] = useState(false);
  const [minimized, setMinimized] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [showTasks, setShowTasks] = useState(false);
  const [tasks, setTasks] = useState<CopilotTask[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<{ tool: string; args: Record<string, unknown>; description: string } | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const lastLoadedCaseId = useRef<string | null>(null);

  const scrollToEnd = useCallback(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, []);

  useEffect(() => {
    scrollToEnd();
  }, [turns, scrollToEnd]);

  // Load conversation history whenever the active case changes (or the
  // panel is opened for the first time for this case) — this is what makes
  // the thread resume across navigation and sessions instead of resetting.
  useEffect(() => {
    if (!activeCaseId || !open) return;
    if (lastLoadedCaseId.current === activeCaseId) return;
    lastLoadedCaseId.current = activeCaseId;
    setLoadingHistory(true);
    setHistoryError(null);
    copilotClient
      .getHistory(activeCaseId)
      .then((res) => {
        const loaded: Turn[] = (res.messages || []).map((m: CopilotMessage) => ({
          id: m.message_id,
          role: m.role,
          content: m.content,
          at: m.at,
          status: 'completed',
        }));
        setTurns(loaded);
      })
      .catch((err) => setHistoryError(err.message || 'Could not load conversation history.'))
      .finally(() => setLoadingHistory(false));
  }, [activeCaseId, open]);

  useEffect(() => {
    if (!activeCaseId || !showTasks) return;
    copilotClient
      .listTasks(activeCaseId)
      .then((res) => setTasks(res.tasks || []))
      .catch(() => setTasks([]));
  }, [activeCaseId, showTasks]);

  const contextLine = (() => {
    const parts: string[] = [];
    if (selectedDocument) parts.push(`document: ${selectedDocument.file_name}`);
    if (selectedTransaction) parts.push(`transaction row ${selectedTransaction.row}`);
    if (selectedFinding) parts.push(`finding: ${selectedFinding.label || selectedFinding.finding_id}`);
    return parts.join(' · ');
  })();

  function applyResult(result: CopilotMessageResult, turnId: string) {
    setTurns((prev) => {
      const next = prev.filter((t) => t.id !== turnId);
      const status: TurnStatus = result.requires_confirmation ? 'needs_confirmation' : 'completed';
      return [
        ...next,
        {
          id: turnId,
          role: 'copilot',
          content: result.reply,
          at: new Date().toISOString(),
          status,
          evidenceRefs: result.evidence_refs,
        },
      ];
    });
    if (result.requires_confirmation && result.pending_tool) {
      setConfirmState({ tool: result.pending_tool, args: result.pending_args || {}, description: result.reply });
    }
    // A tool that mutated case state means pages showing that case should
    // refresh rather than silently going stale.
    if (result.tool_result && result.tool_result.read_only === false && result.tool_result.ok) {
      bumpCaseRefresh();
    }
  }

  async function send(message: string) {
    if (!activeCaseId || !message.trim() || sending) return;
    setSending(true);
    const officerTurnId = `o-${Date.now()}`;
    const copilotTurnId = `c-${Date.now()}`;
    setTurns((prev) => [
      ...prev,
      { id: officerTurnId, role: 'officer', content: message, at: new Date().toISOString(), status: 'completed' },
      { id: copilotTurnId, role: 'copilot', content: '', at: new Date().toISOString(), status: 'running' },
    ]);
    setInput('');
    try {
      const result = await copilotClient.sendMessageStream(activeCaseId, message, (state) => {
        setTurns((prev) =>
          prev.map((t) => (t.id === copilotTurnId ? { ...t, status: state === 'failed' ? 'failed' : 'running' } : t))
        );
      });
      applyResult(result, copilotTurnId);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'The copilot could not complete this request.';
      setTurns((prev) =>
        prev.map((t) => (t.id === copilotTurnId ? { ...t, status: 'failed', content: message } : t))
      );
    } finally {
      setSending(false);
    }
  }

  async function confirmPending() {
    if (!activeCaseId || !confirmState) return;
    setSending(true);
    const copilotTurnId = `c-confirm-${Date.now()}`;
    setTurns((prev) => [...prev, { id: copilotTurnId, role: 'copilot', content: '', at: new Date().toISOString(), status: 'running' }]);
    try {
      const result = await copilotClient.confirmTool(activeCaseId, confirmState.tool, confirmState.args);
      applyResult(result, copilotTurnId);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Confirmation failed.';
      setTurns((prev) => prev.map((t) => (t.id === copilotTurnId ? { ...t, status: 'failed', content: message } : t)));
    } finally {
      setConfirmState(null);
      setSending(false);
    }
  }

  function cancelPending() {
    setConfirmState(null);
    setTurns((prev) => [
      ...prev,
      { id: `c-cancel-${Date.now()}`, role: 'system', content: 'Action cancelled. No changes were made.', at: new Date().toISOString(), status: 'cancelled' },
    ]);
  }

  // Minimizing never stops an in-flight request — `sending` state and the
  // underlying fetch/stream are independent of `open`/`minimized`.
  if (!open) {
    return (
      <motion.button
        initial={{ opacity: 0, scale: 0.8 }}
        animate={{ opacity: 1, scale: 1 }}
        whileHover={{ scale: 1.05 }}
        whileTap={{ scale: 0.95 }}
        onClick={() => {
          setOpen(true);
          setMinimized(false);
        }}
        className="fixed bottom-6 right-6 z-[60] w-14 h-14 rounded-full bg-primary text-primary-foreground shadow-xl flex items-center justify-center hover:shadow-2xl transition-shadow"
        aria-label="Open credit officer copilot"
      >
        <Bot className="w-6 h-6" />
        {sending && (
          <span className="absolute -top-1 -right-1 w-3.5 h-3.5 rounded-full bg-warning animate-pulse border-2 border-white" />
        )}
      </motion.button>
    );
  }

  if (minimized) {
    return (
      <motion.button
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        onClick={() => setMinimized(false)}
        className="fixed bottom-6 right-6 z-[60] glass-card rounded-full px-4 py-3 shadow-xl flex items-center gap-2 hover:bg-card/80 transition-colors"
      >
        <Bot className="w-5 h-5 text-primary" />
        <span className="text-sm font-semibold">Copilot</span>
        {sending ? (
          <Loader2 className="w-4 h-4 text-primary animate-spin" />
        ) : (
          <span className="w-2 h-2 rounded-full bg-success" />
        )}
      </motion.button>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 20, scale: 0.97 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 20, scale: 0.97 }}
      className="fixed bottom-6 right-6 z-[60] w-[420px] max-h-[640px] glass-card rounded-2xl shadow-2xl flex flex-col overflow-hidden border border-border"
    >
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-card/90">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-8 h-8 rounded-full bg-primary/10 flex items-center justify-center flex-shrink-0">
            <Bot className="w-4 h-4 text-primary" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold truncate">Credit Officer Copilot</div>
            <div className="text-[11px] text-muted-foreground truncate">
              {activeCaseId ? businessName || activeCaseId.slice(0, 8) : 'No case selected'}
              {contextLine ? ` · ${contextLine}` : ''}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1 flex-shrink-0">
          <button
            onClick={() => setShowTasks((s) => !s)}
            title="Task history"
            className={`p-1.5 rounded-lg transition-colors ${showTasks ? 'bg-primary/10 text-primary' : 'hover:bg-muted text-muted-foreground'}`}
          >
            <History className="w-4 h-4" />
          </button>
          <button onClick={() => setMinimized(true)} title="Minimize" className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground">
            <Minus className="w-4 h-4" />
          </button>
          <button onClick={() => setOpen(false)} title="Close" className="p-1.5 rounded-lg hover:bg-muted text-muted-foreground">
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {!activeCaseId ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center text-muted-foreground gap-2">
          <Bot className="w-8 h-8 opacity-40" />
          <p className="text-sm">Open a case to start a conversation with the copilot.</p>
        </div>
      ) : (
        <>
          {/* Task history drawer */}
          <AnimatePresence>
            {showTasks && (
              <motion.div
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: 'auto', opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                className="border-b border-border overflow-hidden"
              >
                <div className="p-3 space-y-2 max-h-48 overflow-y-auto bg-muted/30">
                  {tasks.length === 0 ? (
                    <p className="text-xs text-muted-foreground px-1">No tasks have run yet for this case.</p>
                  ) : (
                    tasks.map((task) => (
                      <div key={task.task_id} className="text-xs bg-card rounded-lg p-2 border border-border/60">
                        <div className="flex items-center justify-between">
                          <span className="font-semibold truncate">{task.description}</span>
                          <StatusBadge status={task.status as TurnStatus} />
                        </div>
                        <div className="text-[10px] text-muted-foreground mt-0.5">{timeAgo(task.created_at)}</div>
                      </div>
                    ))
                  )}
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3 min-h-[280px]">
            {loadingHistory && (
              <div className="flex items-center justify-center py-8 text-muted-foreground gap-2 text-sm">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading conversation...
              </div>
            )}
            {historyError && (
              <div className="text-xs text-destructive bg-destructive/10 rounded-lg p-2">{historyError}</div>
            )}
            {!loadingHistory && turns.length === 0 && !historyError && (
              <div className="text-center text-muted-foreground text-sm py-8">
                Ask about missing documents, a discrepancy, a ratio, or request a CAM revision.
              </div>
            )}
            <AnimatePresence initial={false}>
              {turns.map((turn) => (
                <motion.div
                  key={turn.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className={`flex flex-col ${turn.role === 'officer' ? 'items-end' : 'items-start'}`}
                >
                  {turn.role === 'system' ? (
                    <div className="text-[11px] text-muted-foreground italic px-2">{turn.content}</div>
                  ) : (
                    <div
                      className={`rounded-2xl px-3.5 py-2.5 max-w-[88%] text-[13px] leading-relaxed ${
                        turn.role === 'officer'
                          ? 'bg-primary text-primary-foreground rounded-br-sm'
                          : 'bg-muted text-foreground rounded-bl-sm border border-border/60'
                      }`}
                    >
                      {turn.status === 'running' ? (
                        <span className="inline-flex items-center gap-2 text-muted-foreground">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" /> Working on it...
                        </span>
                      ) : turn.role === 'copilot' ? (
                        <ReactMarkdown
                          remarkPlugins={[remarkGfm]}
                          components={{
                            p: ({ ...props }) => <p className="mb-2 last:mb-0" {...props} />,
                            ul: ({ ...props }) => <ul className="list-disc ml-4 mb-2 space-y-0.5" {...props} />,
                            li: ({ ...props }) => <li {...props} />,
                            strong: ({ ...props }) => <strong className="font-bold" {...props} />,
                          }}
                        >
                          {turn.content}
                        </ReactMarkdown>
                      ) : (
                        turn.content
                      )}
                    </div>
                  )}
                  {turn.role === 'copilot' && turn.status && turn.status !== 'running' && (
                    <div className="mt-1 px-1">
                      <StatusBadge status={turn.status} />
                    </div>
                  )}
                  {turn.evidenceRefs && turn.evidenceRefs.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1 px-1">
                      {turn.evidenceRefs.slice(0, 4).map((ref) => (
                        <span
                          key={ref}
                          className="text-[10px] px-1.5 py-0.5 rounded-full bg-primary/10 text-primary border border-primary/20"
                          title={`Evidence reference: ${ref}`}
                        >
                          {ref}
                        </span>
                      ))}
                    </div>
                  )}
                </motion.div>
              ))}
            </AnimatePresence>
            <div ref={endRef} />
          </div>

          {/* Confirmation modal for consequential actions */}
          <AnimatePresence>
            {confirmState && (
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 10 }}
                className="border-t border-warning/30 bg-warning/10 p-3"
              >
                <div className="flex items-start gap-2 mb-2">
                  <AlertTriangle className="w-4 h-4 text-warning flex-shrink-0 mt-0.5" />
                  <p className="text-xs text-foreground">{confirmState.description}</p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={confirmPending}
                    disabled={sending}
                    className="flex-1 text-xs font-semibold bg-warning text-warning-foreground rounded-lg py-1.5 hover:opacity-90 disabled:opacity-50"
                  >
                    Confirm &amp; run
                  </button>
                  <button
                    onClick={cancelPending}
                    disabled={sending}
                    className="flex-1 text-xs font-semibold bg-muted rounded-lg py-1.5 hover:bg-muted/80 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Quick actions */}
          <div className="px-3 pt-2 flex gap-1.5 overflow-x-auto no-scrollbar">
            {QUICK_ACTIONS.map((qa) => (
              <button
                key={qa.label}
                onClick={() => send(qa.message)}
                disabled={sending}
                className="flex-shrink-0 flex items-center gap-1 text-[11px] font-medium px-2.5 py-1.5 rounded-full bg-muted hover:bg-muted/70 text-foreground/80 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <qa.icon className="w-3 h-3" /> {qa.label}
              </button>
            ))}
          </div>

          {/* Input */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              send(input);
            }}
            className="p-3 flex items-end gap-2 border-t border-border"
          >
            <textarea
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  send(input);
                }
              }}
              placeholder={activePage === 'dashboard' ? 'Ask about a case...' : 'Ask about this case...'}
              rows={1}
              className="flex-1 resize-none bg-muted rounded-xl px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-primary/30 max-h-24"
            />
            <button
              type="submit"
              disabled={!input.trim() || sending}
              className="w-9 h-9 rounded-xl bg-primary text-primary-foreground flex items-center justify-center disabled:opacity-40 flex-shrink-0"
            >
              {sending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            </button>
          </form>
        </>
      )}
    </motion.div>
  );
}
