export type ActiveView = 'chat' | 'kb';
export type ThemeMode = 'light' | 'dark';
export type ChatMode = 'kb' | 'doc';
export type SearchScope = 'all' | 'public' | 'internal';
export type DocScope = 'public' | 'internal';
export type GraphFilterScope = 'all' | 'public' | 'internal' | 'references';

export interface HealthInfo {
  ok: boolean;
  version: string;
  docs: number;
  llmConfigured: boolean;
  llmModel: string;
  llmBaseUrl: string;
}

export interface TreeFileItem {
  path: string;
  title: string;
  stem: string;
  scope: DocScope;
  summary: string;
  tags: string[];
  updated: string;
}

export interface TreeFolder {
  name: string;
  files: TreeFileItem[];
}

export interface TreeSection {
  id: string;
  label: string;
  scope: DocScope;
  folders: TreeFolder[];
  files: TreeFileItem[];
}

export interface TreeResponse {
  total: number;
  publicCount: number;
  internalCount: number;
  sections: TreeSection[];
  linkMap: Record<string, string>;
}

export interface DocOutLink {
  target: string;
  path: string | null;
  section?: string;
  relation?: string;
  pageRef?: string;
  note?: string;
  resolvedTitle?: string;
  resolvedScope?: DocScope;
  resolvedSection?: string;
}

export interface BacklinkItem {
  path: string;
  title: string;
  scope: DocScope;
  summary: string;
  section?: string;
  relation?: string;
  targetSection?: string;
  pageRef?: string;
  note?: string;
}

export interface DocDetail {
  path: string;
  stem: string;
  title: string;
  section: string;
  scope: DocScope;
  summary: string;
  tags: string[];
  aliases: string[];
  updated: string;
  meta: Record<string, unknown>;
  raw: string;
  body: string;
  outLinks: DocOutLink[];
  backlinks: BacklinkItem[];
  historyCount: number;
}

export interface HistorySnapshot {
  id: string;
  createdAt: string;
  size: number;
}

export interface SearchHit {
  path: string;
  title: string;
  scope: DocScope;
  section: string;
  category: string;
  summary: string;
  tags: string[];
  updated: string;
  score: number;
  snippet: string;
}

export interface GraphNode {
  id: string;
  title: string;
  scope: DocScope;
  section: string;
  group: string;
  summary: string;
  degree: number;
}

export interface GraphEdge {
  source: string;
  target: string;
  relations?: string[];
}

export interface GraphData {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

export interface ModelOption {
  id: string;
  ownedBy?: string;
}

export interface ModelsResponse {
  ok: boolean;
  defaultModel: string;
  source: 'remote' | 'env' | string;
  models: ModelOption[];
}

export interface ChatSource {
  path: string;
  title: string;
  scope: DocScope;
}

export interface KbAction {
  actionId: string;
  type: 'create' | 'append' | 'overwrite';
  folder: string;
  path: string;
  title: string;
  summary: string;
  tags: string[];
  content: string;
  status: 'pending' | 'applied' | 'dismissed';
  appliedPath?: string;
}

export interface ChatSession {
  id: string;
  title: string;
  mode: ChatMode | string;
  model: string;
  boundDocPath: string;
  pinned: boolean;
  messageCount: number;
  preview: string;
  createdAt: string;
  updatedAt: string;
}

export interface ChatAttachment {
  id?: string;
  name: string;
  text: string;
  charCount?: number;
}

export interface ChatMessage {
  id: number;
  localId?: string;
  sessionId: string;
  role: 'user' | 'assistant';
  content: string;
  selectedQuote?: string;
  attachments?: ChatAttachment[];
  reasoning?: string;
  reasoningSec?: number;
  sources?: ChatSource[];
  kbActions?: KbAction[];
  model?: string;
  createdAt?: string;
  isStreaming?: boolean;
  isReasoningStreaming?: boolean;
  statusMessage?: string;
  error?: string;
}

export interface ChatDetailResponse {
  session: ChatSession;
  messages: ChatMessage[];
}

export interface RecentDocEntry {
  path: string;
  title: string;
  scope: DocScope;
  category: string;
}
