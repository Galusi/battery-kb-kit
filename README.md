# CELL·KB v2.0 — 电芯研发本地知识库与流式 AI 工作台

> **外网造骨架与引擎 → 单向 `git pull` 入内网 → 内网填业务并接公司大模型（数据 100% 不出本机）**

一套专为**无桌面软件安装权限（禁 `.exe`）、具备 Python 3.9+ 环境、可接公司内部大模型 API** 的研发工作站打造的轻量 Markdown 知识库工作台。

---

## 核心特性

1. **轻量纯本地 FastAPI 异步引擎**：
   - 基于 `FastAPI` + `uvicorn` + `httpx` 非阻塞异步流式架构，内置 `openpyxl` / `pypdf` 本地文档解析，零 Docker、零数据库、零 `npm install`；
   - 前端 Markdown（`marked`）、数学公式（`KaTeX` + 本地字体）、流程图（`Mermaid`）全部离线内置于 `static/vendor/`，断外网也能秒开；
   - 引擎内置 `mtime_ns` 增量索引缓存与跨进程安全原子写（`os.replace`），彻底规避 Windows 并发写锁冲突。
2. **内外物理隔离与只读防呆护栏**：
   - `kb/00-public/`：100% 公开的电芯物理、电化学、设计耦合、制造缺陷、测试与 BMS 参数体系、仿真与 AI 范式（服务端默认只读保护，防误改公开骨架）；
   - `kb/10-internal/`、`kb/20-projects/`、`kb/99-inbox/`、`kb/.history/`、`kb/.trash/`、`kb/INDEX.md`、`.env`：**全部已被 `.gitignore` 彻底忽略**，仅存在本机；
   - **本地版本快照与安全重构**：修改、重命名或软删除内部笔记前自动保存历史快照至 `kb/.history/`（每篇保留最近 20 个版本，支持可逆回滚）；重命名内部笔记自动重构全库内部 `[[双链]]`；软删除移入 `kb/.trash/`；支持粘贴/上传图片资产到 `kb/10-internal/assets/`。
3. **类 Obsidian 精读 + 在线编辑**：
   - 左侧目录树 + 顶部 `⌘K` / `Ctrl+K` 全文/别名检索 + `[[双链]]` 跳转 + 文末反向链接 + 右侧大纲 TOC + 分屏 Markdown 编辑实时预览（`Ctrl+S` 保存自动刷新 `INDEX.md`）。
4. **公司大模型异步 SSE 实时流式工作台**：
   - **全库 AI 索引路由模式（`kb`）**：两段式检索——先将精简 `INDEX.md` 交由大模型精准选篇（短超时自动兜底回退 BM25），再按 `##` 章节智能截取（优先保留开头导语与文末内部业务口径）后流式作答；
   - **极速本地 BM25 模式（`bm25`）**：0 延迟跳过路由模型，直接按本地 BM25 Top-5 文档流式生成回答；
   - **单篇伴读与划词追问（`doc`）**：针对当前文档或划选重点段落深入推导公式或列出待补内部口径；
   - **AI 整理箱（LLM Wiki 编译）**：粘贴零散会议纪要/上传本地 Excel/PDF（上限 15MB），流式编译为规范 Markdown 卡片并自动编织 `[[双链]]`。

---

## 3 分钟上手指南

### 第 1 步：拉取仓库并立即锁死只读推送（强烈建议）

```powershell
git clone https://github.com/Galusi/battery-kb-kit.git battery-kb-kit
cd battery-kb-kit

# 安全防呆：物理禁止本机向 GitHub 推送，只允许单向 git pull 同步公开更新
git remote set-url --push origin no_push
```

### 第 2 步：安装依赖并配置公司大模型 `.env`

```powershell
pip install -r requirements.txt

# 复制配置模板（.env 已被 .gitignore 忽略）
Copy-Item .env.example .env
```

用记事本或 VS Code 打开 `.env`，填入公司内部大模型接口信息：

