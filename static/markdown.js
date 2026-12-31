/* Markdown + KaTeX + [[Wikilinks]] + Obsidian Callouts + Mermaid 离线渲染模块 */

window.CellKBMarkdown = (() => {
  const DANGEROUS_TAGS = "script, iframe, object, embed, form";
  const INLINE_MATH_RE = /(?<!\\|\d)\$(?![\s/])([^\n$]+?(?<![\s\\]))\$(?!\d)/g;

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function sanitizeContainer(root) {
    if (!root || typeof root.querySelectorAll !== "function") return;
    root.querySelectorAll(DANGEROUS_TAGS).forEach((el) => el.remove());
    root.querySelectorAll("*").forEach((el) => {
      for (const attr of Array.from(el.attributes)) {
        const name = attr.name.toLowerCase();
        const val = attr.value || "";
        if (name.startsWith("on")) {
          el.removeAttribute(attr.name);
          continue;
        }
        if (name === "href" || name === "src" || name === "xlink:href" || name === "action" || name === "formaction") {
          const normalized = val.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
          if (
            normalized.startsWith("javascript:") ||
            normalized.startsWith("vbscript:") ||
            normalized.startsWith("data:text/html")
          ) {
            el.removeAttribute(attr.name);
          }
        }
      }
    });
  }

  function sanitizeHtmlString(html) {
    if (typeof document === "undefined") return html;
    const tpl = document.createElement("template");
    tpl.innerHTML = html;
    sanitizeContainer(tpl.content);
    return tpl.innerHTML;
  }

  function copyTextToClipboard(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      return navigator.clipboard.writeText(text);
    }
    return new Promise((resolve, reject) => {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.top = "-9999px";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        if (ok) resolve();
        else reject(new Error("execCommand copy failed"));
      } catch (err) {
        reject(err);
      }
    });
  }

  function render(mdText, linkMap = {}) {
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

    // 保护块级公式 $$...$$ 与收紧边界的行内公式 $...$（避免 $/kWh 与 $100 ... $200 误渲染）
    text = text.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => pushMath(expr, true));
    text = text.replace(INLINE_MATH_RE, (_, expr) => pushMath(expr, false));

    // 转换 [[Target#Heading|Display]] 双链为可点击 HTML（携带 data-heading 锚点）
    text = text.replace(/\[\[([^\]|#]+)(?:#([^\]|]+))?(?:\|([^\]]+))?\]\]/g, (_, target, heading, label) => {
      const cleanTarget = target.trim();
      const cleanHeading = (heading || "").trim();
      const resolved = linkMap[cleanTarget.toLowerCase()] || "";
      const display = (label || (cleanHeading ? `${cleanTarget} § ${cleanHeading}` : cleanTarget)).trim();
      const cls = resolved ? "wikilink" : "wikilink unresolved";
      return `<a class="${cls}" data-wikilink="${escapeHtml(cleanTarget)}" data-path="${escapeHtml(resolved)}" data-heading="${escapeHtml(cleanHeading)}" href="#">${escapeHtml(display)}</a>`;
    });

    // 还原代码块
    for (const cb of codeBlocks) {
      text = text.replace(cb.id, () => cb.raw);
    }

    // 解析 Markdown
    let html =
      typeof marked !== "undefined"
        ? marked.parse(text, { gfm: true, breaks: false })
        : `<pre>${escapeHtml(text)}</pre>`;

    // 在插入真实 DOM 前通过惰性 template 预消毒，阻止 onerror 等内联事件触发
    html = sanitizeHtmlString(html);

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

  function resolveRelativeKbPath(docPath, relSrc) {
    const baseParts = String(docPath || "").split("/");
    baseParts.pop(); // 去掉当前文件名
    for (const seg of String(relSrc || "").split("/")) {
      if (!seg || seg === ".") continue;
      if (seg === "..") baseParts.pop();
      else baseParts.push(seg);
    }
    return baseParts.join("/");
  }

  async function enhance(container, { onOpenDoc, onUnresolved, currentDocPath } = {}) {
    // 0. 轻量 HTML 安全消毒（XSS 防护）：移除高危节点、on* 事件属性及 javascript: 协议
    sanitizeContainer(container);

    // 1. 将 Markdown 中的相对路径图片自动解析到本地 /kb-asset/ 路由（完全离线渲染）
    if (currentDocPath) {
      container.querySelectorAll("img").forEach((img) => {
        const rawSrc = img.getAttribute("src") || "";
        if (!rawSrc || /^(https?:|data:|\/)/i.test(rawSrc)) return;
        const resolved = resolveRelativeKbPath(currentDocPath, rawSrc);
        img.setAttribute("src", `/kb-asset/${resolved.split("/").map(encodeURIComponent).join("/")}`);
      });
    }

    // 2. Obsidian Callout 解析（保留多行正文与其中的双链/公式）
    container.querySelectorAll("blockquote").forEach((bq) => {
      const firstP = bq.querySelector("p");
      if (!firstP) return;
      const rawHtml = firstP.innerHTML;
      const m = rawHtml.match(/^\[!(tip|warning|info|note|important)\][ \t]*([^\n<]*)(?:\n|<br\s*\/?>)?([\s\S]*)$/i);
      if (!m) return;

      const kind = m[1].toLowerCase();
      const titleText = (m[2] || "").trim() || kind.toUpperCase();
      const restHtml = (m[3] || "").trim();
      bq.classList.add(`callout-${kind === "note" || kind === "important" ? "info" : kind}`);

      const titleDiv = document.createElement("div");
      titleDiv.className = "callout-title";
      titleDiv.textContent = titleText;
      bq.insertBefore(titleDiv, firstP);

      if (restHtml) {
        firstP.innerHTML = restHtml;
      } else {
        firstP.remove();
      }
    });

    // 3. Mermaid 离线渲染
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

    // 4. 非 Mermaid 代码块一键复制按钮
    container.querySelectorAll("pre").forEach((pre) => {
      if (pre.closest(".mermaid-wrap") || pre.querySelector(".code-copy-btn")) return;
      const codeEl = pre.querySelector("code");
      const rawCodeSnapshot = codeEl ? codeEl.textContent || "" : pre.textContent || "";
      pre.classList.add("code-block-pre");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "code-copy-btn";
      btn.setAttribute("aria-label", "复制代码");
      btn.textContent = "复制";
      let resetTimer = null;
      btn.addEventListener("click", async () => {
        const rawCode = codeEl ? codeEl.textContent || "" : rawCodeSnapshot;
        try {
          await copyTextToClipboard(rawCode);
          btn.textContent = "已复制 ✓";
          btn.classList.add("copied");
          clearTimeout(resetTimer);
          resetTimer = setTimeout(() => {
            btn.textContent = "复制";
            btn.classList.remove("copied");
          }, 1500);
        } catch (_) {
          btn.textContent = "复制失败";
          clearTimeout(resetTimer);
          resetTimer = setTimeout(() => {
            btn.textContent = "复制";
          }, 1500);
        }
      });
      pre.appendChild(btn);
    });

    // 5. 绑定双链跳转（支持 [[文档#小节|显示名]] 锚点参数）
    container.querySelectorAll("a.wikilink").forEach((a) => {
      a.addEventListener("click", (e) => {
        e.preventDefault();
        const targetPath = a.dataset.path;
        const rawTarget = a.dataset.wikilink;
        const heading = a.dataset.heading || "";
        if (targetPath && onOpenDoc) {
          onOpenDoc(targetPath, heading);
        } else if (onUnresolved) {
          onUnresolved(rawTarget);
        }
      });
    });
  }

  function buildToc(container, tocListEl) {
    tocListEl.innerHTML = "";
    const headings = container.querySelectorAll("h2, h3");
    if (!headings.length) {
      tocListEl.innerHTML = `<div style="font-size:12px;color:var(--text-3)">无子标题</div>`;
      return;
    }
    const reduced =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    headings.forEach((h, idx) => {
      const id = `sec-${idx}`;
      h.id = id;
      const a = document.createElement("a");
      a.href = `#${id}`;
      a.textContent = h.textContent;
      if (h.tagName === "H3") a.className = "toc-h3";
      a.addEventListener("click", (e) => {
        e.preventDefault();
        h.scrollIntoView({ behavior: reduced ? "auto" : "smooth", block: "start" });
      });
      tocListEl.appendChild(a);
    });
  }

  return { escapeHtml, render, enhance, buildToc, sanitizeContainer, INLINE_MATH_RE };
})();
