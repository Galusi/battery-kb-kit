import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ThoughtChain } from '@ant-design/x';
import { Brain, CheckCircle2, Loader2 } from 'lucide-react';

interface ReasoningBlockProps {
  reasoning: string;
  reasoningSec?: number;
  isThinking: boolean; // true while reasoning is actively arriving and before formal answer delta begins
  hasAnswerStarted: boolean;
}

const NODE_KEY = 'reasoning';

export const ReasoningBlock: React.FC<ReasoningBlockProps> = React.memo(
  ({ reasoning, reasoningSec, isThinking, hasAnswerStarted }) => {
    // Strictly preserves user's manual expand/collapse preference across streaming chunks
    const [userPref, setUserPref] = useState<'auto' | 'pinned-open' | 'pinned-closed'>('auto');
    const [elapsedLive, setElapsedLive] = useState<number>(0);
    const startTsRef = useRef<number | null>(null);
    const bodyScrollRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
      if (isThinking) {
        if (startTsRef.current === null) {
          startTsRef.current = Date.now();
        }
        const timer = window.setInterval(() => {
          if (startTsRef.current !== null) {
            setElapsedLive(Number(((Date.now() - startTsRef.current) / 1000).toFixed(1)));
          }
        }, 200);
        return () => window.clearInterval(timer);
      }
      return undefined;
    }, [isThinking]);

    // Auto-scroll ONLY the inner 240px reasoning container while user has it open & thinking
    const isExpanded = useMemo(() => {
      if (userPref === 'pinned-open') return true;
      if (userPref === 'pinned-closed') return false;
      // auto mode: open while thinking before formal answer starts; auto-collapse once answer arrives
      return isThinking && !hasAnswerStarted;
    }, [userPref, isThinking, hasAnswerStarted]);

    useEffect(() => {
      if (!isThinking || !isExpanded) return;
      const el = bodyScrollRef.current;
      if (!el) return;
      const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
      if (nearBottom) {
        el.scrollTop = el.scrollHeight;
      }
    }, [reasoning, isThinking, isExpanded]);

    if (!reasoning && !isThinking) return null;

    const displaySec =
      typeof reasoningSec === 'number' && reasoningSec > 0
        ? reasoningSec.toFixed(1)
        : elapsedLive > 0
          ? elapsedLive.toFixed(1)
          : '';

    const titleText = isThinking
      ? `正在深度思考${displaySec ? ` (${displaySec}s)` : '…'}`
      : `已深度思考${displaySec ? ` (${displaySec}s)` : ''} · ${isExpanded ? '点击收起' : '点击展开'}`;

    const expandedKeys = isExpanded ? [NODE_KEY] : [];

    const handleExpand = (nextKeys: string[]) => {
      const wantOpen = nextKeys.includes(NODE_KEY);
      setUserPref(wantOpen ? 'pinned-open' : 'pinned-closed');
    };

    return (
      <div className="kb-reasoning-wrap">
        <ThoughtChain
          size="small"
          collapsible={{
            expandedKeys,
            onExpand: handleExpand,
          }}
          items={[
            {
              key: NODE_KEY,
              status: isThinking ? 'pending' : 'success',
              icon: isThinking ? (
                <Loader2 size={14} className="kb-spin" />
              ) : (
                <CheckCircle2 size={14} />
              ),
              title: (
                <span className="kb-reasoning-title">
                  <Brain size={13} />
                  <span>{titleText}</span>
                </span>
              ),
              content: (
                <div ref={bodyScrollRef} className="kb-reasoning-body">
                  {reasoning || '正在梳理电芯机理与知识库脉络…'}
                </div>
              ),
            },
          ]}
        />
      </div>
    );
  }
);

ReasoningBlock.displayName = 'ReasoningBlock';
