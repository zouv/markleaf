<p align="center">
  <img src="docs/icons/markleaf-256.png" width="128" height="128" alt="MarkLeaf" />
</p>

<h1 align="center">MarkLeaf</h1>

<p align="center">
  极速秒开、排版精美、编辑便捷的桌面 Markdown 阅读与编辑工具。<br />
  基于 Tauri 2 + Rust + React 18，支持无损编码读写、8 套印刷级主题与多页签工作台。
</p>

<p align="center">
  <a href="https://github.com/zouv/markleaf/releases/tag/v0.6.0"><img src="https://img.shields.io/badge/release-v0.6.0-orange" alt="release v0.6.0" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%2010%2F11%20%7C%20macOS%20%7C%20Linux-2f81f7" alt="platform" />
  <a href="https://v2.tauri.app/"><img src="https://img.shields.io/badge/Tauri-2-24c8db" alt="Tauri 2" /></a>
  <a href="https://www.rust-lang.org/"><img src="https://img.shields.io/badge/Rust-stable-b7410e" alt="Rust stable" /></a>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/React-18-61dafb" alt="React 18" /></a>
  <img src="https://img.shields.io/badge/license-not%20chosen-lightgrey" alt="license not chosen" />
</p>

---

MarkLeaf 面向长文阅读与轻量编辑场景：双击 `.md` 即可毫秒级打开，读写双态分离，保存时严格保留原文件编码与未修改行格式。

## 特性

- **极速首屏**：Rust 在启动阶段直接捕获命令行 / 双击传入的 `.md` 路径，一次性完成编码探测、Markdown 渲染、大纲提取与同级目录扫描，避免多轮 IPC 往返。
- **印刷级排版**：内置 Paper、GitHub、Sepia、Solarized Light、Night、One Dark、Nord、Catppuccin Mocha 共 8 套亮 / 暗主题，支持 5 档版心行宽、字体预设、代码块行号与折行。
- **完整 GFM 语法**：表格、任务列表、脚注、数学公式、GitHub Alerts 提示卡片、`==行内高亮==`、标题 `#slug` 锚点复制、代码块一键复制与 Mermaid 图表渲染。
- **无损读写**：自动识别 UTF-8 / UTF-8 BOM / UTF-16LE / UTF-16BE / GBK，保存时按原编码写回；阅读态勾选任务复选框只做行级替换，保留 CRLF / LF 与全部未修改行。
- **阅读编辑联动**：双击正文段落按 `data-sourcepos` 精准跳入对应源码行；阅读区与编辑区均支持按文档临时调整字号、显示源码行号；支持打字机居中滚动、段落专注模式、自动保存与尾部换行 / EOL 策略。
- **源码编辑**：基于 CodeMirror 6 的 Markdown 编辑器，提供实时预览（非光标行隐藏格式符并直接渲染格式，光标行显示原文）、语法高亮、行号与代码折叠、查找替换、撤销重做、自动配对、行操作快捷键与右键菜单。
- **多页签工作台**：无边框自定义标题栏、页签拖拽排序、中键关闭、页签右键菜单、同目录文件树、右侧大纲、页内查找与多格式复制（富文本 / HTML / Markdown）。
- **桌面集成**：窗口尺寸记忆、双击窗口四边单向铺满、单窗口模式（双击 `.md` 合并到已运行窗口）、最近打开列表、文档内链接在新页签打开、外部链接交由系统浏览器。

## 快速开始

### 环境要求

