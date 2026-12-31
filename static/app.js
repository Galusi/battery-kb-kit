/* 电芯研发知识库与流式 AI 工作台主控逻辑（v2.0 零构建模块化原生 JS） */

const MD = window.CellKBMarkdown;
const escapeHtml = MD.escapeHtml;

const STORAGE_KEYS = {
  theme: "cell_kb_theme",
  sidebarWidth: "cell_kb_sidebar_w",
  aiWidth: "cell_kb_aipane_w",
  chatTranscript: "cell_kb_chat_v2",
  chatMode: "cell_kb_chat_mode",
};

const MAX_PERSISTED_TURNS = 10;

const CHAT_MODE_HINTS = {
  kb: "模式：AI 索引路由（自动挑选相关笔记并引用来源）",
  bm25: "模式：本地 BM25 极速检索（0 路由延迟，毫秒级召回）",
  doc: "模式：单篇伴读（聚焦当前打开文档）",
};

const state = {
  tree: null,
  linkMap: {},
  collapsedSections: new Set(),
  collapsedFolders: new Set(),
  currentDoc: null,
  editing: false,
  graphOpen: false,
  dirty: false,
  fingerprint: "",
  chatMode: "kb", // "kb" | "bm25" | "doc"
  chatHistory: [],
  chatTranscript: [], // [{ role, content, quote?, sources?, reasoning? }]
  selectedQuote: "",
  pendingSelectionText: "",
  streamController: null,
  searchScope: "all",
  searchItems: [],
  searchIndex: 0,
  historySnapshots: [],
  selectedSnapshotId: "",
  pendingOrgSave: null, // { relPath, content }
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

let graphController = null;
let initialWelcomeHtml = "";

/* ==================== Core Helpers ==================== */

function apiFetch(url, options = {}) {
  const method = String(options.method || "GET").toUpperCase();
  const headers = new Headers(options.headers || {});
  if (method === "POST") {
    headers.set("X-CellKB-Client", "1");
  }
  return fetch(url, { ...options, headers });
}

function prefersReducedMotion() {
  return Boolean(
    typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function isMacPlatform() {
  return /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent || "");
}

function showToast(msg, duration = 2400) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), duration);
}

function isTypingTarget(el) {
  if (!el) return false;
  const tag = el.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT" || el.isContentEditable;
}

function stripMarkdownFences(text) {
  const trimmed = String(text || "").trim();
  const m = trimmed.match(/^```(?:markdown|md)?\s*\n([\s\S]*?)\n```$/i);
  return m ? m[1].trim() : trimmed;
}

function arrayBufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 8192) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
  }
  return btoa(bin);
}

function insertTextAtCursor(textarea, text) {
  const start = textarea.selectionStart;
  const end = textarea.selectionEnd;
  textarea.value = textarea.value.slice(0, start) + text + textarea.value.slice(end);
  const nextPos = start + text.length;
  textarea.selectionStart = textarea.selectionEnd = nextPos;
  textarea.dispatchEvent(new Event("input"));
}

function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function getOverviewDocPath() {
  return (
    state.linkMap["00-public/电芯知识库总览与导图.md"] ||
    Object.values(state.linkMap)[0] ||
    ""
  );
}

function findHeadingElement(container, headingQuery) {
  if (!container || !headingQuery) return null;
  const headings = Array.from(container.querySelectorAll("h1, h2, h3, h4"));
  if (!headings.length) return null;

  const norm = (s) => String(s || "").trim().toLowerCase().replace(/\s+/g, " ");
  const stripNum = (s) => norm(s).replace(/^[\d.]+\s*[-、.:：)]*\s*/, "");

  const target = norm(headingQuery);
  const targetStripped = stripNum(headingQuery);

  return (
    headings.find((h) => norm(h.textContent) === target) ||
    headings.find((h) => targetStripped && stripNum(h.textContent) === targetStripped) ||
    headings.find((h) => norm(h.textContent).includes(target) || target.includes(norm(h.textContent))) ||
    headings.find((h) => targetStripped && stripNum(h.textContent).includes(targetStripped)) ||
    null
  );
}

function scrollToHeadingWithFlash(container, headingQuery) {
  const el = findHeadingElement(container, headingQuery);
  if (!el) return false;
  el.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
  el.classList.remove("heading-anchor-flash");
  // Force reflow so repeated jumps to the same heading re-trigger highlight
  void el.offsetWidth;
  el.classList.add("heading-anchor-flash");
  clearTimeout(el._flashTimer);
  el._flashTimer = setTimeout(() => el.classList.remove("heading-anchor-flash"), 1900);
  return true;
}

/* ==================== Pane Resizers & Responsive Layout ==================== */

function applySavedPaneWidths() {
  const root = document.documentElement;
  const sw = Number(localStorage.getItem(STORAGE_KEYS.sidebarWidth));
  if (sw >= 180 && sw <= 480) {
    root.style.setProperty("--sidebar-w", `${sw}px`);
  }
  const aw = Number(localStorage.getItem(STORAGE_KEYS.aiWidth));
  if (aw >= 280 && aw <= 640) {
    root.style.setProperty("--aipane-w", `${aw}px`);
  }
}

function applyInitialResponsiveCollapse() {
  if (window.innerWidth <= 1120) {
    $("#workspace").classList.add("sidebar-collapsed", "ai-collapsed");
  }
}

