import React, { useRef, useState } from 'react';
import { Button, Drawer, Input, Select, message } from 'antd';
import { FileUp, Save, Sparkles, Square } from 'lucide-react';
import { createDoc, extractFile, saveDoc, streamOrganize } from '../../api/client';
import type { ModelOption } from '../../types';
import { fileToBase64 } from '../../utils/markdown';
import { MarkdownRenderer } from '../common/MarkdownRenderer';
import { ModelSelector } from '../common/ModelSelector';

interface OrganizeDrawerProps {
  open: boolean;
  isDark: boolean;
  models: ModelOption[];
  customModels: string[];
  selectedModel: string;
  loadingModels: boolean;
  onSelectModel: (model: string) => void;
  onAddCustomModel: (model: string) => void;
  onRefreshModels: () => Promise<void> | void;
  onClose: () => void;
  onSavedDoc: (path: string) => Promise<void>;
}

const FOLDER_OPTIONS = [
  { label: '10-internal（内部业务沉淀）', value: '10-internal' },
  { label: '20-projects（课题与流程专题）', value: '20-projects' },
  { label: '99-inbox（收件箱 / 碎片）', value: '99-inbox' },
];

function inferTitleFromMarkdown(md: string): string {
  const fmMatch = /^---\s*\n[\s\S]*?^title:\s*["']?([^"'\n]+)["']?/m.exec(md);
  if (fmMatch && fmMatch[1].trim()) return fmMatch[1].trim();
  const h1Match = /^#\s+(.+)$/m.exec(md);
  if (h1Match && h1Match[1].trim()) return h1Match[1].trim();
  return `AI整理笔记-${new Date().toISOString().slice(0, 10)}`;
}

