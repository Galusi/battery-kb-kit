import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Dropdown, Tooltip, type MenuProps } from 'antd';
import {
  GripHorizontal,
  History,
  Maximize2,
  MessageSquarePlus,
  Minus,
  Sparkles,
} from 'lucide-react';
import type { ChatSession } from '../../types';

interface FloatingChatWindowProps {
  open: boolean;
  title: string;
  subtitle?: string;
  fabLabel?: string;
  showFabWhenClosed?: boolean;
  isStreaming?: boolean;
  currentSessionId: string;
  sessions: ChatSession[];
  boundDocPath?: string;
  onOpen: () => void;
  onClose: () => void;
  onNewSession: () => void;
  onSelectSession: (sessionId: string) => void;
  onExpandFullPage: () => void;
  children: React.ReactNode;
}

const DEFAULT_WIDTH = 420;
const DEFAULT_HEIGHT = 580;
const MIN_WIDTH = 340;
const MAX_WIDTH = 720;
const MIN_HEIGHT = 400;
const MAX_HEIGHT = 820;

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export const FloatingChatWindow: React.FC<FloatingChatWindowProps> = ({
  open,
  title,
  subtitle,
  fabLabel = '伴读 AI',
  showFabWhenClosed = true,
  isStreaming = false,
  currentSessionId,
  sessions,
  boundDocPath,
  onOpen,
  onClose,
  onNewSession,
  onSelectSession,
  onExpandFullPage,
  children,
}) => {
  const [size, setSize] = useState(() => ({
    width: DEFAULT_WIDTH,
    height: Math.min(DEFAULT_HEIGHT, Math.max(MIN_HEIGHT, window.innerHeight - 104)),
  }));
  const [pos, setPos] = useState<{ left: number; top: number }>(() => ({
    left: Math.max(16, window.innerWidth - DEFAULT_WIDTH - 24),
    top: Math.max(64, window.innerHeight - Math.min(DEFAULT_HEIGHT, window.innerHeight - 104) - 24),
  }));

  const dragRef = useRef<{
    mode: 'move' | 'resize-left' | 'resize-top' | 'resize-nw';
    startX: number;
    startY: number;
    origLeft: number;
    origTop: number;
    origW: number;
    origH: number;
  } | null>(null);

  // Keep window inside viewport on browser resize
  useEffect(() => {
    const onWinResize = () => {
      setSize((prev) => {
        const w = clamp(prev.width, MIN_WIDTH, Math.min(MAX_WIDTH, window.innerWidth - 24));
        const h = clamp(prev.height, MIN_HEIGHT, Math.min(MAX_HEIGHT, window.innerHeight - 76));
        setPos((p) => ({
          left: clamp(p.left, 12, Math.max(12, window.innerWidth - w - 12)),
          top: clamp(p.top, 56, Math.max(56, window.innerHeight - h - 12)),
        }));
        return { width: w, height: h };
      });
    };
    window.addEventListener('resize', onWinResize);
    return () => window.removeEventListener('resize', onWinResize);
  }, []);

  // Mouse move / up handlers for dragging & resizing
  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dx = e.clientX - d.startX;
      const dy = e.clientY - d.startY;
      const maxW = Math.min(MAX_WIDTH, window.innerWidth - 24);
      const maxH = Math.min(MAX_HEIGHT, window.innerHeight - 76);

      if (d.mode === 'move') {
        const nextLeft = clamp(d.origLeft + dx, 12, Math.max(12, window.innerWidth - d.origW - 12));
        const nextTop = clamp(d.origTop + dy, 56, Math.max(56, window.innerHeight - d.origH - 12));
        setPos({ left: nextLeft, top: nextTop });
        return;
      }

      let nextW = d.origW;
      let nextH = d.origH;
      let nextLeft = d.origLeft;
      let nextTop = d.origTop;

      if (d.mode === 'resize-left' || d.mode === 'resize-nw') {
        const rightEdge = d.origLeft + d.origW;
        nextW = clamp(d.origW - dx, MIN_WIDTH, maxW);
        nextLeft = clamp(rightEdge - nextW, 12, rightEdge - MIN_WIDTH);
        nextW = rightEdge - nextLeft;
      }
      if (d.mode === 'resize-top' || d.mode === 'resize-nw') {
        const bottomEdge = d.origTop + d.origH;
        nextH = clamp(d.origH - dy, MIN_HEIGHT, maxH);
        nextTop = clamp(bottomEdge - nextH, 56, bottomEdge - MIN_HEIGHT);
        nextH = bottomEdge - nextTop;
      }

      setSize({ width: nextW, height: nextH });
      setPos({ left: nextLeft, top: nextTop });
    };

    const onMouseUp = () => {
      if (dragRef.current) {
        dragRef.current = null;
        document.body.style.userSelect = '';
      }
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, []);

  const beginDrag = (
    mode: 'move' | 'resize-left' | 'resize-top' | 'resize-nw',
    e: React.MouseEvent
  ) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (mode === 'move' && target?.closest('button, input, a')) return;
    e.preventDefault();
    document.body.style.userSelect = 'none';
    dragRef.current = {
      mode,
      startX: e.clientX,
      startY: e.clientY,
      origLeft: pos.left,
      origTop: pos.top,
      origW: size.width,
      origH: size.height,
    };
  };

  // Build history dropdown grouped by current doc vs other sessions
  const historyMenu: MenuProps = useMemo(() => {
    const docSessions = boundDocPath
      ? sessions.filter((s) => s.boundDocPath === boundDocPath)
      : [];
    const otherSessions = boundDocPath
      ? sessions.filter((s) => s.boundDocPath !== boundDocPath).slice(0, 10)
      : sessions.slice(0, 12);

    const items: NonNullable<MenuProps['items']> = [];

    if (boundDocPath) {
      items.push({
        type: 'group',
        label: `本文档伴读记录（${docSessions.length}）`,
        children:
          docSessions.length > 0
            ? docSessions.map((s) => ({
                key: s.id,
                label: (
                  <div className="kb-float-hist-item">
                    <span className="kb-float-hist-title">
                      {s.id === currentSessionId ? '● ' : ''}
                      {s.title || '新对话'}
                    </span>
                    <span className="kb-float-hist-count">{s.messageCount} 条</span>
                  </div>
                ),
              }))
            : [
                {
                  key: '__empty_doc__',
                  disabled: true,
                  label: '本文档暂无历史伴读',
                },
              ],
      });
    }

    if (otherSessions.length > 0) {
      items.push({
        type: 'group',
        label: boundDocPath ? '其他历史会话' : '近期会话',
        children: otherSessions.map((s) => ({
          key: s.id,
          label: (
            <div className="kb-float-hist-item">
              <span className="kb-float-hist-title">
                {s.id === currentSessionId ? '● ' : ''}
                {s.title || '新对话'}
              </span>
              <span className="kb-float-hist-count">{s.messageCount} 条</span>
            </div>
          ),
        })),
      });
    }

    if (items.length === 0) {
      items.push({
        key: '__empty_all__',
        disabled: true,
        label: '暂无历史会话',
      });
    }

    return {
      items,
      onClick: (info) => {
        if (info.key.startsWith('__empty')) return;
        onSelectSession(info.key);
      },
    };
  }, [sessions, boundDocPath, currentSessionId, onSelectSession]);

  if (!open) {
    if (!showFabWhenClosed) return null;
    return (
      <button
        type="button"
        className="kb-floating-fab"
        onClick={onOpen}
        title="打开文档伴读 AI 悬浮窗"
      >
        <Sparkles size={16} />
        <span>{fabLabel}</span>
        {isStreaming ? <span className="kb-floating-fab-dot" /> : null}
      </button>
    );
  }

  return (
    <div
      className="kb-floating-window"
      style={{
        left: pos.left,
        top: pos.top,
        width: size.width,
        height: size.height,
      }}
    >
      {/* Invisible resize handles (left edge, top edge, top-left corner) */}
      <div
        className="kb-float-resize-left"
        onMouseDown={(e) => beginDrag('resize-left', e)}
      />
      <div
        className="kb-float-resize-top"
        onMouseDown={(e) => beginDrag('resize-top', e)}
      />
      <div
        className="kb-float-resize-nw"
        onMouseDown={(e) => beginDrag('resize-nw', e)}
      />

      {/* Draggable Header */}
      <div
        className="kb-floating-header"
        onMouseDown={(e) => beginDrag('move', e)}
      >
        <div className="kb-floating-header-left">
          <GripHorizontal size={14} className="kb-floating-grip" />
          <div className="kb-floating-title-stack">
            <span className="kb-floating-title" title={title}>
              {title}
            </span>
            {subtitle ? (
              <span className="kb-floating-subtitle" title={subtitle}>
                {subtitle}
              </span>
            ) : null}
          </div>
        </div>

        <div className="kb-floating-header-actions">
          <Tooltip title="新建对话（不离开当前页）">
            <Button
              size="small"
              type="text"
              disabled={isStreaming}
              icon={<MessageSquarePlus size={14} />}
              onClick={onNewSession}
            />
          </Tooltip>
          <Dropdown menu={historyMenu} trigger={['click']} placement="bottomRight">
            <Tooltip title="切换历史伴读 / 会话">
              <Button
                size="small"
                type="text"
                disabled={isStreaming}
                icon={<History size={14} />}
              />
            </Tooltip>
          </Dropdown>
          <Tooltip title="在整页 AI 对话中展开继续聊">
            <Button
              size="small"
              type="text"
              icon={<Maximize2 size={13} />}
              onClick={onExpandFullPage}
            />
          </Tooltip>
          <Tooltip title="收起悬浮窗">
            <Button
              size="small"
              type="text"
              icon={<Minus size={14} />}
              onClick={onClose}
            />
          </Tooltip>
        </div>
      </div>

      {/* Chat Content */}
      <div className="kb-floating-body">{children}</div>
    </div>
  );
};
