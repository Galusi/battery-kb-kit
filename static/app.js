/* 电芯研发知识库与流式 AI 工作台前端逻辑（零构建、纯原生 ES） */

const state = {
  tree: null,
  linkMap: {},
  currentDoc: null,
  editing: false,
  graphOpen: false,
  dirty: false,
  fingerprint: "",
  chatMode: "kb", // "kb" | "doc"
  chatHistory: [],
  streamController: null,
  searchScope: "all",
  searchItems: [],
  searchIndex: 0,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

function showToast(msg, duration = 2400) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), duration);
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/* ==================== Markdown + KaTeX + [[Wikilinks]] + Mermaid ==================== */

function renderMathAndMarkdown(mdText) {
  const mathTokens = [];
  const pushMath = (expr, displayMode) => {
    const id = `@@MATH_TOKEN_${mathTokens.length}@@`;
    mathTokens.push({ id, expr: expr.trim(), displayMode });
    return id;
  };

  // 先保护代码块与行内代码，避免误替换代码里的 $ 或 [[]]
  const codeBlocks = [];
  let text = String(mdText || "").replace(/```[\s\S]*?```|`[^`\n]+`/g, (m) => {
    const id = `@@CODE_BLOCK_${codeBlocks.length}@@`;
    codeBlocks.push({ id, raw: m });
    return id;
  });

  // 保护块级公式 $$...$$ 与行内公式 $...$
  text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => pushMath(expr, true));
  text = text.replace(/(?<!\\)\$([^\n$]+?)(?<!\\)\$/g, (_, expr) => pushMath(expr, false));

  // 转换 [[Target#Heading|Display]] 双链为可点击 HTML
  text = text.replace(/\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/g, (_, target, heading, label) => {
    const cleanTarget = target.trim();
    const resolved = state.linkMap[cleanTarget.toLowerCase()] || "";
    const display = (label || (heading ? `${cleanTarget} § ${heading}` : cleanTarget)).trim();
    const cls = resolved ? "wikilink" : "wikilink unresolved";
    return `<a class="${cls}" data-wikilink="${escapeHtml(cleanTarget)}" data-path="${escapeHtml(resolved)}" href="#">${escapeHtml(display)}</a>`;
  });

  // 还原代码块
  for (const cb of codeBlocks) {
    text = text.replace(cb.id, () => cb.raw);
  }

  // 解析 Markdown
  let html = typeof marked !== "undefined"
    ? marked.parse(text, { gfm: true, breaks: false })
    : `<pre>${escapeHtml(text)}</pre>`;

  // 还原 KaTeX 数学公式
  for (const tk of mathTokens) {
    let rendered = escapeHtml(tk.expr);
    if (typeof katex !== "undefined") {
      try {
        rendered = katex.renderToString(tk.expr, {
          displayMode: tk.displayMode,
          throwOnError: false,
          strict: false,
        });
      } catch (_) {}
    }
    html = html.replace(tk.id, () => rendered);
  }
  return html;
}

async function enhanceRenderedDom(container) {
  // 1. Callout 样式识别 (> [!tip] / [!warning] / [!info])
  container.querySelectorAll("blockquote").forEach((bq) => {
    const firstP = bq.querySelector("p");
    if (!firstP) return;
    const m = firstP.innerHTML.match(/^\[!(tip|warning|info|note|important)\]\s*(.*)/i);
    if (m) {
      const kind = m[1].toLowerCase();
      bq.classList.add(`callout-${kind === "note" || kind === "important" ? "info" : kind}`);
      firstP.innerHTML = `<strong>${escapeHtml(m[2] || kind.toUpperCase())}</strong>`;
    }
  });

  // 2. Mermaid 图表离线渲染
  if (typeof mermaid !== "undefined") {
    const mermaidCodes = container.querySelectorAll("pre > code.language-mermaid");
    for (let i = 0; i < mermaidCodes.length; i++) {
      const codeEl = mermaidCodes[i];
      const pre = codeEl.parentElement;
      const graphDef = codeEl.textContent || "";
      const wrap = document.createElement("div");
      wrap.className = "mermaid-wrap";
      try {
        const { svg } = await mermaid.render(`mmd_${Date.now()}_${i}`, graphDef);
        wrap.innerHTML = svg;
        pre.replaceWith(wrap);
      } catch (err) {
        wrap.innerHTML = `<pre style="text-align:left;color:var(--warn)">Mermaid 渲染提示：${escapeHtml(err.message || err)}\n\n${escapeHtml(graphDef)}</pre>`;
        pre.replaceWith(wrap);
      }
    }
  }

  // 3. 绑定双链点击
  container.querySelectorAll("a.wikilink").forEach((a) => {
    a.addEventListener("click", (e) => {
      e.preventDefault();
      const targetPath = a.dataset.path;
      const rawTarget = a.dataset.wikilink;
      if (targetPath) {
        openDoc(targetPath);
      } else {
        showToast(`未找到对应笔记「${rawTarget}」，可点击右上角「+ 新建」创建`);
      }
    });
  });
}

function buildToc(container) {
  const tocList = $("#toc-list");
  tocList.innerHTML = "";
  const headings = container.querySelectorAll("h2, h3");
  if (!headings.length) {
    tocList.innerHTML = `<div style="font-size:12px;color:var(--text-3)">无子标题</div>`;
    return;
  }
  headings.forEach((h, idx) => {
    const id = `sec-${idx}`;
    h.id = id;
    const a = document.createElement("a");
    a.href = `#${id}`;
    a.textContent = h.textContent;
    if (h.tagName === "H3") a.className = "toc-h3";
    a.addEventListener("click", (e) => {
      e.preventDefault();
      h.scrollIntoView({ behavior: "smooth", block: "start" });
    });
    tocList.appendChild(a);
  });
}

