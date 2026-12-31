/* 交互式力导向知识关系图谱（带自动休眠节能与 prefers-reduced-motion 支持） */

window.CellKBGraph = (() => {
  function prefersReducedMotion() {
    return Boolean(
      typeof window !== "undefined" &&
        window.matchMedia &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches
    );
  }

  function create({ canvas, tooltip, onSelectNode, getCurrentPath }) {
    const ctx = canvas.getContext("2d");
    const escapeHtml = window.CellKBMarkdown.escapeHtml;

    const g = {
      open: false,
      nodes: [],
      edges: [],
      raf: null,
      alpha: 0, // 物理冷却系数，降到阈值自动停帧休眠
      camX: 0,
      camY: 0,
      scale: 1,
      hovered: null,
      dragging: null,
      panning: false,
      panStart: null,
      moved: false,
      bound: false,
    };

    function screenToWorld(clientX, clientY) {
      const rect = canvas.getBoundingClientRect();
      return {
        x: (clientX - rect.left - g.camX) / g.scale,
        y: (clientY - rect.top - g.camY) / g.scale,
        sx: clientX - rect.left,
        sy: clientY - rect.top,
      };
    }

    function hitTest(wx, wy) {
      for (let i = g.nodes.length - 1; i >= 0; i--) {
        const n = g.nodes[i];
        const dx = wx - n.x;
        const dy = wy - n.y;
        const r = n.radius + 5;
        if (dx * dx + dy * dy <= r * r) return n;
      }
      return null;
    }

    function draw() {
      const dpr = window.devicePixelRatio || 1;
      const W = canvas.clientWidth;
      const H = canvas.clientHeight;
      if (!W || !H) return;
      if (canvas.width !== Math.floor(W * dpr) || canvas.height !== Math.floor(H * dpr)) {
        canvas.width = Math.floor(W * dpr);
        canvas.height = Math.floor(H * dpr);
      }

      const styles = getComputedStyle(document.documentElement);
      const cPublic = styles.getPropertyValue("--accent").trim() || "#2563eb";
      const cInternal = styles.getPropertyValue("--internal").trim() || "#059669";
      const cText = styles.getPropertyValue("--text").trim() || "#111827";
      const cBorder = styles.getPropertyValue("--border-strong").trim() || "#cbd5e1";
      const currentPath = getCurrentPath ? getCurrentPath() : "";

      ctx.save();
      ctx.scale(dpr, dpr);
      ctx.clearRect(0, 0, W, H);
      ctx.translate(g.camX, g.camY);
      ctx.scale(g.scale, g.scale);

      const activeSet = new Set();
      if (g.hovered) {
        activeSet.add(g.hovered.id);
        for (const e of g.edges) {
          if (e.source.id === g.hovered.id) activeSet.add(e.target.id);
          if (e.target.id === g.hovered.id) activeSet.add(e.source.id);
        }
      }

      for (const e of g.edges) {
        const highlight =
          g.hovered && (e.source.id === g.hovered.id || e.target.id === g.hovered.id);
        ctx.beginPath();
        ctx.moveTo(e.source.x, e.source.y);
        ctx.lineTo(e.target.x, e.target.y);
        ctx.strokeStyle = highlight ? cPublic : cBorder;
        ctx.globalAlpha = g.hovered ? (highlight ? 0.85 : 0.12) : 0.42;
        ctx.lineWidth = highlight ? 1.8 : 1;
        ctx.stroke();
      }

      ctx.font =
        "11px -apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif";
      ctx.textAlign = "center";
      for (const n of g.nodes) {
        const isCurrent = currentPath === n.id;
        const dimmed = g.hovered && !activeSet.has(n.id);
        ctx.globalAlpha = dimmed ? 0.2 : 1;
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.radius, 0, Math.PI * 2);
        ctx.fillStyle = n.scope === "public" ? cPublic : cInternal;
        ctx.fill();
        if (isCurrent || n === g.hovered) {
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = cText;
          ctx.stroke();
        }
        ctx.fillStyle = cText;
        const shortTitle = n.title.length > 14 ? n.title.slice(0, 13) + "…" : n.title;
        ctx.fillText(shortTitle, n.x, n.y + n.radius + 13);
      }

      ctx.restore();
    }

    function stepPhysics() {
      const nodes = g.nodes;
      const edges = g.edges;
      let energy = 0;

      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist2 = dx * dx + dy * dy + 18;
          const dist = Math.sqrt(dist2);
          const rep = (4400 / dist2) * g.alpha;
          const fx = (dx / dist) * rep;
          const fy = (dy / dist) * rep;
          a.vx -= fx;
          a.vy -= fy;
          b.vx += fx;
          b.vy += fy;
        }
        a.vx -= a.x * 0.0045 * g.alpha;
        a.vy -= a.y * 0.0045 * g.alpha;
      }

      for (const e of edges) {
        const dx = e.target.x - e.source.x;
        const dy = e.target.y - e.source.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 1;
        const force = (dist - 118) * 0.014 * g.alpha;
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        e.source.vx += fx;
        e.source.vy += fy;
        e.target.vx -= fx;
        e.target.vy -= fy;
      }

      for (const n of nodes) {
        if (n === g.dragging) continue;
        n.vx *= 0.82;
        n.vy *= 0.82;
        n.x += n.vx;
        n.y += n.vy;
        energy += Math.abs(n.vx) + Math.abs(n.vy);
      }

      g.alpha *= 0.988;
      return energy;
    }

    function wake(alpha = 0.6) {
      if (!g.open) return;
      if (prefersReducedMotion()) {
        draw();
        return;
      }
      g.alpha = Math.max(g.alpha, alpha);
      if (g.raf) return;
      const tick = () => {
        if (!g.open) {
          g.raf = null;
          return;
        }
        const energy = stepPhysics();
        draw();
        if (g.dragging || (g.alpha > 0.02 && energy > 0.25)) {
          g.raf = requestAnimationFrame(tick);
        } else {
          g.raf = null;
        }
      };
      g.raf = requestAnimationFrame(tick);
    }

    function bindEvents() {
      canvas.addEventListener("mousedown", (e) => {
        const pt = screenToWorld(e.clientX, e.clientY);
        const hit = hitTest(pt.x, pt.y);
        g.moved = false;
        if (hit) {
          g.dragging = hit;
          wake(0.45);
        } else {
          g.panning = true;
          g.panStart = { x: e.clientX - g.camX, y: e.clientY - g.camY };
        }
      });

      window.addEventListener("mousemove", (e) => {
        if (!g.open) return;
        const pt = screenToWorld(e.clientX, e.clientY);
        if (g.dragging) {
          g.moved = true;
          g.dragging.x = pt.x;
          g.dragging.y = pt.y;
          g.dragging.vx = 0;
          g.dragging.vy = 0;
          wake(0.35);
          return;
        }
        if (g.panning && g.panStart) {
          g.moved = true;
          g.camX = e.clientX - g.panStart.x;
          g.camY = e.clientY - g.panStart.y;
          draw();
          return;
        }
        const hit = hitTest(pt.x, pt.y);
        if (hit !== g.hovered) {
          g.hovered = hit;
          canvas.style.cursor = hit ? "pointer" : "grab";
          draw();
        }
        if (hit) {
          tooltip.classList.remove("hidden");
          tooltip.innerHTML = `<div class="graph-tooltip-title">${escapeHtml(hit.title)}</div><div class="graph-tooltip-sub">${escapeHtml(hit.summary || hit.id)}</div>`;
          tooltip.style.left = `${Math.max(10, Math.min(pt.sx + 14, canvas.clientWidth - 290))}px`;
          tooltip.style.top = `${Math.max(46, Math.min(pt.sy + 48, canvas.clientHeight - 40))}px`;
        } else {
          tooltip.classList.add("hidden");
        }
      });

      window.addEventListener("mouseup", () => {
        if (!g.open) return;
        if (g.dragging && !g.moved && onSelectNode) {
          const targetId = g.dragging.id;
          g.dragging = null;
          tooltip.classList.add("hidden");
          onSelectNode(targetId);
          return;
        }
        g.dragging = null;
        g.panning = false;
      });

      canvas.addEventListener(
        "wheel",
        (e) => {
          e.preventDefault();
          const factor = e.deltaY < 0 ? 1.12 : 0.89;
          const rect = canvas.getBoundingClientRect();
          const mx = e.clientX - rect.left;
          const my = e.clientY - rect.top;
          const nextScale = Math.max(0.35, Math.min(2.8, g.scale * factor));
          g.camX = mx - ((mx - g.camX) * nextScale) / g.scale;
          g.camY = my - ((my - g.camY) * nextScale) / g.scale;
          g.scale = nextScale;
          draw();
        },
        { passive: false }
      );

      window.addEventListener("resize", () => {
        if (g.open) draw();
      });
    }

    async function loadAndStart() {
      g.open = true;
      const res = await fetch("/api/graph");
      const data = await res.json();
      const rect = canvas.getBoundingClientRect();
      const W = rect.width || 800;
      const H = rect.height || 560;
      const count = data.nodes.length;
      const R = Math.min(W, H) * 0.34;

      g.nodes = data.nodes.map((n, i) => {
        const angle = (i / Math.max(count, 1)) * Math.PI * 2;
        return {
          ...n,
          x: Math.cos(angle) * R * (0.75 + (i % 3) * 0.14),
          y: Math.sin(angle) * R * (0.75 + ((i + 1) % 3) * 0.14),
          vx: 0,
          vy: 0,
          radius: Math.max(6, Math.min(16, 6 + n.degree * 1.15)),
        };
      });
      const byId = Object.fromEntries(g.nodes.map((n) => [n.id, n]));
      g.edges = data.edges
        .map((e) => ({ source: byId[e.source], target: byId[e.target] }))
        .filter((e) => e.source && e.target);

      g.camX = W / 2;
      g.camY = H / 2;
      g.scale = 1;
      g.hovered = null;
      tooltip.classList.add("hidden");

      if (!g.bound) {
        bindEvents();
        g.bound = true;
      }

      if (prefersReducedMotion()) {
        // 尊重系统减少动态效果设置：在内存中同步预跑 160 步迭代直接绘出静止稳定图
        g.alpha = 1.0;
        for (let step = 0; step < 160; step++) {
          stepPhysics();
        }
        g.alpha = 0;
        draw();
      } else {
        wake(1.0);
      }
    }

    function stop() {
      g.open = false;
      tooltip.classList.add("hidden");
      if (g.raf) {
        cancelAnimationFrame(g.raf);
        g.raf = null;
      }
    }

    return { loadAndStart, stop, redraw: () => g.open && draw() };
  }

  return { create };
})();
