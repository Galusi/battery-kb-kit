import React from 'react';

export interface TocHeading {
  id: string;
  level: number;
  text: string;
}

/**
 * Deterministic heading slugify for TOC & [[Doc#Section]] anchor navigation.
 */
export function slugifyHeading(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[`*_~[\]()]/g, '')
    .replace(/[^\u4e00-\u9fffa-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * Extract H2/H3/H4 headings from Markdown body (skipping fenced code blocks).
 */
export function extractTocHeadings(markdown: string): TocHeading[] {
  const lines = markdown.split(/\r?\n/);
  const headings: TocHeading[] = [];
  const usedIds = new Map<string, number>();
  let inFence = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^(#{2,4})\s+(.+?)\s*#*\s*$/.exec(trimmed);
    if (!match) continue;
    const level = match[1].length;
    const rawText = match[2]
      .replace(/\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|([^\]]+))?\]\]/g, (_, t, alias) => alias || t)
      .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
      .replace(/[`*_~]/g, '')
      .trim();
    if (!rawText) continue;
    const baseId = slugifyHeading(rawText) || `sec-${headings.length + 1}`;
    const count = usedIds.get(baseId) || 0;
    usedIds.set(baseId, count + 1);
    const id = count === 0 ? baseId : `${baseId}-${count}`;
    headings.push({ id, level, text: rawText });
  }
  return headings;
}

/**
 * Convert [[Target#Section|Alias]] wikilinks outside code blocks into markdown links
 * using `#wikilink:<encodedTarget>` so react-markdown renders them cleanly as clickable pills.
 */
export function preprocessWikilinks(markdown: string): string {
  if (!markdown || !markdown.includes('[[')) return markdown;

  // Match fenced code blocks, inline code, or wikilinks
  const tokenRegex =
    /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`|\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\])/g;

  return markdown.replace(tokenRegex, (full, _token, target?: string, section?: string, alias?: string) => {
    if (!target) return full; // code block or inline code
    const cleanTarget = target.trim();
    const cleanSection = (section || '').trim();
    const display = (alias || (cleanSection ? `${cleanTarget} › ${cleanSection}` : cleanTarget)).trim();
    const payload = cleanSection ? `${cleanTarget}#${cleanSection}` : cleanTarget;
    return `[${display}](#wikilink:${encodeURIComponent(payload)})`;
  });
}

/**
 * Resolve relative image URLs inside a KB markdown doc into `/kb-asset/<normalizedPath>`.
 */
export function resolveRelativeAssetUrl(src: string | undefined, currentDocPath?: string): string {
  if (!src) return '';
  const trimmed = src.trim();
  if (
    trimmed.startsWith('/kb-asset/') ||
    trimmed.startsWith('/vendor/') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    /^https?:\/\//i.test(trimmed)
  ) {
    return trimmed;
  }

  // Strip leading ./ or /
  const cleanSrc = trimmed.replace(/\\/g, '/');
  if (cleanSrc.startsWith('/')) {
    return `/kb-asset/${cleanSrc.replace(/^\/+/, '')}`;
  }

  const baseParts = currentDocPath
    ? currentDocPath.replace(/\\/g, '/').split('/').slice(0, -1)
    : [];
  const relParts = cleanSrc.split('/');
  const resolved: string[] = [...baseParts];

  for (const part of relParts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }

  const normalized = resolved.join('/');
  return normalized ? `/kb-asset/${encodeURI(normalized)}` : trimmed;
}

/**
 * Extract clean short category name from a document relative path.
 */
export function extractCategoryFromPath(relPath: string): string {
  const parts = relPath.split('/').filter(Boolean);
  if (parts.length >= 3) {
    return parts[1].replace(/^\d+[-_.\s]+/, '').trim() || parts[1];
  }
  const topMap: Record<string, string> = {
    '00-public': '公开总览',
    '10-internal': '内部业务沉淀',
    '20-projects': '课题与流程专题',
    '30-references': '书籍文献',
    '99-inbox': '收件箱',
  };
  return topMap[parts[0]] || parts[0] || '知识库';
}

/**
 * Read a browser File into raw base64 string (without data URL prefix).
 */
export function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('文件读取失败'));
    reader.readAsDataURL(file);
  });
}

/**
 * Render text with <mark> highlights for query tokens.
 */
export function highlightSearchTerms(text: string, query: string): React.ReactNode {
  if (!text) return null;
  const q = query.trim();
  if (!q) return text;

  const rawTerms = q
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);
  const terms = Array.from(new Set([q, ...rawTerms])).sort((a, b) => b.length - a.length);
  if (terms.length === 0) return text;

  const escaped = terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  const regex = new RegExp(`(${escaped.join('|')})`, 'gi');
  const parts = text.split(regex);

  return parts.map((part, idx) =>
    idx % 2 === 1 ? (
      React.createElement('mark', { key: idx, className: 'kb-search-mark' }, part)
    ) : (
      React.createElement(React.Fragment, { key: idx }, part)
    )
  );
}