/* ==================== Vault Tree & Document Lifecycle ==================== */

async function loadHealth() {
  const res = await fetch("/api/health");
  const data = await res.json();
  const badge = $("#llm-status-badge");
  if (data.llmConfigured) {
    badge.className = "llm-badge ok";
    badge.textContent = `● ${data.llmModel}`;
    badge.title = `接口：${data.llmBaseUrl}`;
  } else {
    badge.className = "llm-badge warn";
    badge.textContent = "○ 未配置 .env";
    badge.title = "复制 .env.example 为 .env 并填写公司大模型接口";
  }
}

async function loadTree(filterText = "") {
  const res = await fetch("/api/tree");
  const data = await res.json();
  state.tree = data;
  state.linkMap = data.linkMap || {};
  $("#stat-pill").textContent = `${data.total} 篇 · 公开 ${data.publicCount} / 内部 ${data.internalCount}`;
  renderTree(filterText);
}

function renderTree(filterText = "") {
  const box = $("#tree-container");
  box.innerHTML = "";
  if (!state.tree) return;
  const q = filterText.trim().toLowerCase();

  for (const sec of state.tree.sections) {
    const secEl = document.createElement("div");
    secEl.className = "tree-section";

    let matchCount = 0;
    const bodyEl = document.createElement("div");

    const addFileBtn = (f, parent) => {
      const hay = `${f.title} ${f.stem} ${(f.tags || []).join(" ")}`.toLowerCase();
      if (q && !hay.includes(q)) return;
      matchCount++;
      const btn = document.createElement("button");
      btn.className = "tree-item" + (state.currentDoc?.path === f.path ? " active" : "");
      btn.textContent = f.title;
      btn.title = `${f.path}\n${f.summary || ""}`;
      btn.addEventListener("click", () => openDoc(f.path));
      parent.appendChild(btn);
    };

    for (const f of sec.files) addFileBtn(f, bodyEl);
    for (const folder of sec.folders) {
      const folderFilesEl = document.createElement("div");
      folderFilesEl.className = "tree-folder-files";
      const before = matchCount;
      for (const f of folder.files) addFileBtn(f, folderFilesEl);
      if (matchCount > before) {
        const ft = document.createElement("div");
        ft.className = "tree-folder-title";
        ft.textContent = `▾ ${folder.name}`;
        ft.addEventListener("click", () => folderFilesEl.classList.toggle("hidden"));
        bodyEl.appendChild(ft);
        bodyEl.appendChild(folderFilesEl);
      }
    }

    if (q && matchCount === 0) continue;

    const head = document.createElement("div");
    head.className = "tree-section-head";
    head.innerHTML = `<span><span class="scope-dot ${sec.scope}"></span>${escapeHtml(sec.label)}</span><span>${matchCount}</span>`;
    head.addEventListener("click", () => bodyEl.classList.toggle("hidden"));

    secEl.appendChild(head);
    secEl.appendChild(bodyEl);
    box.appendChild(secEl);
  }
}