- **Rust** stable（[rustup](https://rustup.rs/)）与 Cargo，含 `cargo fmt` / `cargo clippy` 组件。
- **Node.js** 20.19+ 或 22.12+（Vite 要求），随带 npm。
- **平台依赖**（Tauri 2 要求）：
  - Windows：MSVC Build Tools + WebView2 Runtime（Windows 11 / 较新的 Windows 10 已自带）。
  - macOS：Xcode Command Line Tools。
  - Linux：`webkit2gtk-4.1`、`libgtk-3`、`libayatana-appindicator3` 等，见 [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/)。

### 安装与运行

```bash
git clone https://github.com/zouv/markleaf.git
cd markleaf

sh manager.sh setup    # 安装前端依赖（npm ci）
sh manager.sh dev      # 启动桌面开发模式（Vite + Rust，热更新）
```

只想预览浏览器界面、不运行 Rust：

```bash
sh manager.sh web      # 打开 Vite 地址；IPC 不可用时自动加载内置演示文档
```

### 打包

```bash
sh manager.sh package            # 首次编译较慢
sh manager.sh package --skip-build   # 复用已有构建
```

产物位于 `dist/dev` 与 `dist/release`，包含 `unpack/`、免安装 zip、安装包与 `SHA256SUMS.txt`。打包前请先退出正在运行的 MarkLeaf（Windows 会锁定可执行文件）。

## 使用方式

- 直接双击 `.md` 文件，或执行 `MarkLeaf path/to/note.md`。
- 在应用内通过「打开」/ `Ctrl+O` 选择文件，或从左侧同级目录树切换文档。
- 应用图标菜单 →「最近打开」可快速回到历史文档。
- 文档内的本地链接会在新页签打开；`http(s)` / `mailto` 链接交由系统默认浏览器。

### 常用快捷键

| 快捷键 | 功能 |
|---|---|
| `Ctrl+O` | 打开 Markdown 文件 |
| `Ctrl+S` / `Ctrl+Shift+S` | 保存 / 另存为 |
| `Ctrl+N` 或 `Ctrl+T` | 新建草稿页签 |
| `Ctrl+W` | 关闭当前页签 |
| `Ctrl+Tab` | 切换页签（`Shift` 反向） |
| `Ctrl+E` | 切换阅读 / 分屏 / 编辑模式 |
| `Ctrl` + `+` / `-` / `0` | 临时调整当前文档字号（阅读 / 编辑） / 还原默认字号 |
| `Ctrl+B` / `Ctrl+I` / `Ctrl+/` | 源码编辑：加粗 / 斜体 / 切换注释 |
| `Alt+↑` / `Alt+↓` | 源码编辑：上移 / 下移当前行 |
| `Ctrl+F` | 页内查找 |
| `Ctrl+G` | 定位到指定行 |
| `Ctrl+P` | 全文档搜索（当前打开文档 + 同级目录文档） |
| `Ctrl+,` | 偏好设置 |
| `Esc` | 关闭查找 / 图片灯箱 |

## 常用命令（manager.sh）

所有命令统一通过 `sh manager.sh <command>` 执行（Windows 使用 Git Bash），与 `sh manager.sh help` 一致：

| 命令 | 说明 |
|---|---|
| `setup` | 首次安装前端依赖（`npm ci`；没有锁文件时 `npm install`） |
| `dev` | 开发模式：`tauri dev`（Vite + Rust，热更新） |
| `web` | 仅启动 Vite 预览前端（浏览器里，IPC 不可用） |
| `build` | 构建前端到 `dist/web/`（`tsc --noEmit` + `vite build`） |
| `test` | 跑 tsc + node 契约测试 + cargo test（全部跑完再汇总） |
| `check` | `cargo fmt --check` + `cargo clippy -D warnings` + tsc |
| `package` | 出包到 `dist/dev`（Debug 调试包）与 `dist/release`（`unpack/` + 免安装 zip + 安装包 + SHA256SUMS；首次很慢；`--skip-build` 复用已有构建） |
| `clean` | 清理 `dist/`、`src-tauri/target`、`.runtime`（`--all` 连 `node_modules`） |
| `check-docs` | 文档体系机械体检（同 `sh check-docs.sh`） |
| `help` | 显示帮助 |

## Windows 双击脚本

根目录的 `.bat` 是资源管理器里双击用的快捷入口：`package.bat` 为纯 cmd 入口，直接调用 Node 出包脚本（无需 Git Bash）；其余脚本经 `_manager.bat` 定位 Git Bash 后转交 `manager.sh`。

| 脚本 | 作用 |
|---|---|
| `setup.bat` | 安装前端依赖 |
| `dev.bat` | 启动 `tauri dev`（Ctrl+C 停止）；若应用正在运行会先强制关闭 |
| `build.bat` | 构建前端到 `dist/web/` |
| `test.bat` | 跑全部测试 |
| `package.bat` | 出包到 `dist/dev` 与 `dist/release`；若应用正在运行会先询问是否强制关闭 |
| `clean.bat` | 清理构建产物 |

设置环境变量 `MARKLEAF_NO_PAUSE=1` 可跳过结尾暂停；非交互环境需要确认强制关闭运行中的实例时用 `MARKLEAF_FORCE_CLOSE=1`；Git Bash 不在标准位置时用 `MARKLEAF_BASH_EXE` 指定 `bash.exe`。

## 技术栈

| 层 | 技术 |
|---|---|
| 桌面壳 / 打包 | Tauri 2、Rust |
| Markdown 解析 | `comrak`（GFM、Alerts、TaskList、Footnotes、Math、`data-sourcepos`） |
| 图表 / 编辑 | Mermaid（懒加载渲染）、CodeMirror 6、DOMPurify（SVG 消毒） |
| 文件与编码 | `encoding_rs`（UTF-8 / BOM / UTF-16 / GBK）、`rfd` 原生文件对话框 |
| 前端 | React 18、TypeScript、Vite、CodeMirror 6（源码编辑器） |
| 测试 | `node:test` 契约测试、`cargo test`、`cargo clippy` |

选型理由与架构权衡见 [`docs/01-技术栈说明.md`](docs/01-技术栈说明.md)。

## 项目结构

```
src/                        # React 18 + TypeScript 前端
  main.tsx                  # 前端挂载入口
  App.tsx                   # 阅读 / 编辑双态主工作台、多页签、大纲与文件树
  api.ts                    # 类型化 IPC 封装与浏览器预览降级兜底
  settings.ts               # 偏好设置、主题与排版配置
  styles.css                # 工作台与 8 套 .ml-prose 阅读主题
  components/               # 标题栏、偏好设置弹窗、CodeMirror 源码编辑器
  ui/Icon.tsx               # 零依赖 SVG 图标
src-tauri/                  # Rust 后端与 Tauri 配置
  src/lib.rs                # Tauri Builder 与 IPC 命令注册
  src/commands.rs           # #[tauri::command] 命令门面
  src/markdown.rs           # comrak 渲染、TOC、统计与任务行级切换
  src/fs_ops.rs             # 编码探测读写、同级目录扫描、系统文件操作
  capabilities/default.json # 窗口权限（默认只有 core:default）
  tauri.conf.json           # 窗口 / CSP / 打包 / identifier / devUrl
tests/contract.test.mjs     # 配置与 IPC 契约测试
scripts/                    # 出包、zip、SHA256、事务发布与运行实例检测
docs/                       # 面向使用者的文档与图标源
manager.sh                  # 统一管理脚本（命令唯一来源）
```

## 开发与贡献

```bash
sh manager.sh test    # tsc + node 契约测试 + cargo test
sh manager.sh check   # cargo fmt / clippy / tsc 交付前检查
sh check-docs.sh      # 文档体系机械体检
```

- 提交前请确保 `sh manager.sh check` 与 `sh manager.sh test` 通过。
- 新增或修改 Tauri 命令时，需同步 `src-tauri/src/commands.rs`、`src-tauri/src/lib.rs`、`src/api.ts` 与 `tests/contract.test.mjs`。
- 请勿提交本机路径、凭据或与项目无关的个人信息。

## 文档

- [AI 协作指南](AGENTS.md)
- [代码链路图谱](ARCHITECTURE.md)
- [开发路线图](ROADMAP.md)
- [更新日志](CHANGELOG.md)
- [使用说明](docs/02-使用说明.md)
- [技术栈说明](docs/01-技术栈说明.md)

## 许可证

本仓库当前尚未添加开源许可证文件。在许可证明确前，默认保留所有权利；如需二次分发或商业使用，请先联系作者。
