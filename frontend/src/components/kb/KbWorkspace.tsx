import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  Drawer,
  Empty,
  Input,
  Modal,
  Select,
  Spin,
  Tag,
  Tooltip,
  message,
} from 'antd';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Edit3,
  FolderInput,
  History,
  Link2,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  RotateCcw,
  Save,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { Panel, PanelGroup, PanelResizeHandle } from 'react-resizable-panels';
import {
  createDoc,
  deleteDoc,
  fetchDocHistory,
  fetchDocHistoryItem,
  renameDoc,
  restoreDocHistory,
  saveDoc,
} from '../../api/client';
import type {
  ChatAttachment,
  ChatMessage,
  ChatMode,
  ChatSession,
  DocDetail,
  HistorySnapshot,
  ModelOption,
  TreeFileItem,
  TreeResponse,
} from '../../types';
import { extractTocHeadings, slugifyHeading } from '../../utils/markdown';
import { ChatPanel } from '../chat/ChatPanel';
import { FloatingChatWindow } from '../chat/FloatingChatWindow';
import { MarkdownRenderer } from '../common/MarkdownRenderer';
import { KbSidebarTree } from './KbSidebarTree';
import { VditorEditor, type VditorEditorHandle } from './VditorEditor';

interface KbWorkspaceProps {
  tree: TreeResponse | null;
  activeDoc: DocDetail | null;
  loadingDoc: boolean;
  pendingSectionAnchor: string | null;
  onClearSectionAnchor: () => void;
  canGoBack: boolean;
  canGoForward: boolean;
  isDark: boolean;
  // Document-scoped Floating Companion Chat state
  companionOpen: boolean;
  companionSessionId: string;
  companionSession: ChatSession | null;
  companionMessages: ChatMessage[];
  companionStreaming: boolean;
  companionMode: ChatMode;
  companionQuote: string;
  companionDraftPrompt?: string;
  sessions: ChatSession[];
  autoApplyKb: boolean;
  models: ModelOption[];
  customModels: string[];
  selectedModel: string;
  loadingModels: boolean;
  // Callbacks
  onSelectDoc: (path: string, section?: string) => void;
  onGoBack: () => void;
  onGoForward: () => void;
  onWikilinkClick: (target: string, section?: string) => void;
  onDocMutated: (openPath?: string) => Promise<void>;
  onSetCompanionOpen: (open: boolean) => void;
  onNewCompanionSession: () => void;
  onSelectCompanionSession: (sessionId: string) => void;
  onExpandCompanionFullPage: () => void;
  onSetCompanionQuote: (quote: string) => void;
  onClearCompanionQuote: () => void;
  onSetCompanionDraftPrompt: (prompt: string) => void;
  onConsumeCompanionDraftPrompt: () => void;
  onChangeCompanionMode: (mode: ChatMode) => void;
  onToggleAutoApplyKb: (val: boolean) => void;
  onSelectModel: (model: string) => void;
  onAddCustomModel: (model: string) => void;
  onRefreshModels: () => Promise<void> | void;
  onSendCompanionChat: (question: string, attachments?: ChatAttachment[]) => void;
  onStopCompanionChat: () => void;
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

const INTERNAL_FOLDERS = [
  { label: '10-internal（内部业务沉淀）', value: '10-internal' },
  { label: '20-projects（课题与流程专题）', value: '20-projects' },
  { label: '30-references（书籍文献与标准库）', value: '30-references' },
  { label: '99-inbox（收件箱 / 碎片）', value: '99-inbox' },
];

const BACKLINK_RELATION_COLORS: Record<string, string> = {
  印证: 'green',
  补充拓展: 'blue',
  '修正/反例': 'volcano',
  工程落地: 'cyan',
  对比: 'purple',
  引用参数: 'gold',
  关联: 'default',
};

const getRelationColor = (relation?: string) =>
  (relation && BACKLINK_RELATION_COLORS[relation]) || 'default';

export const KbWorkspace: React.FC<KbWorkspaceProps> = ({
  tree,
  activeDoc,
  loadingDoc,
  pendingSectionAnchor,
  onClearSectionAnchor,
  canGoBack,
  canGoForward,
  isDark,
  companionOpen,
  companionSessionId,
  companionSession,
  companionMessages,
  companionStreaming,
  companionMode,
  companionQuote,
  companionDraftPrompt,
  sessions,
  autoApplyKb,
  models,
  customModels,
  selectedModel,
  loadingModels,
  onSelectDoc,
  onGoBack,
  onGoForward,
  onWikilinkClick,
  onDocMutated,
  onSetCompanionOpen,
  onNewCompanionSession,
  onSelectCompanionSession,
  onExpandCompanionFullPage,
  onSetCompanionQuote,
  onClearCompanionQuote,
  onSetCompanionDraftPrompt,
  onConsumeCompanionDraftPrompt,
  onChangeCompanionMode,
  onToggleAutoApplyKb,
  onSelectModel,
  onAddCustomModel,
  onRefreshModels,
  onSendCompanionChat,
  onStopCompanionChat,
  onApplyKbAction,
}) => {
  const [leftOpen, setLeftOpen] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [backlinkFilter, setBacklinkFilter] = useState<string>('全部');
  const editorRef = useRef<VditorEditorHandle | null>(null);
  const readerScrollRef = useRef<HTMLDivElement | null>(null);
  const tocRailRef = useRef<HTMLElement | null>(null);

  // Keep the latest pending anchor in a ref so clearing it after a [[Doc#Section]]
  // jump never re-triggers the document-switch scroll-to-top reset.
  const pendingAnchorRef = useRef(pendingSectionAnchor);
  pendingAnchorRef.current = pendingSectionAnchor;

  // Text selection floating "✦ 问 AI" pill
  const [selectionPill, setSelectionPill] = useState<{
    text: string;
    x: number;
    y: number;
  } | null>(null);

  // Modals & Drawers
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [createFolder, setCreateFolder] = useState('10-internal');
  const [createTitle, setCreateTitle] = useState('');
  const [createTags, setCreateTags] = useState('');
  const [creating, setCreating] = useState(false);

  const [renameTarget, setRenameTarget] = useState<{ path: string; title: string } | null>(null);
  const [renameFolder, setRenameFolder] = useState('10-internal');
  const [renameTitle, setRenameTitle] = useState('');
  const [renaming, setRenaming] = useState(false);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyDocPath, setHistoryDocPath] = useState('');
  const [historyList, setHistoryList] = useState<HistorySnapshot[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [selectedSnapId, setSelectedSnapId] = useState<string>('');
  const [snapPreview, setSnapPreview] = useState<string>('');
  const [restoring, setRestoring] = useState(false);

  // Reset edit mode and scroll position whenever switching documents
  useEffect(() => {
    setIsEditing(false);
    setIsDirty(false);
    setSelectionPill(null);
    setBacklinkFilter('全部');
    if (pendingAnchorRef.current) return;
    if (readerScrollRef.current) readerScrollRef.current.scrollTop = 0;
    if (tocRailRef.current) tocRailRef.current.scrollTop = 0;
    const rafId = window.requestAnimationFrame(() => {
      if (readerScrollRef.current) readerScrollRef.current.scrollTop = 0;
      if (tocRailRef.current) tocRailRef.current.scrollTop = 0;
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [activeDoc?.path]);

  // Scroll to section anchor when navigating via [[Doc#Section]]
  useEffect(() => {
    if (!pendingSectionAnchor || !activeDoc || isEditing) return;
    const trimmedAnchor = pendingSectionAnchor.trim();
    const pageMatch = /^p[-.]?\s*(\d+)$/i.exec(trimmedAnchor);
    const slug = slugifyHeading(pendingSectionAnchor);
    const timer = window.setTimeout(() => {
      const container = readerScrollRef.current;
      if (!container) return;
      const pageEl = pageMatch
        ? container.querySelector(`[id="p-${pageMatch[1]}"]`)
        : null;
      const targetEl =
        pageEl ||
        container.querySelector(`[id="${CSS.escape(slug)}"]`) ||
        Array.from(container.querySelectorAll('h1,h2,h3,h4')).find((el) =>
          (el.textContent || '').toLowerCase().includes(pendingSectionAnchor.toLowerCase())
        );
      if (targetEl instanceof HTMLElement) {
        targetEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
        targetEl.classList.add('kb-heading-flash');
        window.setTimeout(() => targetEl.classList.remove('kb-heading-flash'), 1800);
      }
      onClearSectionAnchor();
    }, 120);
    return () => window.clearTimeout(timer);
  }, [pendingSectionAnchor, activeDoc, isEditing, onClearSectionAnchor]);

  const tocHeadings = useMemo(
    () => (activeDoc && !isEditing ? extractTocHeadings(activeDoc.body) : []),
    [activeDoc, isEditing]
  );

  const backlinkRelationTypes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const bl of activeDoc?.backlinks || []) {
      if (!bl.relation) continue;
      counts.set(bl.relation, (counts.get(bl.relation) || 0) + 1);
    }
    return Array.from(counts.entries()).map(([relation, count]) => ({ relation, count }));
  }, [activeDoc?.backlinks]);

  const showBacklinkFilter =
    backlinkRelationTypes.length >= 2 ||
    backlinkRelationTypes.some((item) => item.relation !== '关联');

  const filteredBacklinks = useMemo(() => {
    const list = activeDoc?.backlinks || [];
    if (backlinkFilter === '全部') return list;
    return list.filter((bl) => bl.relation === backlinkFilter);
  }, [activeDoc?.backlinks, backlinkFilter]);

  // Guard document navigation if unsaved edits exist
  const guardedSelectDoc = useCallback(
    (path: string, section?: string) => {
      if (isEditing && isDirty && path !== activeDoc?.path) {
        Modal.confirm({
          title: '有未保存的编辑内容',
          content: '切换文档将丢弃当前未保存的修改，是否继续？',
          okText: '放弃修改并切换',
          okType: 'danger',
          cancelText: '继续编辑',
          onOk: () => {
            setIsEditing(false);
            setIsDirty(false);
            onSelectDoc(path, section);
          },
        });
        return;
      }
      onSelectDoc(path, section);
    },
    [isEditing, isDirty, activeDoc?.path, onSelectDoc]
  );

  const { frontmatterPrefix, cleanReaderBody } = useMemo(() => {
    if (!activeDoc) return { frontmatterPrefix: '', cleanReaderBody: '' };
    const fmMatch = /^---\s*\r?\n[\s\S]*?\r?\n---\s*\r?\n?/.exec(activeDoc.raw || '');
    const prefix = fmMatch ? fmMatch[0] : '';
    const strippedH1 = (activeDoc.body || '').replace(/^\s*#\s+[^\r\n]+\r?\n+/, '');
    return { frontmatterPrefix: prefix, cleanReaderBody: strippedH1 };
  }, [activeDoc]);

  const handleSaveEdit = useCallback(
    async (explicitValue?: string) => {
      if (!activeDoc) return;
      const rawEditorVal = explicitValue ?? editorRef.current?.getValue() ?? activeDoc.body;
      const hasOwnFm = /^\s*---\s*\r?\n/.test(rawEditorVal);
      const content =
        !hasOwnFm && frontmatterPrefix
          ? `${frontmatterPrefix}\n${rawEditorVal.replace(/^\r?\n+/, '')}`
          : rawEditorVal;
      setSaving(true);
      try {
        await saveDoc({
          path: activeDoc.path,
          content,
          allowPublicOverride: false,
          mode: 'overwrite',
        });
        setIsDirty(false);
        message.success('已保存并自动记录历史快照');
        await onDocMutated(activeDoc.path);
      } catch (err) {
        message.error(err instanceof Error ? err.message : '保存失败');
      } finally {
        setSaving(false);
      }
    },
    [activeDoc, frontmatterPrefix, onDocMutated]
  );

  const handleCancelEdit = () => {
    if (isDirty) {
      Modal.confirm({
        title: '放弃未保存的修改？',
        okText: '放弃并退出编辑',
        okType: 'danger',
        cancelText: '继续编辑',
        onOk: () => {
          setIsEditing(false);
          setIsDirty(false);
        },
      });
    } else {
      setIsEditing(false);
    }
  };

  const handleStartEdit = (docPath?: string) => {
    const targetPath = docPath || activeDoc?.path;
    if (!targetPath) return;
    if (targetPath.startsWith('00-public/')) {
      message.info('公开原理区默认只读保护，请点击「创建内部配套补充」记录内部口径。');
      return;
    }
    if (targetPath !== activeDoc?.path) {
      onSelectDoc(targetPath);
      setTimeout(() => setIsEditing(true), 120);
    } else {
      setIsEditing(true);
    }
  };

  const handleCreateManualDoc = async () => {
    const cleanTitle = createTitle.trim();
    if (!cleanTitle) {
      message.warning('请输入笔记标题');
      return;
    }
    setCreating(true);
    try {
      const tags = createTags
        .split(/[,，\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const res = await createDoc({
        folder: createFolder,
        title: cleanTitle,
        tags,
      });
      setCreateModalOpen(false);
      setCreateTitle('');
      setCreateTags('');
      message.success(`已新建笔记：${res.doc.title}`);
      await onDocMutated(res.doc.path);
      setIsEditing(true);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '创建失败');
    } finally {
      setCreating(false);
    }
  };

  const handleGuideInternalSupplement = (source: { title: string; path: string }) => {
    if (source.path !== activeDoc?.path) {
      onSelectDoc(source.path);
    }
    onSetCompanionOpen(true);
    onChangeCompanionMode('doc');
    onSetCompanionDraftPrompt(
      `针对公开文档《${source.title}》，请帮我记录以下公司内部口径/参数边界并自动沉淀到内部知识库（关联 [[${source.title}]]）：`
    );
    message.info('已打开文档伴读悬浮窗，直接口述或拖入附件即可自动整理并双链入库');
  };

  const openRenameDialog = (target: { path: string; title: string }) => {
    const folder = target.path.includes('/') ? target.path.split('/')[0] : '10-internal';
    setRenameTarget(target);
    setRenameFolder(
      ['10-internal', '20-projects', '30-references', '99-inbox'].includes(folder)
        ? folder
        : '10-internal'
    );
    setRenameTitle(target.title);
  };

  const handleConfirmRename = async () => {
    if (!renameTarget) return;
    const clean = renameTitle.trim();
    if (!clean) {
      message.warning('新标题不能为空');
      return;
    }
    setRenaming(true);
    try {
      const res = await renameDoc({
        oldPath: renameTarget.path,
        newFolder: renameFolder,
        newTitle: clean,
      });
      setRenameTarget(null);
      message.success(
        res.updatedLinksCount > 0
          ? `重命名成功，并自动重构了 ${res.updatedLinksCount} 篇内部笔记的双链`
          : '重命名 / 移动成功'
      );
      await onDocMutated(res.doc.path);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '重命名失败');
    } finally {
      setRenaming(false);
    }
  };

  const handleDeleteConfirm = (target: { path: string; title: string }) => {
    Modal.confirm({
      title: `将「${target.title}」移入回收站？`,
      content: '文件将安全移至 kb/.trash/ 并在 .history 保留快照，不会彻底丢失。',
      okText: '移入回收站',
      okType: 'danger',
      cancelText: '取消',
      onOk: async () => {
        try {
          await deleteDoc(target.path);
          message.success('已移入回收站');
          await onDocMutated(activeDoc?.path === target.path ? '' : activeDoc?.path);
        } catch (err) {
          message.error(err instanceof Error ? err.message : '删除失败');
        }
      },
    });
  };

  const openHistoryDrawer = async (path: string) => {
    setHistoryDocPath(path);
    setHistoryOpen(true);
    setHistoryLoading(true);
    setSelectedSnapId('');
    setSnapPreview('');
    try {
      const res = await fetchDocHistory(path);
      setHistoryList(res.snapshots || []);
      if (res.snapshots && res.snapshots.length > 0) {
        const firstId = res.snapshots[0].id;
        setSelectedSnapId(firstId);
        const item = await fetchDocHistoryItem(path, firstId);
        setSnapPreview(item.content);
      }
    } catch (err) {
      message.error(err instanceof Error ? err.message : '加载历史版本失败');
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleSelectSnap = async (snapId: string) => {
    setSelectedSnapId(snapId);
    try {
      const item = await fetchDocHistoryItem(historyDocPath, snapId);
      setSnapPreview(item.content);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '读取快照失败');
    }
  };

  const handleRestoreSnap = async () => {
    if (!historyDocPath || !selectedSnapId) return;
    setRestoring(true);
    try {
      await restoreDocHistory(historyDocPath, selectedSnapId);
      message.success('已成功回滚至所选历史版本');
      setHistoryOpen(false);
      await onDocMutated(historyDocPath);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '回滚失败');
    } finally {
      setRestoring(false);
    }
  };

  // Detect text selection inside reading pane for floating "✦ 问 AI" pill
  const handleReaderMouseUp = () => {
    if (isEditing) return;
    const sel = window.getSelection();
    const text = sel?.toString().trim() || '';
    if (text.length < 4 || !sel || sel.rangeCount === 0) {
      setSelectionPill(null);
      return;
    }
    const range = sel.getRangeAt(0);
    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      setSelectionPill(null);
      return;
    }
    setSelectionPill({
      text: text.slice(0, 1200),
      x: Math.min(window.innerWidth - 130, Math.max(20, rect.left + rect.width / 2)),
      y: Math.max(64, rect.top - 42),
    });
  };

  const handleAskAiWithSelection = () => {
    if (!selectionPill) return;
    onSetCompanionQuote(selectionPill.text);
    onSetCompanionOpen(true);
    setSelectionPill(null);
    window.getSelection()?.removeAllRanges();
  };

  const scrollToHeading = (id: string) => {
    const el = readerScrollRef.current?.querySelector(`[id="${CSS.escape(id)}"]`);
    if (el instanceof HTMLElement) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const isInternal = activeDoc?.scope === 'internal';

  return (
    <div className="kb-workspace-root">
      <PanelGroup direction="horizontal" autoSaveId="cellkb-v22-kb-layout">
        {leftOpen ? (
          <>
            <Panel defaultSize={22} minSize={14} maxSize={36} order={1}>
              <KbSidebarTree
                tree={tree}
                activePath={activeDoc?.path || ''}
                onSelectDoc={(p) => guardedSelectDoc(p)}
                onCreateBlankDoc={() => setCreateModalOpen(true)}
                onEditDoc={(p) => handleStartEdit(p)}
                onRenameDoc={(f: TreeFileItem) => openRenameDialog(f)}
                onOpenHistory={(f: TreeFileItem) => void openHistoryDrawer(f.path)}
                onDeleteDoc={(f: TreeFileItem) => handleDeleteConfirm(f)}
                onCreateCompanionDoc={(f: TreeFileItem) => handleGuideInternalSupplement(f)}
              />
            </Panel>
            <PanelResizeHandle className="kb-resize-handle" />
          </>
        ) : null}

        <Panel defaultSize={leftOpen ? 78 : 100} minSize={40} order={2}>
          <div className="kb-doc-pane">
            {/* Document Top Toolbar */}
            <div className="kb-doc-toolbar">
              <div className="kb-doc-toolbar-left">
                <Tooltip title={leftOpen ? '折叠目录树' : '展开目录树'}>
                  <Button
                    type="text"
                    size="small"
                    icon={leftOpen ? <PanelLeftClose size={15} /> : <PanelLeftOpen size={15} />}
                    onClick={() => setLeftOpen((v) => !v)}
                  />
                </Tooltip>
                <div className="kb-nav-arrows">
                  <Tooltip title="后退">
                    <Button
                      type="text"
                      size="small"
                      disabled={!canGoBack}
                      icon={<ArrowLeft size={14} />}
                      onClick={onGoBack}
                    />
                  </Tooltip>
                  <Tooltip title="前进">
                    <Button
                      type="text"
                      size="small"
                      disabled={!canGoForward}
                      icon={<ArrowRight size={14} />}
                      onClick={onGoForward}
                    />
                  </Tooltip>
                </div>

                {activeDoc ? (
                  <div className="kb-doc-breadcrumb">
                    <Tag
                      bordered={false}
                      color={isInternal ? 'cyan' : 'blue'}
                      icon={isInternal ? <Lock size={11} /> : <BookOpen size={11} />}
                      className="kb-scope-tag"
                    >
                      {isInternal ? '内部业务' : '公开机理'}
                    </Tag>
                    <span className="kb-doc-crumb-path" title={activeDoc.path}>
                      {activeDoc.path}
                    </span>
                  </div>
                ) : null}
              </div>

              <div className="kb-doc-toolbar-right">
                {activeDoc && !isEditing ? (
                  <>
                    {isInternal ? (
                      <>
                        <Button
                          size="small"
                          type="primary"
                          ghost
                          icon={<Edit3 size={13} />}
                          onClick={() => handleStartEdit(activeDoc.path)}
                        >
                          编辑
                        </Button>
                        <Tooltip title="重命名或移动目录（自动更新双链）">
                          <Button
                            size="small"
                            type="text"
                            icon={<FolderInput size={14} />}
                            onClick={() => openRenameDialog(activeDoc)}
                          />
                        </Tooltip>
                        <Tooltip title="查看历史快照与回滚">
                          <Badge count={activeDoc.historyCount} size="small" offset={[-2, 2]}>
                            <Button
                              size="small"
                              type="text"
                              icon={<History size={14} />}
                              onClick={() => void openHistoryDrawer(activeDoc.path)}
                            />
                          </Badge>
                        </Tooltip>
                        <Tooltip title="移入回收站">
                          <Button
                            size="small"
                            type="text"
                            danger
                            icon={<Trash2 size={14} />}
                            onClick={() => handleDeleteConfirm(activeDoc)}
                          />
                        </Tooltip>
                      </>
                    ) : (
                      <Tooltip title="打开伴读 AI，直接口述或拖入资料，自动整理内部口径并双链到本篇公开文档">
                        <Button
                          size="small"
                          icon={<Sparkles size={13} />}
                          onClick={() => handleGuideInternalSupplement(activeDoc)}
                        >
                          补充内部口径
                        </Button>
                      </Tooltip>
                    )}
                  </>
                ) : null}

                {activeDoc && isEditing ? (
                  <>
                    {isDirty ? <Tag color="orange">未保存</Tag> : null}
                    <Button
                      size="small"
                      type="primary"
                      loading={saving}
                      icon={<Save size={13} />}
                      onClick={() => void handleSaveEdit()}
                    >
                      保存 (⌘S)
                    </Button>
                    <Button
                      size="small"
                      icon={<X size={13} />}
                      onClick={handleCancelEdit}
                    >
                      退出编辑
                    </Button>
                  </>
                ) : null}
              </div>
            </div>

            {/* Document Content or Vditor Editor */}
            {loadingDoc && !activeDoc ? (
              <div className="kb-doc-center-empty">
                <Spin tip="加载文档中…" />
              </div>
            ) : !activeDoc ? (
              <div className="kb-doc-center-empty">
                <Empty description="请在左侧目录选择一篇电芯知识库文档" />
              </div>
            ) : isEditing ? (
              <div className="kb-doc-editor-stage">
                <VditorEditor
                  ref={editorRef}
                  docPath={activeDoc.path}
                  initialValue={activeDoc.body}
                  isDark={isDark}
                  onChange={() => setIsDirty(true)}
                  onSaveShortcut={(val) => void handleSaveEdit(val)}
                />
              </div>
            ) : (
              <div className="kb-reader-layout">
                <div
                  ref={readerScrollRef}
                  className="kb-reader-scroll"
                  onMouseUp={handleReaderMouseUp}
                  onScroll={() => setSelectionPill(null)}
                >
                  <article className="kb-article-container">
                    <header className="kb-article-header">
                      <h1 className="kb-article-title">{activeDoc.title}</h1>
                      {activeDoc.summary ? (
                        <p className="kb-article-summary">{activeDoc.summary}</p>
                      ) : null}
                      <div className="kb-article-meta">
                        {activeDoc.updated ? (
                          <span className="kb-meta-date">更新于 {activeDoc.updated}</span>
                        ) : null}
                        {(activeDoc.tags || []).map((t) => (
                          <Tag key={t} bordered={false}>
                            #{t}
                          </Tag>
                        ))}
                      </div>
                    </header>

                    <MarkdownRenderer
                      content={cleanReaderBody}
                      docPath={activeDoc.path}
                      isDark={isDark}
                      onWikilinkClick={onWikilinkClick}
                    />

                    {/* Backlinks section */}
                    <section className="kb-backlinks-section">
                      <div className="kb-backlinks-header-row">
                        <div className="kb-backlinks-heading">
                          <Link2 size={14} />
                          <span>反向链接（{activeDoc.backlinks.length}）</span>
                        </div>
                        {showBacklinkFilter ? (
                          <div className="kb-backlinks-filter-bar">
                            <button
                              type="button"
                              className={`kb-backlink-filter-pill ${
                                backlinkFilter === '全部' ? 'active' : ''
                              }`}
                              onClick={() => setBacklinkFilter('全部')}
                            >
                              <span>全部</span>
                              <span className="kb-backlink-filter-count">
                                {activeDoc.backlinks.length}
                              </span>
                            </button>
                            {backlinkRelationTypes.map(({ relation, count }) => (
                              <button
                                key={relation}
                                type="button"
                                className={`kb-backlink-filter-pill ${
                                  backlinkFilter === relation ? 'active' : ''
                                }`}
                                onClick={() => setBacklinkFilter(relation)}
                              >
                                <span>{relation}</span>
                                <span className="kb-backlink-filter-count">{count}</span>
                              </button>
                            ))}
                          </div>
                        ) : null}
                      </div>
                      {activeDoc.backlinks.length === 0 ? (
                        <div className="kb-backlinks-empty">暂无其他笔记引用本篇文档</div>
                      ) : filteredBacklinks.length === 0 ? (
                        <div className="kb-backlinks-empty">该关系类型下暂无反向链接</div>
                      ) : (
                        <div className="kb-backlinks-grid">
                          {filteredBacklinks.map((bl, idx) => {
                            const isReference = bl.section === '30-references';
                            const scopeLabel = isReference
                              ? '书籍文献'
                              : bl.scope === 'internal'
                                ? '内部'
                                : '公开';
                            const scopeColor = isReference
                              ? 'purple'
                              : bl.scope === 'internal'
                                ? 'cyan'
                                : 'blue';
                            const excerpt = bl.note || bl.summary;
                            return (
                              <button
                                key={`${bl.path}-${bl.relation || ''}-${bl.targetSection || ''}-${bl.pageRef || ''}-${idx}`}
                                type="button"
                                className="kb-backlink-card"
                                onClick={() => guardedSelectDoc(bl.path)}
                              >
                                <div className="kb-backlink-card-top">
                                  {bl.relation &&
                                  (bl.relation !== '关联' || backlinkFilter !== '全部') ? (
                                    <Tag
                                      bordered={false}
                                      color={getRelationColor(bl.relation)}
                                      className="kb-backlink-relation-tag"
                                    >
                                      {bl.relation}
                                    </Tag>
                                  ) : null}
                                  <span className="kb-backlink-card-title">{bl.title}</span>
                                </div>
                                <div className="kb-backlink-meta-row">
                                  <Tag bordered={false} color={scopeColor}>
                                    {scopeLabel}
                                  </Tag>
                                  {bl.targetSection &&
                                  !/^p[-.]?\s*\d+$/i.test(bl.targetSection.trim()) ? (
                                    <span
                                      className="kb-backlink-anchor-chip"
                                      title={`定位到本篇小节：${bl.targetSection}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        scrollToHeading(slugifyHeading(bl.targetSection || ''));
                                      }}
                                    >
                                      §{bl.targetSection}
                                    </span>
                                  ) : null}
                                  {bl.pageRef ? (
                                    <span
                                      className="kb-backlink-anchor-chip"
                                      title={`定位到本篇页码：${bl.pageRef}`}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        const pm = /^p[-.]?\s*(\d+)/i.exec(bl.pageRef || '');
                                        if (pm) scrollToHeading(`p-${pm[1]}`);
                                      }}
                                    >
                                      {bl.pageRef}
                                    </span>
                                  ) : null}
                                </div>
                                {excerpt ? (
                                  <div className="kb-backlink-card-summary">{excerpt}</div>
                                ) : null}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </section>
                  </article>
                </div>

                {/* Right Sticky TOC Outline */}
                {tocHeadings.length > 1 ? (
                  <aside ref={tocRailRef} className="kb-toc-rail">
                    <div className="kb-toc-title">本页大纲</div>
                    <nav className="kb-toc-list">
                      {tocHeadings.map((h) => (
                        <button
                          key={h.id}
                          type="button"
                          className={`kb-toc-item level-${h.level}`}
                          onClick={() => scrollToHeading(h.id)}
                          title={h.text}
                        >
                          {h.text}
                        </button>
                      ))}
                    </nav>
                  </aside>
                ) : null}
              </div>
            )}
          </div>
        </Panel>
      </PanelGroup>

      {/* Document-Scoped Draggable Floating Companion AI Window */}
      <FloatingChatWindow
        open={companionOpen}
        title={
          companionSession?.title && companionSession.title !== '新对话'
            ? companionSession.title
            : activeDoc?.title
              ? `伴读 · ${activeDoc.title}`
              : '文档伴读 AI'
        }
        subtitle={
          activeDoc?.title
            ? companionSession?.boundDocPath && companionSession.boundDocPath !== activeDoc.path
              ? '当前查看其他历史会话（点击 + 可新开本文档伴读）'
              : `跟随文档：${activeDoc.title}`
            : undefined
        }
        fabLabel="伴读 AI"
        showFabWhenClosed={true}
        isStreaming={companionStreaming}
        currentSessionId={companionSessionId}
        sessions={sessions}
        boundDocPath={activeDoc?.path}
        onOpen={() => onSetCompanionOpen(true)}
        onClose={() => onSetCompanionOpen(false)}
        onNewSession={onNewCompanionSession}
        onSelectSession={onSelectCompanionSession}
        onExpandFullPage={onExpandCompanionFullPage}
      >
        <ChatPanel
          variant="sidebar"
          sessionId={companionSessionId}
          messages={companionMessages}
          isStreaming={companionStreaming}
          isDark={isDark}
          chatMode={companionMode}
          currentDocTitle={activeDoc?.title}
          currentDocPath={activeDoc?.path}
          selectedQuote={companionQuote}
          draftPrompt={companionDraftPrompt}
          autoApplyKb={autoApplyKb}
          models={models}
          customModels={customModels}
          selectedModel={selectedModel}
          loadingModels={loadingModels}
          onChangeMode={onChangeCompanionMode}
          onSetSelectedQuote={onSetCompanionQuote}
          onClearQuote={onClearCompanionQuote}
          onConsumeDraftPrompt={onConsumeCompanionDraftPrompt}
          onToggleAutoApplyKb={onToggleAutoApplyKb}
          onSelectModel={onSelectModel}
          onAddCustomModel={onAddCustomModel}
          onRefreshModels={onRefreshModels}
          onSend={onSendCompanionChat}
          onStop={onStopCompanionChat}
          onOpenDoc={(p) => guardedSelectDoc(p)}
          onWikilinkClick={onWikilinkClick}
          onApplyKbAction={onApplyKbAction}
        />
      </FloatingChatWindow>

      {/* Floating text selection "✦ 问 AI" pill */}
      {selectionPill ? (
        <button
          type="button"
          className="kb-selection-ask-pill"
          style={{ left: selectionPill.x, top: selectionPill.y }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleAskAiWithSelection}
        >
          <Sparkles size={13} />
          <span>问 AI</span>
        </button>
      ) : null}

      {/* Manual New Blank Note Modal */}
      <Modal
        open={createModalOpen}
        title="手动新建空白内部笔记"
        okText="创建并编辑"
        cancelText="取消"
        confirmLoading={creating}
        onOk={() => void handleCreateManualDoc()}
        onCancel={() => setCreateModalOpen(false)}
        destroyOnClose
      >
        <div className="kb-form-stack">
          <div className="kb-form-field">
            <label>目标内部目录</label>
            <Select
              value={createFolder}
              onChange={setCreateFolder}
              options={INTERNAL_FOLDERS}
              style={{ width: '100%' }}
            />
          </div>
          <div className="kb-form-field">
            <label>笔记标题</label>
            <Input
              autoFocus
              value={createTitle}
              onChange={(e) => setCreateTitle(e.target.value)}
              onPressEnter={() => void handleCreateManualDoc()}
              placeholder="例如：314Ah 储能电芯循环衰减评审纪要"
            />
          </div>
          <div className="kb-form-field">
            <label>标签（可选，逗号分隔）</label>
            <Input
              value={createTags}
              onChange={(e) => setCreateTags(e.target.value)}
              placeholder="例如：储能, 循环寿命, 评审"
            />
          </div>
        </div>
      </Modal>

      {/* Rename / Move Modal */}
      <Modal
        open={Boolean(renameTarget)}
        title="重命名 / 移动内部笔记"
        okText="确认并同步重构双链"
        cancelText="取消"
        confirmLoading={renaming}
        onOk={() => void handleConfirmRename()}
        onCancel={() => setRenameTarget(null)}
        destroyOnClose
      >
        <div className="kb-form-stack">
          <div className="kb-form-field">
            <label>目标内部目录</label>
            <Select
              value={renameFolder}
              onChange={setRenameFolder}
              options={INTERNAL_FOLDERS}
              style={{ width: '100%' }}
            />
          </div>
          <div className="kb-form-field">
            <label>新标题</label>
            <Input
              autoFocus
              value={renameTitle}
              onChange={(e) => setRenameTitle(e.target.value)}
              onPressEnter={() => void handleConfirmRename()}
            />
          </div>
        </div>
      </Modal>

      {/* History Version Drawer */}
      <Drawer
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        width={760}
        title={`历史版本快照 · ${historyDocPath}`}
        extra={
          <Button
            type="primary"
            size="small"
            icon={<RotateCcw size={13} />}
            loading={restoring}
            disabled={!selectedSnapId}
            onClick={() => void handleRestoreSnap()}
          >
            回滚至此版本
          </Button>
        }
      >
        {historyLoading ? (
          <div className="kb-doc-center-empty">
            <Spin />
          </div>
        ) : historyList.length === 0 ? (
          <Empty description="暂无历史快照（每次保存内部笔记时自动备份至 .history/）" />
        ) : (
          <div className="kb-history-layout">
            <div className="kb-history-list">
              {historyList.map((snap) => (
                <button
                  key={snap.id}
                  type="button"
                  className={`kb-history-item ${selectedSnapId === snap.id ? 'active' : ''}`}
                  onClick={() => void handleSelectSnap(snap.id)}
                >
                  <div className="kb-history-time">{snap.createdAt}</div>
                  <div className="kb-history-size">{(snap.size / 1024).toFixed(1)} KB</div>
                </button>
              ))}
            </div>
            <div className="kb-history-preview">
              <pre className="kb-history-code">{snapPreview || '请选择左侧快照查看内容'}</pre>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
};