async function openDoc(relPath, pushHash = true) {
  if (state.dirty && !confirm("当前文档有未保存修改，确定放弃并切换吗？")) {
    return;
  }
  const res = await fetch(`/api/doc?path=${encodeURIComponent(relPath)}`);
  if (!res.ok) {
    showToast("打开文档失败");
    return;
  }
  const doc = await res.json();
  state.currentDoc = doc;
  state.dirty = false;
  $("#dirty-indicator").classList.add("hidden");

  if (pushHash) {
    history.replaceState(null, "", `#${encodeURIComponent(relPath)}`);
  }

  $("#breadcrumb").textContent = doc.path;
  renderTree($("#tree-filter").value);

  // Header metadata
  const scopeLabel = doc.scope === "public" ? "公开原理骨架" : "内部业务 · 仅本机";
  const tagsHtml = (doc.tags || []).map((t) => `<span class="tag-pill">#${escapeHtml(t)}</span>`).join("");
  const updatedHtml = doc.updated ? `<span class="tag-pill">更新 ${escapeHtml(doc.updated)}</span>` : "";
  $("#doc-header").innerHTML = `
    <div class="doc-meta-row">
      <span class="scope-badge ${doc.scope}">${scopeLabel}</span>
      ${tagsHtml}
      ${updatedHtml}
    </div>
    ${doc.summary ? `<p class="doc-summary-lead">${escapeHtml(doc.summary)}</p>` : ""}
  `;

  // Body render
  const bodyEl = $("#markdown-body");
  bodyEl.innerHTML = renderMathAndMarkdown(doc.body);
  await enhanceRenderedDom(bodyEl);
  buildToc(bodyEl);

  // Backlinks
  const blSec = $("#backlinks-section");
  const blList = $("#backlinks-list");
  if (doc.backlinks && doc.backlinks.length) {
    blSec.classList.remove("hidden");
    blList.innerHTML = doc.backlinks
      .map(
        (b) => `
        <div class="backlink-card" data-path="${escapeHtml(b.path)}">
          <div class="backlink-title">${escapeHtml(b.title)}</div>
          <div class="backlink-summary">${escapeHtml(b.summary || b.path)}</div>
        </div>`
      )
      .join("");
    blList.querySelectorAll(".backlink-card").forEach((card) => {
      card.addEventListener("click", () => openDoc(card.dataset.path));
    });
  } else {
    blSec.classList.add("hidden");
  }

  // Sync editor content
  $("#editor-textarea").value = doc.raw;
  if (state.editing) {
    updateEditorPreview();
  }
  $("#doc-article").scrollTop = 0;
}

function setEditMode(editing) {
  if (!state.currentDoc) return;
  if (editing && state.graphOpen) setGraphMode(false);
  state.editing = editing;
  $("#reader-view").classList.toggle("hidden", editing || state.graphOpen);
  $("#editor-view").classList.toggle("hidden", !editing);
  $("#btn-save-doc").classList.toggle("hidden", !editing);
  $("#btn-edit-toggle").textContent = editing ? "👁 返回阅读" : "✎ 编辑";
  if (editing) {
    $("#editor-textarea").value = state.currentDoc.raw;
    updateEditorPreview();
    $("#editor-textarea").focus();
  }
}

/* ==================== Interactive Force-Directed Graph View ==================== */

const graphCtx = {
  nodes: [],
  edges: [],
  raf: null,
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

async function setGraphMode(open) {
  if (open && state.editing) setEditMode(false);
  state.graphOpen = open;
  $("#graph-view").classList.toggle("hidden", !open);
  $("#reader-view").classList.toggle("hidden", open || state.editing);
  $("#btn-graph-toggle").classList.toggle("btn-primary-soft", open);
  if (open) {
    await initGraph();
  } else if (graphCtx.raf) {
    cancelAnimationFrame(graphCtx.raf);
    graphCtx.raf = null;
  }
}

async function initGraph() {
  const res = await fetch("/api/graph");
  const data = await res.json();
  const canvas = $("#graph-canvas");
  const rect = canvas.getBoundingClientRect();
  const W = rect.width || 800;
  const H = rect.height || 560;
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.floor(W * dpr);
  canvas.height = Math.floor(H * dpr);

  const count = data.nodes.length;
  const R = Math.min(W, H) * 0.34;
  graphCtx.nodes = data.nodes.map((n, i) => {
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
  const byId = Object.fromEntries(graphCtx.nodes.map((n) => [n.id, n]));
  graphCtx.edges = data.edges
    .map((e) => ({ source: byId[e.source], target: byId[e.target] }))
    .filter((e) => e.source && e.target);

  graphCtx.camX = W / 2;
  graphCtx.camY = H / 2;
  graphCtx.scale = 1;
  graphCtx.hovered = null;

  if (!graphCtx.bound) {
    bindGraphCanvasEvents(canvas);
    graphCtx.bound = true;
  }
  startGraphLoop(canvas);
}

function screenToWorld(canvas, clientX, clientY) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (clientX - rect.left - graphCtx.camX) / graphCtx.scale,
    y: (clientY - rect.top - graphCtx.camY) / graphCtx.scale,
    sx: clientX - rect.left,
    sy: clientY - rect.top,
  };
}

function hitTestNode(wx, wy) {
  for (let i = graphCtx.nodes.length - 1; i >= 0; i--) {
    const n = graphCtx.nodes[i];
    const dx = wx - n.x;
    const dy = wy - n.y;
    const r = n.radius + 5;
    if (dx * dx + dy * dy <= r * r) return n;
  }
  return null;
}

function bindGraphCanvasEvents(canvas) {
  const tooltip = $("#graph-tooltip");

  canvas.addEventListener("mousedown", (e) => {
    const pt = screenToWorld(canvas, e.clientX, e.clientY);
    const hit = hitTestNode(pt.x, pt.y);
    graphCtx.moved = false;
    if (hit) {
      graphCtx.dragging = hit;
    } else {
      graphCtx.panning = true;
      graphCtx.panStart = { x: e.clientX - graphCtx.camX, y: e.clientY - graphCtx.camY };
    }
  });

  window.addEventListener("mousemove", (e) => {
    if (!state.graphOpen) return;
    const pt = screenToWorld(canvas, e.clientX, e.clientY);
    if (graphCtx.dragging) {
      graphCtx.moved = true;
      graphCtx.dragging.x = pt.x;
      graphCtx.dragging.y = pt.y;
      graphCtx.dragging.vx = 0;
      graphCtx.dragging.vy = 0;
      return;
    }
    if (graphCtx.panning && graphCtx.panStart) {
      graphCtx.moved = true;
      graphCtx.camX = e.clientX - graphCtx.panStart.x;
      graphCtx.camY = e.clientY - graphCtx.panStart.y;
      return;
    }
    const hit = hitTestNode(pt.x, pt.y);
    graphCtx.hovered = hit;
    canvas.style.cursor = hit ? "pointer" : "grab";
    if (hit) {
      tooltip.classList.remove("hidden");
      tooltip.innerHTML = `<div class="graph-tooltip-title">${escapeHtml(hit.title)}</div><div class="graph-tooltip-sub">${escapeHtml(hit.summary || hit.id)}</div>`;
      tooltip.style.left = `${Math.min(pt.sx + 14, canvas.clientWidth - 290)}px`;
      tooltip.style.top = `${Math.max(46, pt.sy + 48)}px`;
    } else {
      tooltip.classList.add("hidden");
    }
  });

  window.addEventListener("mouseup", () => {
    if (graphCtx.dragging && !graphCtx.moved) {
      const targetId = graphCtx.dragging.id;
      setGraphMode(false);
      openDoc(targetId);
    }
    graphCtx.dragging = null;
    graphCtx.panning = false;
  });

  canvas.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const nextScale = Math.max(0.35, Math.min(2.8, graphCtx.scale * factor));
      graphCtx.camX = mx - ((mx - graphCtx.camX) * nextScale) / graphCtx.scale;
      graphCtx.camY = my - ((my - graphCtx.camY) * nextScale) / graphCtx.scale;
      graphCtx.scale = nextScale;
    },
    { passive: false }
  );
}