```env
KB_HOST=127.0.0.1
KB_PORT=8765
LLM_BASE_URL=http://your-company-llm-gateway/v1
LLM_API_KEY=your-token
LLM_MODEL=your-model-name
# 若公司内网使用自签 HTTPS 证书，改为 false：
LLM_SSL_VERIFY=true
# 若内网接口不走系统代理，改为 false：
LLM_TRUST_ENV=true
```

> 如公司大模型网关有特殊的非标准 Header 或响应字段，只需按注释修改 `llm_client.py` 即可，其余文件无需改动。

### 第 3 步：一键启动本地工作台

- **Windows 最省事方式**：直接双击项目根目录的 **`start.bat`**（自动读取 `.env` 中的 `KB_PORT`、启动服务并弹出浏览器）；
- **命令行方式**：

```powershell
python app.py
```

浏览器打开 **`http://127.0.0.1:8765`**（或 `.env` 中自定义的 `KB_PORT`）即可开始使用。仅监听本机回环地址并内置本地 `Origin` 与 `X-CellKB-Client` 安全中间件，数据 100% 不出本机。

---

## 接入 OpenCode（标准 MCP 读写，9 大工具）

本项目同时内置 **Stdio (`mcp_server.py`，已加固 stdout 防污染)** 与 **Streamable HTTP (`POST /mcp`，支持单条及批量 JSON-RPC)** 两种标准 MCP 形态，配置文件模板见 `opencode.mcp.example.json`。

### OpenCode V2 与 V1 配置写法对照

- **OpenCode V2（推荐，`mcp.servers` + `"disabled": false`）**：
  ```json
  {
    "$schema": "https://opencode.ai/config.json",
    "mcp": {
      "servers": {
        "cell-kb": {
          "type": "local",
          "command": ["python", "D:/你的路径/battery-kb-kit/mcp_server.py"],
          "disabled": false
        }
      }
    }
  }
  ```
- **OpenCode V1（旧版兼容，`mcp.<name>` + `"enabled": true`）**：
  ```json
  {
    "$schema": "https://opencode.ai/config.json",
    "mcp": {
      "cell-kb": {
        "type": "local",
        "command": ["python", "D:/你的路径/battery-kb-kit/mcp_server.py"],
        "enabled": true
      }
    }
  }
  ```
- **备选：`remote`（Streamable HTTP 模式，复用 `python app.py`）**：
  将上述配置改为 `"type": "remote", "url": "http://127.0.0.1:8765/mcp"` 即可。

> **安全护栏**：MCP 写工具（`kb_create_note` / `kb_append_section` / `kb_edit_note` / `kb_rename_note`）在代码层强制锁定仅允许修改 `10-internal/`、`20-projects/`、`99-inbox/`，严禁改动 `00-public/`；修改前自动保存本地快照（可通过 `kb_list_history` 查看）；OpenCode 写入后，浏览器工作台 3 秒内自动热同步。

---

## 内层私有目录独立本地 Git 备份（可选绑定内网 GitLab）

由于外层仓库已通过 `.gitignore` 彻底隔离 `kb/10-internal/`，可在私有目录内部建立独立的本地 Git 仓库进行长期版本留痕或推送至内网 GitLab，与外层 `git pull` 互不干扰：

```powershell
cd kb/10-internal
git init && git add . && git commit -m "init internal kb"
# 可选：绑定公司内网私有 GitLab 仓库实现跨机同步备份
git remote add origin http://your-intranet-gitlab/team/cell-kb-internal.git && git push -u origin main
```

---

## 日常单向升级方式

当外网仓库补充了新的公开电芯原理文档或工作台功能优化后，在项目根目录执行：

```powershell
git pull
```

你的 `kb/10-internal/`、`kb/20-projects/`、`kb/99-inbox/`、`kb/.history/`、`kb/.trash/` 与 `.env` 完全不受影响，也不会产生任何 Git 冲突。