function bindPaneResizers() {
  const root = document.documentElement;
  const leftResizer = $("#resizer-left");
  const rightResizer = $("#resizer-right");

  const startDrag = (side, e) => {
    e.preventDefault();
    const resizer = side === "left" ? leftResizer : rightResizer;
    resizer.classList.add("dragging");
    document.body.classList.add("resizing");

    const onMove = (ev) => {
      if (side === "left") {
        const w = Math.max(180, Math.min(480, Math.round(ev.clientX)));
        root.style.setProperty("--sidebar-w", `${w}px`);
        localStorage.setItem(STORAGE_KEYS.sidebarWidth, String(w));
      } else {
        const w = Math.max(280, Math.min(640, Math.round(window.innerWidth - ev.clientX)));
        root.style.setProperty("--aipane-w", `${w}px`);
        localStorage.setItem(STORAGE_KEYS.aiWidth, String(w));
      }
      if (state.graphOpen && graphController) graphController.redraw();
    };

    const onUp = () => {
      resizer.classList.remove("dragging");
      document.body.classList.remove("resizing");
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      if (state.graphOpen && graphController) graphController.redraw();
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  leftResizer.addEventListener("mousedown", (e) => startDrag("left", e));
  rightResizer.addEventListener("mousedown", (e) => startDrag("right", e));

  leftResizer.addEventListener("dblclick", () => {
    root.style.setProperty("--sidebar-w", "268px");
    localStorage.setItem(STORAGE_KEYS.sidebarWidth, "268");
  });
  rightResizer.addEventListener("dblclick", () => {
    root.style.setProperty("--aipane-w", "388px");
    localStorage.setItem(STORAGE_KEYS.aiWidth, "388");
  });

  leftResizer.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const cur = parseInt(getComputedStyle(root).getPropertyValue("--sidebar-w"), 10) || 268;
    const next = Math.max(180, Math.min(480, cur + (e.key === "ArrowRight" ? 16 : -16)));
    root.style.setProperty("--sidebar-w", `${next}px`);
    localStorage.setItem(STORAGE_KEYS.sidebarWidth, String(next));
  });
  rightResizer.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const cur = parseInt(getComputedStyle(root).getPropertyValue("--aipane-w"), 10) || 388;
    const next = Math.max(280, Math.min(640, cur + (e.key === "ArrowLeft" ? 16 : -16)));
    root.style.setProperty("--aipane-w", `${next}px`);
    localStorage.setItem(STORAGE_KEYS.aiWidth, String(next));
  });
}

/* ==================== Vault Tree & Document Lifecycle ==================== */

async function loadHealth() {
  const res = await apiFetch("/api/health");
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
  const res = await apiFetch("/api/tree");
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
    if (!q && state.collapsedSections.has(sec.id)) {
      bodyEl.classList.add("hidden");
    }

    const addFileBtn = (f, parent) => {
      const hay = `${f.title} ${f.stem} ${(f.tags || []).join(" ")}`.toLowerCase();
      if (q && !hay.includes(q)) return;
      matchCount++;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "tree-item" + (state.currentDoc?.path === f.path ? " active" : "");
      btn.textContent = f.title;
      btn.title = `${f.path}\n${f.summary || ""}`;
      btn.addEventListener("click", () => {
        openDoc(f.path);
        if (window.innerWidth <= 1120) {
          $("#workspace").classList.add("sidebar-collapsed");
        }
      });
      parent.appendChild(btn);
    };

    for (const f of sec.files) addFileBtn(f, bodyEl);
    for (const folder of sec.folders) {
      const folderKey = `${sec.id}/${folder.name}`;
      const folderFilesEl = document.createElement("div");
      folderFilesEl.className = "tree-folder-files";
      if (!q && state.collapsedFolders.has(folderKey)) {
        folderFilesEl.classList.add("hidden");
      }
      const before = matchCount;
      for (const f of folder.files) addFileBtn(f, folderFilesEl);
      if (matchCount > before) {
        const ft = document.createElement("div");
        ft.className = "tree-folder-title";
        const isClosed = folderFilesEl.classList.contains("hidden");
        ft.textContent = `${isClosed ? "▸" : "▾"} ${folder.name}`;
        ft.addEventListener("click", () => {
          const nowHidden = folderFilesEl.classList.toggle("hidden");
          ft.textContent = `${nowHidden ? "▸" : "▾"} ${folder.name}`;
          if (nowHidden) state.collapsedFolders.add(folderKey);
          else state.collapsedFolders.delete(folderKey);
        });
        bodyEl.appendChild(ft);
        bodyEl.appendChild(folderFilesEl);
      }
    }

    if (q && matchCount === 0) continue;

    const head = document.createElement("div");
    head.className = "tree-section-head";
    head.innerHTML = `<span><span class="scope-dot ${sec.scope}"></span>${escapeHtml(sec.label)}</span><span>${matchCount}</span>`;
    head.addEventListener("click", () => {
      const nowHidden = bodyEl.classList.toggle("hidden");
      if (nowHidden) state.collapsedSections.add(sec.id);
      else state.collapsedSections.delete(sec.id);
    });

    secEl.appendChild(head);
    secEl.appendChild(bodyEl);
    box.appendChild(secEl);
  }
}

async function openDoc(relPath, options = {}) {
  let pushHistory = true;
  let heading = "";
  if (typeof options === "boolean") {
    pushHistory = options;
  } else if (options && typeof options === "object") {
    pushHistory = options.pushHistory !== false;
    heading = options.heading || "";
  }

  hideSelectionPill();

  if (state.dirty && !confirm("当前文档有未保存修改，确定放弃并切换吗？")) {
    return;
  }
  if (state.graphOpen) {
    setGraphMode(false);
  }

  const res = await apiFetch(`/api/doc?path=${encodeURIComponent(relPath)}`);
  if (!res.ok) {
    showToast("打开文档失败");
    return false;
  }
  const doc = await res.json();
  state.currentDoc = doc;
  state.dirty = false;
  $("#dirty-indicator").classList.add("hidden");

  const nextHash = `#${encodeURIComponent(doc.path)}`;
  if (pushHistory && location.hash !== nextHash) {
    history.pushState({ path: doc.path, heading }, "", nextHash);
  } else {
    history.replaceState({ path: doc.path, heading }, "", nextHash);
  }

  $("#breadcrumb").textContent = doc.path;

  const isPublic = doc.scope === "public";
  const isInternal = doc.scope === "internal";
  $("#btn-create-companion").classList.toggle("hidden", !isPublic);
  $("#public-edit-warn").classList.toggle("hidden", !isPublic);

  const historyBtn = $("#btn-doc-history");
  historyBtn.classList.toggle("hidden", !isInternal);
  historyBtn.textContent = `↺ 历史 (${Number(doc.historyCount || 0)})`;
  $("#btn-doc-rename").classList.toggle("hidden", !isInternal);
  $("#btn-doc-delete").classList.toggle("hidden", !isInternal);

  renderTree($("#tree-filter").value);

  const scopeLabel = isPublic ? "公开原理骨架" : "内部业务 · 仅本机";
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

  const bodyEl = $("#markdown-body");
  bodyEl.innerHTML = MD.render(doc.body, state.linkMap);
  await MD.enhance(bodyEl, {
    currentDocPath: doc.path,
    onOpenDoc: (p, h) => openDoc(p, { pushHistory: true, heading: h || "" }),
    onUnresolved: (name) => showToast(`未找到笔记「${name}」，可点右上角「+ 新建」创建`),
  });
  MD.buildToc(bodyEl, $("#toc-list"));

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

  $("#editor-textarea").value = doc.raw;
  if (state.editing) {
    updateEditorPreview();
  }

  if (heading && !state.editing) {
    const matched = scrollToHeadingWithFlash(bodyEl, heading);
    if (!matched) {
      $("#doc-article").scrollTop = 0;
      showToast(`已打开文档，但未定位到小节「${heading}」`);
    }
  } else {
    $("#doc-article").scrollTop = 0;
  }
  return true;
}