function startGraphLoop(canvas) {
  if (graphCtx.raf) cancelAnimationFrame(graphCtx.raf);
  const ctx = canvas.getContext("2d");

  const tick = () => {
    if (!state.graphOpen) return;
    const nodes = graphCtx.nodes;
    const edges = graphCtx.edges;

    // 简明弹簧 + 库仑斥力 + 中心引力
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        const dist2 = dx * dx + dy * dy + 16;
        const dist = Math.sqrt(dist2);
        const rep = 4200 / dist2;
        const fx = (dx / dist) * rep;
        const fy = (dy / dist) * rep;
        a.vx -= fx;
        a.vy -= fy;
        b.vx += fx;
        b.vy += fy;
      }
      // 温和中心引力防止漂飞
      a.vx -= a.x * 0.0045;
      a.vy -= a.y * 0.0045;
    }

    for (const e of edges) {
      const dx = e.target.x - e.source.x;
      const dy = e.target.y - e.source.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const ideal = 115;
      const force = (dist - ideal) * 0.012;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      e.source.vx += fx;
      e.source.vy += fy;
      e.target.vx -= fx;
      e.target.vy -= fy;
    }

    for (const n of nodes) {
      if (n === graphCtx.dragging) continue;
      n.vx *= 0.84;
      n.vy *= 0.84;
      n.x += n.vx;
      n.y += n.vy;
    }

    // 绘制
    const dpr = window.devicePixelRatio || 1;
    const W = canvas.clientWidth;
    const H = canvas.clientHeight;
    if (canvas.width !== Math.floor(W * dpr) || canvas.height !== Math.floor(H * dpr)) {
      canvas.width = Math.floor(W * dpr);
      canvas.height = Math.floor(H * dpr);
    }

    const styles = getComputedStyle(document.documentElement);
    const cPublic = styles.getPropertyValue("--accent").trim() || "#2563eb";
    const cInternal = styles.getPropertyValue("--internal").trim() || "#059669";
    const cText = styles.getPropertyValue("--text").trim() || "#111827";
    const cBorder = styles.getPropertyValue("--border-strong").trim() || "#cbd5e1";

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, W, H);
    ctx.translate(graphCtx.camX, graphCtx.camY);
    ctx.scale(graphCtx.scale, graphCtx.scale);

    const activeSet = new Set();
    if (graphCtx.hovered) {
      activeSet.add(graphCtx.hovered.id);
      for (const e of edges) {
        if (e.source.id === graphCtx.hovered.id) activeSet.add(e.target.id);
        if (e.target.id === graphCtx.hovered.id) activeSet.add(e.source.id);
      }
    }

    // Edges
    for (const e of edges) {
      const highlight =
        graphCtx.hovered &&
        (e.source.id === graphCtx.hovered.id || e.target.id === graphCtx.hovered.id);
      ctx.beginPath();
      ctx.moveTo(e.source.x, e.source.y);
      ctx.lineTo(e.target.x, e.target.y);
      ctx.strokeStyle = highlight ? cPublic : cBorder;
      ctx.globalAlpha = graphCtx.hovered ? (highlight ? 0.85 : 0.12) : 0.45;
      ctx.lineWidth = highlight ? 1.8 : 1;
      ctx.stroke();
    }

    // Nodes & Labels
    ctx.font = "11px -apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, sans-serif";
    ctx.textAlign = "center";
    for (const n of nodes) {
      const isCurrent = state.currentDoc?.path === n.id;
      const dimmed = graphCtx.hovered && !activeSet.has(n.id);
      ctx.globalAlpha = dimmed ? 0.2 : 1;
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.radius, 0, Math.PI * 2);
      ctx.fillStyle = n.scope === "public" ? cPublic : cInternal;
      ctx.fill();
      if (isCurrent || n === graphCtx.hovered) {
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = cText;
        ctx.stroke();
      }
      ctx.fillStyle = cText;
      const shortTitle = n.title.length > 14 ? n.title.slice(0, 13) + "…" : n.title;
      ctx.fillText(shortTitle, n.x, n.y + n.radius + 13);
    }

    ctx.restore();
    graphCtx.raf = requestAnimationFrame(tick);
  };
  graphCtx.raf = requestAnimationFrame(tick);
}

