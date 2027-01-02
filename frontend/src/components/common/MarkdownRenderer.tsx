import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import { Modal, Tooltip, message } from 'antd';
import { Check, Copy, Link2, Maximize2 } from 'lucide-react';
import {
  preprocessWikilinks,
  resolveRelativeAssetUrl,
  slugifyHeading,
} from '../../utils/markdown';

declare global {
  interface Window {
    mermaid?: {
      initialize: (cfg: Record<string, unknown>) => void;
      render: (id: string, definition: string) => Promise<{ svg: string }>;
    };
  }
}

interface MarkdownRendererProps {
  content: string;
  docPath?: string;
  isDark?: boolean;
  onWikilinkClick?: (target: string, section?: string) => void;
  className?: string;
  compact?: boolean;
}

const MermaidDiagram: React.FC<{ code: string; isDark?: boolean }> = ({ code, isDark }) => {
  const reactId = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const [svg, setSvg] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [previewOpen, setPreviewOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const renderDiagram = async () => {
      if (!window.mermaid) {
        setError('Mermaid 离线引擎未加载');
        return;
      }
      try {
        window.mermaid.initialize({
          startOnLoad: false,
          theme: isDark ? 'dark' : 'default',
          securityLevel: 'loose',
          fontFamily: 'inherit',
        });
        const renderId = `mmd-${reactId}-${Date.now()}`;
        const res = await window.mermaid.render(renderId, code.trim());
        if (!cancelled) {
          setSvg(res.svg);
          setError('');
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Mermaid 渲染失败');
        }
      }
    };
    void renderDiagram();
    return () => {
      cancelled = true;
    };
  }, [code, isDark, reactId]);

  if (error) {
    return (
      <div className="kb-mermaid-fallback">
        <div className="kb-mermaid-fallback-title">Mermaid 图表源码（预览降级）</div>
        <pre>
          <code>{code}</code>
        </pre>
      </div>
    );
  }

  return (
    <>
      <div className="kb-mermaid-wrap">
        <Tooltip title="放大查看流程图">
          <button
            type="button"
            className="kb-mermaid-zoom-btn"
            onClick={() => setPreviewOpen(true)}
            aria-label="放大流程图"
          >
            <Maximize2 size={14} />
          </button>
        </Tooltip>
        <div
          className="kb-mermaid-svg"
          onClick={() => setPreviewOpen(true)}
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </div>
      <Modal
        open={previewOpen}
        onCancel={() => setPreviewOpen(false)}
        footer={null}
        width="88vw"
        centered
        title="流程图放大预览"
        destroyOnClose
      >
        <div
          className="kb-mermaid-modal-body"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </Modal>
    </>
  );
};

const CodeBlock: React.FC<{
  className?: string;
  children: React.ReactNode;
  isDark?: boolean;
}> = ({ className, children, isDark }) => {
  const [copied, setCopied] = useState(false);
  const rawCode = String(children ?? '').replace(/\n$/, '');
  const langMatch = /language-([^\s]+)/.exec(className || '');
  const language = langMatch ? langMatch[1].toLowerCase() : '';

  if (language === 'mermaid') {
    return <MermaidDiagram code={rawCode} isDark={isDark} />;
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      message.warning('复制失败，请手动选中复制');
    }
  };

  return (
    <div className="kb-code-block">
      <div className="kb-code-header">
        <span className="kb-code-lang">{language || 'text'}</span>
        <button type="button" className="kb-code-copy-btn" onClick={handleCopy}>
          {copied ? <Check size={13} /> : <Copy size={13} />}
          <span>{copied ? '已复制' : '复制'}</span>
        </button>
      </div>
      <pre className="kb-code-pre">
        <code className={className}>{rawCode}</code>
      </pre>
    </div>
  );
};

function extractPlainText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(extractPlainText).join('');
  if (React.isValidElement(node)) {
    const props = node.props as { children?: React.ReactNode };
    return extractPlainText(props.children);
  }
  return '';
}

const CALLOUT_LABELS: Record<string, { label: string; kind: 'info' | 'tip' | 'warning' | 'danger' }> = {
  note: { label: '说明', kind: 'info' },
  info: { label: '提示信息', kind: 'info' },
  abstract: { label: '摘要', kind: 'info' },
  summary: { label: '摘要', kind: 'info' },
  tip: { label: '工程技巧', kind: 'tip' },
  success: { label: '结论', kind: 'tip' },
  important: { label: '关键要点', kind: 'info' },
  warning: { label: '注意 / 边界条件', kind: 'warning' },
  caution: { label: '红线警示', kind: 'danger' },
  danger: { label: '安全红线', kind: 'danger' },
  error: { label: '异常警示', kind: 'danger' },
};

