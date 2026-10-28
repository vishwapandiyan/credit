// API client for Agent 7's copilot endpoints (POST /cases/{id}/copilot/*).
// Auth is shared with the rest of the desk via lib/deskAuth, so copilot tool
// calls are attributed to the same officer as everything else. This previously
// hardcoded 'officer-1' and sent no bearer token, which meant that once
// sign-in began issuing real tokens, copilot actions were logged against a
// different officer than the one actually signed in.
import { API_BASE } from './config';
import { currentOfficerId, deskJsonHeaders } from './deskAuth';

function headers(extra?: Record<string, string>): Record<string, string> {
  return deskJsonHeaders(extra || {});
}

export interface ToolResultPayload {
  ok: boolean;
  data: unknown;
  message: string;
  read_only: boolean;
  evidence_refs: string[];
}

export interface CopilotMessageResult {
  reply: string;
  source: 'deterministic_catalogue' | 'tool' | 'llm_answer' | 'refusal' | 'clarify' | 'pending_confirmation';
  tool_name: string | null;
  tool_result: ToolResultPayload | null;
  evidence_refs: string[];
  requires_confirmation?: boolean;
  pending_tool?: string;
  pending_args?: Record<string, unknown>;
}

export interface CopilotMessage {
  message_id: string;
  at: string;
  role: 'officer' | 'copilot' | 'system';
  content: string;
  tool?: string;
  source?: string;
}

export interface CopilotTask {
  task_id: string;
  case_id: string;
  kind: string;
  description: string;
  status: 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
  progress: number;
  steps: { at: string; note?: string }[];
  outputs: unknown;
  errors: string[];
  created_at: string;
  updated_at: string;
}

export interface CopilotToolSchema {
  name: string;
  description: string;
  read_only: boolean;
  requires_confirmation: boolean;
  agent: string;
}

async function parseOrThrow(res: Response) {
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = await res.json();
      detail = body.detail || detail;
    } catch {
      // ignore body parse failure, use default detail
    }
    throw new Error(detail);
  }
  return res.json();
}

export const copilotClient = {
  async sendMessage(caseId: string, message: string): Promise<CopilotMessageResult> {
    const res = await fetch(`${API_BASE}/cases/${caseId}/copilot/message`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ message }),
    });
    return parseOrThrow(res);
  },

  /** Streams via SSE. Calls onStatus for intermediate state changes and
   * resolves with the final result once the `result` event arrives.
   */
  async sendMessageStream(
    caseId: string,
    message: string,
    onStatus: (state: string, detail?: string) => void
  ): Promise<CopilotMessageResult> {
    const res = await fetch(`${API_BASE}/cases/${caseId}/copilot/message/stream`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ message }),
    });
    if (!res.ok || !res.body) {
      throw new Error(`Copilot stream failed (${res.status})`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let result: CopilotMessageResult | null = null;
    let errorDetail: string | null = null;

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split('\n\n');
      buffer = events.pop() || '';
      for (const raw of events) {
        const lines = raw.split('\n');
        let event = 'message';
        let data = '';
        for (const line of lines) {
          if (line.startsWith('event: ')) event = line.slice(7).trim();
          if (line.startsWith('data: ')) data = line.slice(6);
        }
        if (!data) continue;
        const parsed = JSON.parse(data);
        if (event === 'status') onStatus(parsed.state, parsed.detail);
        if (event === 'result') result = parsed;
        if (event === 'error') errorDetail = parsed.detail;
      }
    }
    if (errorDetail) throw new Error(errorDetail);
    if (!result) throw new Error('Copilot stream ended without a result.');
    return result;
  },

  async confirmTool(caseId: string, tool: string, args: Record<string, unknown>, message?: string): Promise<CopilotMessageResult> {
    const res = await fetch(`${API_BASE}/cases/${caseId}/copilot/confirm`, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ tool, args, message }),
    });
    return parseOrThrow(res);
  },

  async getHistory(caseId: string): Promise<{ session_id: string; objective: string | null; messages: CopilotMessage[] }> {
    const res = await fetch(`${API_BASE}/cases/${caseId}/copilot/history`, { headers: headers() });
    return parseOrThrow(res);
  },

  async setObjective(caseId: string, objective: string): Promise<{ objective: string }> {
    const res = await fetch(`${API_BASE}/cases/${caseId}/copilot/objective`, {
      method: 'PUT',
      headers: headers(),
      body: JSON.stringify({ objective }),
    });
    return parseOrThrow(res);
  },

  async listTasks(caseId: string): Promise<{ tasks: CopilotTask[] }> {
    const res = await fetch(`${API_BASE}/cases/${caseId}/copilot/tasks`, { headers: headers() });
    return parseOrThrow(res);
  },

  async getTask(caseId: string, taskId: string): Promise<CopilotTask> {
    const res = await fetch(`${API_BASE}/cases/${caseId}/copilot/tasks/${taskId}`, { headers: headers() });
    return parseOrThrow(res);
  },

  async cancelTask(caseId: string, taskId: string): Promise<CopilotTask> {
    const res = await fetch(`${API_BASE}/cases/${caseId}/copilot/tasks/${taskId}/cancel`, {
      method: 'POST',
      headers: headers(),
    });
    return parseOrThrow(res);
  },

  async listTools(caseId: string): Promise<{ tools: CopilotToolSchema[] }> {
    const res = await fetch(`${API_BASE}/cases/${caseId}/copilot/tools`, { headers: headers() });
    return parseOrThrow(res);
  },
};

// Re-exported for existing consumers. Resolved per-call now rather than being
// a module constant, so it follows the signed-in officer.
export { currentOfficerId };
