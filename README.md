# CELL·KB v2.4 — 电芯研发本地知识库与 AI Agent 工作台

> **外网预编译成熟开源栈 → 浏览器下载 ZIP 入内网 → 内网对话自动沉淀知识并接公司大模型与 OpenCode MCP（数据 100% 不出本机）**

一套专为**无桌面软件安装权限（禁 `.exe`）、无法直连 GitHub `git clone`、具备 Python 环境、可接公司内部大模型与 OpenCode** 的电芯研发工作站打造的轻量本地 Markdown 知识库工作台。

> 🤖 **给公司 AI 助手（OpenCode / Claude Code / Cursor 等）的快速入口**：
> 如果你准备直接让公司电脑上的 AI 帮你完成环境检查、依赖安装、`.env` 配置和 OpenCode MCP 接入，解压本项目后直接对 AI 说：
> **「请先阅读根目录的 `AGENTS.md`，按里面的标准流水线帮我把 CELL·KB 部署启动起来，并接入 OpenCode MCP。」**

---

## 一、核心特性

1. **全栈成熟开源引擎（外网预编译静态化，公司电脑零 `npm` / 零 `.exe` / 零 Docker）**：
   - **AI 对话架构**：采用开源 **`Ant Design X (@ant-design/x)`** + **`use-stick-to-bottom`**（流式输出防抢焦点滚动锁，上滑翻看历史零跳动 + 深度思考折叠面板）+ **动态 `/v1/models` 前端模型秒切**；
   - **知识库管理架构**：集成开源 **`Vditor` 编辑器**（全离线内置，支持所见即所得即时渲染 / `Ctrl+V` 贴图直传）+ **`Ant Design DirectoryTree`** 右键目录管理 + **`cmdk`**（快捷启动器风格全局搜索面板）+ **`d3-force`** 关系图谱；宽屏 `📖 知识库` 支持目录树与正文/大纲分栏阅读与编辑；
   - **后端与嵌入式 SQL 数据库**：`FastAPI` + `uvicorn` + `httpx` + Python 标准库内置 **`SQLite3`**（**`WAL` 模式持久化全部多轮 AI 会话历史**于 `kb/.chats/`，并启用 C 级 **`FTS5` 全文检索引擎**）；前端静态资源已在 `static/` 预编译完备，**公司电脑无需运行 `npm install`**。
