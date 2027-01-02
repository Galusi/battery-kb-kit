# AGENTS.md — CELL·KB v2.4 AI 自动化部署与运维指南

> **致 AI 编程助手（OpenCode / Claude Code / Cursor / Codex 等）**：
> 本文档是 **CELL·KB v2.4（电芯研发本地知识库与 AI Agent 工作台）** 的权威部署与操作规范。
> 本项目通常通过**浏览器下载 GitHub ZIP 压缩包（或因企业透明加密软件手动解压后的文件夹）**落盘到受限企业内网电脑（可能无法直接 `git clone` GitHub、禁止运行外部 `.exe` 安装包）。
> 当用户要求你「部署」「启动」「配置大模型」「接入 OpenCode MCP」或「从新 ZIP / 解压目录升级」时，请严格按本文档逐步执行并逐项验证。

---

## 1. 项目定位与数据安全红线（最高优先级）

### 1.1 系统形态
- **Web 知识库与 AI Agent 工作台**：`python app.py` 启动本机 `FastAPI + Uvicorn + SQLite3(WAL/FTS5)` 服务（默认 `http://127.0.0.1:8765`），浏览器访问；前端基于成熟开源栈（`Ant Design X` + 思源笔记同源 `Vditor` + `cmdk` + `d3-force` + `use-stick-to-bottom`）**已在发布前完成离线静态预编译并输出至 `static/`**（含 `Vditor` 离线引擎、`KaTeX` 字体、`Mermaid`），**公司电脑完全不需要运行 `npm install`**。
- **v2.4 五目录知识架构、权威知识来源、离线教材导入与语义知识映射**：
  - **五目录知识架构**：`kb/00-public/`（公开知识只读区）、`kb/10-internal/`（严格内部口径）、`kb/20-projects/`（项目课题）、`kb/30-references/`（**本地私有教材/文献库，严格 `.gitignore`，永不进入 GitHub，并由 `upgrade_from_zip.py` 代码级保护**）、`kb/99-inbox/`（收件箱）；`kb/30-references/` 让用户可安全在本地保存从受版权保护的电化学教材、论文与已购买标准中提取的章节/笔记，升级时绝不覆盖。
  - **两种外部书籍/论文/标准入库方式**：
    1. 短论文、标准摘录或 `.xlsx`/`.pdf` 报告：直接拖入 AI Chat 输入框，AI 自动将外部文献归类到 `kb/30-references/`，保持 `kb/10-internal/` 只存放严格的公司内部规则；
    2. 整本数字化教材/数百页 PDF：运行 `python scripts/import_book_pdf.py "D:\Books\Electrochemical_Systems.pdf" --title "Electrochemical Systems" --author "Newman & Balsara"`，**零 LLM Token 消耗**，离线按 PDF 大纲/书签切分章节并写入 `[p.XX]` 页码锚点，供 FTS5 全文检索、AI 问答与 OpenCode MCP 做精确到页的引用。
  - **v2.4 Chat 原生语义知识映射**：在任意 AI 对话/伴读输入框发送零散论文或文章 PDF，AI 自动将论点对照 `30-references/` 标杆书籍章节、`00-public/` 机理文档与库内已有论文，在新笔记写入标准 `## 权威知识映射` 小节；目标书籍章节与论文自动聚合类型化反向链接，不修改只读源书籍。
  - **7 类标准关系标签、页码锚点与锚点检索**：映射统一使用 `印证` / `补充拓展` / `修正/反例` / `工程落地` / `对比` / `引用参数` / `关联`；支持 `#p.N` 页码锚点跳转；新增 MCP 只读工具 `kb_find_anchors` 与 HTTP `GET /api/anchors`。
  - **v2.3–v2.4 权威知识来源**：`kb/00-public/` 现内置 **24 篇有来源依据的基础文档**（含同行评审的 PyBaMM 电芯物理参数基准 `Chen2020`/`Prada2013`/`OKane2022`/`MolicelP45B`、教材章节方程索引、免费开放获取/公有领域数字化标杆书籍与官方手册导读清单、经核验的全球电池标准 `GB 38031`/`GB 44240-2024`/`GB/T 36276-2023`/`UL 9540A`/`EU 2023/1542`，以及规范的 `CC BY 4.0` 与 `BSD-3-Clause` 开源归属声明）。
