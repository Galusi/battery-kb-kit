import React, { useMemo, useState } from 'react';
import { Prompts, Sender, Welcome } from '@ant-design/x';
import { Button, Segmented, Switch, Tag, Tooltip, message } from 'antd';
import {
  ArrowDown,
  BookMarked,
  BookOpen,
  Bot,
  Check,
  Copy,
  FileText,
  NotebookPen,
  Quote,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { StickToBottom, useStickToBottomContext } from 'use-stick-to-bottom';
import { MarkdownRenderer } from '../common/MarkdownRenderer';
import { ModelSelector } from '../common/ModelSelector';
import { KbActionCard } from './KbActionCard';
import { ReasoningBlock } from './ReasoningBlock';
import type { ChatMessage, ChatMode, ModelOption } from '../../types';

interface ChatPanelProps {
  variant: 'full' | 'sidebar';
  sessionId: string;
  messages: ChatMessage[];
  isStreaming: boolean;
  isDark: boolean;
  chatMode: ChatMode;
  currentDocTitle?: string;
  currentDocPath?: string;
  selectedQuote: string;
  enableKbWrite: boolean;
  autoApplyKb: boolean;
  models: ModelOption[];
  customModels: string[];
  selectedModel: string;
  loadingModels: boolean;
  onChangeMode: (mode: ChatMode) => void;
  onClearQuote: () => void;
  onToggleKbWrite: (val: boolean) => void;
  onToggleAutoApplyKb: (val: boolean) => void;
  onSelectModel: (model: string) => void;
  onAddCustomModel: (model: string) => void;
  onRefreshModels: () => Promise<void> | void;
  onSend: (question: string) => void;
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

const ScrollToBottomPill: React.FC = () => {
  const { isAtBottom, scrollToBottom } = useStickToBottomContext();
  if (isAtBottom) return null;
  return (
    <button
      type="button"
      className="kb-scroll-bottom-pill"
      onClick={() => scrollToBottom()}
    >
      <ArrowDown size={13} />
      <span>回到最新位置</span>
    </button>
  );
};

const QUICK_PROMPTS = [
  {
    key: 'p1',
    icon: <Sparkles size={15} style={{ color: '#2563eb' }} />,
    label: '满充析锂与黑斑显影机理',
    description: '结合知识库总结满充阳极析锂的典型宏观形貌、诱因与工艺排查清单',
  },
  {
    key: 'p2',
    icon: <BookOpen size={15} style={{ color: '#059669' }} />,
    label: 'BMS 核心交互参数口径',
    description: '梳理电芯交给 BMS 团队的关键参数表（OCV-SOC、DCIR、MAP）及注意边界',
  },
  {
    key: 'p3',
    icon: <FileText size={15} style={{ color: '#7c3aed' }} />,
    label: '压实密度与反弹率权衡',
    description: '对比高镍三元与铁锂极片辊压压实密度、孔隙率与倍率/循环寿命的关系',
  },
  {
    key: 'p4',
    icon: <NotebookPen size={15} style={{ color: '#d97706' }} />,
    label: '测试对话自动记内部笔记',
    description:
      '帮我记录一条内部工艺口径：280Ah 铁锂电芯化成负压窗口调整为 -65±5 kPa，45℃静置 24h，DCIR 抽检上限 0.32 mΩ，请沉淀到内部知识库',
  },
];

const CopyMsgButton: React.FC<{ content: string }> = ({ content }) => {
  const [copied, setCopied] = useState(false);
  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      message.warning('复制失败');
    }
  };
  return (
    <Tooltip title="复制回答">
      <button type="button" className="kb-msg-action-btn" onClick={handleCopy}>
        {copied ? <Check size={12} /> : <Copy size={12} />}
        <span>{copied ? '已复制' : '复制'}</span>
      </button>
    </Tooltip>
  );
};

