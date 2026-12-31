import React, { useEffect, useMemo, useState } from 'react';
import { Conversations, type Conversation } from '@ant-design/x';
import { Button, Empty, Input, Modal, Tooltip, message } from 'antd';
import {
  BookOpen,
  Edit3,
  MessageSquarePlus,
  PanelLeftClose,
  PanelLeftOpen,
  Pin,
  PinOff,
  Search,
  Trash2,
} from 'lucide-react';
import { ChatPanel } from './ChatPanel';
import type { ChatAttachment, ChatMessage, ChatMode, ChatSession, ModelOption } from '../../types';

interface ChatWorkspaceProps {
  sessions: ChatSession[];
  activeSessionId: string;
  messages: ChatMessage[];
  loadingSession: boolean;
  isStreaming: boolean;
  isDark: boolean;
  chatMode: ChatMode;
  currentDocTitle?: string;
  currentDocPath?: string;
  selectedQuote: string;
  draftPrompt?: string;
  autoApplyKb: boolean;
  models: ModelOption[];
  customModels: string[];
  selectedModel: string;
  loadingModels: boolean;
  onSearchSessions: (q: string) => void;
  onSelectSession: (sessionId: string) => void;
  onNewSession: () => void;
  onPinSession: (sessionId: string, pinned: boolean) => Promise<void>;
  onRenameSession: (sessionId: string, title: string) => Promise<void>;
  onDeleteSession: (sessionId: string) => Promise<void>;
  onChangeMode: (mode: ChatMode) => void;
  onSetSelectedQuote: (quote: string) => void;
  onClearQuote: () => void;
  onSideAsk: (quote: string) => void;
  onConsumeDraftPrompt?: () => void;
  onToggleAutoApplyKb: (val: boolean) => void;
  onSelectModel: (model: string) => void;
  onAddCustomModel: (model: string) => void;
  onRefreshModels: () => Promise<void> | void;
  onSend: (question: string, attachments?: ChatAttachment[]) => void;
  onStop: () => void;
  onOpenDoc: (path: string) => void;
  onWikilinkClick: (target: string, section?: string) => void;
  onApplyKbAction: (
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
  ) => Promise<void>;
}

function classifySessionGroup(session: ChatSession): string {
  if (session.pinned) return '置顶';
  const dt = new Date(session.updatedAt || session.createdAt);
  const now = new Date();
  const isToday =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();
  return isToday ? '今天' : '更早';
}

const GROUP_ORDER: Record<string, number> = {
  置顶: 0,
  今天: 1,
  更早: 2,
};