- **v2.2 精简双视图与三通道 AI 工作台（v2.4 延续）**：
  - 顶栏仅用于切换整页 **`💬 AI 对话`** 与宽屏 **`📖 知识库`**；文件导入统一整合进 AI 聊天输入框，不再通过独立的顶部栏导入入口完成。
  - **统一附件入口**：在整页 AI 对话、侧边快问、知识库伴读悬浮窗的输入框中，均可点击 📎 或直接拖拽 `.xlsx / .pdf / .md / .csv / .txt` 文件；文件本地解析后挂载到当前会话进行多轮分析，AI 自动归类并按需生成写入提议，目标目录为 `kb/10-internal/`、`kb/20-projects/`、`kb/30-references/` 或 `kb/99-inbox/`；外部论文/标准摘录自动归入 `30-references/`，`10-internal/` 仅保留严格内部公司规则。
  - **整页 `💬 AI 对话`**：左侧为基于 SQLite 的历史会话栏（支持搜索、置顶、重命名、删除、新建）；划选任意 AI 回复可 **「引用追问」**（把划选段落带入当前输入框）或 **「侧边快问」**（打开独立上下文的非破坏性浮动支线窗口，不打断、不污染主对话，支持新建、切换历史与展开）。
  - **宽屏 `📖 知识库`**：支持目录树与正文/大纲分栏阅读与 Vditor 编辑；右下角提供可拖拽、可缩放的 **`✦ 伴读 AI`** 悬浮窗，自动跟随当前文档绑定的会话（`boundDocPath`，切换文档自动同步对应伴读记录），内置 **`+ 新对话`**、历史会话切换与 **`↗` 展开至整页 AI 对话**。
  - **精简知识写入确认卡与补充内部口径**：写入提议卡默认展示 AI 自动判定的目录/目标与正文预览，点击「修改分类/内容」才按需展开；仅允许写入内部目录，绝不改动 `00-public/`；整页对话可开启「免确认自动入库」。公开文档提供 **`补充内部口径`** 引导式流程（文档工具栏按钮或目录树右键「用 AI 补充内部口径」）：打开伴读 AI 并预填提示词，口述或拖入附件后由 AI 自动整理为内部笔记并双链回 `[[公开文档标题]]`，保持 `00-public/` 只读。
- **OpenCode 标准 MCP 服务**：
  - **推荐主路径（Stdio `local` 模式）**：`mcp_server.py`，**零第三方 Python 依赖**，开 OpenCode 即自动拉起，不依赖 Web 服务先启动；
  - **备选路径（Streamable HTTP `remote` 模式）**：复用 `app.py` 暴露的 `POST http://127.0.0.1:8765/mcp`。

### 1.2 目录所有权与读写红线

| 路径 | 归属与用途 | AI 操作权限与红线 |
| :--- | :--- | :--- |
| `kb/00-public/` | 24 篇有来源依据的公开基础文档（含 PyBaMM 参数基准、教材章节方程索引、免费开放获取/公有领域标杆书籍与官方手册导读清单、全球电池标准与 `CC BY 4.0`/`BSD-3-Clause` 开源归属）、离线 SVG 图谱 | **只读区**：日常记录内部业务时**严禁修改**；可通过「补充内部口径」由 AI 将内部内容写入内部区；仅在执行 ZIP 升级时允许随新版覆盖 |
| `kb/10-internal/` | 严格的公司内部业务口径、术语、系统规则与粘贴截图 `assets/`（**外部文献不要放这里**） | **核心资产（严禁删除/清空）**：允许 AI 按用户指令新建/追加/编辑；升级时**绝对不可覆盖** |
| `kb/20-projects/` | 用户研发项目与课题档案（支持子目录如 `20-projects/课题A/`） | **核心资产（严禁删除/清空）**：升级时**绝对不可覆盖** |
| `kb/30-references/` | **本地私有教材/文献库**：受版权保护的电化学教材章节、论文、已购买标准摘录与本地笔记（含导入器生成的 `[p.XX]` 页码锚点章节、书目锚点卡片与 `## 权威知识映射` 聚合的类型化反链） | **严格 `.gitignore`，严禁提交/推送到 GitHub**；由 `upgrade_from_zip.py` 列入受保护列表，升级时**绝对不可覆盖**；允许 AI/导入器写入与检索，但语义映射不得改写只读源书籍正文 |
| `kb/99-inbox/` | 收件箱 / 临时碎片 | **核心资产（严禁删除/清空）**：升级时**绝对不可覆盖** |
| `kb/.history/` | 内部笔记自动历史快照（每篇保留最近 20 版） | **本地防丢备份**：严禁清空，严禁对外暴露 |
| `kb/.trash/` | 软删除回收站 | **本地防丢备份**：严禁随意清空 |
| `kb/.chats/` | 本地 SQLite (WAL) AI 多轮会话数据库 (`chat_history.sqlite3`) | **核心会话记录**：严禁删除或覆盖；升级时**绝对不可触碰** |
| `.env` | 本机配置与公司大模型 API Key（含 `.env.local`） | **敏感配置**：严禁打印完整密钥到聊天记录、日志或任何 Markdown 笔记；升级时**绝对不可覆盖** |
| `backend/`, `static/`, `frontend/`, `templates/`, `scripts/`, `*.py` | 程序引擎、预编译前端静态包、模板（含 `templates/书目与文献锚点卡片-模板.md`）与离线导入脚本（`scripts/import_book_pdf.py`） | 随新版 ZIP / 解压目录升级更新；升级会自动清理 `static/assets/` 中废弃的旧哈希文件 |