export const ChatPanel: React.FC<ChatPanelProps> = ({
  variant,
  sessionId,
  messages,
  isStreaming,
  isDark,
  chatMode,
  currentDocTitle,
  currentDocPath,
  selectedQuote,
  enableKbWrite,
  autoApplyKb,
  models,
  customModels,
  selectedModel,
  loadingModels,
  onChangeMode,
  onClearQuote,
  onToggleKbWrite,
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
  const [inputValue, setInputValue] = useState('');
  const isSidebar = variant === 'sidebar';

  const modeOptions = useMemo(
    () => [
      { label: isSidebar ? '全库' : '全库路由', value: 'kb' },
      { label: isSidebar ? '极速' : '极速检索', value: 'bm25' },
      {
        label: isSidebar ? '当前文档' : '当前文档',
        value: 'doc',
        disabled: !currentDocPath,
      },
    ],
    [isSidebar, currentDocPath]
  );

  const handleSubmit = (val: string) => {
    const trimmed = val.trim();
    if (!trimmed || isStreaming) return;
    setInputValue('');
    onSend(trimmed);
  };

  const quoteHeader = selectedQuote ? (
    <Sender.Header
      open={true}
      title={
        <span className="kb-quote-header-title">
          <Quote size={13} />
          <span>已引用划选段落</span>
        </span>
      }
      onOpenChange={(open) => {
        if (!open) onClearQuote();
      }}
      styles={{ content: { padding: '6px 12px' } }}
    >
      <div className="kb-quote-preview-text">{selectedQuote}</div>
    </Sender.Header>
  ) : undefined;

  return (
    <div className={`kb-chat-panel ${isSidebar ? 'kb-chat-panel-sidebar' : 'kb-chat-panel-full'}`}>
      <StickToBottom
        className="kb-chat-scroll-outer"
        resize="smooth"
        initial="instant"
      >
        <StickToBottom.Content className="kb-chat-scroll-inner">
          <div className={isSidebar ? 'kb-chat-stream-sidebar' : 'kb-chat-stream-full'}>
            {messages.length === 0 ? (
              <div className="kb-chat-empty">
                <Welcome
                  variant="borderless"
                  icon={
                    <div className="kb-welcome-badge">
                      <Sparkles size={22} />
                    </div>
                  }
                  title={isSidebar ? '伴读 AI 助手' : 'CELL·KB 电芯研发智能工作台'}
                  description={
                    isSidebar
                      ? currentDocTitle
                        ? `正在伴读《${currentDocTitle}》，划选正文任意段落可直接提问或沉淀内部口径。`
                        : '基于本地知识库提供精准问答，并在对话中自动提议沉淀内部业务笔记。'
                      : '检索全库公开电化学机理与内部业务口径，支持深度思考折叠、双向链接跳转与对话一键沉淀知识卡片。'
                  }
                />
                <Prompts
                  title={isSidebar ? '快速提问' : '高频研发场景示例（点击即发送）'}
                  wrap={!isSidebar}
                  vertical={isSidebar}
                  items={isSidebar ? QUICK_PROMPTS.slice(0, 3) : QUICK_PROMPTS}
                  onItemClick={(info) => {
                    const desc =
                      typeof info.data.description === 'string'
                        ? info.data.description
                        : String(info.data.label || '');
                    if (desc) onSend(desc);
                  }}
                  styles={{
                    item: {
                      flex: isSidebar ? 'none' : '1 1 calc(50% - 8px)',
                      minWidth: isSidebar ? 'auto' : 240,
                    },
                  }}
                />
              </div>
            ) : (
              <div className="kb-msg-list">
                {messages.map((msg) => {
                  const msgKey = msg.localId || `m-${msg.id}`;
                  if (msg.role === 'user') {
                    return (
                      <div key={msgKey} className="kb-msg-row kb-msg-row-user">
                        <div className="kb-msg-user-stack">
                          {msg.selectedQuote ? (
                            <div className="kb-msg-quote-chip">
                              <Quote size={12} />
                              <span>{msg.selectedQuote}</span>
                            </div>
                          ) : null}
                          <div className="kb-msg-bubble-user">{msg.content}</div>
                        </div>
                        <div className="kb-msg-avatar kb-msg-avatar-user">
                          <User size={15} />
                        </div>
                      </div>
                    );
                  }

                  const hasAnswerStarted = Boolean(msg.content && msg.content.length > 0);
                  const isThinking = Boolean(
                    msg.isStreaming && msg.isReasoningStreaming && !hasAnswerStarted
                  );

                  return (
                    <div key={msgKey} className="kb-msg-row kb-msg-row-assistant">
                      <div className="kb-msg-avatar kb-msg-avatar-assistant">
                        <Bot size={15} />
                      </div>
                      <div className="kb-msg-assistant-body">
                        {/* 1. Sources bar */}
                        {msg.sources && msg.sources.length > 0 ? (
                          <div className="kb-sources-bar">
                            <span className="kb-sources-label">
                              <BookMarked size={12} />
                              参考来源
                            </span>
                            {msg.sources.map((src) => (
                              <Tag
                                key={src.path}
                                className="kb-source-tag"
                                color={src.scope === 'internal' ? 'cyan' : 'blue'}
                                onClick={() => onOpenDoc(src.path)}
                              >
                                {src.title}
                              </Tag>
                            ))}
                          </div>
                        ) : null}

                        {/* 2. Status line when routing/reading */}
                        {msg.isStreaming && msg.statusMessage && !hasAnswerStarted && !msg.reasoning ? (
                          <div className="kb-status-pulse">
                            <span className="kb-pulse-dot" />
                            <span>{msg.statusMessage}</span>
                          </div>
                        ) : null}

                        {/* 3. Reasoning chain with strict user collapse/pin state & 240px max height */}
                        {(msg.reasoning || isThinking) ? (
                          <ReasoningBlock
                            reasoning={msg.reasoning || ''}
                            reasoningSec={msg.reasoningSec}
                            isThinking={isThinking}
                            hasAnswerStarted={hasAnswerStarted}
                          />
                        ) : null}

                        {/* 4. Main Markdown content */}
                        {msg.content ? (
                          <div className="kb-msg-markdown-box">
                            <MarkdownRenderer
                              content={msg.content}
                              docPath={currentDocPath}
                              isDark={isDark}
                              compact={isSidebar}
                              onWikilinkClick={onWikilinkClick}
                            />
                          </div>
                        ) : null}

                        {/* Error banner */}
                        {msg.error ? (
                          <div className="kb-msg-error-banner">{msg.error}</div>
                        ) : null}

                        {/* 5. Embedded AI Knowledge Write Proposal Cards */}
                        {msg.kbActions && msg.kbActions.length > 0 ? (
                          <div className="kb-action-cards-stack">
                            {msg.kbActions.map((act) => (
                              <KbActionCard
                                key={act.actionId}
                                action={act}
                                sessionId={msg.sessionId || sessionId}
                                messageId={msg.id}
                                isDark={isDark}
                                onApply={onApplyKbAction}
                                onOpenDoc={onOpenDoc}
                                onWikilinkClick={onWikilinkClick}
                              />
                            ))}
                          </div>
                        ) : null}

                        {/* 6. Footer meta */}
                        {!msg.isStreaming && msg.content ? (
                          <div className="kb-msg-footer">
                            {msg.model ? (
                              <span className="kb-msg-model-tag">{msg.model}</span>
                            ) : null}
                            <CopyMsgButton content={msg.content} />
                          </div>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </StickToBottom.Content>
        <ScrollToBottomPill />
      </StickToBottom>

      {/* Bottom Composer */}
      <div className={isSidebar ? 'kb-composer-wrap-sidebar' : 'kb-composer-wrap-full'}>
        <div className="kb-composer-toolbar">
          <div className="kb-composer-toolbar-left">
            <ModelSelector
              models={models}
              customModels={customModels}
              selectedModel={selectedModel}
              loadingModels={loadingModels}
              compact={isSidebar}
              onSelectModel={onSelectModel}
              onAddCustomModel={onAddCustomModel}
              onRefreshModels={onRefreshModels}
            />
            <Segmented
              size="small"
              value={chatMode}
              options={modeOptions}
              onChange={(v) => onChangeMode(v as ChatMode)}
            />
          </div>

          <div className="kb-composer-toolbar-right">
            <Tooltip title="开启后，当你提供内部业务口径或要求记下来时，AI 将生成结构化知识写入卡片">
              <label className="kb-switch-inline">
                <Switch
                  size="small"
                  checked={enableKbWrite}
                  onChange={onToggleKbWrite}
                />
                <span>{isSidebar ? '自动记笔记' : '允许 AI 自动提议记笔记'}</span>
              </label>
            </Tooltip>
            {enableKbWrite && !isSidebar ? (
              <Tooltip title="开启后，AI 生成的内部知识提议将在回复完成时自动落盘到内部目录（绝不触碰 00-public）">
                <label className="kb-switch-inline">
                  <Switch
                    size="small"
                    checked={autoApplyKb}
                    onChange={onToggleAutoApplyKb}
                  />
                  <span>免确认自动写入内部区</span>
                </label>
              </Tooltip>
            ) : null}
          </div>
        </div>

        <Sender
          value={inputValue}
          onChange={setInputValue}
          loading={isStreaming}
          onSubmit={handleSubmit}
          onCancel={onStop}
          header={quoteHeader}
          autoSize={{ minRows: isSidebar ? 2 : 2, maxRows: 6 }}
          placeholder={
            chatMode === 'doc' && currentDocTitle
              ? `针对《${currentDocTitle}》提问，或告诉 AI 补充一条内部口径…`
              : '向电芯研发知识库提问，或直接口述内部口径让 AI 沉淀成笔记…（Enter 发送，Shift+Enter 换行）'
          }
          className="kb-sender-box"
        />
      </div>
    </div>
  );
};
