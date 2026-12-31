import type {
  ChatDetailResponse,
  ChatMode,
  ChatSession,
  ChatSource,
  DocDetail,
  GraphData,
  HealthInfo,
  HistorySnapshot,
  KbAction,
  ModelsResponse,
  SearchHit,
  SearchScope,
  TreeResponse,
} from '../types';

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export async function apiFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const method = (init.method || 'GET').toUpperCase();
  const headers = new Headers(init.headers || {});
  if (WRITE_METHODS.has(method)) {
    headers.set('X-CellKB-Client', '1');
  }
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  return fetch(input, { ...init, method, headers });
}

async function apiJson<T>(input: string, init: RequestInit = {}): Promise<T> {
  const resp = await apiFetch(input, init);
  let data: Record<string, unknown> | null = null;
  try {
    data = (await resp.json()) as Record<string, unknown>;
  } catch {
    data = null;
  }
  if (!resp.ok) {
    const errMsg =
      (data && typeof data.error === 'string' && data.error) ||
      `请求失败 (HTTP ${resp.status})`;
    throw new ApiError(errMsg, resp.status);
  }
  return data as unknown as T;
}

// ---------------------- Docs & KB ----------------------

export function fetchHealth(): Promise<HealthInfo> {
  return apiJson<HealthInfo>('/api/health');
}

export function fetchVersion(): Promise<{ fingerprint: string }> {
  return apiJson<{ fingerprint: string }>('/api/version');
}

export function fetchTree(): Promise<TreeResponse> {
  return apiJson<TreeResponse>('/api/tree');
}

export function fetchDoc(path: string): Promise<DocDetail> {
  return apiJson<DocDetail>(`/api/doc?path=${encodeURIComponent(path)}`);
}

export function resolveWikilink(target: string): Promise<{ target: string; path: string | null }> {
  return apiJson<{ target: string; path: string | null }>(
    `/api/resolve?target=${encodeURIComponent(target)}`
  );
}

export function searchDocs(
  q: string,
  scope: SearchScope = 'all',
  limit = 18
): Promise<{ results: SearchHit[] }> {
  const params = new URLSearchParams({
    q,
    scope,
    limit: String(limit),
  });
  return apiJson<{ results: SearchHit[] }>(`/api/search?${params.toString()}`);
}

export function fetchGraph(): Promise<GraphData> {
  return apiJson<GraphData>('/api/graph');
}

