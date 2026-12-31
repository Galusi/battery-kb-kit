import React, { useEffect, useMemo, useRef, useState } from 'react';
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
  FileUp,
  MessageSquarePlus,
  NotebookPen,
  Paperclip,
  Quote,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { StickToBottom, useStickToBottomContext } from 'use-stick-to-bottom';
import { extractFile } from '../../api/client';
import { fileToBase64 } from '../../utils/markdown';
import { MarkdownRenderer } from '../common/MarkdownRenderer';
import { ModelSelector } from '../common/ModelSelector';
import { KbActionCard } from './KbActionCard';
import { ReasoningBlock } from './ReasoningBlock';
import type { ChatAttachment, ChatMessage, ChatMode, ModelOption } from '../../types';

const ACCEPTED_FILE_EXTS = '.xlsx,.pdf,.md,.txt,.csv,.json';

function formatCharCount(n?: number): string {
  if (!n || n <= 0) return '';
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k 字`;
  return `${n} 字`;
}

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
  draftPrompt?: string;
  autoApplyKb: boolean;
  isSideAsk?: boolean;
  models: ModelOption[];
  customModels: string[];
  selectedModel: string;
  loadingModels: boolean;
  onChangeMode: (mode: ChatMode) => void;
  onSetSelectedQuote?: (quote: string) => void;
  onClearQuote: () => void;
  onSideAsk?: (quote: string) => void;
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
    label: '口述口径让 AI 自动分类入库',
    description:
      '帮我记录一条内部工艺口径：280Ah 铁锂电芯化成负压窗口调整为 -65±5 kPa，45℃静置 24h，DCIR 抽检上限 0.32 mΩ，请自动分类沉淀到内部知识库',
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
  draftPrompt,
  autoApplyKb,
  isSideAsk,
  models,
  customModels,
  selectedModel,
  loadingModels,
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
  const [inputValue, setInputValue] = useState('');
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [extractingFiles, setExtractingFiles] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [replySelection, setReplySelection] = useState<{
    text: string;
    x: number;
    y: number;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dragDepthRef = useRef(0);
  const isSidebar = variant === 'sidebar';

  // Clear floating AI reply selection bar on Escape or outside mousedown
  useEffect(() => {
    if (!replySelection) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setReplySelection(null);
    };
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.kb-reply-selection-bar')) return;
      setReplySelection(null);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('mousedown', onDown);
    };
  }, [replySelection]);

  const handleAssistantMouseUp = () => {
    const sel = window.getSelection();
    const text = sel?.toString().trim() || '';
    if (text.length < 2 || !sel || sel.rangeCount === 0) {
      setReplySelection(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      setReplySelection(null);
      return;
    }
    const barHalf = onSideAsk ? 102 : 56;
    setReplySelection({
      text: text.slice(0, 1400),
      x: Math.min(window.innerWidth - barHalf - 12, Math.max(barHalf + 12, rect.left + rect.width / 2)),
      y: Math.max(58, rect.top - 42),
    });
  };

  const handleQuoteReplySelection = () => {
    if (!replySelection) return;
    onSetSelectedQuote?.(replySelection.text);
    setReplySelection(null);
    window.getSelection()?.removeAllRanges();
  };

  const handleSideAskSelection = () => {
    if (!replySelection || !onSideAsk) return;
    onSideAsk(replySelection.text);
    setReplySelection(null);
    window.getSelection()?.removeAllRanges();
  };

  // Consume external draft prompt (e.g. "补充内部口径" button on public doc)
  useEffect(() => {
    if (draftPrompt && draftPrompt.trim()) {
      setInputValue(draftPrompt);
      onConsumeDraftPrompt?.();
    }
  }, [draftPrompt, onConsumeDraftPrompt]);

  const sidebarModeOptions = useMemo(
    () => [
      { label: '全库', value: 'kb' },
      {
        label: '当前文档',
        value: 'doc',
        disabled: !currentDocPath,
      },
    ],
    [currentDocPath]
  );

  const processFiles = async (files: FileList | File[]) => {
    const list = Array.from(files);
    if (list.length === 0) return;
    setExtractingFiles(true);
    let okCount = 0;
    const added: ChatAttachment[] = [];
    try {
      for (const file of list.slice(0, 6)) {
        try {
          const b64 = await fileToBase64(file);
          const res = await extractFile(file.name, b64);
          added.push({
            id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: res.filename || file.name,
            text: res.text || '',
            charCount: (res.text || '').length,
          });
          okCount += 1;
        } catch (err) {
          message.error(
            `${file.name} 解析失败：${err instanceof Error ? err.message : '未知错误'}`
          );
        }
      }
      if (added.length > 0) {
        setPendingAttachments((prev) => [...prev, ...added].slice(0, 8));
        message.success(
          okCount === 1
            ? `已解析附件：${added[0].name}`
            : `已成功解析 ${okCount} 个附件`
        );
      }
    } finally {
      setExtractingFiles(false);
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      void processFiles(files);
    }
    e.target.value = '';
  };

  const handleDragEnter = (e: React.DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setDragOver(true);
  };

  const handleDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
  };

  const handleDragLeave = (e: React.DragEvent) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) setDragOver(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    dragDepthRef.current = 0;
    setDragOver(false);
    if (e.dataTransfer?.files && e.dataTransfer.files.length > 0) {
      void processFiles(e.dataTransfer.files);
    }
  };

  const handleSubmit = (val: string) => {
    const trimmed = val.trim();
    if ((!trimmed && pendingAttachments.length === 0) || isStreaming || extractingFiles) {
      return;
    }
    const atts = [...pendingAttachments];
    setInputValue('');
    setPendingAttachments([]);
    onSend(trimmed, atts);
  };

  const handleQuickOrganizeAttachments = () => {
    if (pendingAttachments.length === 0 || isStreaming || extractingFiles) return;
    const atts = [...pendingAttachments];
    const promptText =
      inputValue.trim() ||
      '请分析整理这些附件内容，提取核心工程要点与参数，并自动分类沉淀到合适的内部知识库目录。';
    setInputValue('');
    setPendingAttachments([]);
    onSend(promptText, atts);
  };

  const hasHeaderContent = Boolean(selectedQuote || pendingAttachments.length > 0);
  const composerHeader = hasHeaderContent ? (
    <Sender.Header
      open={true}
      closable={false}
      title={
        <div className="kb-composer-header-bar">
          <span className="kb-quote-header-title">
            {pendingAttachments.length > 0 ? (
              <>
                <Paperclip size={13} />
                <span>已挂载 {pendingAttachments.length} 个附件</span>
              </>
            ) : (
              <>
                <Quote size={13} />
                <span>已引用划选段落</span>
              </>
            )}
          </span>
          <div className="kb-composer-header-actions">
            {pendingAttachments.length > 0 && !inputValue.trim() ? (
              <Button
                size="small"
                type="primary"
                ghost
                icon={<Sparkles size={12} />}
                disabled={isStreaming || extractingFiles}
                onClick={handleQuickOrganizeAttachments}
              >
                一键分析并整理入库
              </Button>
            ) : null}
            {selectedQuote ? (
              <Tooltip title="移除划选引用">
                <Button
                  size="small"
                  type="text"
                  icon={<X size={13} />}
                  onClick={onClearQuote}
                />
              </Tooltip>
            ) : null}
          </div>
        </div>
      }
      styles={{ content: { padding: '6px 12px' } }}
    >
      <div className="kb-composer-header-body">
        {pendingAttachments.length > 0 ? (
          <div className="kb-att-chip-list">
            {pendingAttachments.map((att) => (
              <span key={att.id || att.name} className="kb-att-chip">
                <FileText size={12} className="kb-att-chip-icon" />
                <span className="kb-att-chip-name" title={att.name}>
                  {att.name}
                </span>
                {att.charCount ? (
                  <span className="kb-att-chip-meta">{formatCharCount(att.charCount)}</span>
                ) : null}
                <button
                  type="button"
                  className="kb-att-chip-remove"
                  aria-label="移除附件"
                  onClick={() =>
                    setPendingAttachments((prev) =>
                      prev.filter((item) => (item.id || item.name) !== (att.id || att.name))
                    )
                  }
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        ) : null}
        {selectedQuote ? (
          <div className="kb-quote-preview-text">{selectedQuote}</div>
        ) : null}
      </div>
    </Sender.Header>
  ) : undefined;

  return (
    <div
      className={`kb-chat-panel ${isSidebar ? 'kb-chat-panel-sidebar' : 'kb-chat-panel-full'}`}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {dragOver ? (
        <div className="kb-chat-drop-overlay">
          <div className="kb-chat-drop-card">
            <FileUp size={28} />
            <div className="kb-chat-drop-title">松开即可解析并挂载到对话</div>
            <div className="kb-chat-drop-sub">
              支持 .xlsx / .pdf / .md / .csv / .txt，AI 将自动分析并按需分类入库
            </div>
          </div>
        </div>
      ) : null}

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
                  title={
                    isSideAsk
                      ? '侧边支线快问'
                      : isSidebar
                        ? '文档伴读 AI'
                        : 'CELL·KB 电芯研发智能工作台'
                  }
                  description={
                    isSideAsk
                      ? '围绕划选片段快速追问概念、公式或细节，独立上下文，完全不污染主对话记录。'
                      : isSidebar
                        ? currentDocTitle
                          ? `当前专属伴读《${currentDocTitle}》，切换文档时会自动同步对应伴读记录，划选段落或拖入资料即可提问沉淀。`
                          : '基于本地知识库提供精准问答，支持直接拖入文档解析并自动分类沉淀内部笔记。'
                        : '全库检索电化学机理与内部业务口径；划选任意 AI 回复可「引用追问」或「侧边快问」，支持拖入 .xlsx / .pdf 资料自动分类入库。'
                  }
                />
                {!isSideAsk ? (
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
                ) : null}
              </div>
            ) : (
              <div className="kb-msg-list">
                {messages.map((msg) => {
                  const msgKey = msg.localId || `m-${msg.id}`;
                  if (msg.role === 'user') {
                    return (
                      <div key={msgKey} className="kb-msg-row kb-msg-row-user">
                        <div className="kb-msg-user-stack">
                          {msg.attachments && msg.attachments.length > 0 ? (
                            <div className="kb-msg-att-row">
                              {msg.attachments.map((att, idx) => (
                                <span
                                  key={`${att.name}-${idx}`}
                                  className="kb-msg-att-badge"
                                  title={att.name}
                                >
                                  <Paperclip size={11} />
                                  <span>{att.name}</span>
                                </span>
                              ))}
                            </div>
                          ) : null}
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

                        {/* 4. Main Markdown content (supports text selection -> Quote / Side Ask) */}
                        {msg.content ? (
                          <div
                            className="kb-msg-markdown-box"
                            onMouseUp={handleAssistantMouseUp}
                          >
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
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept={ACCEPTED_FILE_EXTS}
          style={{ display: 'none' }}
          onChange={handleFileInputChange}
        />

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
            {isSidebar && !isSideAsk ? (
              <Segmented
                size="small"
                value={chatMode === 'doc' && currentDocPath ? 'doc' : 'kb'}
                options={sidebarModeOptions}
                onChange={(v) => onChangeMode(v as ChatMode)}
              />
            ) : null}
          </div>

          {!isSidebar ? (
            <div className="kb-composer-toolbar-right">
              <Tooltip title="开启后，AI 自动分类生成的内部知识提议将在回复完成时免确认直接落盘（绝不改动 00-public 公开区）">
                <label className="kb-switch-inline">
                  <Switch
                    size="small"
                    checked={autoApplyKb}
                    onChange={onToggleAutoApplyKb}
                  />
                  <span>免确认自动入库</span>
                </label>
              </Tooltip>
            </div>
          ) : null}
        </div>

        <Sender
          value={inputValue}
          onChange={setInputValue}
          loading={isStreaming}
          onSubmit={handleSubmit}
          onCancel={onStop}
          header={composerHeader}
          prefix={
            <Tooltip title="上传 .xlsx / .pdf / .md / .csv 文件到对话（也可直接拖拽文件到窗口）">
              <Button
                type="text"
                size="small"
                loading={extractingFiles}
                disabled={isStreaming}
                icon={<Paperclip size={15} />}
                onClick={() => fileInputRef.current?.click()}
                className="kb-sender-attach-btn"
              />
            </Tooltip>
          }
          autoSize={{ minRows: 2, maxRows: 6 }}
          placeholder={
            isSideAsk
              ? '针对划选片段快速提问，独立支线不打断主对话…'
              : isSidebar && chatMode === 'doc' && currentDocTitle
                ? `针对《${currentDocTitle}》提问，口述内部口径或拖入文档自动整理…`
                : '提问、口述内部口径，或点击 📎 / 拖入 .xlsx .pdf 资料让 AI 自动分类入库…'
          }
          className="kb-sender-box"
        />
      </div>

      {/* Floating selection action bar for AI replies */}
      {replySelection ? (
        <div
          className="kb-reply-selection-bar"
          style={{ left: replySelection.x, top: replySelection.y }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <button
            type="button"
            className="kb-reply-sel-btn"
            onClick={handleQuoteReplySelection}
          >
            <Quote size={12} />
            <span>引用追问</span>
          </button>
          {onSideAsk ? (
            <>
              <span className="kb-reply-sel-divider" />
              <button
                type="button"
                className="kb-reply-sel-btn kb-reply-sel-btn-accent"
                onClick={handleSideAskSelection}
              >
                <MessageSquarePlus size={12} />
                <span>侧边快问</span>
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};