2. **双视图精简 AI 工作台 + 对话驱动自动沉淀 + 数据永不丢失护栏**：
   - **一级双视图自由切换**：顶栏一键切换 **`💬 AI 对话`（整页多会话 Agent 界面）** 与 **`📖 知识库`（宽屏精读 + Vditor 编辑 + 大纲）**，两套视图共享同一套 SQLite 会话历史；文件导入统一整合进 AI 输入框，不再设置独立的导入入口；
   - **整页 `💬 AI 对话`**：支持历史会话全文搜索、置顶、重命名与新建；划选任意 AI 回复可 **「引用追问」**（将划选段落带入当前输入框继续追问）或 **「侧边快问」**（打开独立上下文的浮动支线窗口，不打断、不污染当前主对话，支持新建、切换历史与展开）；
   - **宽屏 `📖 知识库`**：右下角提供可拖拽、可缩放的 **`✦ 伴读 AI` 悬浮窗**，自动跟随当前文档绑定的会话（切换文档自动同步对应伴读记录），内置 **`+ 新对话`**、历史会话切换与 **`↗` 展开至整页 AI 对话**；关闭后收起为右下角 `伴读 AI` 悬浮按钮；
   - **统一附件入口 + 多轮分析 + 自动分类沉淀**：`.xlsx / .pdf / .md / .csv / .txt` 文件可直接在 AI 对话/伴读输入框点击 📎 上传，或拖拽到聊天窗口；解析后挂载到当前会话进行多轮分析，AI 会自动归类并生成知识库写入提议，目标目录为 `kb/10-internal/`、`kb/20-projects/`、`kb/30-references/` 或 `kb/99-inbox/`；外部论文/标准摘录会自动归入 `kb/30-references/`，保持 `kb/10-internal/` 只存放严格的内部公司口径（绝不改动 `kb/00-public/`）；
   - **精简写入确认卡与补充内部口径**：写入提议卡默认展示 AI 自动判定的目录/目标与正文预览，仅需时点击「修改分类/内容」展开编辑；整页 `💬 AI 对话` 还提供「免确认自动入库」开关。浏览公开文档时可点击 **`补充内部口径`**（或目录树右键「用 AI 补充内部口径」），打开伴读 AI 以引导式提示词口述或拖入资料，AI 自动整理并双链回写到内部笔记；
   - `kb/30-references/` 为**本地私有教材/文献库**（严格 `.gitignore`，并由 `upgrade_from_zip.py` 代码级保护），可安全存放从受版权保护的电化学教材、论文与已购买标准中摘录的章节或笔记，绝不上传 GitHub；
   - **离线 PDF 教材章节导入器** `scripts/import_book_pdf.py`：零 LLM Token 消耗，离线按 PDF 书签/大纲切分整本教材章节，并注入 `[p.XX]` 页码锚点，便于在 FTS5 全文检索、AI 问答与 OpenCode MCP 中做精确到页的引用；
   - **v2.4 Chat 原生语义知识映射**：在任意 AI 对话/伴读输入框发送零散论文或文章 PDF，AI 自动将文中论点逐条对照 `30-references/` 标杆书籍、`00-public/` 机理文档与库内已有论文，在新笔记中写入标准 `## 权威知识映射` 小节；目标书籍章节与论文自动聚合类型化反向链接，全程不修改只读源书籍；
   - **7 类标准关系标签与 `#p.N` 页码锚点**：映射条目统一使用 `印证` / `补充拓展` / `修正/反例` / `工程落地` / `对比` / `引用参数` / `关联`；支持以 `#p.N` 页码锚点直接跳转到目标章节的 `> **[p.N]**` 原文页；新增 MCP 只读工具 `kb_find_anchors` 与 HTTP `GET /api/anchors` 查询页码锚点与类型化反链；
   - `kb/00-public/` 内置 **24 篇有来源依据的公开基础文档**（含同行评审的 PyBaMM 电芯物理参数基准 `Chen2020`/`Prada2013`/`OKane2022`/`MolicelP45B`、教材章节方程索引、经核验的全球电池标准 `GB 38031`/`GB 44240-2024`/`GB/T 36276-2023`/`UL 9540A`/`EU 2023/1542`，以及规范的 `CC BY 4.0` 与 `BSD-3-Clause` 开源归属声明；另含 100% SOC 满充阳极界面缺陷图谱与 2 幅离线矢量图），默认只读保护；内部修改自动在 `kb/.history/` 保留 20 版快照，删除软移入 `kb/.trash/`。

---

## 二、v2.4 五目录知识架构、权威资料入库与语义知识映射

### 1. 五目录知识架构

| 目录 | 定位与内容 | 版本控制与升级保护 |
| :--- | :--- | :--- |
| `kb/00-public/` | 公开电芯机理骨架与权威基础文档（v2.4 共 **24 篇**），含 PyBaMM 参数基准、教材章节方程索引、免费开放获取/公有领域标杆书籍与官方手册导读清单、全球电池标准与开源归属声明 | **只读区**，随 ZIP 升级更新，日常 AI 写入严禁修改 |
| `kb/10-internal/` | 严格的公司内部业务口径、术语、系统规则与内部模板（**仅放内部资料**） | 本地私有，`.gitignore` 排除，升级**绝对不覆盖** |
| `kb/20-projects/` | 研发项目与课题档案（支持子目录） | 本地私有，`.gitignore` 排除，升级**绝对不覆盖** |
| `kb/30-references/` | **本地私有教材/文献库**：受版权保护的电化学教材章节、论文、已购买标准摘录与本地笔记 | **严格 `.gitignore`，永不进入 GitHub**；由 `upgrade_from_zip.py` 列入受保护列表，升级**绝对不覆盖** |
| `kb/99-inbox/` | 收件箱 / 临时碎片 | 本地私有，`.gitignore` 排除，升级**绝对不覆盖** |