function setEditMode(editing) {
  if (!state.currentDoc) return;
  hideSelectionPill();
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

async function setGraphMode(open) {
  hideSelectionPill();
  if (open && state.editing) setEditMode(false);
  state.graphOpen = open;
  $("#graph-view").classList.toggle("hidden", !open);
  $("#reader-view").classList.toggle("hidden", open || state.editing);
  $("#btn-graph-toggle").classList.toggle("btn-primary-soft", open);
  if (open && graphController) {
    await graphController.loadAndStart();
  } else if (graphController) {
    graphController.stop();
  }
}

/* ==================== Internal Note Lifecycle: History / Rename / Trash ==================== */

async function openHistoryModal() {
  if (!state.currentDoc || state.currentDoc.scope !== "internal") return;
  const modal = $("#history-modal");
  const listEl = $("#history-list");
  const previewCode = $("#history-preview-code");
  const previewMeta = $("#history-preview-meta");
  const restoreBtn = $("#btn-restore-snapshot");

  state.historySnapshots = [];
  state.selectedSnapshotId = "";
  restoreBtn.disabled = true;
  listEl.innerHTML = `<div style="padding:12px;font-size:12px;color:var(--text-3)">正在加载历史快照…</div>`;
  previewMeta.textContent = `当前文档：${state.currentDoc.path}`;
  previewCode.textContent = "加载中…";
  modal.classList.remove("hidden");

  try {
    const res = await apiFetch(`/api/doc/history?path=${encodeURIComponent(state.currentDoc.path)}`);
    const data = await res.json();
    if (!res.ok) {
      listEl.innerHTML = `<div style="padding:12px;font-size:12px;color:var(--danger)">${escapeHtml(data.error || "加载历史失败")}</div>`;
      previewCode.textContent = "";
      return;
    }
    const snapshots = data.snapshots || [];
    state.historySnapshots = snapshots;
    if (!snapshots.length) {
      listEl.innerHTML = `<div style="padding:12px;font-size:12px;color:var(--text-3)">暂无历史快照。<br/>每次保存或覆盖此内部笔记时，系统会自动留存旧版备份。</div>`;
      previewCode.textContent = "暂无可预览的历史版本。";
      return;
    }

    listEl.innerHTML = snapshots
      .map(
        (s) => `
        <button type="button" class="history-item" data-id="${escapeHtml(s.id)}">
          <span class="history-item-time">${escapeHtml(s.createdAt || s.id)}</span>
          <span class="history-item-meta">${formatFileSize(s.size)}</span>
        </button>`
      )
      .join("");

    listEl.querySelectorAll(".history-item").forEach((btn) => {
      btn.addEventListener("click", () => selectHistorySnapshot(btn.dataset.id));
    });

    await selectHistorySnapshot(snapshots[0].id);
  } catch (err) {
    listEl.innerHTML = `<div style="padding:12px;font-size:12px;color:var(--danger)">请求异常：${escapeHtml(err.message)}</div>`;
  }
}

async function selectHistorySnapshot(snapshotId) {
  if (!state.currentDoc || !snapshotId) return;
  state.selectedSnapshotId = snapshotId;
  $$("#history-list .history-item").forEach((el) => {
    el.classList.toggle("active", el.dataset.id === snapshotId);
  });

  const snap = state.historySnapshots.find((s) => s.id === snapshotId);
  $("#history-preview-meta").textContent = snap
    ? `快照时间：${snap.createdAt || snap.id} · ${formatFileSize(snap.size)}`
    : `快照：${snapshotId}`;
  $("#history-preview-code").textContent = "读取快照内容中…";
  $("#btn-restore-snapshot").disabled = true;

  try {
    const res = await apiFetch(
      `/api/doc/history/item?path=${encodeURIComponent(state.currentDoc.path)}&id=${encodeURIComponent(snapshotId)}`
    );
    const data = await res.json();
    if (!res.ok) {
      $("#history-preview-code").textContent = `加载失败：${data.error || "未知错误"}`;
      return;
    }
    $("#history-preview-code").textContent = data.content || "";
    $("#btn-restore-snapshot").disabled = false;
  } catch (err) {
    $("#history-preview-code").textContent = `读取异常：${err.message}`;
  }
}

async function restoreSelectedSnapshot() {
  if (!state.currentDoc || !state.selectedSnapshotId) return;
  if (!confirm("确定将当前笔记恢复到此历史版本吗？（恢复前系统也会自动为当前版本备份一份快照）")) {
    return;
  }
  const res = await apiFetch("/api/doc/restore", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: state.currentDoc.path, id: state.selectedSnapshotId }),
  });
  const data = await res.json();
  if (!res.ok) {
    showToast(`恢复失败：${data.error || "未知错误"}`, 3200);
    return;
  }
  $("#history-modal").classList.add("hidden");
  state.dirty = false;
  $("#dirty-indicator").classList.add("hidden");
  await loadTree($("#tree-filter").value);
  await openDoc(data.doc.path, { pushHistory: false });
  showToast("已恢复到所选历史版本");
}

