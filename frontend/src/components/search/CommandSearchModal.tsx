import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Command } from 'cmdk';
import { Spin } from 'antd';
import { BookOpen, Clock, FileText, Lock, Search, Sparkles } from 'lucide-react';
import { searchDocs } from '../../api/client';
import type { RecentDocEntry, SearchHit, SearchScope, TreeResponse } from '../../types';
import { extractCategoryFromPath, highlightSearchTerms } from '../../utils/markdown';

interface CommandSearchModalProps {
  open: boolean;
  onClose: () => void;
  onSelectDoc: (path: string) => void;
  recentDocs: RecentDocEntry[];
  tree: TreeResponse | null;
}

const SCOPES: Array<{ key: SearchScope; label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'public', label: '公开机理' },
  { key: 'internal', label: '内部业务' },
];

export const CommandSearchModal: React.FC<CommandSearchModalProps> = ({
  open,
  onClose,
  onSelectDoc,
  recentDocs,
  tree,
}) => {
  const [query, setQuery] = useState('');
  const [scope, setScope] = useState<SearchScope>('all');
  const [results, setResults] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 20);
    } else {
      setQuery('');
      setResults([]);
    }
  }, [open]);

  // Tab cycles search scope while modal is open
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'Tab') {
        e.preventDefault();
        setScope((prev) => {
          const idx = SCOPES.findIndex((s) => s.key === prev);
          return SCOPES[(idx + 1) % SCOPES.length].key;
        });
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (!q) {
      setResults([]);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await searchDocs(q, scope, 18);
        if (!cancelled) {
          setResults(res.results || []);
        }
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query, scope]);

  // Curated battery topics from tree for empty state
  const featuredDocs = useMemo(() => {
    if (!tree) return [];
    const list: Array<{ path: string; title: string; scope: 'public' | 'internal'; category: string; summary: string }> = [];
    for (const sec of tree.sections) {
      if (scope !== 'all' && sec.scope !== scope) continue;
      for (const f of sec.files) {
        list.push({
          path: f.path,
          title: f.title,
          scope: f.scope,
          category: extractCategoryFromPath(f.path),
          summary: f.summary,
        });
      }
      for (const folder of sec.folders) {
        for (const f of folder.files.slice(0, 2)) {
          list.push({
            path: f.path,
            title: f.title,
            scope: f.scope,
            category: extractCategoryFromPath(f.path),
            summary: f.summary,
          });
        }
      }
    }
    return list.slice(0, 8);
  }, [tree, scope]);

  const filteredRecent = useMemo(() => {
    return recentDocs
      .filter((d) => scope === 'all' || d.scope === scope)
      .slice(0, 4);
  }, [recentDocs, scope]);

  if (!open) return null;

  const handlePick = (path: string) => {
    onClose();
    onSelectDoc(path);
  };

  return (
    <div className="kb-cmdk-backdrop" onMouseDown={onClose}>
      <div className="kb-cmdk-dialog" onMouseDown={(e) => e.stopPropagation()}>
        <Command shouldFilter={false} loop className="kb-cmdk-root">
          {/* Top search input + right scope pills */}
          <div className="kb-cmdk-header">
            <Search size={17} className="kb-cmdk-search-icon" />
            <Command.Input
              ref={inputRef}
              value={query}
              onValueChange={setQuery}
              placeholder="搜索电芯机理、工艺缺陷、BMS 参数、内部口径…"
              className="kb-cmdk-input"
            />
            <div className="kb-cmdk-scopes" role="tablist" aria-label="检索范围">
              {SCOPES.map((s) => (
                <button
                  key={s.key}
                  type="button"
                  className={`kb-cmdk-scope-pill ${scope === s.key ? 'active' : ''}`}
                  onClick={() => setScope(s.key)}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          {/* Results body */}
          <Command.List className="kb-cmdk-list">
            {loading ? (
              <div className="kb-cmdk-loading">
                <Spin size="small" />
                <span>正在检索 FTS5 全库索引…</span>
              </div>
            ) : null}

            {!query.trim() ? (
              <>
                {filteredRecent.length > 0 ? (
                  <Command.Group
                    heading={
                      <span className="kb-cmdk-group-head">
                        <Clock size={12} /> 最近阅读
                      </span>
                    }
                  >
                    {filteredRecent.map((item) => (
                      <Command.Item
                        key={`recent-${item.path}`}
                        value={item.path}
                        onSelect={() => handlePick(item.path)}
                        className="kb-cmdk-item"
                      >
                        <div className="kb-cmdk-row-top">
                          <span
                            className={`kb-scope-dot ${
                              item.scope === 'internal' ? 'internal' : 'public'
                            }`}
                          >
                            {item.scope === 'internal' ? <Lock size={11} /> : <BookOpen size={11} />}
                          </span>
                          <span className="kb-cmdk-title">{item.title}</span>
                          <span className="kb-cmdk-category">{item.category}</span>
                        </div>
                      </Command.Item>
                    ))}
                  </Command.Group>
                ) : null}

                {featuredDocs.length > 0 ? (
                  <Command.Group
                    heading={
                      <span className="kb-cmdk-group-head">
                        <Sparkles size={12} /> 核心电芯专题速览
                      </span>
                    }
                  >
                    {featuredDocs.map((item) => (
                      <Command.Item
                        key={`feat-${item.path}`}
                        value={item.path}
                        onSelect={() => handlePick(item.path)}
                        className="kb-cmdk-item"
                      >
                        <div className="kb-cmdk-row-top">
                          <span
                            className={`kb-scope-dot ${
                              item.scope === 'internal' ? 'internal' : 'public'
                            }`}
                          >
                            {item.scope === 'internal' ? <Lock size={11} /> : <FileText size={11} />}
                          </span>
                          <span className="kb-cmdk-title">{item.title}</span>
                          <span className="kb-cmdk-category">{item.category}</span>
                        </div>
                        {item.summary ? (
                          <div className="kb-cmdk-snippet">{item.summary}</div>
                        ) : null}
                      </Command.Item>
                    ))}
                  </Command.Group>
                ) : null}
              </>
            ) : !loading && results.length === 0 ? (
              <Command.Empty className="kb-cmdk-empty">
                未找到与「{query}」相关的笔记，可按 Tab 切换检索范围或直接向 AI 提问。
              </Command.Empty>
            ) : (
              <Command.Group
                heading={
                  <span className="kb-cmdk-group-head">
                    检索结果（{results.length}）
                  </span>
                }
              >
                {results.map((hit) => (
                  <Command.Item
                    key={hit.path}
                    value={hit.path}
                    onSelect={() => handlePick(hit.path)}
                    className="kb-cmdk-item"
                  >
                    <div className="kb-cmdk-row-top">
                      <span
                        className={`kb-scope-dot ${
                          hit.scope === 'internal' ? 'internal' : 'public'
                        }`}
                        title={hit.scope === 'internal' ? '内部业务' : '公开机理'}
                      >
                        {hit.scope === 'internal' ? <Lock size={11} /> : <BookOpen size={11} />}
                      </span>
                      <span className="kb-cmdk-title">
                        {highlightSearchTerms(hit.title, query)}
                      </span>
                      <span className="kb-cmdk-category">
                        {hit.category || extractCategoryFromPath(hit.path)}
                      </span>
                    </div>
                    {hit.snippet ? (
                      <div className="kb-cmdk-snippet">
                        {highlightSearchTerms(hit.snippet, query)}
                      </div>
                    ) : null}
                  </Command.Item>
                ))}
              </Command.Group>
            )}
          </Command.List>

          {/* Bottom keyboard hint bar */}
          <div className="kb-cmdk-footer">
            <span>
              <kbd>↑</kbd> <kbd>↓</kbd> 选择
            </span>
            <span>
              <kbd>↵</kbd> 打开文档
            </span>
            <span>
              <kbd>Tab</kbd> 切换范围
            </span>
            <span>
              <kbd>Esc</kbd> 关闭
            </span>
          </div>
        </Command>
      </div>
    </div>
  );
};
