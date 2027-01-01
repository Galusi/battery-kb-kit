import React, { useState } from 'react';
import { Button, Input, Select, Tag, message } from 'antd';
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Edit3,
  Eye,
  FilePlus2,
  FileUp,
  FolderOpen,
  X,
} from 'lucide-react';
import { MarkdownRenderer } from '../common/MarkdownRenderer';
import type { KbAction } from '../../types';

interface KbActionCardProps {
  action: KbAction;
  sessionId: string;
  messageId: number;
  isDark?: boolean;
  onApply: (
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
  onOpenDoc: (path: string) => void;
  onWikilinkClick?: (target: string, section?: string) => void;
}

const FOLDER_OPTIONS = [
  { label: '10-internal（内部业务沉淀）', value: '10-internal' },
  { label: '20-projects（课题与流程专题）', value: '20-projects' },
  { label: '30-references（书籍文献与标准库）', value: '30-references' },
  { label: '99-inbox（收件箱 / 碎片）', value: '99-inbox' },
];

const FOLDER_SHORT_LABEL: Record<string, string> = {
  '10-internal': '内部业务沉淀',
  '20-projects': '课题与流程专题',
  '30-references': '书籍文献与标准库',
  '99-inbox': '收件箱',
};

export const KbActionCard: React.FC<KbActionCardProps> = ({
  action,
  sessionId,
  messageId,
  isDark,
  onApply,
  onOpenDoc,
  onWikilinkClick,
}) => {
  const [actionType, setActionType] = useState<'create' | 'append' | 'overwrite'>(action.type);
  const [folder, setFolder] = useState<string>(action.folder || '10-internal');
  const [targetPath, setTargetPath] = useState<string>(action.path || '');
  const [title, setTitle] = useState<string>(action.title || '');
  const [summary, setSummary] = useState<string>(action.summary || '');
  const [tagsText, setTagsText] = useState<string>((action.tags || []).join(', '));
  const [content, setContent] = useState<string>(action.content || '');
  const [editing, setEditing] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const canSubmit = Boolean(sessionId && messageId > 0);

  const handleConfirm = async () => {
    if (!canSubmit) {
      message.info('请等待本条回复保存完成后再写入知识库');
      return;
    }
    if (!content.trim()) {
      message.warning('写入内容不能为空');
      return;
    }
    setSubmitting(true);
    try {
      const parsedTags = tagsText
        .split(/[,，\s]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      await onApply(sessionId, messageId, {
        actionId: action.actionId,
        dismiss: false,
        type: actionType,
        folder,
        path: targetPath.trim(),
        title: title.trim(),
        summary: summary.trim(),
        tags: parsedTags,
        content: content.trim(),
      });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDismiss = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    try {
      await onApply(sessionId, messageId, {
        actionId: action.actionId,
        dismiss: true,
        type: actionType,
        folder,
        path: targetPath.trim(),
        title: title.trim(),
        summary: summary.trim(),
        tags: action.tags || [],
        content: content.trim(),
      });
    } finally {
      setSubmitting(false);
    }
  };

  if (action.status === 'applied') {
    const destPath = action.appliedPath || action.path;
    return (
      <div className="kb-action-card kb-action-applied">
        <div className="kb-action-applied-left">
          <CheckCircle2 size={16} className="kb-action-success-icon" />
          <div className="kb-action-applied-text">
            <span className="kb-action-applied-title">已写入知识库</span>
            <code className="kb-action-path-code">{destPath}</code>
          </div>
        </div>
        {destPath ? (
          <Button
            size="small"
            type="link"
            className="kb-action-jump-btn"
            onClick={() => onOpenDoc(destPath)}
          >
            前往查看笔记 <ArrowRight size={13} />
          </Button>
        ) : null}
      </div>
    );
  }

  if (action.status === 'dismissed') {
    return (
      <div className="kb-action-card kb-action-dismissed">
        <span>已忽略知识写入提议：{action.title || action.path || '内部笔记'}</span>
      </div>
    );
  }

  const typeLabel =
    actionType === 'create'
      ? '新建笔记'
      : actionType === 'overwrite'
        ? '更新笔记'
        : '追加至已有';

  const resolvedDestDisplay =
    actionType !== 'create' && targetPath.trim()
      ? targetPath.trim()
      : `${folder}/${(title || '未命名笔记').trim()}.md`;
  const folderShort = FOLDER_SHORT_LABEL[folder] || folder;

  return (
    <div className="kb-action-card kb-action-pending">
      <div className="kb-action-header">
        <div className="kb-action-header-main">
          <div className="kb-action-header-left">
            <Tag
              color={actionType === 'create' ? 'blue' : 'cyan'}
              icon={actionType === 'create' ? <FilePlus2 size={12} /> : <FileUp size={12} />}
              className="kb-action-type-tag"
            >
              {typeLabel}
            </Tag>
            <span className="kb-action-card-title">
              {title || targetPath || 'AI 知识库写入提议'}
            </span>
          </div>
          <div className="kb-action-dest-line">
            <FolderOpen size={12} />
            <span>AI 已自动归类至「{folderShort}」</span>
            <code className="kb-action-dest-code">{resolvedDestDisplay}</code>
          </div>
        </div>
        <Button
          size="small"
          type="text"
          icon={editing ? <Eye size={13} /> : <Edit3 size={13} />}
          onClick={() => setEditing((v) => !v)}
        >
          {editing ? '完成修改' : '修改分类/内容'}
        </Button>
      </div>

      {editing ? (
        <div className="kb-action-edit-area">
          <div className="kb-action-meta-grid">
            <div className="kb-action-meta-field">
              <label>写入方式</label>
              <Select
                size="small"
                value={actionType}
                onChange={(v) => setActionType(v)}
                options={[
                  { label: '追加至已有笔记', value: 'append' },
                  { label: '新建内部笔记', value: 'create' },
                  { label: '覆写内部笔记', value: 'overwrite' },
                ]}
              />
            </div>
            <div className="kb-action-meta-field">
              <label>目标目录</label>
              <Select
                size="small"
                value={folder}
                onChange={(v) => setFolder(v)}
                options={FOLDER_OPTIONS}
              />
            </div>
            <div className="kb-action-meta-field kb-action-meta-wide">
              <label>{actionType === 'create' ? '笔记标题' : '追加小节 / 标题'}</label>
              <Input
                size="small"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="输入标题…"
              />
            </div>
            {actionType !== 'create' ? (
              <div className="kb-action-meta-field kb-action-meta-wide">
                <label>目标文件路径（留空则按标题新建）</label>
                <Input
                  size="small"
                  value={targetPath}
                  onChange={(e) => setTargetPath(e.target.value)}
                  placeholder="例如 10-internal/内部术语与缩写词典.md"
                />
              </div>
            ) : null}
            <div className="kb-action-meta-field kb-action-meta-wide">
              <label>一句话摘要</label>
              <Input
                size="small"
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="可选：简要概括本条沉淀内容"
              />
            </div>
            <div className="kb-action-meta-field kb-action-meta-wide">
              <label>标签（逗号分隔）</label>
              <Input
                size="small"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="例如：化成, 工艺口径, 280Ah"
              />
            </div>
          </div>
          <Input.TextArea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            autoSize={{ minRows: 5, maxRows: 14 }}
            className="kb-action-textarea"
          />
        </div>
      ) : (
        <div className="kb-action-preview">
          {summary ? <div className="kb-action-summary-text">{summary}</div> : null}
          {tagsText.trim() ? (
            <div className="kb-action-tags">
              {tagsText
                .split(/[,，\s]+/)
                .map((t) => t.trim())
                .filter(Boolean)
                .map((t) => (
                  <Tag key={t} bordered={false}>
                    #{t}
                  </Tag>
                ))}
            </div>
          ) : null}
          <MarkdownRenderer
            content={content}
            isDark={isDark}
            compact
            onWikilinkClick={onWikilinkClick}
          />
        </div>
      )}

      <div className="kb-action-footer">
        <span className="kb-action-hint">仅写入内部受控目录，绝不改动 00-public 公开原理区</span>
        <div className="kb-action-btns">
          <Button
            size="small"
            icon={<X size={13} />}
            disabled={!canSubmit || submitting}
            onClick={() => void handleDismiss()}
          >
            忽略
          </Button>
          <Button
            size="small"
            type="primary"
            icon={<Check size={13} />}
            loading={submitting}
            disabled={!canSubmit}
            onClick={() => void handleConfirm()}
          >
            确认写入知识库
          </Button>
        </div>
      </div>
    </div>
  );
};