function openRenameModal() {
  if (!state.currentDoc || state.currentDoc.scope !== "internal") return;
  if (state.dirty) {
    showToast("当前文档有未保存修改，请先按 Ctrl/Cmd+S 保存后再重命名或移动", 3200);
    return;
  }
  const parts = state.currentDoc.path.split("/");
  const currentFolder = parts.length > 1 ? parts.slice(0, -1).join("/") : "10-internal";
  const folderSelect = $("#rename-folder");
  folderSelect.querySelectorAll("option[data-dynamic='1']").forEach((o) => o.remove());
  if (!["10-internal", "20-projects", "99-inbox"].includes(currentFolder)) {
    const dynOpt = document.createElement("option");
    dynOpt.value = currentFolder;
    dynOpt.textContent = `${currentFolder} · 当前子目录`;
    dynOpt.dataset.dynamic = "1";
    folderSelect.prepend(dynOpt);
  }
  folderSelect.value = currentFolder;
  $("#rename-current-path").textContent = state.currentDoc.path;
  $("#rename-title").value = state.currentDoc.stem || state.currentDoc.title || "";
  $("#rename-modal").classList.remove("hidden");
  $("#rename-title").focus();
  $("#rename-title").select();
}

async function deleteCurrentInternalDoc() {
  if (!state.currentDoc || state.currentDoc.scope !== "internal") return;
  const doc = state.currentDoc;
  if (!confirm(`确定将内部笔记「${doc.title}」移入本地回收站（kb/.trash/）吗？`)) {
    return;
  }
  const res = await apiFetch("/api/doc/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: doc.path }),
  });
  const data = await res.json();
  if (!res.ok) {
    showToast(`移入回收站失败：${data.error || "未知错误"}`, 3200);
    return;
  }
  state.dirty = false;
  $("#dirty-indicator").classList.add("hidden");
  if (state.editing) setEditMode(false);
  await loadTree($("#tree-filter").value);
  const overview = getOverviewDocPath();
  if (overview) {
    await openDoc(overview, { pushHistory: true });
  }
  showToast(`已移入回收站：${data.trashedTo || "kb/.trash/"}`, 3200);
}

/* ==================== Live Sync Polling ==================== */

function startAutoSyncPoll() {
  setInterval(async () => {
    try {
      const res = await apiFetch("/api/version");
      if (!res.ok) return;
      const { fingerprint } = await res.json();
      if (!state.fingerprint) {
        state.fingerprint = fingerprint;
        return;
      }
      if (fingerprint && fingerprint !== state.fingerprint) {
        state.fingerprint = fingerprint;
        await loadTree($("#tree-filter").value);
        if (state.currentDoc && !state.editing && !state.dirty && !state.graphOpen) {
          await openDoc(state.currentDoc.path, { pushHistory: false });
        }
        showToast("检测到知识库外部更新（如 OpenCode MCP 写入），已自动同步", 2600);
      }
    } catch (_) {}
  }, 3000);
}

/* ==================== Editor, Paste Image & Scroll Sync ==================== */

let previewTimer = null;
function updateEditorPreview() {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(async () => {
    const raw = $("#editor-textarea").value;
    const stripped = raw.replace(/^---\s*\n[\s\S]*?\n---\s*\n?/, "");
    const pv = $("#editor-preview");
    pv.innerHTML = MD.render(stripped, state.linkMap);
    await MD.enhance(pv, {
      currentDocPath: state.currentDoc?.path || "",
      onOpenDoc: (p, h) => {
        setEditMode(false);
        openDoc(p, { pushHistory: true, heading: h || "" });
      },
      onUnresolved: (name) => showToast(`未找到笔记「${name}」`),
    });
  }, 180);
}

async function handleEditorPaste(e) {
  const items = e.clipboardData?.items;
  if (!items || !items.length) return;
  const imgItem = Array.from(items).find((it) => it.type && it.type.startsWith("image/"));
  if (!imgItem) return;

  e.preventDefault();
  if (!state.currentDoc) return;
  if (state.currentDoc.scope !== "internal") {
    showToast("当前为 00-public 公开骨架，请先点右上角「+ 建内部补充」在内部笔记中粘贴截图", 3600);
    return;
  }

  const file = imgItem.getAsFile();
  if (!file) return;
  const ext = (file.type.split("/")[1] || "png").replace(/[^a-z0-9]/gi, "") || "png";
  const filename =
    file.name && file.name !== "image.png" ? file.name : `screenshot-${Date.now()}.${ext}`;

  showToast("正在保存剪贴板图片到本地附件目录…", 1800);
  try {
    const buf = await file.arrayBuffer();
    const contentBase64 = arrayBufferToBase64(buf);
    const res = await apiFetch("/api/asset/upload", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        docPath: state.currentDoc.path,
        filename,
        contentBase64,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(`贴图上传失败：${data.error || "未知错误"}`, 3200);
      return;
    }
    const mdSnippet = data.markdown || `![截图](${data.markdownSrc || ""})`;
    insertTextAtCursor($("#editor-textarea"), `${mdSnippet}\n`);
    showToast("截图已保存到本地并插入 Markdown");
  } catch (err) {
    showToast(`贴图异常：${err.message}`, 3200);
  }
}

let scrollSyncPending = false;
function syncEditorPreviewScroll() {
  if (scrollSyncPending) return;
  scrollSyncPending = true;
  requestAnimationFrame(() => {
    scrollSyncPending = false;
    const editorEl = $("#editor-textarea");
    const pv = $("#editor-preview");
    const maxEditor = editorEl.scrollHeight - editorEl.clientHeight;
    const maxPreview = pv.scrollHeight - pv.clientHeight;
    if (maxEditor > 0 && maxPreview > 0) {
      const ratio = editorEl.scrollTop / maxEditor;
      pv.scrollTop = ratio * maxPreview;
    }
  });
}

async function saveCurrentDoc() {
  if (!state.currentDoc) return;
  let allowPublicOverride = false;
  if (state.currentDoc.scope === "public" || state.currentDoc.path.startsWith("00-public/")) {
    const confirmed = confirm(
      "当前文档属于 00-public 公开骨架，直接修改可能在下次 git pull 时产生冲突。确定仍要强制覆盖保存吗？（推荐取消并点「+ 建内部补充」）"
    );
    if (!confirmed) return;
    allowPublicOverride = true;
  }

  const content = $("#editor-textarea").value;
  const res = await apiFetch("/api/doc/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      path: state.currentDoc.path,
      content,
      allowPublicOverride,
      mode: "overwrite",
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    showToast(`保存失败：${data.error || "未知错误"}`, 3200);
    return;
  }
  state.dirty = false;
  $("#dirty-indicator").classList.add("hidden");
  await loadTree($("#tree-filter").value);
  await openDoc(data.doc.path, { pushHistory: false });
  showToast("已保存到本地 Markdown，INDEX.md 已自动刷新");
}