export const OrganizeDrawer: React.FC<OrganizeDrawerProps> = ({
  open,
  isDark,
  models,
  customModels,
  selectedModel,
  loadingModels,
  onSelectModel,
  onAddCustomModel,
  onRefreshModels,
  onClose,
  onSavedDoc,
}) => {
  const [rawNotes, setRawNotes] = useState('');
  const [folder, setFolder] = useState('10-internal');
  const [resultMd, setResultMd] = useState('');
  const [saveTitle, setSaveTitle] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [streaming, setStreaming] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [previewMode, setPreviewMode] = useState<'edit' | 'preview'>('preview');

  const abortRef = useRef<AbortController | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setExtracting(true);
    try {
      const b64 = await fileToBase64(file);
      const res = await extractFile(file.name, b64);
      setRawNotes((prev) => (prev ? `${prev}\n\n${res.text}` : res.text));
      message.success(`已解析文件：${res.filename}`);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '文件解析失败');
    } finally {
      setExtracting(false);
    }
  };

  const handleStartOrganize = async () => {
    if (!rawNotes.trim()) {
      message.warning('请先粘贴零散记录，或导入 .xlsx / .pdf / .md 文件');
      return;
    }
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setStreaming(true);
    setResultMd('');
    setStatusMsg('正在按知识库规范编译整理…');
    setPreviewMode('preview');

    let accumulated = '';
    try {
      await streamOrganize(
        {
          rawNotes: rawNotes.trim(),
          folder,
          model: selectedModel,
        },
        {
          onStatus: (msg) => setStatusMsg(msg),
          onDelta: (chunk) => {
            accumulated += chunk;
            setResultMd(accumulated);
          },
          onDone: () => {
            setStatusMsg('');
            setSaveTitle(inferTitleFromMarkdown(accumulated));
          },
          onError: (msg) => {
            message.error(msg);
            setStatusMsg('');
          },
        },
        ctrl.signal
      );
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        message.error(err instanceof Error ? err.message : '整理请求失败');
      }
    } finally {
      setStreaming(false);
      setStatusMsg('');
    }
  };

  const handleStop = () => {
    abortRef.current?.abort();
    setStreaming(false);
    setStatusMsg('');
  };

  const handleSaveToKb = async () => {
    const cleanMd = resultMd.trim();
    if (!cleanMd) return;
    const finalTitle = (saveTitle || inferTitleFromMarkdown(cleanMd)).trim();
    setSaving(true);
    try {
      const hasFrontmatter = cleanMd.startsWith('---');
      let savedPath = '';
      if (hasFrontmatter) {
        const safeName = finalTitle.replace(/[<>:"/\\|?*]+/g, '-').trim() || 'AI整理笔记';
        const targetPath = `${folder}/${safeName.endsWith('.md') ? safeName : `${safeName}.md`}`;
        const res = await saveDoc({
          path: targetPath,
          content: cleanMd,
          mode: 'overwrite',
        });
        savedPath = res.doc.path;
      } else {
        const res = await createDoc({
          folder,
          title: finalTitle,
          body: cleanMd,
        });
        savedPath = res.doc.path;
      }
      message.success(`已保存到内部知识库：${savedPath}`);
      onClose();
      await onSavedDoc(savedPath);
    } catch (err) {
      message.error(err instanceof Error ? err.message : '保存失败');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open={open}
      onClose={onClose}
      width={720}
      title="✦ 导入与 AI 整理箱（LLM Wiki 编译）"
      destroyOnClose={false}
    >
      <div className="kb-organize-wrap">
        <div className="kb-organize-controls">
          <Select
            size="small"
            value={folder}
            onChange={setFolder}
            options={FOLDER_OPTIONS}
            style={{ width: 220 }}
          />
          <ModelSelector
            models={models}
            customModels={customModels}
            selectedModel={selectedModel}
            loadingModels={loadingModels}
            compact
            onSelectModel={onSelectModel}
            onAddCustomModel={onAddCustomModel}
            onRefreshModels={onRefreshModels}
          />
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.pdf,.md,.txt,.csv,.json"
            style={{ display: 'none' }}
            onChange={(e) => void handleFileChange(e)}
          />
          <Button
            size="small"
            icon={<FileUp size={13} />}
            loading={extracting}
            onClick={() => fileInputRef.current?.click()}
          >
            导入 .xlsx / .pdf / 文本
          </Button>
        </div>

        <Input.TextArea
          value={rawNotes}
          onChange={(e) => setRawNotes(e.target.value)}
          placeholder="粘贴会议纪要、实验记录、参数表片段，或点击上方按钮直接导入 .xlsx / .pdf 自动提取正文…"
          autoSize={{ minRows: 6, maxRows: 12 }}
        />

        <div className="kb-organize-actions">
          {streaming ? (
            <Button danger icon={<Square size={13} />} onClick={handleStop}>
              停止整理
            </Button>
          ) : (
            <Button
              type="primary"
              icon={<Sparkles size={14} />}
              onClick={() => void handleStartOrganize()}
            >
              AI 流式整理为规范知识卡片
            </Button>
          )}
          {statusMsg ? <span className="kb-organize-status">{statusMsg}</span> : null}
        </div>

        {resultMd ? (
          <div className="kb-organize-result">
            <div className="kb-organize-result-bar">
              <Input
                size="small"
                value={saveTitle}
                onChange={(e) => setSaveTitle(e.target.value)}
                placeholder="目标笔记标题…"
                style={{ flex: 1 }}
              />
              <Button
                size="small"
                onClick={() => setPreviewMode((m) => (m === 'preview' ? 'edit' : 'preview'))}
              >
                {previewMode === 'preview' ? '编辑源码' : '预览渲染'}
              </Button>
              <Button
                size="small"
                type="primary"
                icon={<Save size={13} />}
                loading={saving}
                disabled={streaming}
                onClick={() => void handleSaveToKb()}
              >
                写入知识库
              </Button>
            </div>

            {previewMode === 'edit' ? (
              <Input.TextArea
                value={resultMd}
                onChange={(e) => setResultMd(e.target.value)}
                autoSize={{ minRows: 10, maxRows: 22 }}
                className="kb-action-textarea"
              />
            ) : (
              <div className="kb-organize-preview-box">
                <MarkdownRenderer content={resultMd} isDark={isDark} compact />
              </div>
            )}
          </div>
        ) : null}
      </div>
    </Drawer>
  );
};