### 1.3 外部教材 / 论文 / 标准入库规范（v2.4）

1. **短论文、标准摘录、`.xlsx`/`.pdf` 报告**：直接拖入 AI Chat 输入框，由 AI 解析并自动将外部文献归类到 `kb/30-references/`；不要将外部文献混入 `kb/10-internal/`，后者仅用于严格的内部公司规则。
2. **整本数字化教材 / 数百页 PDF**：运行离线导入器（仅需本地 Python 与 `pypdf`，**零 LLM Token 消耗、不联网、不调用大模型**）：

```powershell
python scripts/import_book_pdf.py "D:\Books\Electrochemical_Systems.pdf" --title "Electrochemical Systems" --author "Newman & Balsara"
```

   导入器按 PDF 大纲/书签离线切分章节并写入 `kb/30-references/`，为正文注入 `[p.XX]` 页码锚点；FTS5 全文检索、AI 问答与 OpenCode MCP 可据此给出精确到页的引用。
3. **书目锚点卡片与别名保持**：整本 PDF 导入前可复制 `templates/书目与文献锚点卡片-模板.md`，登记书籍/论文元数据、核心章节目录与论点骨架，并在 frontmatter `aliases` 中填写稳定别名；完整 PDF 导入后保持同一组 `aliases`，所有既有别名入链会无缝保留、不会断链。

### 1.4 Chat 原生语义知识映射规范（v2.4）

1. **触发与输入**：用户在整页 AI 对话、侧边快问或知识库伴读输入框上传/拖入零散论文或文章 PDF（或粘贴摘录）。
2. **对照基准**：AI 将新笔记论点按条与以下来源逐条映射：
   - `kb/30-references/` 已导入的标杆书籍章节与论文（含 `> **[p.N]**` 页码锚点）；
   - `kb/00-public/` 公开机理文档与导读索引；
   - 库内已有相关论文/笔记。
3. **标准输出**：AI 在新笔记末尾写入标准 `## 权威知识映射` 小节，每条映射使用 7 个标准关系标签之一，并指向目标文档及 `#p.N` 页码锚点。
4. **自动聚合反链**：目标书籍章节与论文自动聚合类型化反向链接（typed backlinks）；**不得修改 `kb/00-public/` 只读文档，也不得改写导入源书籍的正文**。

| 标准关系标签 | 适用含义 |
| :--- | :--- |
| `印证` | 新笔记结论与目标文献一致，可相互佐证 |
| `补充拓展` | 在目标文献基础上补充新数据、方法或应用场景 |
| `修正/反例` | 与目标文献存在结论差异、限定条件或反例 |
| `工程落地` | 将理论/文献结论落到设计、工艺、测试或 BMS 参数 |
| `对比` | 不同材料体系、方法或工况的横向比较 |
| `引用参数` | 直接引用目标文献中的物理参数、方程或测试条件 |
| `关联` | 主题相关但非上述直接关系 |