/* ==================== Live Sync Polling (Detects OpenCode MCP Writes) ==================== */

function startAutoSyncPoll() {
  setInterval(async () => {
    try {
      const res = await fetch("/api/version");
      if (!res.ok) return;
      const { fingerprint } = await res.json();
      if (!state.fingerprint) {
        state.fingerprint = fingerprint;
        return;
      }
      if (fingerprint && fingerprint !== state.fingerprint) {
        state.fingerprint = fingerprint;
        await loadTree($("#tree-filter").value);
        if (state.currentDoc && !state.editing && !state.dirty) {
          await openDoc(state.currentDoc.path, false);
        }
        showToast("检测到知识库外部更新（如 OpenCode MCP 写入），已自动同步", 2600);
      }
    } catch (_) {}
  }, 3000);
}

let previewTimer = null;
function updateEditorPreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(async () => {
    const raw = $("#editor-textarea").value;
    const stripped = raw.replace(/^---\s*\n[\s\S]*?\n---\s*\n?/, "");
    const pv = $("#editor-preview");
    pv.innerHTML = renderMathAndMarkdown(stripped);
    await enhanceRenderedDom(pv);
  }, 180);
}

async function saveCurrentDoc() {
  if (!state.currentDoc) return;
  const content = $("#editor-textarea").value;
  const res = await fetch("/api/doc/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: state.currentDoc.path, content }),
  });
  const data = await res.json();
  if (!res.ok) {
    showToast(`保存失败：${data.error || "未知错误"}`);
    return;
  }
  state.dirty = false;
  $("#dirty-indicator").classList.add("hidden");
  await loadTree($("#tree-filter").value);
  await openDoc(data.doc.path, false);
  showToast("已保存到本地 Markdown，INDEX.md 已自动刷新");
}

/* ==================== Quick Search Modal (Cmd+K) ==================== */

function openSearchModal() {
  $("#search-modal").classList.remove("hidden");
  const input = $("#search-modal-input");
  input.value = "";
  input.focus();
  runSearch("");
}

async function runSearch(q) {
  const res = await fetch(`/api/search?q=${encodeURIComponent(q)}&scope=${state.searchScope}&limit=16`);
  const data = await res.json();
  state.searchItems = data.results || [];
  state.searchIndex = 0;
  renderSearchResults();
}

function renderSearchResults() {
  const box = $("#search-results");
  if (!state.searchItems.length) {
    box.innerHTML = `<div style="padding:20px;text-align:center;color:var(--text-3)">未找到匹配笔记</div>`;
    return;
  }
  box.innerHTML = state.searchItems
    .map(
      (item, idx) => `
      <div class="search-item ${idx === state.searchIndex ? "selected" : ""}" data-idx="${idx}">
        <div class="search-item-head">
          <span class="scope-badge ${item.scope}">${item.scope === "public" ? "公开" : "内部"}</span>
          <span class="search-item-title">${escapeHtml(item.title)}</span>
          <span class="search-item-path">${escapeHtml(item.path)}</span>
        </div>
        <div class="search-item-snippet">${escapeHtml(item.snippet || item.summary || "")}</div>
      </div>`
    )
    .join("");

  box.querySelectorAll(".search-item").forEach((el) => {
    el.addEventListener("click", () => {
      const item = state.searchItems[Number(el.dataset.idx)];
      if (item) {
        $("#search-modal").classList.add("hidden");
        setEditMode(false);
        openDoc(item.path);
      }
    });
  });
}