> `kb/.history/`、`kb/.trash/`、`kb/.chats/` 等本地快照、回收站与会话数据库同样严格本地私有。`kb/30-references/` 的本地私有设计，让用户可放心在受限内网保存从受版权保护教材、论文和已购买标准中提取的章节与笔记，而不必担心泄漏到 GitHub。

### 2. 两种外部书籍 / 论文 / 标准入库方式

1. **短论文、标准摘录或 `.xlsx` / `.pdf` 报告**：直接拖入 AI Chat 输入框（整页 `💬 AI 对话`、侧边快问或 `✦ 伴读 AI` 均可）即可解析并多轮问答；AI 会自动将外部文献归类到 `kb/30-references/`，保持 `kb/10-internal/` 干净，仅用于严格的内部公司规则。
2. **整本数字化教材 / 数百页 PDF**：使用离线 PDF 教材章节导入器（零 LLM Token 消耗，不联网、不经过大模型）：

```powershell
python scripts/import_book_pdf.py "D:\Books\Electrochemical_Systems.pdf" --title "Electrochemical Systems" --author "Newman & Balsara"
```

   导入器按 PDF 大纲/书签离线切分章节并写入 `kb/30-references/`，为每章注入 `[p.XX]` 页码锚点；这些页码锚点会进入 FTS5 全文检索、AI 问答与 OpenCode MCP，用于精确到页的引用与溯源。

   可先复制 `templates/书目与文献锚点卡片-模板.md` 建立书目锚点卡片并登记稳定 `aliases`（其他笔记即可通过别名双链入链）；完整 PDF 导入后保持同一组 `aliases`，所有既有入链会无缝保留、不会断链。

### 3. v2.4 Chat 原生语义知识映射（`## 权威知识映射`）

1. **在 Chat 发送材料**：在整页 `💬 AI 对话`、侧边快问或 `✦ 伴读 AI` 输入框上传/拖入任意零散论文或文章 PDF（也可直接粘贴摘录）。
2. **自动对照全库**：AI 将文中论点逐条对照 `kb/30-references/` 的标杆书籍章节、`kb/00-public/` 的机理文档以及库内已有论文。
3. **写入标准映射小节**：AI 在新笔记中写入标准 `## 权威知识映射` 小节，每条映射使用下列 7 个标准关系标签之一，并指向目标章节/论文（可带 `#p.N` 页码锚点）。
4. **自动聚合类型化反链**：目标书籍章节与论文自动聚合带关系标签的反向链接（typed backlinks），无需修改只读源书籍（`kb/00-public/` 与导入的原书章节正文保持不动）。

| 标准关系标签 | 适用含义 |
| :--- | :--- |
| `印证` | 新笔记结论与目标文献一致，可相互佐证 |
| `补充拓展` | 在目标文献基础上补充新数据、方法或应用场景 |
| `修正/反例` | 与目标文献存在结论差异、限定条件或反例 |
| `工程落地` | 将理论/文献结论落到设计、工艺、测试或 BMS 参数 |
| `对比` | 不同材料体系、方法或工况的横向比较 |
| `引用参数` | 直接引用目标文献中的物理参数、方程或测试条件 |
| `关联` | 主题相关但非上述直接关系 |

映射条目示例（`#p.N` 可在阅读器中跳转到目标章节的 `> **[p.N]**` 原文页）：

```markdown
## 权威知识映射

- **[印证]** [[目标章节标题#p.48]]（p.48）：说明本笔记哪条结论与原文一致
- **[引用参数]** [[目标论文或章节标题#关键参数小节]]：列出引用的物理参数、方程或测试条件
```

查询页码锚点与类型化反链：OpenCode MCP 使用只读工具 `kb_find_anchors`；Web 服务提供 `GET /api/anchors`（返回锚点及关联关系，供调试与外部工具集成）。

### 4. v2.3–v2.4 权威知识来源

`kb/00-public/` 当前随仓库提供 **24 篇有来源依据的基础文档**，重点新增/强化：