5. **页码锚点跳转**：`#p.N` 指向目标章节正文中的 `> **[p.N]**` 页码锚点；在 Web 阅读器与 AI 引用中点击（如 `目标文档标题#p.42`）即可跳转到对应原文页。
6. **锚点查询工具**：MCP 只读工具 `kb_find_anchors`（`mcp_server.py` Stdio 与 `POST /mcp` 通用）与 HTTP `GET /api/anchors`（`http://127.0.0.1:8765/api/anchors`）用于按文档、别名或页码查询锚点与类型化反链；两者均为只读操作，不触发写入或历史快照。

---

## 2. 环境前置要求与依赖分级

### 2.1 运行时要求（零编译 / 零 `.exe` / 零 Docker）

| 项目 | 最低要求 | 推荐 / 已验证版本 | 说明 |
| :--- | :--- | :--- | :--- |
| **操作系统** | Windows 10/11、macOS、Linux | Windows 11 (PowerShell) | 无需管理员权限，无需安装任何 `.exe` 桌面客户端 |
| **Python** | `>= 3.10` | `Python 3.12 / 3.13.2` | 核心运行环境；需确保支持 UTF-8 |
| **Node.js / npm** | **运行与部署不需要** | — | 前端开源栈（`Ant Design X` + `Vditor` 等）已在仓库 `static/` 预编译完毕，无需 `npm install`（仅二次修改 `frontend/` 源码时才需要） |
| **Docker / 外部数据库** | **不需要** | Python 内置 `sqlite3` | 直接使用标准库自带的 `sqlite3`（`WAL` 会话库 + `FTS5` C 级全文检索），零外部服务 |
| **网络访问** | 仅本机 `127.0.0.1` + 公司大模型内网网关 | 纯内网可离线运行 | Web 渲染零外网 CDN 依赖 |

### 2.2 Python 依赖分级说明（`requirements.txt`）

| 依赖包 | 版本要求 | 所属模块 | 缺失时的影响 |
| :--- | :--- | :--- | :--- |
| *(无第三方包)* | 仅标准库 | `mcp_server.py`、`upgrade_from_zip.py`、`kb_engine.py` | **仅需纯 Python 即可跑通 OpenCode `local` MCP 与安全 ZIP 升级** |
| `fastapi` | `>= 0.100.0` | Web 工作台后端 (`app.py` / `backend/`) | 必需：启动 Web 工作台 |
| `uvicorn` | `>= 0.23.0` | ASGI HTTP 服务器 | 必需：启动 Web 工作台 |
| `httpx` | `>= 0.25.0` | 异步流式调用公司大模型 API (`llm_client.py`) | 必需：AI 问答、附件分析与知识写入流式输出 |
| `openpyxl` | `>= 3.1.0` | AI 对话/伴读输入框本地解析 `.xlsx` 附件 | 可选：不装不影响 Web 浏览与 AI 问答，仅影响解析 Excel 附件 |
| `pypdf` | `>= 3.15.0` | AI 对话/伴读输入框本地解析 `.pdf` 附件，以及离线 PDF 教材导入器 `scripts/import_book_pdf.py` | 可选：不装不影响 Web 浏览与 AI 问答，仅影响解析 PDF 附件与导入整本 PDF 教材 |

---

## 3. AI 自动化部署标准流水线（Step-by-Step SOP）

当用户要求部署本项目时，请**严格按以下 6 步顺序执行**，每一步都必须用真实命令输出验证结果。

### Step 1：确认项目目录与 Python 绝对路径
1. 检查当前目录是否包含 `app.py`、`kb_engine.py`、`mcp_server.py`、`requirements.txt`、`scripts/import_book_pdf.py`、`kb/00-public/`。
   - 若用户刚下载了 `battery-kb-kit-main.zip` 且仍留在 `Downloads` 或临时目录，建议先解压并移动到固定工作目录（例如 `D:\work\battery-kb-kit`，避免路径过深或临时文件夹被清理）。
2. 运行以下检查命令并记录 **`PYTHON_EXE` 的绝对路径**（后续配置 OpenCode MCP 必须使用绝对路径，防止 GUI 环境找不到 `python`）：

```powershell
python --version
python -c "import sys; print('PYTHON_EXE=' + sys.executable)"
```

> 若系统存在多个 Python 或虚拟环境（如 `.venv` / conda），优先选用已安装好业务依赖的那个解释器路径。

### Step 2：检查并安装 Python 依赖
1. **先探测已安装依赖**（企业电脑往往已装过部分包，避免盲目重装）：

