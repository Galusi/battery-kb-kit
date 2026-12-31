# CELL·KB v2.0 — 电芯研发本地知识库与流式 AI 工作台

> **外网造骨架与引擎 → 浏览器下载 ZIP（或单向 `git pull`）入内网 → 内网填业务并接公司大模型与 OpenCode MCP（数据 100% 不出本机）**

一套专为**无桌面软件安装权限（禁 `.exe`）、无法直连 GitHub `git clone`、具备 Python 环境、可接公司内部大模型与 OpenCode** 的电芯研发工作站打造的轻量本地 Markdown 知识库工作台。

> 🤖 **给公司 AI 助手（OpenCode / Claude Code / Cursor 等）的快速入口**：
> 如果你准备直接让公司电脑上的 AI 帮你完成环境检查、依赖安装、`.env` 配置和 OpenCode MCP 接入，解压本项目后直接对 AI 说：
> **「请先阅读根目录的 `AGENTS.md`，按里面的标准流水线帮我把 CELL·KB 部署启动起来，并接入 OpenCode MCP。」**

---

## 一、核心特性

1. **轻量纯本地 FastAPI 异步引擎（零构建 / 零 Docker / 零数据库）**：
   - 基于 `FastAPI` + `uvicorn` + `httpx` 非阻塞异步流式架构，内置 `openpyxl` / `pypdf` 本地文档解析，无需安装 `.exe` 桌面客户端，也**无需 Node.js / `npm install`**；
   - 前端 Markdown（`marked`）、数学公式（`KaTeX` + 全部本地 `.woff2` 字体）、架构图（`Mermaid`）100% 离线内置于 `static/vendor/`，纯内网断外网也能秒开；
   - `mcp_server.py`（OpenCode Stdio MCP）与 `upgrade_from_zip.py`（安全升级工具）**零第三方依赖**，仅凭 Python 标准库即可独立运行。
2. **内外物理隔离与数据永不丢失护栏**：
   - `kb/00-public/`：**21 篇公开电芯原理骨架**（材料电化学、结构与设计耦合矩阵、制造工艺与 **100% SOC 满充阳极界面缺陷图谱 + 2 幅离线矢量示意图**、测试国标与 BMS 参数体系、P2D/PyBaMM 仿真与 AI 范式），服务端默认只读保护；
   - `kb/10-internal/`、`kb/20-projects/`、`kb/99-inbox/`：首次启动自动由 `templates/` 生成 **7 份内部业务与项目课题留白模板**，仅存本机；
   - **本地版本快照与安全重构**：修改/追加内部笔记自动在 `kb/.history/` 保留最近 **20 个历史版本**（前端一键预览对比与回滚）；删除操作软移入 `kb/.trash/`；重命名/移动内部笔记自动同步重构全库内部 `[[双链]]`；编辑器支持 **`Ctrl+V` 直接粘贴金相/拆解截图**落盘本地 `assets/`。
3. **类 Obsidian 精读体验 + 桌面并排分屏**：
   - 三栏可拖拽分栏器 + `≤1120px` 半屏抽屉响应式（方便与 OpenCode 左右并排使用）；
   - `Ctrl+K` / `⌘K` 全文/别名检索、`[[双链]]` 跳转、浏览器前进/后退历史栈、文末反向链接、交互式力导向知识图谱（静止自动休眠 0% CPU）、右侧大纲 TOC 与分屏编辑滚动同步。
4. **公司大模型三模式 SSE 流式工作台 + 9 工具 OpenCode MCP**：
   - **全库智能路由（`kb`）** / **极速本地检索（`bm25`）** / **当前文档伴读与划词追问（`doc`）** 三模式自由切换，配合 `##` 章节级智能截取与思考模型 `reasoning_content` 展示；
   - **AI 整理箱（LLM Wiki）**：粘贴零散记录或本地导入 `.xlsx` / `.pdf`（15MB 上限保护），流式编译为规范 Markdown + `[[双链]]`，写入前自动检测同名冲突防误覆写。

---

## 二、运行环境要求一览

