import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Button, Input, Modal, Segmented, Spin } from 'antd';
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation } from 'd3-force';
import { drag } from 'd3-drag';
import { select } from 'd3-selection';
import { zoom, zoomIdentity } from 'd3-zoom';
import { LocateFixed, Search } from 'lucide-react';
import { fetchGraph } from '../../api/client';
import type { GraphData, GraphFilterScope, GraphNode } from '../../types';

interface KnowledgeGraphModalProps {
  open: boolean;
  isDark: boolean;
  currentDocPath?: string;
  onClose: () => void;
  onOpenDoc: (path: string) => void;
}

interface SimNode extends GraphNode {
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
}

interface SimLink {
  source: string | SimNode;
  target: string | SimNode;
  relations?: string[];
}

export const KnowledgeGraphModal: React.FC<KnowledgeGraphModalProps> = ({
  open,
  isDark,
  currentDocPath,
  onClose,
  onOpenDoc,
}) => {
  const [graphData, setGraphData] = useState<GraphData | null>(null);
  const [loading, setLoading] = useState(false);
  const [scope, setScope] = useState<GraphFilterScope>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [hoveredNode, setHoveredNode] = useState<GraphNode | null>(null);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const zoomFnRef = useRef<((nodeId?: string) => void) | null>(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    fetchGraph()
      .then((data) => {
        if (!cancelled) setGraphData(data);
      })
      .catch(() => {
        if (!cancelled) setGraphData({ nodes: [], edges: [] });
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const filteredData = useMemo(() => {
    if (!graphData) return { nodes: [] as SimNode[], links: [] as SimLink[] };
    const keptNodes = graphData.nodes.filter((n) => {
      if (scope === 'all') return true;
      if (scope === 'references') return n.section === '30-references';
      if (scope === 'public') return n.scope === 'public';
      return n.scope === 'internal' && n.section !== '30-references';
    });
    const idSet = new Set(keptNodes.map((n) => n.id));
    const links: SimLink[] = graphData.edges
      .filter((e) => idSet.has(e.source) && idSet.has(e.target))
      .map((e) => ({ source: e.source, target: e.target, relations: e.relations }));
    const nodes: SimNode[] = keptNodes.map((n) => ({ ...n }));
    return {
      nodes,
      links,
    };
  }, [graphData, scope]);

  const nodeRelationSummary = useMemo(() => {
    const relationCounts = new Map<string, Map<string, number>>();
    const record = (nodeId: string, relation: string) => {
      let counts = relationCounts.get(nodeId);
      if (!counts) {
        counts = new Map<string, number>();
        relationCounts.set(nodeId, counts);
      }
      counts.set(relation, (counts.get(relation) || 0) + 1);
    };
    for (const edge of graphData?.edges || []) {
      for (const relation of edge.relations || []) {
        const cleaned = relation.trim();
        if (!cleaned) continue;
        record(edge.source, cleaned);
        record(edge.target, cleaned);
      }
    }
    const summary = new Map<string, string>();
    for (const [nodeId, counts] of relationCounts) {
      const typed = Array.from(counts.entries()).filter(([relation]) => relation !== '关联');
      if (typed.length === 0) continue;
      const ordered = typed.sort((a, b) => b[1] - a[1]);
      summary.set(
        nodeId,
        ordered.map(([relation, count]) => `${relation} ×${count}`).join(' · ')
      );
    }
    return summary;
  }, [graphData]);

  useEffect(() => {
    if (!open || !svgRef.current || !containerRef.current) return;
    if (filteredData.nodes.length === 0) return;

    const width = containerRef.current.clientWidth || 880;
    const height = containerRef.current.clientHeight || 560;

    const svg = select(svgRef.current);
    svg.selectAll('*').remove();
    svg.attr('viewBox', `0 0 ${width} ${height}`);

    const g = svg.append('g');

    const neighborMap = new Map<string, Set<string>>();
    for (const n of filteredData.nodes) {
      neighborMap.set(n.id, new Set([n.id]));
    }
    for (const l of filteredData.links) {
      const s = typeof l.source === 'string' ? l.source : l.source.id;
      const t = typeof l.target === 'string' ? l.target : l.target.id;
      neighborMap.get(s)?.add(t);
      neighborMap.get(t)?.add(s);
    }

    const linkSelection = g
      .append('g')
      .attr('stroke-linecap', 'round')
      .selectAll('line')
      .data(filteredData.links)
      .join('line')
      .attr('stroke', isDark ? 'rgba(148, 163, 184, 0.28)' : 'rgba(100, 116, 139, 0.32)')
      .attr('stroke-width', 1.2);

    const nodeGroup = g
      .append('g')
      .selectAll('g')
      .data(filteredData.nodes)
      .join('g')
      .style('cursor', 'pointer');

    const getRadius = (d: SimNode) => Math.min(18, Math.max(6, 6 + Math.sqrt(d.degree || 0) * 2.6));
    const getColor = (d: SimNode) => {
      if (d.id === currentDocPath) return '#f59e0b';
      if (d.section === '30-references') return '#8b5cf6';
      if (d.scope === 'internal') return '#10b981';
      return '#3b82f6';
    };

    const circles = nodeGroup
      .append('circle')
      .attr('r', getRadius)
      .attr('fill', getColor)
      .attr('stroke', isDark ? '#0f172a' : '#ffffff')
      .attr('stroke-width', 1.8);

    const labels = nodeGroup
      .append('text')
      .text((d) => (d.title.length > 18 ? `${d.title.slice(0, 18)}…` : d.title))
      .attr('x', (d) => getRadius(d) + 5)
      .attr('y', 4)
      .attr('font-size', 11.5)
      .attr('fill', isDark ? '#cbd5e1' : '#334155')
      .style('pointer-events', 'none')
      .style('user-select', 'none');

    const highlightNode = (focusId: string | null) => {
      if (!focusId) {
        circles.attr('opacity', 1);
        labels.attr('opacity', 0.9);
        linkSelection
          .attr('stroke-opacity', 1)
          .attr('stroke', isDark ? 'rgba(148, 163, 184, 0.28)' : 'rgba(100, 116, 139, 0.32)')
          .attr('stroke-width', 1.2);
        return;
      }
      const neighbors = neighborMap.get(focusId) || new Set([focusId]);
      circles.attr('opacity', (d) => (neighbors.has(d.id) ? 1 : 0.16));
      labels.attr('opacity', (d) => (neighbors.has(d.id) ? 1 : 0.12));
      linkSelection
        .attr('stroke-opacity', (l) => {
          const s = typeof l.source === 'string' ? l.source : l.source.id;
          const t = typeof l.target === 'string' ? l.target : l.target.id;
          return s === focusId || t === focusId ? 0.95 : 0.08;
        })
        .attr('stroke', (l) => {
          const s = typeof l.source === 'string' ? l.source : l.source.id;
          const t = typeof l.target === 'string' ? l.target : l.target.id;
          return s === focusId || t === focusId
            ? '#38bdf8'
            : isDark
              ? 'rgba(148, 163, 184, 0.22)'
              : 'rgba(100, 116, 139, 0.24)';
        })
        .attr('stroke-width', (l) => {
          const s = typeof l.source === 'string' ? l.source : l.source.id;
          const t = typeof l.target === 'string' ? l.target : l.target.id;
          return s === focusId || t === focusId ? 2.1 : 1;
        });
    };

    nodeGroup
      .on('mouseenter', (_ev, d) => {
        setHoveredNode(d);
        highlightNode(d.id);
      })
      .on('mouseleave', () => {
        setHoveredNode(null);
        highlightNode(null);
      })
      .on('click', (_ev, d) => {
        onClose();
        onOpenDoc(d.id);
      });

    const zoomBehavior = zoom<SVGSVGElement, unknown>()
      .scaleExtent([0.25, 4])
      .on('zoom', (event) => {
        g.attr('transform', event.transform.toString());
      });

    svg.call(zoomBehavior);

    const simulation = forceSimulation<SimNode>(filteredData.nodes)
      .force(
        'link',
        forceLink<SimNode, SimLink>(filteredData.links)
          .id((d) => d.id)
          .distance(95)
      )
      .force('charge', forceManyBody().strength(-240))
      .force('center', forceCenter(width / 2, height / 2))
      .force('collide', forceCollide<SimNode>().radius((d) => getRadius(d) + 22))
      .alphaDecay(0.035);

    const dragBehavior = drag<SVGGElement, SimNode>()
      .on('start', (event, d) => {
        if (!event.active) simulation.alphaTarget(0.25).restart();
        d.fx = d.x;
        d.fy = d.y;
      })
      .on('drag', (event, d) => {
        d.fx = event.x;
        d.fy = event.y;
      })
      .on('end', (event, d) => {
        if (!event.active) simulation.alphaTarget(0);
        d.fx = null;
        d.fy = null;
      });

    nodeGroup.call(dragBehavior as never);

    simulation.on('tick', () => {
      linkSelection
        .attr('x1', (d) => (typeof d.source === 'object' ? d.source.x || 0 : 0))
        .attr('y1', (d) => (typeof d.source === 'object' ? d.source.y || 0 : 0))
        .attr('x2', (d) => (typeof d.target === 'object' ? d.target.x || 0 : 0))
        .attr('y2', (d) => (typeof d.target === 'object' ? d.target.y || 0 : 0));

      nodeGroup.attr('transform', (d) => `translate(${d.x || 0},${d.y || 0})`);
    });

    // Natural cool-down stops physics loop cleanly (0% CPU)
    simulation.on('end', () => {
      simulation.stop();
    });

    zoomFnRef.current = (nodeId?: string) => {
      if (!nodeId) {
        svg.call(zoomBehavior.transform, zoomIdentity);
        highlightNode(null);
        return;
      }
      const target = filteredData.nodes.find((n) => n.id === nodeId);
      if (!target || target.x == null || target.y == null) return;
      const scale = 1.65;
      const tx = width / 2 - target.x * scale;
      const ty = height / 2 - target.y * scale;
      svg.call(zoomBehavior.transform, zoomIdentity.translate(tx, ty).scale(scale));
      highlightNode(target.id);
      setHoveredNode(target);
    };

    return () => {
      simulation.stop();
    };
  }, [open, filteredData, isDark, currentDocPath, onClose, onOpenDoc]);

  // Search focus
  const handleLocateSearch = () => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) {
      zoomFnRef.current?.(undefined);
      return;
    }
    const found = filteredData.nodes.find(
      (n) => n.title.toLowerCase().includes(q) || n.id.toLowerCase().includes(q)
    );
    if (found) {
      zoomFnRef.current?.(found.id);
    }
  };

  return (
    <Modal
      open={open}
      onCancel={onClose}
      footer={null}
      width="86vw"
      style={{ maxWidth: 1120 }}
      centered
      destroyOnClose
      title={
        <div className="kb-graph-modal-header">
          <span>知识关系图谱</span>
          <span className="kb-graph-stats">
            {filteredData.nodes.length} 篇笔记 · {filteredData.links.length} 条双向链接
          </span>
        </div>
      }
    >
      <div className="kb-graph-toolbar">
        <Segmented
          size="small"
          value={scope}
          onChange={(v) => setScope(v as GraphFilterScope)}
          options={[
            { label: '全部笔记', value: 'all' },
            { label: '公开机理', value: 'public' },
            { label: '内部业务', value: 'internal' },
            { label: '书籍文献', value: 'references' },
          ]}
        />
        <div className="kb-graph-toolbar-right">
          <Input
            size="small"
            allowClear
            style={{ width: 220 }}
            prefix={<Search size={13} className="kb-muted-icon" />}
            placeholder="定位节点标题…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onPressEnter={handleLocateSearch}
          />
          <Button size="small" icon={<LocateFixed size={13} />} onClick={handleLocateSearch}>
            定位
          </Button>
          <Button size="small" onClick={() => zoomFnRef.current?.(undefined)}>
            重置视图
          </Button>
        </div>
      </div>

      <div ref={containerRef} className="kb-graph-canvas-wrap">
        {loading ? (
          <div className="kb-graph-loading">
            <Spin />
          </div>
        ) : null}
        <svg ref={svgRef} className="kb-graph-svg" />

        <div className="kb-graph-legend">
          <span className="kb-legend-item">
            <i className="kb-legend-dot public" /> 公开机理
          </span>
          <span className="kb-legend-item">
            <i className="kb-legend-dot internal" /> 内部业务
          </span>
          <span className="kb-legend-item">
            <i className="kb-legend-dot references" /> 书籍文献
          </span>
          {currentDocPath ? (
            <span className="kb-legend-item">
              <i className="kb-legend-dot current" /> 当前阅读
            </span>
          ) : null}
        </div>

        {hoveredNode ? (
          <div className="kb-graph-hover-card">
            <div className="kb-graph-hover-title">{hoveredNode.title}</div>
            {hoveredNode.summary ? (
              <div className="kb-graph-hover-summary">{hoveredNode.summary}</div>
            ) : null}
            {nodeRelationSummary.get(hoveredNode.id) ? (
              <div className="kb-graph-hover-relations">
                {nodeRelationSummary.get(hoveredNode.id)}
              </div>
            ) : null}
            <div className="kb-graph-hover-meta">
              关联度 {hoveredNode.degree} · 点击节点打开文档
            </div>
          </div>
        ) : null}
      </div>
    </Modal>
  );
};