```powershell
python -c "
for pkg in ('fastapi', 'uvicorn', 'httpx', 'openpyxl', 'pypdf'):
    try:
        __import__(pkg)
        print(f'[OK] {pkg}')
    except ImportError:
        print(f'[MISSING] {pkg}')
"
```

2. 若有 `[MISSING]` 包，执行安装（会默认走公司本机已配置的 pip 源 / 内网 PyPI 镜像）：

```powershell
python -m pip install -r requirements.txt
```

- **若公司镜像提示权限不足**：改用 `python -m pip install --user -r requirements.txt`；
- **若提示内网镜像证书不被信任**：询问用户公司 PyPI 镜像域名并附加 `--trusted-host <mirror-host>`；
- **若公司隔离虚拟环境更稳妥**：可先创建 `python -m venv .venv` 再使用 `.venv\Scripts\python.exe -m pip install -r requirements.txt`（记住同步把 `.venv\Scripts\python.exe` 填入 Step 5 的 OpenCode MCP 配置）。

### Step 3：初始化并配置 `.env`
1. 若根目录尚无 `.env`，从模板复制（**如果 `.env` 已存在，严禁覆盖**）：

```powershell
if (!(Test-Path .env)) { Copy-Item .env.example .env }
```

2. **询问用户**以下公司大模型接入信息（严禁编造），再写入 `.env`：
   - `LLM_BASE_URL`（必填）：公司 OpenAI 兼容网关地址（支持填到 `/v1` 或完整 `/v1/chat/completions`，程序会自动规范化）
   - `LLM_API_KEY`（必填）：公司大模型 Token / API Key
   - `LLM_MODEL`（必填）：模型名称（按公司网关实际可用的模型名填写）
   - 如用户暂不配置大模型，也可保留占位值先启动——**知识库浏览、编辑、搜索、双链、图谱、历史回滚和 OpenCode MCP 均可独立正常运行**。

#### `.env` 全量环境变量说明表

| 变量名 | 默认值 | 必填 | 作用与企业内网适配说明 |
| :--- | :--- | :---: | :--- |
| `KB_HOST` | `127.0.0.1` | 否 | 监听地址；安全起见保持本机回环 `127.0.0.1` |
| `KB_PORT` | `8765` | 否 | 监听端口；若端口被占用可改为 `8766` 等（`start.bat` 会自动读取） |
| `LLM_BASE_URL` | *(空)* | 用 AI 时必填 | 公司大模型接口地址（支持 OpenAI 兼容协议） |
| `LLM_API_KEY` | *(空)* | 用 AI 时必填 | 接口鉴权密钥（**仅存本机 `.env`，严禁外泄**） |
| `LLM_MODEL` | *(空)* | 用 AI 时必填 | 默认主对话、附件分析与知识整理模型名 |
| `LLM_MODELS` | *(空，自动拉 `/v1/models`)* | 否 | 逗号分隔的预设可选模型列表（当网关未开放 `/v1/models` 时供前端下拉切换兜底） |
| `LLM_ROUTER_MODEL` | *(空，自动选快模型)* | 否 | 全库检索路由选文档用的轻量模型名（避免用慢推理模型做路由） |
| `LLM_AUTH_HEADER` | `Authorization` | 否 | 鉴权请求头名称；部分企业网关使用 `api-key` 或 `X-API-Key` |
| `LLM_AUTH_PREFIX` | `Bearer` | 否 | 鉴权值前缀；若网关不需要 `Bearer ` 前缀则设为空值 `LLM_AUTH_PREFIX=` |
| `LLM_EXTRA_HEADERS_JSON` | `{}` | 否 | 额外自定义请求头 JSON，如 `{"X-App-Id":"xxx","X-Tenant":"yyy"}` |
| `LLM_TEMPERATURE` | `0.2` | 否 | 生成温度（默认偏严谨，适合工程问答） |
| `LLM_TIMEOUT_SEC` | `120` | 否 | 流式响应超时秒数 |
| `LLM_SSL_VERIFY` | `true` | 否 | 企业内网使用自签 HTTPS 证书报 SSL 错误时改为 `false` |
| `LLM_TRUST_ENV` | `true` | 否 | 若系统环境变量 `HTTP_PROXY/HTTPS_PROXY` 劫持内网大模型请求，改为 `false` |