export const ChatWorkspace: React.FC<ChatWorkspaceProps> = ({
  sessions,
  activeSessionId,
  messages,
  isStreaming,
  isDark,
  chatMode,
  currentDocTitle,
  currentDocPath,
  selectedQuote,
  draftPrompt,
  autoApplyKb,
  models,
  customModels,
  selectedModel,
  loadingModels,
  onSearchSessions,
  onSelectSession,
  onNewSession,
  onPinSession,
  onRenameSession,
  onDeleteSession,
  onChangeMode,
  onSetSelectedQuote,
  onClearQuote,
  onSideAsk,
  onConsumeDraftPrompt,
  onToggleAutoApplyKb,
  onSelectModel,
  onAddCustomModel,
  onRefreshModels,
  onSend,
  onStop,
  onOpenDoc,
  onWikilinkClick,
  onApplyKbAction,
}) => {
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [searchText, setSearchText] = useState('');
  const [renameTarget, setRenameTarget] = useState<ChatSession | null>(null);
  const [renameInput, setRenameInput] = useState('');

  // Debounced SQLite full-text session search
  useEffect(() => {
    const timer = window.setTimeout(() => {
      onSearchSessions(searchText.trim());
    }, 220);
    return () => window.clearTimeout(timer);
  }, [searchText, onSearchSessions]);

  const sessionMap = useMemo(() => {
    const m = new Map<string, ChatSession>();
    for (const s of sessions) m.set(s.id, s);
    return m;
  }, [sessions]);

  const conversationItems: Conversation[] = useMemo(
    () =>
      sessions.map((s) => ({
        key: s.id,
        group: classifySessionGroup(s),
        label: (
          <div className="kb-conv-item-label">
            <div className="kb-conv-item-title-row">
              {s.pinned ? (
                <Pin size={12} style={{ color: '#f59e0b', flexShrink: 0 }} />
              ) : s.boundDocPath ? (
                <BookOpen size={12} style={{ color: 'var(--kb-text-muted)', flexShrink: 0 }} />
              ) : null}
              <span className="kb-conv-item-title">{s.title || '新对话'}</span>
            </div>
            {s.preview ? <div className="kb-conv-item-preview">{s.preview}</div> : null}
          </div>
        ),
      })),
    [sessions]
  );

  const handleRenameConfirm = async () => {
    if (!renameTarget) return;
    const clean = renameInput.trim();
    if (!clean) {
      message.warning('会话名称不能为空');
      return;
    }
    await onRenameSession(renameTarget.id, clean);
    setRenameTarget(null);
  };

  return (
    <div className="kb-chat-workspace">
      {!sidebarCollapsed ? (
        <aside className="kb-chat-sidebar">
          <div className="kb-chat-sidebar-top">
            <Button
              type="primary"
              block
              icon={<MessageSquarePlus size={15} />}
              onClick={onNewSession}
              disabled={isStreaming}
            >
              新建对话
            </Button>
            <Tooltip title="折叠历史会话栏">
              <Button
                type="text"
                icon={<PanelLeftClose size={16} />}
                onClick={() => setSidebarCollapsed(true)}
              />
            </Tooltip>
          </div>

          <div className="kb-chat-sidebar-search">
            <Input
              allowClear
              size="small"
              prefix={<Search size={13} className="kb-muted-icon" />}
              placeholder="搜索历史对话内容…"
              value={searchText}
              onChange={(e) => setSearchText(e.target.value)}
            />
          </div>

          <div className="kb-chat-sidebar-list">
            {conversationItems.length === 0 ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={searchText ? '无匹配历史会话' : '暂无历史会话'}
                style={{ marginTop: 48 }}
              />
            ) : (
              <Conversations
                items={conversationItems}
                activeKey={activeSessionId || undefined}
                onActiveChange={(key) => {
                  if (!isStreaming) onSelectSession(key);
                }}
                groupable={{
                  sort: (a, b) => (GROUP_ORDER[a] ?? 9) - (GROUP_ORDER[b] ?? 9),
                }}
                menu={(conv) => {
                  const s = sessionMap.get(conv.key);
                  return {
                    items: [
                      {
                        key: 'pin',
                        label: s?.pinned ? '取消置顶' : '置顶会话',
                        icon: s?.pinned ? <PinOff size={13} /> : <Pin size={13} />,
                      },
                      {
                        key: 'rename',
                        label: '重命名',
                        icon: <Edit3 size={13} />,
                      },
                      {
                        type: 'divider',
                      },
                      {
                        key: 'delete',
                        label: '删除会话',
                        icon: <Trash2 size={13} />,
                        danger: true,
                      },
                    ],
                    onClick: (info) => {
                      info.domEvent.stopPropagation();
                      if (!s) return;
                      if (info.key === 'pin') {
                        void onPinSession(s.id, !s.pinned);
                      } else if (info.key === 'rename') {
                        setRenameTarget(s);
                        setRenameInput(s.title || '');
                      } else if (info.key === 'delete') {
                        Modal.confirm({
                          title: '确认删除该会话？',
                          content: `将永久删除「${s.title}」及其全部聊天记录（已写入知识库的笔记不受影响）。`,
                          okText: '删除',
                          okType: 'danger',
                          cancelText: '取消',
                          onOk: () => onDeleteSession(s.id),
                        });
                      }
                    },
                  };
                }}
              />
            )}
          </div>
        </aside>
      ) : (
        <div className="kb-chat-sidebar-collapsed">
          <Tooltip title="展开历史会话栏" placement="right">
            <Button
              type="text"
              icon={<PanelLeftOpen size={16} />}
              onClick={() => setSidebarCollapsed(false)}
            />
          </Tooltip>
          <Tooltip title="新建对话" placement="right">
            <Button
              type="text"
              icon={<MessageSquarePlus size={16} />}
              onClick={onNewSession}
              disabled={isStreaming}
            />
          </Tooltip>
        </div>
      )}

      <main className="kb-chat-main">
        <ChatPanel
          variant="full"
          sessionId={activeSessionId}
          messages={messages}
          isStreaming={isStreaming}
          isDark={isDark}
          chatMode={chatMode}
          currentDocTitle={currentDocTitle}
          currentDocPath={currentDocPath}
          selectedQuote={selectedQuote}
          draftPrompt={draftPrompt}
          autoApplyKb={autoApplyKb}
          models={models}
          customModels={customModels}
          selectedModel={selectedModel}
          loadingModels={loadingModels}
          onChangeMode={onChangeMode}
          onSetSelectedQuote={onSetSelectedQuote}
          onClearQuote={onClearQuote}
          onSideAsk={onSideAsk}
          onConsumeDraftPrompt={onConsumeDraftPrompt}
          onToggleAutoApplyKb={onToggleAutoApplyKb}
          onSelectModel={onSelectModel}
          onAddCustomModel={onAddCustomModel}
          onRefreshModels={onRefreshModels}
          onSend={onSend}
          onStop={onStop}
          onOpenDoc={onOpenDoc}
          onWikilinkClick={onWikilinkClick}
          onApplyKbAction={onApplyKbAction}
        />
      </main>

      <Modal
        open={Boolean(renameTarget)}
        title="重命名会话"
        okText="保存"
        cancelText="取消"
        onOk={() => void handleRenameConfirm()}
        onCancel={() => setRenameTarget(null)}
        destroyOnClose
      >
        <Input
          autoFocus
          value={renameInput}
          onChange={(e) => setRenameInput(e.target.value)}
          onPressEnter={() => void handleRenameConfirm()}
          placeholder="输入新的会话标题…"
        />
      </Modal>
    </div>
  );
};