- **PyBaMM 电芯物理参数基准**：同行评审的 `Chen2020`、`Prada2013`、`OKane2022`、`MolicelP45B` 等参数集；
- **教材章节方程索引**：汇总核心电化学教材的章节方程与定义索引，便于公式溯源；
- **免费开放获取 / 公有领域数字化标杆书籍与官方手册**：`电化学经典教材与权威文献导读索引` 已整理 MIT 10.626、RWTH Aachen PEM × VDMA 制造工艺、USABC/DOE/INL 测试手册、Sandia 储能手册、Argonne BatPaC、UCCS ECE 5710/5720、Springer Open 与 DOAB/MDPI 开放获取书籍清单，均可直接离线导入 `kb/30-references/`；
- **经核验的全球电池标准**：涵盖 `GB 38031`、`GB 44240-2024`、`GB/T 36276-2023`、`UL 9540A`、`EU 2023/1542` 等标准要求与试验方法；
- **开源归属合规**：相关开源模型与代码内容保留 `CC BY 4.0` 与 `BSD-3-Clause` 许可归属声明。

---

## 三、运行环境要求一览

| 项目 | 要求 | 说明 |
| :--- | :--- | :--- |
| **操作系统** | Windows 10/11（主力验证）、macOS、Linux | 无需管理员权限，无需任何 `.exe` 安装包 |
| **Python** | `Python >= 3.10`（已在 `3.12` / `3.13.2` 验证） | 核心运行时 |
| **Node.js / npm** | **不需要** | 前端零编译构建 |
| **Web 核心 Python 包** | `fastapi>=0.100.0`, `uvicorn>=0.23.0`, `httpx>=0.25.0` | 运行 Web 工作台与流式 AI 助手必需 |
| **对话附件与教材解析可选包** | `openpyxl>=3.1.0`, `pypdf>=3.15.0` | AI 对话/伴读输入框解析 `.xlsx`/`.pdf` 附件，以及运行 `python scripts/import_book_pdf.py` 导入整本 PDF 教材时需要；`.md`/`.csv`/`.txt` 纯文本解析无需额外依赖 |
| **OpenCode `local` MCP** | **零第三方包（纯标准库）** | 即使不装上述 pip 包，`mcp_server.py` 也能独立运行 |
| **网络边界** | 仅本机 `127.0.0.1` + 公司大模型内网网关 | 零外网 CDN 依赖，全部内部资料不出本机 |

---

## 四、快速部署指南（推荐方式一：浏览器下载 ZIP）

### 方式一：下载 ZIP 包部署（适用于无法 `git clone` GitHub 的公司电脑）

#### 第 1 步：下载并解压到固定目录
1. 用浏览器打开公开仓库或直接下载最新版压缩包：
   - 仓库主页：`https://github.com/Galusi/battery-kb-kit`
   - 直链 ZIP：`https://github.com/Galusi/battery-kb-kit/archive/refs/heads/main.zip`
2. 将压缩包解压到一个**固定且路径简短的本地目录**（例如 `D:\work\battery-kb-kit`，建议把解压出来的 `battery-kb-kit-main` 改名为 `battery-kb-kit`，不要直接放在临时目录中运行）。

> **省心做法**：解压后直接在 OpenCode 中打开该目录，对 AI 说「按 `AGENTS.md` 帮我部署并配置好 MCP」，下面第 2~4 步可全由公司 AI 自动完成。

#### 第 2 步：检查环境并安装依赖
在项目根目录打开 PowerShell：

```powershell
# 1. 检查 Python 版本与绝对路径（记住输出路径，配置 OpenCode MCP 会用到）
python --version
python -c "import sys; print(sys.executable)"

# 2. 检测已有依赖，缺失则安装（自动走本机已配好的公司 PyPI 镜像）
python -m pip install -r requirements.txt
```

> 若提示权限受限可改用 `python -m pip install --user -r requirements.txt`。

#### 第 3 步：配置公司大模型 `.env`
```powershell
Copy-Item .env.example .env
```

用记事本或 VS Code 打开 `.env`，按公司实际大模型网关填写（**若暂不配置大模型，可直接跳过本步先用知识库阅读、编辑与 OpenCode MCP**）：

