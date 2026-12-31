import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { XProvider } from '@ant-design/x';
import { Button, ConfigProvider, Segmented, Tooltip, message, theme } from 'antd';
import {
  BookOpen,
  BatteryCharging,
  MessageSquare,
  Moon,
  Network,
  Search,
  Sparkles,
  Sun,
} from 'lucide-react';
import {
  applyKbAction as apiApplyKbAction,
  deleteChatSession,
  fetchDoc,
  fetchModels,
  fetchTree,
  fetchVersion,
  getChatSession,
  listChatSessions,
  resolveWikilink,
  streamChat,
  updateChatSession,
} from './api/client';
import { ChatWorkspace } from './components/chat/ChatWorkspace';
import { KnowledgeGraphModal } from './components/graph/KnowledgeGraphModal';
import { KbWorkspace } from './components/kb/KbWorkspace';
import { OrganizeDrawer } from './components/organize/OrganizeDrawer';
import { CommandSearchModal } from './components/search/CommandSearchModal';
import type {
  ActiveView,
  ChatMessage,
  ChatMode,
  ChatSession,
  DocDetail,
  KbAction,
  ModelOption,
  RecentDocEntry,
  ThemeMode,
  TreeResponse,
} from './types';
import { extractCategoryFromPath } from './utils/markdown';
import {
  loadActiveSessionId,
  loadAutoApplyKb,
  loadChatMode,
  loadCustomModels,
  loadEnableKbWrite,
  loadLastDocPath,
  loadRecentDocs,
  loadSavedModel,
  loadSavedTheme,
  loadSavedView,
  pushRecentDoc,
  saveActiveSessionId,
  saveAutoApplyKb,
  saveChatMode,
  saveCustomModels,
  saveEnableKbWrite,
  saveLastDocPath,
  saveModel,
  saveTheme,
  saveView,
} from './utils/storage';

const isMac = typeof navigator !== 'undefined' && /Mac|iPod|iPhone|iPad/i.test(navigator.platform);

function pickDefaultDocPath(tree: TreeResponse): string {
  for (const sec of tree.sections) {
    if (sec.files.length > 0) return sec.files[0].path;
    for (const fl of sec.folders) {
      if (fl.files.length > 0) return fl.files[0].path;
    }
  }
  return '';
}