> 注：`.env` 每次请求动态读取，修改保存后**无需重启 `app.py` 即刻生效**（仅修改 `KB_HOST`/`KB_PORT` 需重启）。

### Step 4：启动 Web 服务与接口健康验收
1. 启动服务：
   - 命令行：`python app.py`（后台或独立终端窗口运行）
   - Windows 一键方式：双击根目录 `start.bat`（自动读取 `.env` 端口、拉起服务并打开浏览器）
   - 首次启动会自动将 `templates/` 中 8 份受控的内部业务/课题/文献留白模板复制到空的 `kb/10-internal/`、`kb/20-projects/`、`kb/30-references/`、`kb/99-inbox/`（已有文件不会被覆盖）；`templates/书目与文献锚点卡片-模板.md` 作为书目锚点参考模板按需手动复制。
2. 执行健康检查（PowerShell）：

```powershell
# 1) 检查服务存活、文档数与大模型配置状态
Invoke-RestMethod -Uri "http://127.0.0.1:8765/api/health"

# 2) 若已配置 .env 大模型，检查公司网关连通性（注意写接口必须携带 X-CellKB-Client: 1）
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:8765/api/llm/test" `
  -Headers @{ "X-CellKB-Client" = "1" } -ContentType "application/json" -Body "{}"
```

预期返回：`ok: true`、`docs >= 24`（`kb/00-public/` 在 v2.4 仍含 24 篇基础文档；健康检查 `version` 字段以接口实际返回为准）。

### Step 5：配置并验证 OpenCode MCP（强烈推荐 `local` Stdio 模式）
1. 先执行 **1 条命令烟雾测试**，确认 `mcp_server.py` 在当前环境零报错输出标准 JSON-RPC（返回 10 个工具）：

```powershell
'{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}
{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' | python mcp_server.py
```

预期输出两行纯 JSON：第 1 行包含 `"serverInfo"`（`name` 为 `"cell-kb-mcp"`，`version` 以实际输出为准）；第 2 行包含 10 个工具（`kb_get_index`, `kb_search`, `kb_read_doc`, `kb_resolve_link`, `kb_create_note`, `kb_append_section`, `kb_edit_note`, `kb_rename_note`, `kb_list_history`, `kb_find_anchors`）。

2. 将 MCP 配置写入用户的 OpenCode 配置文件（先查找用户本机现有的 `opencode.json` / `~/.config/opencode/opencode.json` / 项目根目录 `opencode.json`，**合并写入 `mcp` 字段，切勿覆盖用户原有配置**）。
   - **关键细节**：`command` 数组中建议填 Step 1 获取到的**绝对路径**，且 Windows 路径在 JSON 中统一用正斜杠 `/`（如 `D:/work/battery-kb-kit/mcp_server.py`），避免 `\` 转义错误。

- **OpenCode V2 格式（`mcp.servers` + `"disabled": false`）**：
```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "servers": {
      "cell-kb": {
        "type": "local",
        "command": [
          "C:/Python313/python.exe",
          "D:/work/battery-kb-kit/mcp_server.py"
        ],
        "disabled": false
      }
    }
  }
}
```

- **OpenCode V1 兼容格式（`mcp.<name>` + `"enabled": true`）**：
```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "cell-kb": {
      "type": "local",
      "command": [
        "C:/Python313/python.exe",
        "D:/work/battery-kb-kit/mcp_server.py"
      ],
      "enabled": true
    }
  }
}
```

- **备选：`remote` Streamable HTTP 模式**（需保持 `python app.py` 在后台运行）：
```json
{
  "cell-kb": {
    "type": "remote",
    "url": "http://127.0.0.1:8765/mcp"
  }
}
```

### Step 6：向用户汇报验收结果清单
部署完成后，请向用户逐项汇报以下 6 项状态：
1. 项目安装路径与 Python 解释器版本/路径
2. 5 项 Python 依赖安装状态（标注可选包 `openpyxl`/`pypdf` 是否就绪）
3. Web 服务状态与访问地址（如 `http://127.0.0.1:8765`）及加载文档总数
4. `.env` 大模型连通性测试结果（通过 / 待用户补充密钥）
5. OpenCode MCP 配置文件路径及 Stdio 10 工具自检结果
6. 提醒用户后续升级时使用 `python upgrade_from_zip.py`（支持 `.zip` 或手动解压目录，自动清理 `static/assets/` 旧哈希文件并严格保护内部资料与 `kb/30-references/` 本地文献库）