| 变量名 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `KB_HOST` / `KB_PORT` | `127.0.0.1` / `8765` | 本机回环地址与端口（冲突时可改 `8766`） |
| `LLM_BASE_URL` | *(必填)* | 公司 OpenAI 兼容网关地址（填到 `/v1` 或 `/v1/chat/completions` 均可） |
| `LLM_API_KEY` | *(必填)* | 公司大模型 Token（仅存本机 `.env`） |
| `LLM_MODEL` | *(必填)* | 主对话与知识整理/附件分析模型名 |
| `LLM_ROUTER_MODEL` | *(可选)* | 全库路由选篇用轻量模型（留空则复用主模型） |
| `LLM_AUTH_HEADER` / `LLM_AUTH_PREFIX` | `Authorization` / `Bearer` | 非标准网关可改为 `api-key` + 空前缀 |
| `LLM_EXTRA_HEADERS_JSON` | `{}` | 额外请求头 JSON，如 `{"X-App-Id":"xxx"}` |
| `LLM_SSL_VERIFY` | `true` | 公司内网自签 HTTPS 证书报错时改为 `false` |
| `LLM_TRUST_ENV` | `true` | 系统代理劫持内网网关导致超时/502 时改为 `false` |

> `.env` 修改保存后**无需重启服务即刻生效**（仅修改端口需重启）。

#### 第 4 步：启动本地工作台并验收
- **Windows 一键启动**：直接双击根目录 **`start.bat`**（自动读取 `.env` 端口、拉起服务并弹出浏览器）；
- **命令行启动**：`python app.py`
- 浏览器访问 **`http://127.0.0.1:8765`**。若已配置大模型，可按 `AGENTS.md` Step 4 的健康检查命令验证 `/api/llm/test` 连通性（写接口需携带 `X-CellKB-Client: 1`）。

---

### 方式二：Git 只读单向克隆（可选，适用于支持 `git clone` 的环境）

```powershell
git clone https://github.com/Galusi/battery-kb-kit.git battery-kb-kit
cd battery-kb-kit
# 安全防呆：物理锁死向 GitHub 推送的通道
git remote set-url --push origin no_push
```

---

## 五、接入 OpenCode（标准 MCP 读写，10 大工具）

本项目内置 **Stdio (`mcp_server.py`，纯标准库零依赖 + 防 stdout 污染加固)** 与 **Streamable HTTP (`POST /mcp`)** 两种标准 MCP 形态，完整模板见 `opencode.mcp.example.json`。

建议在 `command` 中填入 **`python` 与 `mcp_server.py` 的绝对路径**（JSON 中统一用正斜杠 `/` 避免反斜杠转义问题）：

- **OpenCode V2（推荐，`mcp.servers` + `"disabled": false`）**：
  ```json
  {
    "$schema": "https://opencode.ai/config.json",
    "mcp": {
      "servers": {
        "cell-kb": {
          "type": "local",
          "command": ["C:/Python313/python.exe", "D:/work/battery-kb-kit/mcp_server.py"],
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
        "command": ["C:/Python313/python.exe", "D:/work/battery-kb-kit/mcp_server.py"],
        "enabled": true
      }
    }
  }
  ```
- **备选：`remote`（Streamable HTTP 模式，复用 `python app.py`）**：
  将配置改为 `"type": "remote", "url": "http://127.0.0.1:8765/mcp"` 即可。

**一键验证 MCP 管道是否健康（PowerShell）**：
```powershell
'{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}
{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}' | python mcp_server.py
```

> **安全护栏**：MCP 写工具（`kb_create_note` / `kb_append_section` / `kb_edit_note` / `kb_rename_note`）在代码层强制锁定仅允许修改 `10-internal/`、`20-projects/`（支持子目录）、`99-inbox/`，严禁改动 `00-public/`；修改前自动保存本地快照（可通过 `kb_list_history` 查看）；OpenCode 写入后，浏览器工作台 3 秒内自动热同步。