/* ==================== SSE Streaming Reader Helper ==================== */

async function readSseStream(url, payload, handlers, signal) {
  const resp = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    signal,
  });

  if (!resp.ok || !resp.body) {
    const errText = await resp.text();
    throw new Error(errText || `HTTP ${resp.status}`);
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder("utf-8");
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIdx;
    while ((sepIdx = buffer.indexOf("\n\n")) !== -1) {
      const rawEvent = buffer.slice(0, sepIdx);
      buffer = buffer.slice(sepIdx + 2);

      let eventName = "message";
      const dataLines = [];
      for (const line of rawEvent.split(/\r?\n/)) {
        if (line.startsWith("event:")) eventName = line.slice(6).trim();
        else if (line.startsWith("data:")) dataLines.push(line.slice(5).trim());
      }
      if (!dataLines.length) continue;
      let parsed = {};
      try {
        parsed = JSON.parse(dataLines.join("\n"));
      } catch (_) {
        continue;
      }
      if (handlers[eventName]) handlers[eventName](parsed);
    }
  }
}

/* ==================== Streaming AI Chat ==================== */

async function sendChatQuestion(question) {
  if (!question.trim()) return;
  if (state.streamController) {
    state.streamController.abort();
  }

  const msgBox = $("#chat-messages");
  const welcome = msgBox.querySelector(".chat-welcome");
  if (welcome) welcome.remove();

  // User bubble
  const userEl = document.createElement("div");
  userEl.className = "msg msg-user";
  userEl.innerHTML = `<div class="msg-bubble">${escapeHtml(question)}</div>`;
  msgBox.appendChild(userEl);

  // Assistant placeholder
  const aiEl = document.createElement("div");
  aiEl.className = "msg msg-assistant";
  aiEl.innerHTML = `
    <div class="msg-status">连接公司大模型中…</div>
    <div class="msg-sources hidden"></div>
    <div class="msg-bubble">
      <details class="reasoning-box hidden"><summary>思考过程</summary><div class="reasoning-text"></div></details>
      <div class="assistant-md markdown-body"></div>
    </div>
  `;
  msgBox.appendChild(aiEl);
  msgBox.scrollTop = msgBox.scrollHeight;

  const statusEl = aiEl.querySelector(".msg-status");
  const sourcesEl = aiEl.querySelector(".msg-sources");
  const reasoningBox = aiEl.querySelector(".reasoning-box");
  const reasoningText = aiEl.querySelector(".reasoning-text");
  const mdEl = aiEl.querySelector(".assistant-md");

  let fullAnswer = "";
  let fullReasoning = "";
  const controller = new AbortController();
  state.streamController = controller;
  $("#btn-stop-stream").classList.remove("hidden");
  $("#btn-send-chat").disabled = true;

  try {
    await readSseStream(
      "/api/chat/stream",
      {
        mode: state.chatMode,
        question,
        currentPath: state.currentDoc?.path || "",
        history: state.chatHistory,
      },
      {
        status: (d) => {
          statusEl.textContent = d.message || "";
        },
        sources: (d) => {
          const list = d.sources || [];
          if (!list.length) return;
          sourcesEl.classList.remove("hidden");
          sourcesEl.innerHTML = list
            .map(
              (s) =>
                `<button class="source-pill" data-path="${escapeHtml(s.path)}" title="${escapeHtml(s.path)}">📄 ${escapeHtml(s.title)}</button>`
            )
            .join("");
          sourcesEl.querySelectorAll(".source-pill").forEach((btn) => {
            btn.addEventListener("click", () => {
              setEditMode(false);
              openDoc(btn.dataset.path);
            });
          });
        },
        reasoning: (d) => {
          fullReasoning += d.content || "";
          reasoningBox.classList.remove("hidden");
          reasoningText.textContent = fullReasoning;
          msgBox.scrollTop = msgBox.scrollHeight;
        },
        delta: (d) => {
          fullAnswer += d.content || "";
          mdEl.innerHTML = renderMathAndMarkdown(fullAnswer);
          msgBox.scrollTop = msgBox.scrollHeight;
        },
        error: (d) => {
          statusEl.textContent = "请求失败";
          mdEl.innerHTML = `<p style="color:var(--danger)">${escapeHtml(d.message || "调用失败")}</p>`;
        },
        done: async () => {
          statusEl.textContent = "回答完成";
          mdEl.innerHTML = renderMathAndMarkdown(fullAnswer);
          await enhanceRenderedDom(mdEl);
          if (fullAnswer.trim()) {
            state.chatHistory.push({ role: "user", content: question });
            state.chatHistory.push({ role: "assistant", content: fullAnswer });
          }
        },
      },
      controller.signal
    );
  } catch (err) {
    if (err.name === "AbortError") {
      statusEl.textContent = "已手动停止生成";
    } else {
      statusEl.textContent = "连接异常";
      mdEl.innerHTML = `<p style="color:var(--danger)">${escapeHtml(err.message || err)}</p>`;
    }
  } finally {
    state.streamController = null;
    $("#btn-stop-stream").classList.add("hidden");
    $("#btn-send-chat").disabled = false;
  }
}