function renderCalloutBlockquote(children: React.ReactNode): React.ReactNode {
  const plainText = extractPlainText(children).trim();
  const pageMatch = /^\[p\.\s*(\d+)\]/i.exec(plainText);
  if (pageMatch) {
    const pageNum = pageMatch[1];
    return (
      <blockquote
        id={`p-${pageNum}`}
        className="kb-page-anchor"
        data-page={pageNum}
      >
        {children}
      </blockquote>
    );
  }
  const arr = React.Children.toArray(children);
  const firstIdx = arr.findIndex((c) => React.isValidElement(c));
  if (firstIdx === -1) return <blockquote>{children}</blockquote>;
  const firstEl = arr[firstIdx] as React.ReactElement<{ children?: React.ReactNode }>;
  const firstChildren = React.Children.toArray(firstEl.props.children);
  if (firstChildren.length === 0 || typeof firstChildren[0] !== 'string') {
    return <blockquote>{children}</blockquote>;
  }
  const lead = firstChildren[0];
  const m = /^\s*\[!([a-zA-Z]+)\][+-]?(?:[ \t]+([^\n]*))?(?:\n([\s\S]*))?$/.exec(lead);
  if (!m) return <blockquote>{children}</blockquote>;

  const rawType = m[1].toLowerCase();
  const meta = CALLOUT_LABELS[rawType] || { label: m[1].toUpperCase(), kind: 'info' as const };
  const customTitle = (m[2] || '').trim();
  const restFirstLine = m[3] ?? '';

  const updatedFirstChildren = [
    ...(restFirstLine ? [restFirstLine] : []),
    ...firstChildren.slice(1),
  ];
  const restBlocks = [
    ...(updatedFirstChildren.length > 0
      ? [React.cloneElement(firstEl, { key: 'callout-p0' }, updatedFirstChildren)]
      : []),
    ...arr.slice(firstIdx + 1),
  ];

  return (
    <div className={`kb-callout kb-callout-${meta.kind}`}>
      <div className="kb-callout-title">{customTitle || meta.label}</div>
      {restBlocks.length > 0 ? <div className="kb-callout-body">{restBlocks}</div> : null}
    </div>
  );
}

export const MarkdownRenderer: React.FC<MarkdownRendererProps> = React.memo(
  ({ content, docPath, isDark, onWikilinkClick, className = '', compact = false }) => {
    const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null);
    const processed = useMemo(() => preprocessWikilinks(content || ''), [content]);

    // Deterministic duplicate-heading tracker per render
    const headingCountersRef = useRef<Map<string, number>>(new Map());
    headingCountersRef.current = new Map();

    const makeHeadingId = (children: React.ReactNode) => {
      const text = extractPlainText(children).trim();
      const base = slugifyHeading(text) || 'heading';
      const prev = headingCountersRef.current.get(base) || 0;
      headingCountersRef.current.set(base, prev + 1);
      return prev === 0 ? base : `${base}-${prev}`;
    };

    return (
      <>
        <div
          className={`kb-markdown ${compact ? 'kb-markdown-compact' : ''} ${className}`.trim()}
        >
          <ReactMarkdown
            remarkPlugins={[remarkGfm, remarkMath]}
            rehypePlugins={[rehypeKatex]}
            components={{
              h1: ({ children }) => <h1 id={makeHeadingId(children)}>{children}</h1>,
              h2: ({ children }) => <h2 id={makeHeadingId(children)}>{children}</h2>,
              h3: ({ children }) => <h3 id={makeHeadingId(children)}>{children}</h3>,
              h4: ({ children }) => <h4 id={makeHeadingId(children)}>{children}</h4>,
              blockquote: ({ children }) => <>{renderCalloutBlockquote(children)}</>,
              a: ({ href, children, ...rest }) => {
                if (href && href.startsWith('#wikilink:')) {
                  const decoded = decodeURIComponent(href.slice('#wikilink:'.length));
                  const hashIdx = decoded.indexOf('#');
                  const target = hashIdx >= 0 ? decoded.slice(0, hashIdx) : decoded;
                  const section = hashIdx >= 0 ? decoded.slice(hashIdx + 1) : undefined;
                  return (
                    <button
                      type="button"
                      className="kb-wikilink"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onWikilinkClick?.(target, section);
                      }}
                      title={`打开关联文档：${decoded}`}
                    >
                      <Link2 size={12} className="kb-wikilink-icon" />
                      <span>{children}</span>
                    </button>
                  );
                }
                const isExternal = href && /^https?:\/\//i.test(href);
                return (
                  <a
                    href={href}
                    target={isExternal ? '_blank' : undefined}
                    rel={isExternal ? 'noopener noreferrer' : undefined}
                    {...rest}
                  >
                    {children}
                  </a>
                );
              },
              img: ({ src, alt, ...rest }) => {
                const resolvedSrc = resolveRelativeAssetUrl(src, docPath);
                return (
                  <span className="kb-img-frame">
                    <img
                      src={resolvedSrc}
                      alt={alt || ''}
                      loading="lazy"
                      className="kb-md-img"
                      onClick={() => setLightbox({ src: resolvedSrc, alt: alt || '图片预览' })}
                      title="点击放大预览"
                      {...rest}
                    />
                    {alt ? <span className="kb-img-caption">{alt}</span> : null}
                  </span>
                );
              },
              pre: ({ children }) => <>{children}</>,
              code: ({ className: codeClass, children, ...rest }) => {
                const isBlock =
                  Boolean(codeClass) || String(children ?? '').includes('\n');
                if (isBlock) {
                  return (
                    <CodeBlock className={codeClass} isDark={isDark}>
                      {children}
                    </CodeBlock>
                  );
                }
                return (
                  <code className="kb-inline-code" {...rest}>
                    {children}
                  </code>
                );
              },
              table: ({ children }) => (
                <div className="kb-table-wrap">
                  <table>{children}</table>
                </div>
              ),
            }}
          >
            {processed}
          </ReactMarkdown>
        </div>

        <Modal
          open={Boolean(lightbox)}
          onCancel={() => setLightbox(null)}
          footer={null}
          width="86vw"
          centered
          title={lightbox?.alt || '图片预览'}
          destroyOnClose
        >
          {lightbox ? (
            <div className="kb-lightbox-body">
              <img src={lightbox.src} alt={lightbox.alt} className="kb-lightbox-img" />
            </div>
          ) : null}
        </Modal>
      </>
    );
  }
);

MarkdownRenderer.displayName = 'MarkdownRenderer';