/* ==================== Quick Search Modal (Cmd/Ctrl+K) ==================== */

function openSearchModal() {
  $("#search-modal").classList.remove("hidden");
  const input = $("#search-modal-input");
  input.value = "";
  input.focus();
  runSearch("");
}

async function runSearch(q) {
  const res = await apiFetch(
    `/api/search?q=${encodeURIComponent(q)}&scope=${state.searchScope}&limit=16`
  );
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

/* ==================== Text Selection Floating Pill ==================== */

function hideSelectionPill() {
  const pill = $("#selection-ai-pill");
  if (pill) pill.classList.add("hidden");
  state.pendingSelectionText = "";
}

function setSelectedQuote(quoteText) {
  const cleaned = String(quoteText || "").trim();
  state.selectedQuote = cleaned;
  const bar = $("#chat-quote-bar");
  const textEl = $("#chat-quote-text");
  if (cleaned) {
    textEl.textContent = cleaned.length > 140 ? `${cleaned.slice(0, 140)}…` : cleaned;
    textEl.title = cleaned;
    bar.classList.remove("hidden");
  } else {
    textEl.textContent = "";
    bar.classList.add("hidden");
  }
}

function handleArticleSelectionMouseUp() {
  setTimeout(() => {
    const article = $("#doc-article");
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) {
      hideSelectionPill();
      return;
    }
    const range = sel.getRangeAt(0);
    if (!article.contains(range.commonAncestorContainer)) {
      hideSelectionPill();
      return;
    }
    const text = sel.toString().trim();
    if (text.length < 6) {
      hideSelectionPill();
      return;
    }

    const rect = range.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) {
      hideSelectionPill();
      return;
    }

    state.pendingSelectionText = text.slice(0, 2000);
    const pill = $("#selection-ai-pill");
    pill.classList.remove("hidden");

    const pillW = pill.offsetWidth || 168;
    const pillH = pill.offsetHeight || 32;
    const left = Math.max(12, Math.min(rect.left + rect.width / 2 - pillW / 2, window.innerWidth - pillW - 12));
    const top = rect.top - pillH - 10 >= 58 ? rect.top - pillH - 10 : Math.min(rect.bottom + 8, window.innerHeight - pillH - 12);

    pill.style.left = `${Math.round(left)}px`;
    pill.style.top = `${Math.round(top)}px`;
  }, 10);
}

/* ==================== SSE Streaming Helper, Persistence & AI Chat ==================== */