| 项目 | 要求 | 说明 |
| :--- | :--- | :--- |
| **操作系统** | Windows 10/11（主力验证）、macOS、Linux | 无需管理员权限，无需任何 `.exe` 安装包 |
| **Python** | `Python >= 3.10`（已在 `3.12` / `3.13.2` 验证） | 核心运行时 |
| **Node.js / npm** | **不需要** | 前端零编译构建 |
| **Web 核心 Python 包** | `fastapi>=0.100.0`, `uvicorn>=0.23.0`, `httpx>=0.25.0` | 运行 Web 工作台与流式 AI 助手必需 |
| **文档导入可选包** | `openpyxl>=3.1.0`, `pypdf>=3.15.0` | 仅 AI 整理箱导入 `.xlsx`/`.pdf` 时需要 |
| **OpenCode `local` MCP** | **零第三方包（纯标准库）** | 即使不装上述 pip 包，`mcp_server.py` 也能独立运行 |
| **网络边界** | 仅本机 `127.0.0.1` + 公司大模型内网网关 | 零外网 CDN 依赖，全部内部资料不出本机 |

---

## 三、快速部署指南（推荐方式一：浏览器下载 ZIP）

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
| `LLM_MODEL` | *(必填)* | 主对话与整理模型名 |
| `LLM_ROUTER_MODEL` | *(可选)* | 全库路由选篇用轻量模型（留空则复用主模型） |
| `LLM_AUTH_HEADER` / `LLM_AUTH_PREFIX` | `Authorization` / `Bearer` | 非标准网关可改为 `api-key` + 空前缀 |
| `LLM_EXTRA_HEADERS_JSON` | `{}` | 额外请求头 JSON，如 `{"X-App-Id":"xxx"}` |
| `LLM_SSL_VERIFY` | `true` | 公司内网自签 HTTPS 证书报错时改为 `false` |
| `LLM_TRUST_ENV` | `true` | 系统代理劫持内网网关导致超时/502 时改为 `false` |

> `.env` 修改保存后**无需重启服务即刻生效**（仅修改端口需重启）。

#### 第 4 步：启动本地工作台并验收
- **Windows 一键启动**：直接双击根目录 **`start.bat`**（自动读取 `.env` 端口、拉起服务并弹出浏览器）；
- **命令行启动**：`python app.py`
- 浏览器访问 **`http://127.0.0.1:8765`**。若已配置大模型，可点击右上角「测接口」验证流式连通性。

---

### 方式二：Git 只读单向克隆（可选，适用于支持 `git clone` 的环境）

```powershell
git clone https://github.com/Galusi/battery-kb-kit.git battery-kb-kit
cd battery-kb-kit
# 安全防呆：物理锁死向 GitHub 推送的通道
git remote set-url --push origin no_push
```

---

## 四、接入 OpenCode（标准 MCP 读写，9 大工具）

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

---

## 五、后续安全升级方式（ZIP 增量升级，100% 不丢内部笔记）

### 使用内置安全升级脚本（ZIP 用户强烈推荐）
当仓库发布了新功能或新的电芯公开文档时，只需重新下载最新 `battery-kb-kit-main.zip`，在原项目根目录执行：

```powershell
# 1. 预览将要新增/更新的文件（不改动磁盘）
python upgrade_from_zip.py "D:\Downloads\battery-kb-kit-main.zip" --dry-run

# 2. 执行安全增量升级（自动保护 .env 与所有内部目录）
python upgrade_from_zip.py "D:\Downloads\battery-kb-kit-main.zip"
```

- **仅白名单更新**：程序代码、`backend/`、`static/`、`templates/`、`kb/00-public/`、`README.md`、`AGENTS.md`；
- **代码级绝对保护**：`.env`、`kb/10-internal/`、`kb/20-projects/`、`kb/99-inbox/`、`kb/.history/`、`kb/.trash/` **100% 原封不动**。

> 若此前通过 `git clone` 安装，直接运行 `git pull` 即可（同样完全不触碰内部区与 `.env`）。

---

## 六、内部笔记独立本地备份（可选绑定公司内网 GitLab）

无论你采用 ZIP 部署还是 Git 部署，都可以在内部业务目录中建立独立的本地 Git 仓库做长期版本备份或推送至公司内网 GitLab：

```powershell
cd kb/10-internal
git init && git add . && git commit -m "init internal kb"
# 可选：绑定公司内网私有 GitLab 实现跨机同步备份
git remote add origin http://your-intranet-gitlab/team/cell-kb-internal.git && git push -u origin main
```

---

## 七、详细排错与自动化运维手册

完整的环境变量细节、企业内网代理/自签证书排错表、OpenCode 接入校验与 AI 托管部署 SOP，请查阅根目录的 **[`AGENTS.md`](./AGENTS.md)**。