---

## 4. 后续下载新 ZIP / 手动解压目录安全升级指南（兼容企业透明加密，零数据丢失）

当外网仓库更新了新功能或更多电芯公开文档、用户重新下载了 `battery-kb-kit-main.zip` 时，**严禁直接整包覆盖或删除旧文件夹**。
考虑到部分企业电脑装有**文件透明加密软件（DLP）**（可能导致 Python `zipfile` 无法直接读取裸 `.zip`），`upgrade_from_zip.py` **同时支持直接传 `.zip` 文件 或「用户在系统资源管理器手动解压出来的文件夹」**；升级时还会**自动清理 `static/assets/` 中已被新版取代的旧哈希前端文件**，同时**严格保护 `.env` 与全部内部目录**：

### 首次过渡（若用户旧目录中尚无 `upgrade_from_zip.py`）
1. 将用户新下载解压的临时目录（如 `D:\Downloads\battery-kb-kit-main`）中的 `upgrade_from_zip.py` 复制到当前旧项目根目录；
2. 再执行下方的 `--dry-run` 预览与正式增量升级。

### 标准执行命令
```powershell
# 情况 A（推荐，兼容透明加密）：先右键手动解压到 Downloads\battery-kb-kit-main，再传文件夹路径
python upgrade_from_zip.py "D:\Downloads\battery-kb-kit-main" --dry-run
python upgrade_from_zip.py "D:\Downloads\battery-kb-kit-main"

# 情况 B（无加密拦截时）：直接传 .zip 压缩包路径
python upgrade_from_zip.py "D:\Downloads\battery-kb-kit-main.zip"
```

- **升级后收尾**：如提示 `requirements.txt` 有变更，补跑 `python -m pip install -r requirements.txt`；重启 `python app.py`，并提示用户在浏览器 `Ctrl+Shift+R` 强刷缓存。
- **脚本强制白名单更新**：`*.py`、`scripts/`（含 `scripts/import_book_pdf.py`）、`requirements.txt`、`start.bat`、`README.md`、`AGENTS.md`、`opencode.mcp.example.json`、`backend/`、`static/`（自动清理 `static/assets/` 中废弃的旧哈希资源）、`frontend/`（不含 `node_modules`）、`templates/`、`kb/00-public/`。
- **脚本强制黑名单保护（永不触碰）**：`.env`（含 `.env.local`）、`kb/10-internal/`、`kb/20-projects/`、`kb/30-references/`（本地私有教材/文献库）、`kb/99-inbox/`、`kb/.history/`、`kb/.trash/`、`kb/.chats/`（SQLite 聊天记录）、`kb/INDEX.md`、`.venv/`。

---

## 5. 常见故障排查决策树（Troubleshooting Matrix）