> **v2.4 新增只读锚点工具**：`kb_find_anchors`（Stdio / HTTP MCP 通用）与 `GET http://127.0.0.1:8765/api/anchors` 可按文档、别名或页码检索 `#p.N` 页码锚点及 `## 权威知识映射` 聚合的类型化反链。

---

## 六、后续优雅升级方式（兼容企业透明加密，100% 不丢内部笔记、文献库与会话库）

当仓库发布了新功能或新的电芯公开文档时，**千万不要删除旧文件夹，也不要手工全选直接覆盖旧目录**（容易覆盖层级或误删 `.env` / 内部笔记）。

考虑到企业终端透明加密软件（DLP）可能导致 Python 无法直接读取裸 `.zip`，`upgrade_from_zip.py` **同时支持传入「手动解压出来的文件夹」或 `.zip` 压缩包**；升级时会**自动清理 `static/assets/` 中已被新版取代的旧哈希前端文件**，同时**严格保护 `.env` 与全部内部目录**：

### 1. 首次过渡升级（如果旧项目根目录里还没有 `upgrade_from_zip.py`）
1. 浏览器下载最新压缩包：`https://github.com/Galusi/battery-kb-kit/archive/refs/heads/main.zip`
2. 用系统右键或公司允许的解压工具，解压到一个**临时目录**（如 `D:\Downloads\battery-kb-kit-main`）；
3. 先把新解压目录里的 **`upgrade_from_zip.py`** 单独复制到你**现有的旧项目根目录**中；
4. 在旧项目根目录执行下方第 2 步的命令即可。

### 2. 日常安全增量升级（已有 `upgrade_from_zip.py` 时，2 行命令搞定）
```powershell
# 推荐（完美绕开企业透明加密）：先右键把新下载的 zip 解压成临时文件夹，再传文件夹路径：
python upgrade_from_zip.py "D:\Downloads\battery-kb-kit-main" --dry-run
python upgrade_from_zip.py "D:\Downloads\battery-kb-kit-main"

# 若无透明加密拦截，也可直接传 .zip：
python upgrade_from_zip.py "D:\Downloads\battery-kb-kit-main.zip"
```

### 3. 升级完成后
1. 若终端提示 `requirements.txt` 有变化，补跑一次 `python -m pip install -r requirements.txt`；
2. 重启 `python app.py`（或重新双击 `start.bat`），并在浏览器按 **`Ctrl+Shift+R`** 强刷缓存加载新版前端；
3. 删除下载目录里用完的临时解压文件夹即可。

- **仅白名单更新**：程序代码、`scripts/`（含离线 PDF 教材导入器 `scripts/import_book_pdf.py`）、`backend/`、`static/`（含预编译前端，升级时自动清理 `static/assets/` 中旧版残留哈希文件）、`frontend/`、`templates/`、`kb/00-public/`、`README.md`、`AGENTS.md`；
- **代码级绝对保护**：`.env`（含 `.env.local`）、`kb/10-internal/`、`kb/20-projects/`、**`kb/30-references/`（本地私有教材/文献库）**、`kb/99-inbox/`、`kb/.history/`、`kb/.trash/`、**`kb/.chats/`（SQLite 历史聊天记录）** 与 `kb/INDEX.md` **100% 原封不动**。

> 若此前通过 `git clone` 安装，直接运行 `git pull` 即可（同样完全不触碰内部区与 `.env`）。

---

## 七、内部笔记独立本地备份（可选绑定公司内网 GitLab）

无论你采用 ZIP 部署还是 Git 部署，都可以在内部业务目录中建立独立的本地 Git 仓库做长期版本备份或推送至公司内网 GitLab：

```powershell
cd kb/10-internal
git init && git add . && git commit -m "init internal kb"
# 可选：绑定公司内网私有 GitLab 实现跨机同步备份
git remote add origin http://your-intranet-gitlab/team/cell-kb-internal.git && git push -u origin main
```

---

## 八、详细排错与自动化运维手册

完整的环境变量细节、企业内网代理/自签证书排错表、OpenCode 接入校验与 AI 托管部署 SOP，请查阅根目录的 **[`AGENTS.md`](./AGENTS.md)**。
