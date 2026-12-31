/* 电芯研发知识库与流式 AI 工作台主控逻辑（零构建、模块化原生 JS） */

const MD = window.CellKBMarkdown;
const escapeHtml = MD.escapeHtml;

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
  chatMode: "kb", // "kb" | "doc"
  chatHistory: [],
  streamController: null,
  searchScope: "all",
  searchItems: [],
  searchIndex: 0,
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => Array.from(document.querySelectorAll(sel));

let graphController = null;
let initialWelcomeHtml = "";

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
    if (!q && state.collapsedSections.has(sec.id)) {
      bodyEl.classList.add("hidden");
    }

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

async function openDoc(relPath, pushHash = true) {
  if (state.dirty && !confirm("当前文档有未保存修改，确定放弃并切换吗？")) {
    return;
  }
  if (state.graphOpen) {
    setGraphMode(false);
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
  // 公开原理页显示「建配套内部补充」快捷按钮，防止误改公开区导致 git pull 冲突
  $("#btn-create-companion").classList.toggle("hidden", doc.scope !== "public");
  $("#public-edit-warn").classList.toggle("hidden", doc.scope !== "public");

  renderTree($("#tree-filter").value);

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

  const bodyEl = $("#markdown-body");
  bodyEl.innerHTML = MD.render(doc.body, state.linkMap);
  await MD.enhance(bodyEl, {
    currentDocPath: doc.path,
    onOpenDoc: (p) => openDoc(p),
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

async function setGraphMode(open) {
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

/* ==================== Live Sync Polling ==================== */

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
        if (state.currentDoc && !state.editing && !state.dirty && !state.graphOpen) {
          await openDoc(state.currentDoc.path, false);
        }
        showToast("检测到知识库外部更新（如 OpenCode MCP 写入），已自动同步", 2600);
      }
    } catch (_) {}
  }, 3000);
}

/* ==================== Editor ==================== */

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
      onOpenDoc: (p) => {
        setEditMode(false);
        openDoc(p);
      },
      onUnresolved: (name) => showToast(`未找到笔记「${name}」`),
    });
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

/* ==================== SSE Streaming Helper & AI Chat ==================== */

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

  const msgBox = $("#chat-messages");
  const welcome = msgBox.querySelector(".chat-welcome");
  if (welcome) welcome.remove();

  const userEl = document.createElement("div");
  userEl.className = "msg msg-user";
  userEl.innerHTML = `<div class="msg-bubble">${escapeHtml(question)}</div>`;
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
            onOpenDoc: (p) => {
              setEditMode(false);
              openDoc(p);
            },
            onUnresolved: (name) => showToast(`未找到笔记「${name}」`),
          });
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
  $("#btn-theme").addEventListener("click", () => {
    const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    localStorage.setItem("cell_kb_theme", next);
    if (typeof mermaid !== "undefined") {
      mermaid.initialize({ startOnLoad: false, theme: next === "dark" ? "dark" : "neutral" });
    }
    if (state.graphOpen && graphController) {
      graphController.redraw();
    } else if (state.currentDoc) {
      openDoc(state.currentDoc.path, false);
    }
  });

  $("#btn-toggle-sidebar").addEventListener("click", () => {
    $("#workspace").classList.toggle("sidebar-collapsed");
    if (state.graphOpen && graphController) setTimeout(() => graphController.redraw(), 50);
  });

  $("#btn-toggle-ai").addEventListener("click", () => {
    $("#workspace").classList.toggle("ai-collapsed");
    if (state.graphOpen && graphController) setTimeout(() => graphController.redraw(), 50);
  });

  $("#tree-filter").addEventListener("input", (e) => renderTree(e.target.value));

  $("#btn-edit-toggle").addEventListener("click", () => setEditMode(!state.editing));
  $("#btn-graph-toggle").addEventListener("click", () => setGraphMode(!state.graphOpen));
  $("#btn-graph-close").addEventListener("click", () => setGraphMode(false));
  $("#btn-graph-reset").addEventListener("click", () => graphController && graphController.loadAndStart());
  $("#btn-save-doc").addEventListener("click", saveCurrentDoc);

  $("#btn-create-companion").addEventListener("click", () => {
    if (!state.currentDoc) return;
    openNewNoteModalWithPreset({
      folder: "10-internal",
      title: `${state.currentDoc.stem}-内部补充`,
      summary: `对照 [[${state.currentDoc.title}]] 记录公司内部业务口径与实测规则`,
      tags: "internal, 内部口径",
    });
  });

  const editorEl = $("#editor-textarea");
  editorEl.addEventListener("input", () => {
    state.dirty = true;
    $("#dirty-indicator").classList.remove("hidden");
    updateEditorPreview();
  });
  editorEl.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      e.preventDefault();
      const start = editorEl.selectionStart;
      const end = editorEl.selectionEnd;
      editorEl.value = editorEl.value.slice(0, start) + "  " + editorEl.value.slice(end);
      editorEl.selectionStart = editorEl.selectionEnd = start + 2;
      editorEl.dispatchEvent(new Event("input"));
    }
  });

  window.addEventListener("beforeunload", (e) => {
    if (state.dirty) {
      e.preventDefault();
      e.returnValue = "";
    }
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
    const res = await fetch("/api/doc/create", {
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
    $("#chat-messages").innerHTML = initialWelcomeHtml;
    bindWelcomeChips();
    showToast("对话上下文已清空");
  });
  $("#btn-test-llm").addEventListener("click", async () => {
    showToast("正在测试公司大模型接口连通性…");
    await loadHealth();
    const res = await fetch("/api/llm/test", {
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
  initTheme();
  graphController = window.CellKBGraph.create({
    canvas: $("#graph-canvas"),
    tooltip: $("#graph-tooltip"),
    onSelectNode: (id) => openDoc(id),
    getCurrentPath: () => state.currentDoc?.path || "",
  });
  bindEvents();
  await Promise.all([loadHealth(), loadTree()]);

  const hashPath = decodeURIComponent(location.hash.replace(/^#/, ""));
  const initialPath =
    (hashPath && state.linkMap[hashPath.toLowerCase()]) ||
    state.linkMap["00-public/电芯知识库总览与导图.md"] ||
    Object.values(state.linkMap)[0];

  if (initialPath) {
    await openDoc(initialPath, false);
  }
  startAutoSyncPoll();
}

bootstrap();