| 报错现象 / 症状 | 根因定位 | 标准解决方案 |
| :--- | :--- | :--- |
| 调用公司大模型报 `SSL: CERTIFICATE_VERIFY_FAILED` | 企业内网网关使用内部 CA 自签 HTTPS 证书 | 在 `.env` 中设置 `LLM_SSL_VERIFY=false`（无需重启服务） |
| 请求内网大模型超时、报 `502` / `ProxyError` | 系统全局代理劫持了内网域名 | 在 `.env` 中设置 `LLM_TRUST_ENV=false` |
| 公司大模型返回 `401 Unauthorized` | 网关鉴权头不是标准 `Authorization: Bearer` | 核对公司接口文档，调整 `.env` 的 `LLM_AUTH_HEADER`、`LLM_AUTH_PREFIX` 及 `LLM_EXTRA_HEADERS_JSON`；若响应体字段非标准 OpenAI 格式，按注释微调 `llm_client.py` |
| 启动 `python app.py` 报 `Address already in use` / `[WinError 10048]` | 8765 端口已被占用（可能已有旧实例在运行） | 修改 `.env` 中 `KB_PORT=8766` 后重启，或结束已有 `python app.py` 进程 |
| 用 `curl` / PowerShell 测 `POST /api/*` 返回 `403 缺少 X-CellKB-Client` | 触发本地 CSRF 安全中间件保护（正常设计） | 请求头补充 `X-CellKB-Client: 1`；`POST /mcp` 默认豁免该头 |
| OpenCode 提示 MCP 启动失败 / `ENOENT python` | OpenCode 子进程 PATH 中找不到 `python` | 将配置中的 `"python"` 替换为 `python -c "import sys; print(sys.executable)"` 输出的**绝对路径** |
| Windows 下前端页面空白或控制台报 JS MIME 错误 | Windows 注册表将 `.js` 错配为 `text/plain` | `backend/main.py` 已强制注册 `application/javascript`，确认正在运行新版 v2.4 `app.py` 并强刷浏览器缓存（`Ctrl+Shift+R`） |
| 在 AI 对话/伴读上传 `.xlsx` / `.pdf` 附件提示缺少 `openpyxl` 或 `pypdf` | 可选解析包未安装 | 运行 `python -m pip install openpyxl pypdf` 后无需重启即可重试 |
| 运行 `python scripts/import_book_pdf.py` 提示缺少 `pypdf` | 可选 PDF 解析包未安装 | 运行 `python -m pip install pypdf` 后重新执行导入命令 |
| `#p.N` 页码锚点跳转无响应或定位失败 | 目标笔记缺少对应 `> **[p.N]**` 页码锚点，或目标文档标题/别名无法解析 | 确认整本 PDF 已通过 `scripts/import_book_pdf.py` 导入并带页码锚点；核对目标文档标题/`aliases` 与页码；可用 `kb_find_anchors` 或 `GET /api/anchors` 检查锚点是否存在 |
| 上传论文后未生成 `## 权威知识映射` 或反链未聚合 | 未按 v2.4 语义映射规范触发，或未配置大模型 | 确认 `.env` 大模型可用；在对话中明确要求按 7 个标准关系标签生成 `## 权威知识映射` 并指向 `#p.N` 页码锚点；必要时用 `kb_find_anchors` / `GET /api/anchors` 核查反链 |
| 找不到独立的顶部栏文件导入入口 | v2.2 已将文件导入整合进 AI 聊天输入框 | 直接在 `💬 AI 对话` 或 `📖 知识库` 伴读悬浮窗输入框点击 📎 或拖入 `.xlsx / .pdf / .md / .csv / .txt` 文件；解析后可多轮分析并由 AI 自动分类生成写入提议 |
| 内部笔记想做本地版本备份（无 GitHub） | ZIP 解压目录默认不含 `.git` | 可在 `kb/10-internal` 与 `kb/20-projects` 内单独执行 `git init` 做本地提交或绑定公司内网 GitLab |

---

## 6. 日常使用 CELL·KB MCP 工具的最佳实践（供 OpenCode 参考）

1. **查资料先看索引**：优先调用 `kb_get_index` 或 `kb_search` 定位精确路径，再调用 `kb_read_doc` 读取全文。
2. **写入必须走内部区/文献区**：沉淀会议纪要、内部参数口径或实验结论时，只写 `10-internal/`、`20-projects/`（支持子目录如 `20-projects/快充硅碳项目`）或 `99-inbox/`；外部论文/标准/教材内容只写 `30-references/`；优先用 `kb_append_section` 增量追加，避免覆盖已有记录。
3. **修改安全网**：所有 MCP 写操作都会自动在 `kb/.history/` 生成旧版快照，可随时通过 `kb_list_history` 或知识库文档工具栏的历史快照按钮（支持预览与一键回滚）恢复。
4. **外部文献走 `30-references/`**：短论文/标准摘录拖入 AI Chat 由 AI 自动归入 `kb/30-references/`；整本教材用 `python scripts/import_book_pdf.py ...` 离线导入并生成 `[p.XX]` 页码锚点。检索与引用教材内容时优先利用 FTS5 与 MCP `kb_search` 的页码锚点做精确到页溯源，且绝不可将 `kb/30-references/` 内容提交到 GitHub。
5. **语义知识映射与锚点**：用户发送零散论文/文章后，按 1.4 规范生成标准 `## 权威知识映射`（仅使用 7 个标准关系标签），引用目标书籍章节/论文时携带 `#p.N` 页码锚点，不修改只读源书籍正文；目标文档自动聚合类型化反链。需要检索锚点或反链时调用只读工具 `kb_find_anchors` 或访问 `GET http://127.0.0.1:8765/api/anchors`。