export function saveDoc(req: {
  path: string;
  content: string;
  allowPublicOverride?: boolean;
  mode?: 'overwrite' | 'append';
}): Promise<{ ok: boolean; doc: DocDetail }> {
  return apiJson<{ ok: boolean; doc: DocDetail }>('/api/doc/save', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export function createDoc(req: {
  folder: string;
  filename?: string;
  title: string;
  summary?: string;
  tags?: string[];
  body?: string;
}): Promise<{ ok: boolean; doc: DocDetail }> {
  return apiJson<{ ok: boolean; doc: DocDetail }>('/api/doc/create', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export function renameDoc(req: {
  oldPath: string;
  newFolder?: string;
  newTitle: string;
}): Promise<{ ok: boolean; doc: DocDetail; updatedLinksCount: number }> {
  return apiJson<{ ok: boolean; doc: DocDetail; updatedLinksCount: number }>('/api/doc/rename', {
    method: 'POST',
    body: JSON.stringify(req),
  });
}

export function deleteDoc(path: string): Promise<{ ok: boolean; trashedTo: string }> {
  return apiJson<{ ok: boolean; trashedTo: string }>('/api/doc/delete', {
    method: 'POST',
    body: JSON.stringify({ path }),
  });
}

export function fetchDocHistory(
  path: string
): Promise<{ path: string; snapshots: HistorySnapshot[] }> {
  return apiJson<{ path: string; snapshots: HistorySnapshot[] }>(
    `/api/doc/history?path=${encodeURIComponent(path)}`
  );
}

export function fetchDocHistoryItem(
  path: string,
  id: string
): Promise<{ id: string; content: string }> {
  return apiJson<{ id: string; content: string }>(
    `/api/doc/history/item?path=${encodeURIComponent(path)}&id=${encodeURIComponent(id)}`
  );
}

export function restoreDocHistory(
  path: string,
  id: string
): Promise<{ ok: boolean; doc: DocDetail }> {
  return apiJson<{ ok: boolean; doc: DocDetail }>('/api/doc/restore', {
    method: 'POST',
    body: JSON.stringify({ path, id }),
  });
}

export function uploadAsset(req: {
  docPath: string;
  filename: string;
  contentBase64: string;
}): Promise<{ ok: boolean; assetPath: string; markdownSrc: string; markdown: string }> {
  return apiJson<{ ok: boolean; assetPath: string; markdownSrc: string; markdown: string }>(
    '/api/asset/upload',
    {
      method: 'POST',
      body: JSON.stringify(req),
    }
  );
}

// ---------------------- Models & LLM ----------------------

export function fetchModels(): Promise<ModelsResponse> {
  return apiJson<ModelsResponse>('/api/models');
}

export function testLlm(model: string): Promise<{ ok: boolean; model: string; reply: string }> {
  return apiJson<{ ok: boolean; model: string; reply: string }>('/api/llm/test', {
    method: 'POST',
    body: JSON.stringify({ model }),
  });
}

export function extractFile(
  filename: string,
  contentBase64: string
): Promise<{ ok: boolean; filename: string; text: string }> {
  return apiJson<{ ok: boolean; filename: string; text: string }>('/api/extract', {
    method: 'POST',
    body: JSON.stringify({ filename, contentBase64 }),
  });
}

// ---------------------- Chat Sessions ----------------------

export function listChatSessions(q = '', limit = 100): Promise<{ sessions: ChatSession[] }> {
  const params = new URLSearchParams({ q, limit: String(limit) });
  return apiJson<{ sessions: ChatSession[] }>(`/api/chats?${params.toString()}`);
}

export function createChatSession(req?: {
  title?: string;
  mode?: ChatMode | string;
  model?: string;
  boundDocPath?: string;
}): Promise<{ ok: boolean; session: ChatSession }> {
  return apiJson<{ ok: boolean; session: ChatSession }>('/api/chats', {
    method: 'POST',
    body: JSON.stringify(req || {}),
  });
}

export function getChatSession(sessionId: string): Promise<ChatDetailResponse> {
  return apiJson<ChatDetailResponse>(`/api/chats/${encodeURIComponent(sessionId)}`);
}

export function updateChatSession(
  sessionId: string,
  req: {
    title?: string;
    pinned?: boolean;
    mode?: string;
    model?: string;
    boundDocPath?: string;
  }
): Promise<{ ok: boolean; session: ChatSession }> {
  return apiJson<{ ok: boolean; session: ChatSession }>(
    `/api/chats/${encodeURIComponent(sessionId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(req),
    }
  );
}

export function deleteChatSession(sessionId: string): Promise<{ ok: boolean }> {
  return apiJson<{ ok: boolean }>(`/api/chats/${encodeURIComponent(sessionId)}`, {
    method: 'DELETE',
  });
}

export function applyKbAction(
  sessionId: string,
  messageId: number,
  req: {
    actionId: string;
    dismiss?: boolean;
    type?: 'create' | 'append' | 'overwrite';
    folder?: string;
    path?: string;
    title?: string;
    summary?: string;
    tags?: string[];
    content?: string;
  }
): Promise<{ ok: boolean; doc?: DocDetail; action: KbAction }> {
  return apiJson<{ ok: boolean; doc?: DocDetail; action: KbAction }>(
    `/api/chats/${encodeURIComponent(sessionId)}/messages/${messageId}/apply-action`,
    {
      method: 'POST',
      body: JSON.stringify(req),
    }
  );
}

// ---------------------- SSE Streaming ----------------------

async function consumeSseStream(
  resp: Response,
  onEvent: (eventName: string, payload: Record<string, unknown>) => void
): Promise<void> {
  if (!resp.ok) {
    let errMsg = `流式请求失败 (HTTP ${resp.status})`;
    try {
      const json = (await resp.json()) as { error?: string };
      if (json?.error) errMsg = json.error;
    } catch {
      // ignore
    }
    throw new ApiError(errMsg, resp.status);
  }
  if (!resp.body) {
    throw new ApiError('响应流不可用', 500);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const dispatchBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    let eventName = 'message';
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('event:')) {
        eventName = line.slice(6).trim();
      } else if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trim());
      }
    }
    if (dataLines.length === 0) return;
    const rawData = dataLines.join('\n');
    try {
      const parsed = JSON.parse(rawData) as Record<string, unknown>;
      onEvent(eventName, parsed);
    } catch {
      // ignore malformed chunk
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let sepIdx = buffer.indexOf('\n\n');
    while (sepIdx !== -1) {
      const block = buffer.slice(0, sepIdx).trim();
      buffer = buffer.slice(sepIdx + 2);
      if (block) dispatchBlock(block);
      sepIdx = buffer.indexOf('\n\n');
    }
  }
  const tail = buffer.trim();
  if (tail) dispatchBlock(tail);
}

export interface ChatStreamHandlers {
  onSession?: (session: ChatSession) => void;
  onStatus?: (stage: string, message: string) => void;
  onSources?: (sources: ChatSource[]) => void;
  onReasoning?: (chunk: string) => void;
  onDelta?: (chunk: string) => void;
  onKbActions?: (actions: KbAction[]) => void;
  onDone?: (payload: {
    session?: ChatSession;
    userMessageId?: number;
    assistantMessageId?: number;
    reasoningSec?: number;
  }) => void;
  onError?: (message: string) => void;
}

export async function streamChat(
  req: {
    sessionId?: string;
    mode: ChatMode;
    model: string;
    question: string;
    currentPath?: string;
    selectedQuote?: string;
    history?: Array<{ role: string; content: string }>;
    enableKbWrite: boolean;
  },
  handlers: ChatStreamHandlers,
  signal?: AbortSignal
): Promise<void> {
  const resp = await apiFetch('/api/chat/stream', {
    method: 'POST',
    body: JSON.stringify(req),
    signal,
  });

  await consumeSseStream(resp, (eventName, payload) => {
    switch (eventName) {
      case 'session':
        if (payload.session) handlers.onSession?.(payload.session as ChatSession);
        break;
      case 'status':
        handlers.onStatus?.(
          String(payload.stage || ''),
          String(payload.message || '')
        );
        break;
      case 'sources':
        handlers.onSources?.((payload.sources as ChatSource[]) || []);
        break;
      case 'reasoning':
        handlers.onReasoning?.(String(payload.content || ''));
        break;
      case 'delta':
        handlers.onDelta?.(String(payload.content || ''));
        break;
      case 'kb_actions':
        handlers.onKbActions?.((payload.actions as KbAction[]) || []);
        break;
      case 'done':
        handlers.onDone?.({
          session: payload.session as ChatSession | undefined,
          userMessageId:
            typeof payload.userMessageId === 'number' ? payload.userMessageId : undefined,
          assistantMessageId:
            typeof payload.assistantMessageId === 'number'
              ? payload.assistantMessageId
              : undefined,
          reasoningSec:
            typeof payload.reasoningSec === 'number' ? payload.reasoningSec : undefined,
        });
        break;
      case 'error':
        handlers.onError?.(String(payload.message || '流式对话发生错误'));
        break;
      default:
        break;
    }
  });
}

export interface OrganizeStreamHandlers {
  onStatus?: (message: string) => void;
  onReasoning?: (chunk: string) => void;
  onDelta?: (chunk: string) => void;
  onDone?: () => void;
  onError?: (message: string) => void;
}

export async function streamOrganize(
  req: { rawNotes: string; folder: string; model: string },
  handlers: OrganizeStreamHandlers,
  signal?: AbortSignal
): Promise<void> {
  const resp = await apiFetch('/api/organize/stream', {
    method: 'POST',
    body: JSON.stringify(req),
    signal,
  });

  await consumeSseStream(resp, (eventName, payload) => {
    switch (eventName) {
      case 'status':
        handlers.onStatus?.(String(payload.message || ''));
        break;
      case 'reasoning':
        handlers.onReasoning?.(String(payload.content || ''));
        break;
      case 'delta':
        handlers.onDelta?.(String(payload.content || ''));
        break;
      case 'done':
        handlers.onDone?.();
        break;
      case 'error':
        handlers.onError?.(String(payload.message || '整理失败'));
        break;
      default:
        break;
    }
  });
}