export const App: React.FC = () => {
  // Primary UI state
  const [activeView, setActiveView] = useState<ActiveView>(loadSavedView);
  const [themeMode, setThemeMode] = useState<ThemeMode>(loadSavedTheme);
  const isDark = themeMode === 'dark';

  // Modals / Drawers
  const [searchOpen, setSearchOpen] = useState(false);
  const [graphOpen, setGraphOpen] = useState(false);
  const [organizeOpen, setOrganizeOpen] = useState(false);

  // Knowledge Base state
  const [tree, setTree] = useState<TreeResponse | null>(null);
  const [activeDoc, setActiveDoc] = useState<DocDetail | null>(null);
  const [loadingDoc, setLoadingDoc] = useState(false);
  const [recentDocs, setRecentDocs] = useState<RecentDocEntry[]>(loadRecentDocs);
  const [pendingSectionAnchor, setPendingSectionAnchor] = useState<string | null>(null);
  const [navHistory, setNavHistory] = useState<string[]>([]);
  const [navIndex, setNavIndex] = useState<number>(-1);
  const fingerprintRef = useRef<string>('');

  // Models state
  const [models, setModels] = useState<ModelOption[]>([]);
  const [customModels, setCustomModels] = useState<string[]>(loadCustomModels);
  const [selectedModel, setSelectedModel] = useState<string>(loadSavedModel);
  const [loadingModels, setLoadingModels] = useState(false);

  // Shared AI Chat state (synced seamlessly between Full-Page Chat and KB Copilot)
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>(loadActiveSessionId);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loadingSession, setLoadingSession] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [chatMode, setChatMode] = useState<ChatMode>(loadChatMode);
  const [selectedQuote, setSelectedQuote] = useState<string>('');
  const [enableKbWrite, setEnableKbWrite] = useState<boolean>(loadEnableKbWrite);
  const [autoApplyKb, setAutoApplyKb] = useState<boolean>(loadAutoApplyKb);

  const streamAbortRef = useRef<AbortController | null>(null);
  const sessionQueryRef = useRef<string>('');

  // Sync theme to document root
  useEffect(() => {
    document.documentElement.dataset.theme = themeMode;
    saveTheme(themeMode);
  }, [themeMode]);

  const handleChangeView = useCallback((v: ActiveView) => {
    setActiveView(v);
    saveView(v);
  }, []);

  // Global Cmd/Ctrl+K shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Load models
  const refreshModels = useCallback(async () => {
    setLoadingModels(true);
    try {
      const res = await fetchModels();
      setModels(res.models || []);
      setSelectedModel((prev) => {
        if (prev) return prev;
        const next = res.defaultModel || res.models?.[0]?.id || '';
        if (next) saveModel(next);
        return next;
      });
    } catch {
      // silent fallback
    } finally {
      setLoadingModels(false);
    }
  }, []);

  // Open a document and push to nav stack
  const openDoc = useCallback(
    async (path: string, section?: string, pushHistory = true) => {
      if (!path) return;
      setLoadingDoc(true);
      try {
        const doc = await fetchDoc(path);
        setActiveDoc(doc);
        saveLastDocPath(doc.path);
        setRecentDocs(
          pushRecentDoc({
            path: doc.path,
            title: doc.title,
            scope: doc.scope,
            category: extractCategoryFromPath(doc.path),
          })
        );
        if (section) {
          setPendingSectionAnchor(section);
        }
        if (pushHistory) {
          setNavHistory((prev) => {
            const sliced = prev.slice(0, navIndex + 1);
            if (sliced[sliced.length - 1] === doc.path) return sliced;
            const next = [...sliced, doc.path].slice(-50);
            setNavIndex(next.length - 1);
            return next;
          });
        }
      } catch (err) {
        message.error(err instanceof Error ? err.message : `无法打开文档：${path}`);
      } finally {
        setLoadingDoc(false);
      }
    },
    [navIndex]
  );

  // Refresh KB tree
  const refreshTree = useCallback(async (): Promise<TreeResponse | null> => {
    try {
      const data = await fetchTree();
      setTree(data);
      return data;
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载知识库目录失败');
      return null;
    }
  }, []);

  // Refresh chat sessions list
  const refreshSessions = useCallback(async (q?: string) => {
    const query = q !== undefined ? q : sessionQueryRef.current;
    sessionQueryRef.current = query;
    try {
      const res = await listChatSessions(query, 100);
      setSessions(res.sessions || []);
    } catch {
      // ignore
    }
  }, []);

  // Load a specific chat session
  const loadSessionDetail = useCallback(async (sessionId: string) => {
    if (!sessionId) {
      setActiveSessionId('');
      setMessages([]);
      saveActiveSessionId('');
      return;
    }
    setLoadingSession(true);
    try {
      const detail = await getChatSession(sessionId);
      setActiveSessionId(detail.session.id);
      saveActiveSessionId(detail.session.id);
      setMessages(detail.messages || []);
    } catch {
      setActiveSessionId('');
      setMessages([]);
      saveActiveSessionId('');
    } finally {
      setLoadingSession(false);
    }
  }, []);

  // Initial bootstrap
  useEffect(() => {
    let cancelled = false;
    const init = async () => {
      void refreshModels();
      const [treeRes, sessionsRes, verRes] = await Promise.all([
        refreshTree(),
        listChatSessions('', 100).catch(() => ({ sessions: [] as ChatSession[] })),
        fetchVersion().catch(() => ({ fingerprint: '' })),
      ]);
      if (cancelled) return;
      fingerprintRef.current = verRes.fingerprint || '';
      setSessions(sessionsRes.sessions || []);

      // Restore last opened document or first doc
      if (treeRes) {
        const lastPath = loadLastDocPath();
        const exists =
          lastPath &&
          treeRes.sections.some(
            (s) =>
              s.files.some((f) => f.path === lastPath) ||
              s.folders.some((fl) => fl.files.some((f) => f.path === lastPath))
          );
        const initialPath = exists ? lastPath : pickDefaultDocPath(treeRes);
        if (initialPath) {
          void openDoc(initialPath, undefined, true);
        }
      }

      // Restore last active chat session if still present
      const savedSid = loadActiveSessionId();
      if (savedSid && sessionsRes.sessions.some((s) => s.id === savedSid)) {
        void loadSessionDetail(savedSid);
      }
    };
    void init();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Lightweight background fingerprint polling for external file edits
  useEffect(() => {
    const timer = window.setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      try {
        const { fingerprint } = await fetchVersion();
        if (fingerprint && fingerprintRef.current && fingerprint !== fingerprintRef.current) {
          fingerprintRef.current = fingerprint;
          void refreshTree();
        } else if (fingerprint && !fingerprintRef.current) {
          fingerprintRef.current = fingerprint;
        }
      } catch {
        // ignore transient poll error
      }
    }, 8000);
    return () => window.clearInterval(timer);
  }, [refreshTree]);

  // Document mutated handler (create/save/rename/delete/restore/apply-action)
  const handleDocMutated = useCallback(
    async (nextOpenPath?: string) => {
      const updatedTree = await refreshTree();
      if (nextOpenPath) {
        await openDoc(nextOpenPath, undefined, true);
      } else if (nextOpenPath === '' && updatedTree) {
        const fallback = pickDefaultDocPath(updatedTree);
        if (fallback) await openDoc(fallback, undefined, true);
        else setActiveDoc(null);
      }
    },
    [refreshTree, openDoc]
  );

  // Navigate to doc from Chat / Search / Graph (switches to KB view automatically)
  const handleOpenDocFromAnywhere = useCallback(
    (path: string, section?: string) => {
      handleChangeView('kb');
      void openDoc(path, section, true);
    },
    [handleChangeView, openDoc]
  );

  // Resolve [[wikilink]] click
  const handleWikilinkClick = useCallback(
    async (target: string, section?: string) => {
      const clean = target.trim();
      if (!clean) return;
      const localHit = tree?.linkMap?.[clean.toLowerCase()];
      if (localHit) {
        handleOpenDocFromAnywhere(localHit, section);
        return;
      }
      try {
        const res = await resolveWikilink(clean);
        if (res.path) {
          handleOpenDocFromAnywhere(res.path, section);
        } else {
          message.warning(`知识库中暂未找到双链目标：《${clean}》`);
        }
      } catch {
        message.warning(`无法解析双链：《${clean}》`);
      }
    },
    [tree, handleOpenDocFromAnywhere]
  );

  // Nav history Back/Forward
  const canGoBack = navIndex > 0;
  const canGoForward = navIndex >= 0 && navIndex < navHistory.length - 1;

  const handleGoBack = useCallback(() => {
    if (!canGoBack) return;
    const nextIdx = navIndex - 1;
    setNavIndex(nextIdx);
    void openDoc(navHistory[nextIdx], undefined, false);
  }, [canGoBack, navIndex, navHistory, openDoc]);

  const handleGoForward = useCallback(() => {
    if (!canGoForward) return;
    const nextIdx = navIndex + 1;
    setNavIndex(nextIdx);
    void openDoc(navHistory[nextIdx], undefined, false);
  }, [canGoForward, navIndex, navHistory, openDoc]);

  // Apply / Dismiss AI KB Action Card
  const handleApplyKbAction = useCallback(
    async (
      sessionId: string,
      messageId: number,
      payload: {
        actionId: string;
        dismiss?: boolean;
        type: 'create' | 'append' | 'overwrite';
        folder: string;
        path: string;
        title: string;
        summary: string;
        tags: string[];
        content: string;
      }
    ) => {
      try {
        const res = await apiApplyKbAction(sessionId, messageId, payload);
        setMessages((prev) =>
          prev.map((m) => {
            if (m.id !== messageId) return m;
            return {
              ...m,
              kbActions: (m.kbActions || []).map((a) =>
                a.actionId === payload.actionId ? res.action : a
              ),
            };
          })
        );
        if (payload.dismiss) {
          message.info('已忽略该知识写入提议');
        } else {
          message.success(`已成功写入知识库：${res.doc?.path || res.action.appliedPath}`);
          await refreshTree();
          if (activeDoc && res.doc && activeDoc.path === res.doc.path) {
            setActiveDoc(res.doc);
          }
        }
      } catch (err) {
        message.error(err instanceof Error ? err.message : '执行知识写入失败');
      }
    },
    [refreshTree, activeDoc]
  );

  // Send AI chat message (SSE streaming)
  const handleSendChat = useCallback(
    async (question: string) => {
      const trimmed = question.trim();
      if (!trimmed || isStreaming) return;

      streamAbortRef.current?.abort();
      const ctrl = new AbortController();
      streamAbortRef.current = ctrl;

      const quoteToSend = selectedQuote;
      setSelectedQuote('');

      const tempUserLocalId = `u-${Date.now()}`;
      const tempAsstLocalId = `a-${Date.now() + 1}`;
      const currentSid = activeSessionId;

      const historyPayload = messages.slice(-8).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      setMessages((prev) => [
        ...prev,
        {
          id: -1,
          localId: tempUserLocalId,
          sessionId: currentSid,
          role: 'user',
          content: trimmed,
          selectedQuote: quoteToSend,
          model: selectedModel,
        },
        {
          id: -2,
          localId: tempAsstLocalId,
          sessionId: currentSid,
          role: 'assistant',
          content: '',
          reasoning: '',
          sources: [],
          kbActions: [],
          model: selectedModel,
          isStreaming: true,
          isReasoningStreaming: false,
          statusMessage: '正在连接知识库与大模型…',
        },
      ]);

      setIsStreaming(true);

      let resolvedSessionId = currentSid;
      let capturedActions: KbAction[] = [];

      const patchAssistant = (updater: (m: ChatMessage) => ChatMessage) => {
        setMessages((prev) =>
          prev.map((m) => (m.localId === tempAsstLocalId ? updater(m) : m))
        );
      };

      try {
        await streamChat(
          {
            sessionId: currentSid || '',
            mode: chatMode,
            model: selectedModel,
            question: trimmed,
            currentPath: activeDoc?.path || '',
            selectedQuote: quoteToSend,
            history: historyPayload,
            enableKbWrite,
          },
          {
            onSession: (sess) => {
              resolvedSessionId = sess.id;
              setActiveSessionId(sess.id);
              saveActiveSessionId(sess.id);
              setSessions((prev) => {
                const exists = prev.some((s) => s.id === sess.id);
                if (exists) return prev.map((s) => (s.id === sess.id ? sess : s));
                return [sess, ...prev];
              });
              setMessages((prev) =>
                prev.map((m) =>
                  m.localId === tempUserLocalId || m.localId === tempAsstLocalId
                    ? { ...m, sessionId: sess.id }
                    : m
                )
              );
            },
            onStatus: (_stage, msg) => {
              patchAssistant((m) => ({ ...m, statusMessage: msg }));
            },
            onSources: (sources) => {
              patchAssistant((m) => ({ ...m, sources }));
            },
            onReasoning: (chunk) => {
              patchAssistant((m) => ({
                ...m,
                reasoning: (m.reasoning || '') + chunk,
                isReasoningStreaming: true,
                statusMessage: '',
              }));
            },
            onDelta: (chunk) => {
              patchAssistant((m) => ({
                ...m,
                content: (m.content || '') + chunk,
                isReasoningStreaming: false,
                statusMessage: '',
              }));
            },
            onKbActions: (actions) => {
              capturedActions = actions;
              patchAssistant((m) => ({ ...m, kbActions: actions }));
            },
            onDone: (payload) => {
              const finalSid = payload.session?.id || resolvedSessionId;
              const finalAsstId = payload.assistantMessageId;
              const finalUserId = payload.userMessageId;
              setMessages((prev) =>
                prev.map((m) => {
                  if (m.localId === tempUserLocalId && typeof finalUserId === 'number') {
                    return { ...m, id: finalUserId, sessionId: finalSid };
                  }
                  if (m.localId === tempAsstLocalId) {
                    return {
                      ...m,
                      id: typeof finalAsstId === 'number' ? finalAsstId : m.id,
                      sessionId: finalSid,
                      reasoningSec:
                        typeof payload.reasoningSec === 'number'
                          ? payload.reasoningSec
                          : m.reasoningSec,
                      isStreaming: false,
                      isReasoningStreaming: false,
                      statusMessage: '',
                    };
                  }
                  return m;
                })
              );

              if (payload.session) {
                const updatedSess = payload.session;
                setSessions((prev) => {
                  const rest = prev.filter((s) => s.id !== updatedSess.id);
                  return [updatedSess, ...rest];
                });
              } else {
                void refreshSessions();
              }

              // Optional auto-apply internal KB proposals when user opted in
              if (
                autoApplyKb &&
                enableKbWrite &&
                finalSid &&
                typeof finalAsstId === 'number' &&
                capturedActions.length > 0
              ) {
                void (async () => {
                  for (const act of capturedActions) {
                    if (act.status === 'pending') {
                      await handleApplyKbAction(finalSid, finalAsstId, {
                        actionId: act.actionId,
                        dismiss: false,
                        type: act.type,
                        folder: act.folder || '10-internal',
                        path: act.path || '',
                        title: act.title || '',
                        summary: act.summary || '',
                        tags: act.tags || [],
                        content: act.content || '',
                      });
                    }
                  }
                })();
              }
            },
            onError: (errMsg) => {
              patchAssistant((m) => ({
                ...m,
                error: errMsg,
                isStreaming: false,
                isReasoningStreaming: false,
                statusMessage: '',
              }));
            },
          },
          ctrl.signal
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          patchAssistant((m) => ({
            ...m,
            isStreaming: false,
            isReasoningStreaming: false,
            statusMessage: '',
          }));
        } else {
          patchAssistant((m) => ({
            ...m,
            error: err instanceof Error ? err.message : '请求失败',
            isStreaming: false,
            isReasoningStreaming: false,
            statusMessage: '',
          }));
        }
      } finally {
        setIsStreaming(false);
        streamAbortRef.current = null;
      }
    },
    [
      isStreaming,
      selectedQuote,
      activeSessionId,
      messages,
      selectedModel,
      chatMode,
      activeDoc?.path,
      enableKbWrite,
      autoApplyKb,
      refreshSessions,
      handleApplyKbAction,
    ]
  );

  const handleStopChat = useCallback(() => {
    streamAbortRef.current?.abort();
    setIsStreaming(false);
  }, []);

  // Session management handlers
  const handleNewSession = useCallback(() => {
    if (isStreaming) return;
    setActiveSessionId('');
    saveActiveSessionId('');
    setMessages([]);
    setSelectedQuote('');
  }, [isStreaming]);

  const handlePinSession = useCallback(
    async (sid: string, pinned: boolean) => {
      try {
        await updateChatSession(sid, { pinned });
        await refreshSessions();
      } catch (err) {
        message.error(err instanceof Error ? err.message : '更新置顶状态失败');
      }
    },
    [refreshSessions]
  );

  const handleRenameSession = useCallback(
    async (sid: string, title: string) => {
      try {
        await updateChatSession(sid, { title });
        await refreshSessions();
        message.success('会话名称已更新');
      } catch (err) {
        message.error(err instanceof Error ? err.message : '重命名失败');
      }
    },
    [refreshSessions]
  );

  const handleDeleteSession = useCallback(
    async (sid: string) => {
      try {
        await deleteChatSession(sid);
        if (activeSessionId === sid) {
          setActiveSessionId('');
          saveActiveSessionId('');
          setMessages([]);
        }
        await refreshSessions();
        message.success('会话已删除');
      } catch (err) {
        message.error(err instanceof Error ? err.message : '删除会话失败');
      }
    },
    [activeSessionId, refreshSessions]
  );

  // Model & preference handlers
  const handleSelectModel = useCallback((m: string) => {
    setSelectedModel(m);
    saveModel(m);
  }, []);

  const handleAddCustomModel = useCallback((m: string) => {
    setCustomModels((prev) => {
      if (prev.includes(m)) return prev;
      const next = [m, ...prev];
      saveCustomModels(next);
      return next;
    });
  }, []);

  const handleChangeMode = useCallback((m: ChatMode) => {
    setChatMode(m);
    saveChatMode(m);
  }, []);

  const handleToggleKbWrite = useCallback((val: boolean) => {
    setEnableKbWrite(val);
    saveEnableKbWrite(val);
  }, []);

  const handleToggleAutoApplyKb = useCallback((val: boolean) => {
    setAutoApplyKb(val);
    saveAutoApplyKb(val);
  }, []);

  const activeSession = useMemo(
    () => sessions.find((s) => s.id === activeSessionId) || null,
    [sessions, activeSessionId]
  );

  return (
    <ConfigProvider
      theme={{
        algorithm: isDark ? theme.darkAlgorithm : theme.defaultAlgorithm,
        token: {
          colorPrimary: '#2563eb',
          borderRadius: 8,
          fontFamily:
            "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'PingFang SC', 'Microsoft YaHei', 'Segoe UI', Roboto, sans-serif",
        },
      }}
    >
      <XProvider>
        <div className="kb-app-shell">
          {/* Top Bar */}
          <header className="kb-topbar">
            <div className="kb-topbar-left">
              <div className="kb-brand" onClick={() => handleChangeView('kb')}>
                <span className="kb-brand-mark">
                  <BatteryCharging size={16} />
                </span>
                <span className="kb-brand-name">CELL·KB</span>
              </div>
              {tree ? (
                <span className="kb-brand-stats">
                  {tree.publicCount} 公开 · {tree.internalCount} 内部
                </span>
              ) : null}

              <div className="kb-primary-switcher">
                <Segmented
                  value={activeView}
                  onChange={(v) => handleChangeView(v as ActiveView)}
                  options={[
                    {
                      value: 'chat',
                      label: (
                        <span className="kb-seg-label">
                          <MessageSquare size={14} />
                          <span>AI 对话</span>
                        </span>
                      ),
                    },
                    {
                      value: 'kb',
                      label: (
                        <span className="kb-seg-label">
                          <BookOpen size={14} />
                          <span>知识库</span>
                        </span>
                      ),
                    },
                  ]}
                />
              </div>
            </div>

            <div className="kb-topbar-center">
              <button
                type="button"
                className="kb-search-trigger"
                onClick={() => setSearchOpen(true)}
              >
                <Search size={14} className="kb-search-trigger-icon" />
                <span className="kb-search-trigger-text">
                  搜索电芯机理、参数、内部口径…
                </span>
                <kbd className="kb-search-trigger-kbd">{isMac ? '⌘K' : 'Ctrl K'}</kbd>
              </button>
            </div>

            <div className="kb-topbar-right">
              <Button
                size="small"
                type="text"
                icon={<Network size={14} />}
                onClick={() => setGraphOpen(true)}
              >
                图谱
              </Button>
              <Button
                size="small"
                type="text"
                icon={<Sparkles size={14} />}
                onClick={() => setOrganizeOpen(true)}
              >
                导入整理
              </Button>
              <Tooltip title={isDark ? '切换亮色模式' : '切换暗色模式'}>
                <Button
                  size="small"
                  type="text"
                  icon={isDark ? <Sun size={15} /> : <Moon size={15} />}
                  onClick={() => setThemeMode((t) => (t === 'dark' ? 'light' : 'dark'))}
                />
              </Tooltip>
            </div>
          </header>

          {/* Main Workspace Area */}
          <div className="kb-app-body">
            {activeView === 'chat' ? (
              <ChatWorkspace
                sessions={sessions}
                activeSessionId={activeSessionId}
                messages={messages}
                loadingSession={loadingSession}
                isStreaming={isStreaming}
                isDark={isDark}
                chatMode={chatMode}
                currentDocTitle={activeDoc?.title}
                currentDocPath={activeDoc?.path}
                selectedQuote={selectedQuote}
                enableKbWrite={enableKbWrite}
                autoApplyKb={autoApplyKb}
                models={models}
                customModels={customModels}
                selectedModel={selectedModel}
                loadingModels={loadingModels}
                onSearchSessions={(q) => void refreshSessions(q)}
                onSelectSession={(sid) => void loadSessionDetail(sid)}
                onNewSession={handleNewSession}
                onPinSession={handlePinSession}
                onRenameSession={handleRenameSession}
                onDeleteSession={handleDeleteSession}
                onChangeMode={handleChangeMode}
                onClearQuote={() => setSelectedQuote('')}
                onToggleKbWrite={handleToggleKbWrite}
                onToggleAutoApplyKb={handleToggleAutoApplyKb}
                onSelectModel={handleSelectModel}
                onAddCustomModel={handleAddCustomModel}
                onRefreshModels={refreshModels}
                onSend={(q) => void handleSendChat(q)}
                onStop={handleStopChat}
                onOpenDoc={(p) => handleOpenDocFromAnywhere(p)}
                onWikilinkClick={(t, s) => void handleWikilinkClick(t, s)}
                onApplyKbAction={handleApplyKbAction}
              />
            ) : (
              <KbWorkspace
                tree={tree}
                activeDoc={activeDoc}
                loadingDoc={loadingDoc}
                pendingSectionAnchor={pendingSectionAnchor}
                onClearSectionAnchor={() => setPendingSectionAnchor(null)}
                canGoBack={canGoBack}
                canGoForward={canGoForward}
                isDark={isDark}
                activeSessionId={activeSessionId}
                activeSession={activeSession}
                messages={messages}
                isStreaming={isStreaming}
                chatMode={chatMode}
                selectedQuote={selectedQuote}
                enableKbWrite={enableKbWrite}
                autoApplyKb={autoApplyKb}
                models={models}
                customModels={customModels}
                selectedModel={selectedModel}
                loadingModels={loadingModels}
                onSelectDoc={(p, s) => void openDoc(p, s, true)}
                onGoBack={handleGoBack}
                onGoForward={handleGoForward}
                onWikilinkClick={(t, s) => void handleWikilinkClick(t, s)}
                onDocMutated={handleDocMutated}
                onExpandChatFullPage={() => handleChangeView('chat')}
                onSetSelectedQuote={setSelectedQuote}
                onClearQuote={() => setSelectedQuote('')}
                onChangeMode={handleChangeMode}
                onToggleKbWrite={handleToggleKbWrite}
                onToggleAutoApplyKb={handleToggleAutoApplyKb}
                onSelectModel={handleSelectModel}
                onAddCustomModel={handleAddCustomModel}
                onRefreshModels={refreshModels}
                onSendChat={(q) => void handleSendChat(q)}
                onStopChat={handleStopChat}
                onApplyKbAction={handleApplyKbAction}
              />
            )}
          </div>

          {/* Global Command Search (cmdk) */}
          <CommandSearchModal
            open={searchOpen}
            onClose={() => setSearchOpen(false)}
            onSelectDoc={(p) => handleOpenDocFromAnywhere(p)}
            recentDocs={recentDocs}
            tree={tree}
          />

          {/* Interactive Knowledge Graph Modal */}
          <KnowledgeGraphModal
            open={graphOpen}
            isDark={isDark}
            currentDocPath={activeDoc?.path}
            onClose={() => setGraphOpen(false)}
            onOpenDoc={(p) => handleOpenDocFromAnywhere(p)}
          />

          {/* Import & Organize Drawer */}
          <OrganizeDrawer
            open={organizeOpen}
            isDark={isDark}
            models={models}
            customModels={customModels}
            selectedModel={selectedModel}
            loadingModels={loadingModels}
            onSelectModel={handleSelectModel}
            onAddCustomModel={handleAddCustomModel}
            onRefreshModels={refreshModels}
            onClose={() => setOrganizeOpen(false)}
            onSavedDoc={async (path) => {
              await refreshTree();
              handleOpenDocFromAnywhere(path);
            }}
          />
        </div>
      </XProvider>
    </ConfigProvider>
  );
};

export default App;