async function readSseStream(url, payload, handlers, signal) {
  const resp = await apiFetch(url, {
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

function persistChatState() {
  const maxEntries = MAX_PERSISTED_TURNS * 2;
  if (state.chatHistory.length > maxEntries) {
    state.chatHistory = state.chatHistory.slice(-maxEntries);
  }
  if (state.chatTranscript.length > maxEntries) {
    state.chatTranscript = state.chatTranscript.slice(-maxEntries);
  }
  try {
    localStorage.setItem(
      STORAGE_KEYS.chatTranscript,
      JSON.stringify({
        history: state.chatHistory,
        transcript: state.chatTranscript,
      })
    );
  } catch (_) {}
}

function renderSourcesBar(sourcesEl, list) {
  if (!list || !list.length) return;
  sourcesEl.classList.remove("hidden");
  sourcesEl.innerHTML = list
    .map(
      (s) =>
        `<button type="button" class="source-pill" data-path="${escapeHtml(s.path)}" title="${escapeHtml(s.path)}">📄 ${escapeHtml(s.title)}</button>`
    )
    .join("");
  sourcesEl.querySelectorAll(".source-pill").forEach((btn) => {
    btn.addEventListener("click", () => {
      setEditMode(false);
      openDoc(btn.dataset.path);
    });
  });
}

async function restorePersistedChat() {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.chatTranscript);
    if (!raw) return;
    const saved = JSON.parse(raw);
    const transcript = Array.isArray(saved.transcript) ? saved.transcript : [];
    const history = Array.isArray(saved.history) ? saved.history : [];
    if (!transcript.length) return;

    state.chatHistory = history.slice(-(MAX_PERSISTED_TURNS * 2));
    state.chatTranscript = transcript.slice(-(MAX_PERSISTED_TURNS * 2));

    const msgBox = $("#chat-messages");
    msgBox.innerHTML = "";

    for (const item of state.chatTranscript) {
      if (item.role === "user") {
        const userEl = document.createElement("div");
        userEl.className = "msg msg-user";
        const quoteHtml = item.quote
          ? `<div class="msg-quote-tag" title="${escapeHtml(item.quote)}">引用：${escapeHtml(item.quote)}</div>`
          : "";
        userEl.innerHTML = `<div class="msg-bubble">${quoteHtml}${escapeHtml(item.content)}</div>`;
        msgBox.appendChild(userEl);
      } else if (item.role === "assistant") {
        const aiEl = document.createElement("div");
        aiEl.className = "msg msg-assistant";
        aiEl.innerHTML = `
          <div class="msg-status">历史会话</div>
          <div class="msg-sources hidden"></div>
          <div class="msg-bubble">
            <details class="reasoning-box hidden"><summary>思考过程</summary><div class="reasoning-text"></div></details>
            <div class="assistant-md markdown-body"></div>
          </div>
        `;
        msgBox.appendChild(aiEl);
        renderSourcesBar(aiEl.querySelector(".msg-sources"), item.sources || []);
        if (item.reasoning) {
          aiEl.querySelector(".reasoning-box").classList.remove("hidden");
          aiEl.querySelector(".reasoning-text").textContent = item.reasoning;
        }
        const mdEl = aiEl.querySelector(".assistant-md");
        mdEl.innerHTML = MD.render(item.content || "", state.linkMap);
        await MD.enhance(mdEl, {
          onOpenDoc: (p, h) => {
            setEditMode(false);
            openDoc(p, { pushHistory: true, heading: h || "" });
          },
          onUnresolved: (name) => showToast(`未找到笔记「${name}」`),
        });
      }
    }
    msgBox.scrollTop = msgBox.scrollHeight;
  } catch (_) {}
}

function setChatMode(mode) {
  if (!CHAT_MODE_HINTS[mode]) mode = "kb";
  state.chatMode = mode;
  localStorage.setItem(STORAGE_KEYS.chatMode, mode);
  $$(".mode-btn").forEach((b) => b.classList.toggle("active", b.dataset.mode === mode));
  $("#chat-hint").textContent = CHAT_MODE_HINTS[mode];
}

function bindWelcomeChips() {
  $$(".quick-prompts .chip").forEach((chip) => {
    chip.addEventListener("click", () => sendChatQuestion(chip.dataset.prompt));
  });
}

async function sendChatQuestion(question) {
  if (!question.trim()) return;
  if (state.streamController) {
    state.streamController.abort();
  }

  const attachedQuote = state.selectedQuote || "";
  setSelectedQuote("");

  const msgBox = $("#chat-messages");
  const welcome = msgBox.querySelector(".chat-welcome");
  if (welcome) welcome.remove();

  const userEl = document.createElement("div");
  userEl.className = "msg msg-user";
  const quoteHtml = attachedQuote
    ? `<div class="msg-quote-tag" title="${escapeHtml(attachedQuote)}">引用：${escapeHtml(attachedQuote)}</div>`
    : "";
  userEl.innerHTML = `<div class="msg-bubble">${quoteHtml}${escapeHtml(question)}</div>`;
  msgBox.appendChild(userEl);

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
  let usedSources = [];
  let renderPending = false;
  const scheduleStreamRender = () => {
    if (renderPending) return;
    renderPending = true;
    requestAnimationFrame(() => {
      renderPending = false;
      mdEl.innerHTML = MD.render(fullAnswer, state.linkMap);
      msgBox.scrollTop = msgBox.scrollHeight;
    });
  };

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
        selectedQuote: attachedQuote,
        history: state.chatHistory,
      },
      {
        status: (d) => {
          statusEl.textContent = d.message || "";
        },
        sources: (d) => {
          usedSources = d.sources || [];
          renderSourcesBar(sourcesEl, usedSources);
        },
        reasoning: (d) => {
          fullReasoning += d.content || "";
          reasoningBox.classList.remove("hidden");
          reasoningText.textContent = fullReasoning;
          msgBox.scrollTop = msgBox.scrollHeight;
        },
        delta: (d) => {
          fullAnswer += d.content || "";
          scheduleStreamRender();
        },
        error: (d) => {
          statusEl.textContent = "请求失败";
          mdEl.innerHTML = `<p style="color:var(--danger)">${escapeHtml(d.message || "调用失败")}</p>`;
        },
        done: async () => {
          statusEl.textContent = "回答完成";
          mdEl.innerHTML = MD.render(fullAnswer, state.linkMap);
          await MD.enhance(mdEl, {
            onOpenDoc: (p, h) => {
              setEditMode(false);
              openDoc(p, { pushHistory: true, heading: h || "" });
            },
            onUnresolved: (name) => showToast(`未找到笔记「${name}」`),
          });
          if (fullAnswer.trim()) {
            const userHistoryContent = attachedQuote
              ? `> ${attachedQuote}\n\n${question}`
              : question;
            state.chatHistory.push({ role: "user", content: userHistoryContent });
            state.chatHistory.push({ role: "assistant", content: fullAnswer });
            state.chatTranscript.push({ role: "user", content: question, quote: attachedQuote });
            state.chatTranscript.push({
              role: "assistant",
              content: fullAnswer,
              sources: usedSources,
              reasoning: fullReasoning,
            });
            persistChatState();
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

/* ==================== AI Organizer Save & Duplicate Guard ==================== */

function hideOrgConflictBar() {
  $("#org-conflict-bar").classList.add("hidden");
  state.pendingOrgSave = null;
}

async function executeOrgSave(relPath, content, mode = "overwrite") {
  const res = await apiFetch("/api/doc/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      path: relPath,
      content,
      allowPublicOverride: false,
      mode,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    showToast(data.error || "写入失败", 3200);
    return;
  }
  hideOrgConflictBar();
  $("#organizer-modal").classList.add("hidden");
  await loadTree($("#tree-filter").value);
  await openDoc(data.doc.path);
  showToast(
    mode === "append" ? `已追加归档至 ${data.doc.path}` : `已归档至 ${data.doc.path}`,
    2800
  );
}

/* ==================== Event Bindings & Bootstrap ==================== */

function initTheme() {
  const saved = localStorage.getItem(STORAGE_KEYS.theme) || "light";
  document.documentElement.dataset.theme = saved;
  if (typeof mermaid !== "undefined") {
    mermaid.initialize({ startOnLoad: false, theme: saved === "dark" ? "dark" : "neutral" });
  }
}

function openNewNoteModalWithPreset({ folder = "20-projects", template = "", title = "", summary = "", tags = "" } = {}) {
  $("#new-note-folder").value = folder;
  $("#new-note-template").value =
    template || (folder === "20-projects" ? "project" : folder === "10-internal" ? "internal" : "blank");
  $("#new-note-title").value = title;
  $("#new-note-summary").value = summary;
  $("#new-note-tags").value = tags;
  $("#new-note-modal").classList.remove("hidden");
  $("#new-note-title").focus();
}

function buildNoteTemplateBody(template, title, companionDoc) {
  if (companionDoc && title.endsWith("-内部补充")) {
    return `> [!info] 关联通用机理\n> [[${companionDoc.title}]]\n\n## 内部业务口径补充\n\n- \n\n## 踩坑与注意事项\n\n- \n`;
  }
  if (template === "project") {
    return [
      "## 1. 问题背景与目标",
      "",
      "- **业务 / 工程痛点**：",
      "- **核心目标与交付物**：",
      "",
      "## 2. 架构拆解与技术路线",
      "",
      "- ",
      "",
      "## 3. 迭代里程碑日志",
      "",
      "### v0.1",
      "- **进展**：",
      "- **实测结论**：",
      "",
      "## 4. 踩坑与避坑红线墙",
      "",
      "- ",
      "",
      "## 5. 复盘与可复用亮点（述职素材）",
      "",
      "- ",
      "",
      "## 6. 关联知识",
      "",
      "- 项目总览：[[项目总览台账]]",
      "- 相关机理：[[电芯知识库总览与导图]]",
    ].join("\n");
  }
  if (template === "internal") {
    return [
      "## 1. 内部口径与规则",
      "",
      "- ",
      "",
      "## 2. 数据来源与字段映射",
      "",
      "| 字段 / 概念 | 内部口径 | 单位 / 约束 | 备注 |",
      "|---|---|---|---|",
      "|  |  |  |  |",
      "",
      "## 3. 关联通用原理",
      "",
      "- [[电芯知识库总览与导图]]",
    ].join("\n");
  }
  return "";
}

function bindEvents() {
  bindPaneResizers();

  // Browser back/forward navigation stack
  window.addEventListener("popstate", (e) => {
    const targetPath =
      e.state?.path || decodeURIComponent(location.hash.replace(/^#/, ""));
    if (!targetPath) return;
    const resolved = state.linkMap[targetPath.toLowerCase()] || targetPath;
    if (resolved) {
      openDoc(resolved, { pushHistory: false, heading: e.state?.heading || "" });
    }
  });

  $("#btn-theme").addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem(STORAGE_KEYS.theme, next);
    if (typeof mermaid !== "undefined") {
      mermaid.initialize({ startOnLoad: false, theme: next === "dark" ? "dark" : "neutral" });
    }
    if (state.graphOpen && graphController) {
      graphController.redraw();
    } else if (state.currentDoc) {
      openDoc(state.currentDoc.path, { pushHistory: false });
    }
  });

  $("#btn-toggle-sidebar").addEventListener("click", () => {
    const ws = $("#workspace");
    const opening = ws.classList.contains("sidebar-collapsed");
    ws.classList.toggle("sidebar-collapsed");
    if (opening && window.innerWidth <= 1120) {
      ws.classList.add("ai-collapsed");
    }
    if (state.graphOpen && graphController) setTimeout(() => graphController.redraw(), 50);
  });

  $("#btn-toggle-ai").addEventListener("click", () => {
    const ws = $("#workspace");
    const opening = ws.classList.contains("ai-collapsed");
    ws.classList.toggle("ai-collapsed");
    if (opening && window.innerWidth <= 1120) {
      ws.classList.add("sidebar-collapsed");
    }
    if (state.graphOpen && graphController) setTimeout(() => graphController.redraw(), 50);
  });

  $("#tree-filter").addEventListener("input", (e) => renderTree(e.target.value));

  $("#btn-edit-toggle").addEventListener("click", () => setEditMode(!state.editing));
  $("#btn-graph-toggle").addEventListener("click", () => setGraphMode(!state.graphOpen));
  $("#btn-graph-close").addEventListener("click", () => setGraphMode(false));
  $("#btn-graph-reset").addEventListener("click", () => graphController && graphController.loadAndStart());
  $("#btn-save-doc").addEventListener("click", saveCurrentDoc);

  // Internal doc toolbar actions
  $("#btn-doc-history").addEventListener("click", openHistoryModal);
  $("#btn-restore-snapshot").addEventListener("click", restoreSelectedSnapshot);
  $("#btn-doc-rename").addEventListener("click", openRenameModal);
  $("#btn-doc-delete").addEventListener("click", deleteCurrentInternalDoc);

  $("#rename-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!state.currentDoc) return;
    const newFolder = $("#rename-folder").value;
    const newTitle = $("#rename-title").value.trim();
    if (!newTitle) return;
    const res = await apiFetch("/api/doc/rename", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        oldPath: state.currentDoc.path,
        newFolder,
        newTitle,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      showToast(`重命名失败：${data.error || "未知错误"}`, 3200);
      return;
    }
    $("#rename-modal").classList.add("hidden");
    await loadTree($("#tree-filter").value);
    await openDoc(data.doc.path, { pushHistory: true });
    showToast(`已重命名并自动更新 ${Number(data.updatedLinksCount || 0)} 处双链引用`, 3200);
  });

  $("#btn-create-companion").addEventListener("click", () => {
    if (!state.currentDoc) return;
    openNewNoteModalWithPreset({
      folder: "10-internal",
      title: `${state.currentDoc.stem}-内部补充`,
      summary: `对照 [[${state.currentDoc.title}]] 记录公司内部业务口径与实测规则`,
      tags: "internal, 内部口径",
    });
  });

  // Editor events: input, Tab indent, Ctrl+V paste image, scroll sync
  const editorEl = $("#editor-textarea");
  editorEl.addEventListener("input", () => {
    state.dirty = true;
    $("#dirty-indicator").classList.remove("hidden");
    updateEditorPreview();
  });
  editorEl.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      e.preventDefault();
      insertTextAtCursor(editorEl, "  ");
    }
  });
  editorEl.addEventListener("paste", handleEditorPaste);
  editorEl.addEventListener("scroll", syncEditorPreviewScroll);

  // Text selection ask-AI floating pill
  const articleEl = $("#doc-article");
  articleEl.addEventListener("mouseup", handleArticleSelectionMouseUp);
  articleEl.addEventListener("scroll", hideSelectionPill);
  document.addEventListener("mousedown", (e) => {
    if (e.target.id !== "selection-ai-pill") {
      hideSelectionPill();
    }
  });
  const selectionPill = $("#selection-ai-pill");
  selectionPill.addEventListener("mousedown", (e) => {
    // Keep text selection alive until click handler runs
    e.preventDefault();
  });
  selectionPill.addEventListener("click", () => {
    const quote = state.pendingSelectionText;
    hideSelectionPill();
    if (!quote) return;
    setSelectedQuote(quote);
    const ws = $("#workspace");
    ws.classList.remove("ai-collapsed");
    if (window.innerWidth <= 1120) {
      ws.classList.add("sidebar-collapsed");
    }
    $("#chat-input").focus();
  });
  $("#btn-clear-quote").addEventListener("click", () => setSelectedQuote(""));

  window.addEventListener("beforeunload", (e) => {
    if (state.dirty) {
      e.preventDefault();
      e.returnValue = "";
    }
  });

  // Search modal
  $("#btn-search-trigger").addEventListener("click", openSearchModal);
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
  $("#btn-new-note").addEventListener("click", () => openNewNoteModalWithPreset());
  $("#new-note-folder").addEventListener("change", (e) => {
    const f = e.target.value;
    $("#new-note-template").value = f === "20-projects" ? "project" : f === "10-internal" ? "internal" : "blank";
  });
  $("#new-note-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const folder = $("#new-note-folder").value;
    const template = $("#new-note-template").value;
    const title = $("#new-note-title").value.trim();
    const summary = $("#new-note-summary").value.trim();
    const tags = $("#new-note-tags").value
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const body = buildNoteTemplateBody(template, title, state.currentDoc);
    const res = await apiFetch("/api/doc/create", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ folder, filename: title, title, summary, tags, body }),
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
    hideOrgConflictBar();
    $("#organizer-modal").classList.remove("hidden");
    $("#org-raw-input").focus();
  });
  $("#org-filename").addEventListener("input", hideOrgConflictBar);
  $("#org-folder").addEventListener("change", hideOrgConflictBar);

  $("#org-file-input").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const statusEl = $("#org-status");
    statusEl.textContent = `正在本机解析 ${file.name}…`;
    try {
      const buf = await file.arrayBuffer();
      const res = await apiFetch("/api/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ filename: file.name, contentBase64: arrayBufferToBase64(buf) }),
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
    hideOrgConflictBar();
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
            outEl.value = stripMarkdownFences(outEl.value);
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
    const content = stripMarkdownFences($("#org-output").value);
    const folder = $("#org-folder").value;
    let name = $("#org-filename").value.trim();
    if (!name) {
      const m = content.match(/^title:\s*["']?([^"'\n]+)["']?/m) || content.match(/^#\s+(.+)$/m);
      name = m ? m[1].trim() : `整理笔记-${Date.now()}`;
    }
    const relPath = `${folder}/${name.replace(/[<>:"/\\|?*]+/g, "-")}.md`;

    try {
      const checkRes = await apiFetch(`/api/doc/exists?path=${encodeURIComponent(relPath)}`);
      const checkData = await checkRes.json();
      if (checkRes.ok && checkData.exists) {
        state.pendingOrgSave = { relPath, content };
        $("#org-conflict-msg").textContent = `目标文件「${relPath}」已存在，请选择写入方式以避免误覆盖：`;
        $("#org-conflict-bar").classList.remove("hidden");
        return;
      }
    } catch (_) {
      // Fallback to direct save if exists check is unreachable
    }
    await executeOrgSave(relPath, content, "overwrite");
  });

  $("#btn-org-append").addEventListener("click", async () => {
    if (!state.pendingOrgSave) return;
    const { relPath, content } = state.pendingOrgSave;
    await executeOrgSave(relPath, content, "append");
  });
  $("#btn-org-overwrite").addEventListener("click", async () => {
    if (!state.pendingOrgSave) return;
    const { relPath, content } = state.pendingOrgSave;
    await executeOrgSave(relPath, content, "overwrite");
  });
  $("#btn-org-cancel-conflict").addEventListener("click", () => {
    hideOrgConflictBar();
    $("#org-filename").focus();
    $("#org-filename").select();
  });

  // Close modals (buttons & backdrop click)
  $$(".modal-close").forEach((btn) => {
    btn.addEventListener("click", () => {
      $(`#${btn.dataset.close}`).classList.add("hidden");
    });
  });
  $$(".modal-backdrop").forEach((backdrop) => {
    backdrop.addEventListener("click", (e) => {
      if (e.target === backdrop) {
        backdrop.classList.add("hidden");
      }
    });
  });

  // Chat controls (3-tier mode switch + persistence)
  $$(".mode-btn").forEach((btn) => {
    btn.addEventListener("click", () => setChatMode(btn.dataset.mode));
  });

  bindWelcomeChips();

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
    state.chatTranscript = [];
    setSelectedQuote("");
    localStorage.removeItem(STORAGE_KEYS.chatTranscript);
    $("#chat-messages").innerHTML = initialWelcomeHtml;
    bindWelcomeChips();
    showToast("对话上下文与本地记录已清空");
  });
  $("#btn-test-llm").addEventListener("click", async () => {
    showToast("正在测试公司大模型接口连通性…");
    await loadHealth();
    const res = await apiFetch("/api/llm/test", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const data = await res.json();
    if (res.ok) {
      showToast(`连通成功！模型 ${data.model} 回复：${data.reply}`, 3200);
    } else {
      showToast(`连通失败：${data.error}`, 4500);
    }
  });

  // Global keyboard shortcuts (Cmd/Ctrl+K, Cmd/Ctrl+S, Esc, and single-key B/G/E when idle)
  window.addEventListener("keydown", (e) => {
    const key = e.key.toLowerCase();
    if ((e.metaKey || e.ctrlKey) && key === "k") {
      e.preventDefault();
      openSearchModal();
      return;
    }
    if ((e.metaKey || e.ctrlKey) && key === "s" && state.editing) {
      e.preventDefault();
      saveCurrentDoc();
      return;
    }
    if (e.key === "Escape") {
      hideSelectionPill();
      $$(".modal-backdrop").forEach((m) => m.classList.add("hidden"));
      if (state.graphOpen) setGraphMode(false);
      return;
    }
    if (e.metaKey || e.ctrlKey || e.altKey || isTypingTarget(e.target)) return;
    if (key === "b") {
      $("#btn-toggle-sidebar").click();
    } else if (key === "g") {
      setGraphMode(!state.graphOpen);
    } else if (key === "e") {
      setEditMode(!state.editing);
    }
  });
}