/* ==================== Event Bindings & Bootstrap ==================== */

function initTheme() {
  const saved = localStorage.getItem("cell_kb_theme") || "light";
  document.documentElement.dataset.theme = saved;
  if (typeof mermaid !== "undefined") {
    mermaid.initialize({ startOnLoad: false, theme: saved === "dark" ? "dark" : "neutral" });
  }
}

function bindEvents() {
  $("#btn-theme").addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("cell_kb_theme", next);
    if (typeof mermaid !== "undefined") {
      mermaid.initialize({ startOnLoad: false, theme: next === "dark" ? "dark" : "neutral" });
    }
    if (state.currentDoc) openDoc(state.currentDoc.path, false);
  });

  $("#btn-toggle-sidebar").addEventListener("click", () => {
    $("#workspace").classList.toggle("sidebar-collapsed");
  });

  $("#btn-toggle-ai").addEventListener("click", () => {
    $("#workspace").classList.toggle("ai-collapsed");
  });

  $("#tree-filter").addEventListener("input", (e) => renderTree(e.target.value));

  $("#btn-edit-toggle").addEventListener("click", () => setEditMode(!state.editing));
  $("#btn-graph-toggle").addEventListener("click", () => setGraphMode(!state.graphOpen));
  $("#btn-graph-close").addEventListener("click", () => setGraphMode(false));
  $("#btn-graph-reset").addEventListener("click", () => initGraph());
  $("#btn-save-doc").addEventListener("click", saveCurrentDoc);
  $("#editor-textarea").addEventListener("input", () => {
    state.dirty = true;
    $("#dirty-indicator").classList.remove("hidden");
    updateEditorPreview();
  });

  // Search modal
  $("#btn-search-trigger").addEventListener("click", openSearchModal);
  $("#search-modal").addEventListener("click", (e) => {
    if (e.target.id === "search-modal") $("#search-modal").classList.add("hidden");
  });
  $("#search-modal-input").addEventListener("input", (e) => runSearch(e.target.value));
  $("#search-modal-input").addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      state.searchIndex = Math.min(state.searchItems.length - 1, state.searchIndex + 1);
      renderSearchResults();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      state.searchIndex = Math.max(0, state.searchIndex - 1);
      renderSearchResults();
    } else if (e.key === "Enter" && state.searchItems[state.searchIndex]) {
      e.preventDefault();
      const item = state.searchItems[state.searchIndex];
      $("#search-modal").classList.add("hidden");
      setEditMode(false);
      openDoc(item.path);
    }
  });
  $$("#search-scope-tabs .scope-tab").forEach((tab) => {
    tab.addEventListener("click", () => {
      $$("#search-scope-tabs .scope-tab").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      state.searchScope = tab.dataset.scope;
      runSearch($("#search-modal-input").value);
    });
  });

  // New note modal
  $("#btn-new-note").addEventListener("click", () => {
    $("#new-note-modal").classList.remove("hidden");
    $("#new-note-title").focus();
  });
  $("#new-note-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const folder = $("#new-note-folder").value;
    const title = $("#new-note-title").value.trim();
    const summary = $("#new-note-summary").value.trim();
    const tags = $("#new-note-tags").value
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const res = await fetch("/api/doc/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder, filename: title, title, summary, tags }),
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || "创建失败");
      return;
    }
    $("#new-note-modal").classList.add("hidden");
    $("#new-note-form").reset();
    await loadTree();
    await openDoc(data.doc.path);
    setEditMode(true);
    showToast("新笔记已创建（仅存本地，已受 .gitignore 保护）");
  });

  // AI Organizer modal
  $("#btn-organizer").addEventListener("click", () => {
    $("#organizer-modal").classList.remove("hidden");
    $("#org-raw-input").focus();
  });
  $("#org-file-input").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const statusEl = $("#org-status");
    statusEl.textContent = `正在本机解析 ${file.name}…`;
    try {
      const buf = await file.arrayBuffer();
      const bytes = new Uint8Array(buf);
      let bin = "";
      for (let i = 0; i < bytes.length; i += 8192) {
        bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
      }
      const res = await fetch("/api/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, contentBase64: btoa(bin) }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || "文件解析失败", 3500);
        statusEl.textContent = data.error || "解析失败";
        return;
      }
      $("#org-raw-input").value = data.text;
      if (!$("#org-filename").value.trim()) {
        $("#org-filename").value = file.name.replace(/\.[^.]+$/, "") + "-提炼笔记";
      }
      statusEl.textContent = `已解析 ${file.name}（${data.text.length} 字），点击「流式编译整理」让大模型提炼入库`;
    } catch (err) {
      statusEl.textContent = `解析异常：${err.message}`;
    } finally {
      e.target.value = "";
    }
  });
  $("#btn-run-organize").addEventListener("click", async () => {
    const rawNotes = $("#org-raw-input").value.trim();
    const folder = $("#org-folder").value;
    if (!rawNotes) {
      showToast("请先粘贴待整理的零散记录");
      return;
    }
    const outEl = $("#org-output");
    const statusEl = $("#org-status");
    outEl.value = "";
    $("#btn-save-organized").disabled = true;
    statusEl.textContent = "流式编译中…";

    try {
      await readSseStream(
        "/api/organize/stream",
        { rawNotes, folder },
        {
          delta: (d) => {
            outEl.value += d.content || "";
            outEl.scrollTop = outEl.scrollHeight;
          },
          error: (d) => {
            statusEl.textContent = `错误：${d.message}`;
          },
          done: () => {
            statusEl.textContent = "编译完成，检查无误后点击「写入知识库」";
            $("#btn-save-organized").disabled = false;
          },
        }
      );
    } catch (err) {
      statusEl.textContent = `请求异常：${err.message}`;
    }
  });
  $("#btn-save-organized").addEventListener("click", async () => {
    const content = $("#org-output").value.trim();
    const folder = $("#org-folder").value;
    let name = $("#org-filename").value.trim();
    if (!name) {
      const m = content.match(/^title:\s*["']?([^"'\n]+)["']?/m) || content.match(/^#\s+(.+)$/m);
      name = m ? m[1].trim() : `整理笔记-${Date.now()}`;
    }
    const relPath = `${folder}/${name.replace(/[<>:"/\\|?*]+/g, "-")}.md`;
    const res = await fetch("/api/doc/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ path: relPath, content }),
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(data.error || "写入失败");
      return;
    }
    $("#organizer-modal").classList.add("hidden");
    await loadTree();
    await openDoc(data.doc.path);
    showToast(`已归档至 ${data.doc.path}`);
  });

  // Close modals
  $$(".modal-close").forEach((btn) => {
    btn.addEventListener("click", () => {
      $(`#${btn.dataset.close}`).classList.add("hidden");
    });
  });

  // Chat controls
  $$(".mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      $$(".mode-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.chatMode = btn.dataset.mode;
      $("#chat-hint").textContent =
        state.chatMode === "kb"
          ? "模式：全库索引路由（自动引用来源）"
          : "模式：单篇伴读（聚焦当前打开文档）";
    });
  });

  $$(".quick-prompts .chip").forEach((chip) => {
    chip.addEventListener("click", () => sendChatQuestion(chip.dataset.prompt));
  });

  $("#chat-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("#chat-input");
    const q = input.value.trim();
    if (!q) return;
    input.value = "";
    sendChatQuestion(q);
  });
  $("#chat-input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      $("#chat-form").requestSubmit();
    }
  });
  $("#btn-stop-stream").addEventListener("click", () => {
    if (state.streamController) state.streamController.abort();
  });
  $("#btn-clear-chat").addEventListener("click", () => {
    state.chatHistory = [];
    $("#chat-messages").innerHTML = "";
    showToast("对话上下文已清空");
  });
  $("#btn-test-llm").addEventListener("click", async () => {
    showToast("正在测试公司大模型接口连通性…");
    await loadHealth();
    const res = await fetch("/api/llm/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const data = await res.json();
    if (res.ok) {
      showToast(`连通成功！模型 ${data.model} 回复：${data.reply}`, 3200);
    } else {
      showToast(`连通失败：${data.error}`, 4500);
    }
  });

  // Global keyboard shortcuts
  window.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      openSearchModal();
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s" && state.editing) {
      e.preventDefault();
      saveCurrentDoc();
    } else if (e.key === "Escape") {
      $$(".modal-backdrop").forEach((m) => m.classList.add("hidden"));
    }
  });
}

async function bootstrap() {
  initTheme();
  bindEvents();
  await Promise.all([loadHealth(), loadTree()]);

  const hashPath = decodeURIComponent(location.hash.replace(/^#/, ""));
  if (hashPath && state.linkMap[hashPath.toLowerCase()]) {
    await openDoc(state.linkMap[hashPath.toLowerCase()], false);
    return;
  }
  // 默认打开知识库总览或第一篇公开文档
  const firstDoc =
    state.linkMap["00-public/电芯知识库总览与导图.md"] ||
    Object.values(state.linkMap)[0];
  if (firstDoc) {
    await openDoc(firstDoc, false);
  }
  startAutoSyncPoll();
}

bootstrap();
