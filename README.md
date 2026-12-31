# CELL·KB — 电芯研发本地知识库与流式 AI 工作台

> **外网造骨架与引擎 → 单向 `git pull` 入内网 → 内网填业务并接公司大模型（数据 100% 不出本机）**

一套专为**无桌面软件安装权限（禁 `.exe`）、具备 Python 3.8+ 环境、可接公司内部大模型 API** 的研发工作站打造的轻量 Markdown 知识库工作台。

---

## 核心特性

1. **零复杂依赖（适配 Windows + Python 3.13 + 企业 JFrog）**：
   - 仅依赖 1 个纯 Python 包 `httpx`（无 Rust/C 编译轮子），零 Docker、零数据库、零 `npm install`；
   - 前端 Markdown（`marked`）、数学公式（`KaTeX` + 本地字体）、流程图（`Mermaid`）全部离线内置于 `static/vendor/`，断外网也能秒开。
2. **内外物理隔离（防误传红线）**：
   - `kb/00-public/`：100% 公开的电芯物理、电化学、设计耦合、制造缺陷、测试与 BMS 参数体系、仿真与 AI 范式（20 篇高密度交叉双链文档）；
   - `kb/10-internal/`、`kb/20-projects/`、`kb/99-inbox/`、`kb/INDEX.md`、`.env`：**全部已被 `.gitignore` 彻底忽略**，仅存在你的公司本机；首次启动自动初始化内部留白模板。
3. **类 Obsidian 精读 + 在线编辑**：
   - 左侧目录树 + 顶部 `⌘K` / `Ctrl+K` 全文/别名检索 + `[[双链]]` 跳转 + 文末反向链接 + 右侧大纲 TOC + 分屏 Markdown 编辑实时预览（`Ctrl+S` 保存自动刷新 `INDEX.md`）。
4. **公司大模型 SSE 实时流式工作台**：
   - **全库索引路由模式**：两段式检索——先将精简 `INDEX.md` 与本地 BM25 候选发给大模型精准定位 3~5 篇完整笔记，再流式作答并附带可点击站内来源引用（无需折腾笨重向量库，也不切碎参数表与公式）；
   - **单篇伴读模式**：针对当前文档深入追问、推导公式或列出待补内部口径；
   - **AI 整理箱（LLM Wiki 编译）**：粘贴零散会议纪要/内部规则，流式编译为规范 Markdown 卡片并自动编织 `[[双链]]`，预览确认后一键写入 `10-internal/`。

---

## 公司电脑 3 分钟上手指南

### 第 1 步：拉取仓库并立即锁死只读推送（强烈建议）

```powershell
git clone <你的GitHub仓库地址> battery-kb-kit
cd battery-kb-kit

# 安全防呆：物理禁止本机向 GitHub 推送，只允许单向 git pull 同步公开更新
git remote set-url --push origin no_push
```

### 第 2 步：安装唯一依赖并配置公司大模型 `.env`

```powershell
# 如已安装 httpx 可直接跳过
pip install httpx

# 复制配置模板（.env 已被 .gitignore 忽略）
Copy-Item .env.example .env
```

用记事本或 VS Code 打开 `.env`，填入公司内部大模型接口信息：

```env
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

- **Windows 最省事方式**：直接双击项目根目录的 **`start.bat`**（自动检查 `.env`、启动服务并弹出浏览器）；
- **命令行方式**：

```powershell
python app.py
```

浏览器打开 **`http://127.0.0.1:8765`** 即可开始使用（仅监听本机回环地址，不对外网/局域网暴露）。点击右上角 **`测连通`** 可一键验证公司大模型配置，点击 **`◎ 图谱`** 查看全库交互式双链关系图。

---

## 接入公司 OpenCode（MCP 标准读写）

本项目同时内置两种标准 MCP 协议形态（零额外依赖），配置文件模板见 `opencode.mcp.example.json`：

1. **推荐：`local`（Stdio 模式，无需先启动网页服务）**：
   在 OpenCode 配置文件（`opencode.json`）的 `mcp` 节点下添加：
   ```json
   "cell-kb": {
     "type": "local",
     "command": ["python", "D:/你的路径/battery-kb-kit/mcp_server.py"],
     "enabled": true
   }
   ```
2. **备选：`remote`（Streamable HTTP 模式，复用 `app.py`）**：
   ```json
   "cell-kb": {
     "type": "remote",
     "url": "http://127.0.0.1:8765/mcp",
     "enabled": true
   }
   ```

> **写入安全护栏**：MCP 写工具（`kb_create_note` / `kb_append_section` / `kb_edit_note`）在代码层强制锁定仅允许修改 `10-internal/`、`20-projects/`、`99-inbox/`，严禁改动 `00-public/`；且 OpenCode 写入后，已打开的浏览器工作台会在 3 秒内自动热同步。

---

## 日常单向升级方式

当外网仓库补充了新的公开电芯原理文档或工作台功能优化后，在公司电脑执行：

```powershell
git pull
```

你的 `kb/10-internal/`、`kb/20-projects/`、`kb/99-inbox/` 与 `.env` 完全不受影响，也不会产生任何 Git 冲突。
