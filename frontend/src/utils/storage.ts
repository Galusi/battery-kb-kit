import type { ActiveView, ChatMode, RecentDocEntry, ThemeMode } from '../types';

const KEYS = {
  VIEW: 'cellkb:v21:view',
  THEME: 'cellkb:v21:theme',
  MODEL: 'cellkb:v21:model',
  CUSTOM_MODELS: 'cellkb:v21:customModels',
  CHAT_MODE: 'cellkb:v21:chatMode',
  ENABLE_KB_WRITE: 'cellkb:v21:enableKbWrite',
  AUTO_APPLY_KB: 'cellkb:v21:autoApplyKb',
  RECENT_DOCS: 'cellkb:v21:recentDocs',
  LAST_DOC_PATH: 'cellkb:v21:lastDocPath',
  ACTIVE_SESSION_ID: 'cellkb:v21:activeSessionId',
} as const;

function safeGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // ignore quota/private mode errors
  }
}

export function loadSavedView(): ActiveView {
  const v = safeGet(KEYS.VIEW);
  return v === 'chat' || v === 'kb' ? v : 'kb';
}

export function saveView(view: ActiveView): void {
  safeSet(KEYS.VIEW, view);
}

export function loadSavedTheme(): ThemeMode {
  const v = safeGet(KEYS.THEME);
  if (v === 'light' || v === 'dark') return v;
  return 'light';
}

export function saveTheme(theme: ThemeMode): void {
  safeSet(KEYS.THEME, theme);
}

export function loadSavedModel(): string {
  return safeGet(KEYS.MODEL) || '';
}

export function saveModel(model: string): void {
  safeSet(KEYS.MODEL, model);
}

export function loadCustomModels(): string[] {
  const raw = safeGet(KEYS.CUSTOM_MODELS);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.filter((x): x is string => typeof x === 'string' && !!x.trim()) : [];
  } catch {
    return [];
  }
}

export function saveCustomModels(models: string[]): void {
  safeSet(KEYS.CUSTOM_MODELS, JSON.stringify(models));
}

export function loadChatMode(): ChatMode {
  const v = safeGet(KEYS.CHAT_MODE);
  return v === 'kb' || v === 'bm25' || v === 'doc' ? v : 'kb';
}

export function saveChatMode(mode: ChatMode): void {
  safeSet(KEYS.CHAT_MODE, mode);
}

export function loadEnableKbWrite(): boolean {
  const v = safeGet(KEYS.ENABLE_KB_WRITE);
  return v === null ? true : v === 'true';
}

export function saveEnableKbWrite(val: boolean): void {
  safeSet(KEYS.ENABLE_KB_WRITE, String(val));
}

export function loadAutoApplyKb(): boolean {
  return safeGet(KEYS.AUTO_APPLY_KB) === 'true';
}

export function saveAutoApplyKb(val: boolean): void {
  safeSet(KEYS.AUTO_APPLY_KB, String(val));
}

export function loadRecentDocs(): RecentDocEntry[] {
  const raw = safeGet(KEYS.RECENT_DOCS);
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? (arr as RecentDocEntry[]).slice(0, 8) : [];
  } catch {
    return [];
  }
}

export function pushRecentDoc(entry: RecentDocEntry): RecentDocEntry[] {
  const prev = loadRecentDocs().filter((item) => item.path !== entry.path);
  const next = [entry, ...prev].slice(0, 8);
  safeSet(KEYS.RECENT_DOCS, JSON.stringify(next));
  return next;
}

export function loadLastDocPath(): string {
  return safeGet(KEYS.LAST_DOC_PATH) || '';
}

export function saveLastDocPath(path: string): void {
  safeSet(KEYS.LAST_DOC_PATH, path);
}

export function loadActiveSessionId(): string {
  return safeGet(KEYS.ACTIVE_SESSION_ID) || '';
}

export function saveActiveSessionId(id: string): void {
  safeSet(KEYS.ACTIVE_SESSION_ID, id);
}