async function bootstrap() {
  initialWelcomeHtml = $("#chat-messages").innerHTML;
  $("#search-kbd").textContent = isMacPlatform() ? "⌘K" : "Ctrl K";
  initTheme();
  applySavedPaneWidths();
  applyInitialResponsiveCollapse();

  const savedMode = localStorage.getItem(STORAGE_KEYS.chatMode);
  if (savedMode && CHAT_MODE_HINTS[savedMode]) {
    setChatMode(savedMode);
  }

  graphController = window.CellKBGraph.create({
    canvas: $("#graph-canvas"),
    tooltip: $("#graph-tooltip"),
    onSelectNode: (id) => openDoc(id),
    getCurrentPath: () => state.currentDoc?.path || "",
  });
  bindEvents();
  await Promise.all([loadHealth(), loadTree()]);
  await restorePersistedChat();

  const hashPath = decodeURIComponent(location.hash.replace(/^#/, ""));
  const overviewPath = getOverviewDocPath();
  const initialPath =
    (hashPath && (state.linkMap[hashPath.toLowerCase()] || hashPath)) ||
    overviewPath;

  if (initialPath) {
    const opened = await openDoc(initialPath, { pushHistory: false });
    if (!opened && overviewPath && overviewPath !== initialPath) {
      await openDoc(overviewPath, { pushHistory: false });
    }
  }
  startAutoSyncPoll();
}

bootstrap();
