# 代码链路图谱 · markleaf

> **本文件的目的**：给 AI（及人类）一份「读这一份就能定位代码」的导航地图，避免每次改动 / 排查都全量扫描源码，节省上下文与 token。
>
> **维护**：改了代码结构（新增入口 / 移动逻辑 / 改数据流 / 改接口），同步更新本文件（见 AGENTS §1）。
>
> **体量**：不超过 25,000 字（按字符计，命令见 AGENTS §4）；超了按 AGENTS §1.1 拆到 `arch/<module>.md`，总览只留 §0 / §0.5 / §1。单元格写「是什么、在哪、为什么」，一般不超过 150 字；不写日期、版本、改动经过（归 CHANGELOG / git log）。
>
> 文中「AGENTS §x」指 `AGENTS.md` 的章节；不带前缀的 §x 指本文件。

---

## 0. 一句话架构

Tauri 2（无边框自定义窗口 + 单实例转发/多开 + Rust 原生 `comrak` 极速 Markdown 解析 + `encoding_rs` 无损编码读写 + CLI 秒开捕获）+ React 18（多页签拖拽工作台 + 8 套印刷级主题 + CodeMirror 6 Markdown 源码编辑器 + 行号锚定双击就地编辑 + 双栏偏好设置系统）。

```
双击 .md / CLI 参数 / 界面多页签打开
        │
        ▼
src-tauri/src/lib.rs & commands.rs (IPC 门面)
  ├── markdown.rs ──► comrak GFM/Alerts/TaskList/Footnotes/Math + data-sourcepos 行号映射 + 标题 #slug 锚点 + 4 维字数统计 + 任务框行级切换
  └── fs_ops.rs   ──► encoding_rs 编码探测读写 + 原生文件选择弹窗 + 同级目录 Markdown 文件树
        │
        ▼  src/api.ts (强类型 IPC 契约) + src/settings.ts (偏好设置持久化)
        │
src/App.tsx (React 18 多页签读写工作台)
  ├── src/components/TitleBar.tsx       ──► 无边框一体式顶栏 + 左上角品牌图标菜单 + 多页签拖拽排序/中键关闭/右键菜单 + 原生窗口三联控制按钮
  ├── src/components/SettingsDialog.tsx ──► 双栏偏好设置弹窗 (外观主题 / 渲染版式 / 编辑器行号与配对 / 文件保存策略 / 快捷键)
  ├── 极速阅读视图 (.ml-prose)           ──► 8 套主题 + 5 档版心行宽 + 代码块行号/折行/复制 + 标题锚点复制 + 专注模式 + 图片缩放灯箱
  └── 便捷编辑视图 (.ml-editor-pane)     ──► 完整/稀疏行号水槽 + 2D 网格建表器 + Alerts 选择器 + 符号自动配对 + 打字机居中滚动
```

架构约束：Rust 负责全部重计算（Markdown AST 解析、HTML 生成、TOC 提取、4 维字数统计、文件编码探测与行级原地修改），前端不跑重型虚拟 DOM 富文本状态机，确保冷启动与多页签大文档切换毫秒级响应。

---

## 0.5 任务作用域路由（先定范围，避免污染上下文）

> **怎么用**：动手前先在下表找到你的任务类型，只读「该读」列的文件 / 小节，「可忽略」列默认不打开（证据指向那里时除外，见 AGENTS §0）。

| 任务类型 | 该读（仅限） | 可忽略 | 入口小节 |
|---|---|---|---|
| 改标题栏 / 多页签拖拽 / 窗口控制 | `src/components/TitleBar.tsx`、`src/App.tsx`、`src/styles.css` | `src-tauri/src/markdown.rs` | §2.1 |
| 改偏好设置 / 主题 / 版心行宽 / 行号配置 | `src/settings.ts`、`src/components/SettingsDialog.tsx`、`src/App.tsx`、`src/styles.css` | `src-tauri/` 的 Rust 实现（单窗口模式除外，见下一行） | §2.1 |
| 改单窗口模式 / 第二实例合并 / 多开行为 | `src-tauri/src/single_instance.rs`、`src-tauri/src/preferences.rs`、`src-tauri/src/lib.rs`、`src/App.tsx`、`src/api.ts` | `src-tauri/src/markdown.rs`、前端样式 | §3.3 |
| 改工具栏 / 编辑器 / 阅读交互 | `src/App.tsx`、`src/components/SourceEditor.tsx`、`src/ui/Icon.tsx`、`src/demoDoc.ts`、`src/styles.css` | `src-tauri/` 的 Rust 实现、打包脚本 | §2.1 |
| 加 / 改 IPC 命令 | `src-tauri/src/commands.rs`、`src-tauri/src/lib.rs`、`src/api.ts`、`tests/contract.test.mjs` | `src/styles.css`、窗口配置 | §2.2 |
| 改 Markdown 解析 / 大纲 / 任务勾选 | `src-tauri/src/markdown.rs`、`src-tauri/src/commands.rs` | 前端样式、打包脚本 | §2.3 |
| 改文件读写 / 编码识别 / 目录列表 | `src-tauri/src/fs_ops.rs`、`src-tauri/src/commands.rs` | `src-tauri/src/markdown.rs`、前端样式 | §2.4 |
| 改窗口 / 权限 / CSP / 图标生成 | `src-tauri/tauri.conf.json`、`src-tauri/capabilities/default.json`、`src-tauri/src/window_state.rs`、`docs/icons/markleaf.svg`、`docs/icons/_build.py` | 业务代码 | §6 |
| 改打包 / 出包流程 | `scripts/package.mjs`、`scripts/package-lib.mjs`、`package.bat`、`manager.sh`、`package.json`、`vite.config.ts`、`src-tauri/tauri.conf.json`、`tests/contract.test.mjs` | 业务代码、前端样式 | §6 |

---

## 1. 文件职责速查（先看这张表）

| 文件 | 职责 | 何时改它 |
|---|---|---|
| `src/main.tsx` | React 18 挂载入口，加载 `App.tsx` 与 `styles.css` | 几乎不改 |
| `src/App.tsx` | 主工作台容器：多页签文档栈、最近打开、工具栏、同级文件树、编辑器+阅读区、右侧 TOC、自动保存与灯箱 | 改页签、文档链接、工具栏、阅读/编辑联动、快捷键 |
| `src/components/SourceEditor.tsx` | CodeMirror 6 Markdown 编辑器：按页签缓存 `EditorState`、语法高亮、实时预览、行号/折叠、查找替换、自动配对、快捷键、右键菜单 | 改源码编辑体验 |
| `src/components/livePreview.ts` | 编辑模式实时预览：非光标行隐藏格式符并渲染样式/组件（标题、强调、代码、链接、图片、列表、任务框、引用、代码块、表格、分隔线、高亮、属性），光标行显示原文 | 调整渲染规则 |
| `src/sidebarTree.ts` | 侧栏路径归一化与多文件树卡片分组/颜色分配纯函数 | 改卡片合并规则或配色 |
| `src/components/SidebarDirectoryTree.tsx` | 懒加载目录树：单层 IPC、模块级缓存、展开折叠与过滤 | 改目录树交互 |
| `src/components/TitleBar.tsx` | 无边框自定义标题栏：左上下拉菜单（含「最近打开」）、多页签拖拽/中键关闭、四边双击铺满、关于弹窗、原生窗口按钮 | 改标题栏、应用菜单、页签交互 |
| `src/components/SettingsDialog.tsx` | 双栏偏好设置模态框：涵盖「外观与主题、阅读排版、编辑器、文件与大纲、快捷键速查」5 大分类及恢复默认设置 | 新增或调整偏好设置项 UI |
| `src/settings.ts` | 偏好设置类型定义、8 套精选主题元数据、5 档版心行宽映射、字体栈预设、`localStorage` 读写与保存前文本尾部换行/EOL 规范化函数 | 新增配置字段、主题或默认值 |
| `src/ui/Icon.tsx` | 零依赖 SVG 矢量图标组件（33 个语义化图标） | 新增工具栏或菜单图标 |
| `src/api.ts` | 前端唯一 IPC 调用层：封装全部 `invoke<...>('...')` 命令及浏览器预览模式（`web`）下的本地降级兜底 | 新增 / 修改 IPC 接口或类型定义 |
| `src/globalSearch.ts` | 全局搜索纯函数：关键词匹配、打分、排序与摘要 | 调整 Ctrl+P 规则 |
| `src/demoDoc.ts` | 内置欢迎与全语法演示文档 | 调整默认演示内容 |
| `src/styles.css` | 全局 UI 样式与 8 套 `.ml-prose` 主题（Paper/GitHub/Sepia/Solarized Light/Night/One Dark/Nord/Catppuccin Mocha） | 调排版、主题配色、编辑器样式 |
| `docs/icons/markleaf.svg` + `docs/icons/_build.py` | 图标唯一矢量源（512 viewBox）与构建脚本：无头 Edge 渲染、洋红抠图、生成 PNG / ICO / ICNS 并安装到 `src-tauri/icons/` | 重新设计图标或调整导出尺寸时 |
| `scripts/package.mjs` + `scripts/package-lib.mjs` | 零第三方依赖出包脚本：release/debug 构建、unpack 目录、zip、manifest、SHA256 与事务发布到 `dist/dev`、`dist/release` | 改打包流程、产物布局、校验方式 |
| `scripts/process-guard.mjs` | 检测运行中的 MarkLeaf：`dev` 直接强制关闭；`package` 列出进程并询问 Y 后才关闭（非交互环境需 `MARKLEAF_FORCE_CLOSE=1`） | 改运行中实例处理、打包冲突提示 |
| `src-tauri/src/lib.rs` | Tauri 应用入口、单实例插件注册与 `generate_handler!` 命令注册表 | 新增或删除 Tauri 命令、调整插件注册顺序时 |
| `src-tauri/src/window_edges.rs` | Windows 原生边框双击：子类化主窗口与 Tauri resize 子窗口，把 `WM_NCLBUTTONDBLCLK` 转成 `window-edge-fill` 事件（unsafe 隔离在此模块） | 改窗口原生边框 / 双击行为时 |
| `src-tauri/src/window_state.rs` | 窗口尺寸记忆：`CloseRequested` 时保存非最大化的 `inner_size` 到 `app_config_dir/window-size.json`，启动时读取并按当前显示器工作区 clamp 后恢复 | 改窗口尺寸记忆 / 用户数据文件时 |
| `src-tauri/src/preferences.rs` | Rust 可读偏好镜像：`app_config_dir/preferences.json` 的 `singleWindowMode`，供第二实例插件回调在启动早期读取 | 新增需 Rust 启动早期读取的偏好 |
| `src-tauri/src/single_instance.rs` | 单实例插件回调与待打开文档队列：单窗口模式把双击文档合并到主窗口，关闭时重新拉起独立进程保持多开 | 改单窗口 / 多开行为、第二实例参数转发 |
| `src-tauri/src/commands.rs` | `#[tauri::command]` 门面函数，连接 `markdown.rs` 与 `fs_ops.rs` | 新增或修改 IPC 命令签名 |
| `src-tauri/src/markdown.rs` | 基于 `comrak` 的 GFM + Alerts + TaskList + Footnotes + Math + `data-sourcepos` 渲染器、标题 `#slug` 锚点注入、TOC 提取、4 维字数统计与任务复选框行级写回 | 改 Markdown 语法支持、HTML 结构、大纲提取、复选框写回逻辑 |
| `src-tauri/src/fs_ops.rs` | CLI 启动路径提取、编码无损读写（UTF-8 / BOM / UTF-16 / GBK）、同目录 `.md` 文件列举、原生打开/保存文件对话框、打开文件所在目录 | 改文件打开保存、编码探测、同级目录树扫描、系统文件管理器 |
| `tests/contract.test.mjs` | Node 契约测试：校验 `identifier`、CSP、capabilities 及 `commands.rs` ↔ `lib.rs` ↔ `src/api.ts` 三方 IPC 一致性 | 新增 IPC 命令或修改配置约束时 |

---

## 2. 按「我要做什么」反查代码位置（任务 → 入口）

### 2.1 前端多页签工作台、自定义标题栏与偏好设置（`src/App.tsx`、`src/components/*`、`src/settings.ts`）

| 我要改的东西 | 关键函数 / 锚点 | 备注 |
|---|---|---|
| 多页签新建、打开、切换、拖拽排序与关闭 | `handleNewTab` / `openPathInTab` / `handleReorderTabs` / `handleCloseTab` | `TitleBar.tsx` 使用 Pointer Capture 实现 6px 阈值防误触拖拽并绘制 `.ml-tab-insertion-line`；关闭最后一个页签后 `tabs` 为空并渲染 `.ml-empty-stage`，不再回退到欢迎页 |
| 每文档独立的阅读 / 分屏 / 编辑视图模式 | `DocTabState.viewMode` / `setActiveViewMode` / `rememberDefaultViewMode` | 每个页签各自保存视图模式；切换时把最后一次选择写入 `settings.defaultViewMode`，新建或打开文档默认沿用；另存为时保留原页签的视图模式 |
| 临时调整当前文档编辑区 / 阅读区字号 | `adjustFontSize` / `DocTabState.editorFontSizeOverride` / `proseFontSizeOverride` / `.ml-fontsize-tip` | `Ctrl +` / `Ctrl -` 按 1px 步进（编辑 10–36px，阅读 6–48px），`Ctrl 0` 还原对应设置默认值；阅读模式调正文，编辑模式调源码，分屏按最近聚焦窗格（`lastFocusPaneRef`）；不改设置；左上角提示 1.6s 后消失 |
| 设置中心「显示行号」与「阅读区显示源码行号」 | `editorLineNumbers` / `readerLineNumbers`（`SettingsDialog.tsx`） | 编辑器复选框在 `off` 与 `full` 间切换并可再选完整 / 稀疏行号；`readerLineNumbers` 控制渲染文档左侧顶层块的源码起始行号（默认开启） |
| 源码编辑器（明暗主题联动） | `SourceEditor` / `themeExtension` / `fontSizeCompartment` / `MARKLEAF_HIGHLIGHT` / `syntaxDecorations` | 主题色走 CSS 变量；字号、行号、折行、自动配对、缩进通过 Compartment 热重配而不重建文档历史；`pruneSourceEditorStates` 清理已关闭页签缓存 |
| Mermaid 渲染 | `mermaidJobs` / `mermaidBlockStates` | 后处理把 `code.language-mermaid` 的 `pre` 替换为 `.ml-mermaid-block`；`import('mermaid')` 懒加载，DOMPurify svg 消毒；失败恢复源码；`WeakMap` 防滚动重复渲染 |
| Ctrl+G 定位行 | `openGotoLine` / `submitGotoLine` / `revealLineInActiveView` | `Mod-g` + 全局兜底；输入框回车后阅读态滚动到内容块（不切模式），其余走 `jumpEditorToLine` |
| Ctrl+P 全文档搜索 | `openGlobalSearch` / `searchSourceDocs` / `revealSearchHit` | 范围 = 打开页签 + 当前文档 `siblings`（读取并缓存）；结果按相关度列块高亮，点击跳行 |
| 最近打开列表与应用菜单二级子菜单 | `recentFiles` / `rememberRecentFile` / `TitleBar` 的 `.ml-submenu-anchor` | 首次打开 / 另存为时由 `sessionToTabState` 记录到 `localStorage` 的 `markleaf.recentFiles.v1`（最多 15 条，大小写不敏感去重） |
| 文档内链接跳转 | `handleReaderClick` / `resolveLocalDocumentPath` / `openExternalUrl` | 页内 `#锚点` 保持默认滚动；本地相对 / 绝对路径在 `activeTab.dirPath` 下解析后调 `openPathInTab` 新页签打开；`http(s)` / `mailto` 走 Rust `open_external_url` 交给系统浏览器 |
| 阅读态双击段落跳入编辑态并落焦对应行 | `handleReaderDoubleClick` / `jumpEditorToLine` | 向上查找最近的 `[data-sourcepos]` 属性，解析起始行号并定位编辑器光标与行号水槽 |
| 阅读态直接点击 `[x]` 任务框写回原文件 | `handleReaderClick` | 拦截 `.ml-task-checkbox` 点击，取所在行号调 `toggleMarkdownTask` |
| 标题 `#slug` 锚点复制与图片点击灯箱 | `handleReaderClick` | 点击 `.ml-heading-anchor` 复制 `#id`；点击 `<img>` 打开支持滚轮缩放的灯箱 |
| 编辑器行号水槽（完整 / MarkText 稀疏行号 1,10,20...） | `.ml-editor-gutter` | 与 `<textarea>` 同步 `scrollTop`，高亮当前活跃行 |
| 编辑器括号/引号/Markdown 符号自动配对 | `handleEditorKeyDown` (`PAIR_MAP`) | 根据 `autoPairBracket` / `autoPairQuote` / `autoPairMarkdown` 设置自动补全或包裹选区 |
| 可视化 2D 网格建表器与多格式复制（富文本/HTML/MD） | `insertGridTable` / `handleCopyRichText` | 鼠标悬停选择 M×N 行列插入 GFM 表格；使用 `ClipboardItem` 写入 `text/html` 富文本 |
| 8 套主题与跟随系统亮暗切换 | `THEME_OPTIONS` / `effectiveTheme` | 在 `document.documentElement` 上同步 `data-theme`，CSS 变量定义在 `src/styles.css` |
| 双击窗口四边单向铺满 | `fillWindowFromEdge` / `EDGE_FILL_THRESHOLD` / `singleFillRef` | 内层由 JS 捕获；最外层原生 resize 边框由 `window_edges.rs` 子类化后发 `window-edge-fill`；铺满时记录原始范围，用户拖动窗口（`onMoved`）恢复原尺寸，手动缩放（`onResized`）直接解除 |
| 底部状态栏统计 Tip（点击切换单位 / 悬停明细） | `statsBadgeText` / `cycleStatsUnit` / `statsTipOpen` | 统计明细卡片已从工具栏移到右下角状态栏，`.ml-stats-popover.is-up` 向上展开；状态栏不再显示任务进度与操作引导 |
| 设置中心主题模式与排版 | `themeMode` / `setThemeMode` / `selectTheme` | 浅色 / 深色映射到 `lightTheme` / `darkTheme`，`followSystemTheme` 表示跟随系统；主题切换唯一入口在设置弹窗（工具栏不再放主题下拉框与设置按钮，仍可经左上角菜单或 `Ctrl+,` 打开）；CSS 类为 `.ml-settings-cat`、`.ml-settings-panel`、`.ml-theme-swatch-surface` |
| 阅读区铺满编辑区 | `toggleReaderFill` / `lastPageWidthRef` / `.ml-prose.is-full` | 工具栏「铺满」把 `pageWidthMode` 切到 `full`，再次点击恢复上次非 full 宽度；full 模式移除书页卡片边框与阅读区外边距，阅读 / 分屏都生效 |
| 左侧边栏宽度 / 目录树 / 多文件树卡片 | `sidebarWidth` / `handleSidebarResize*` / `buildFileTreeCards` / `SidebarDirectoryTree` | 宽度存 `leftSidebarWidth`；开关存 `showDirectoryTree`/`multiFileTreeCards`/`focusActiveInTree`；卡片按页签首次出现排序，同目录或父子目录连通合并（根取共同上级）；颜色同步 `DocTabSummary.color` |
| 阅读区滚动同步右侧大纲 | `handleReaderScroll` / `tocRef` | 以阅读区视口顶部命中的最近标题更新 `activeLine`（rAF 节流），`.ml-toc-item.is-active` 由 `tocRef` 所在导航容器自动滚入可视区 |
| 页签右键打开文件所在目录 | `onOpenFileDir` / `open_file_directory` | 仅 `filePath` 非空时显示；Rust 校验路径后调用系统文件管理器 |
| 设置中心「单窗口模式」与二实例合并 | `singleWindowMode` / `drainPendingOpenDocuments` / `setSingleWindowMode` | 前端 `localStorage` 是 UI 源，变更时镜像到 Rust `preferences.json`；二实例路径经 Rust 队列 + `markleaf-open-documents` 事件排空后调 `openPathInTab` |

### 2.2 IPC 契约层（`src-tauri/src/commands.rs`、`src/api.ts`）

| 我要改的东西 | 关键函数 / 锚点 | 备注 |
|---|---|---|
| 获取应用名与版本号 | `app_info` / `getAppInfo` | 版本号来自 `src-tauri/Cargo.toml` |
| 获取命令行双击传入的初始文档 | `startup_document` / `getStartupDocument` | 双击 `.md` 秒开的核心首屏通道，一次性返回原文 + HTML + TOC + 同级文件 |
| 打开指定路径的 Markdown 文档 | `open_markdown_file` / `openMarkdownFile` | 读取文件、探测编码、渲染 HTML 并返回同目录 `.md` 列表 |
| 懒加载列出目录单层内容 | `list_directory_entries` / `listDirectoryEntries` | 入参 `{ path }`；返回子目录与 Markdown 文件（`{ name, path, isDir }`），校验存在且为目录 |
| 弹出系统原生文件选择框打开/保存 | `pick_markdown_file` / `save_markdown_dialog` | 使用 Rust 原生文件对话框选路径，符合 AGENTS §3 最小范围原则 |
| 原编码保存编辑后的 Markdown | `save_markdown_file` / `saveMarkdownFile` | 保留原文件编码（UTF-8 / BOM / GBK）写回并返回最新渲染结果 |
| 实时渲染 Markdown 文本（编辑预览） | `render_markdown` / `renderMarkdown` | 纯内存极速渲染，返回 HTML + TOC + 4 维统计数据 |
| 阅读态勾选任务复选框行级写回 | `toggle_markdown_task` / `toggleMarkdownTask` | 只替换目标行的 `[ ]` ↔ `[x]`，100% 不改动其余行格式与空行 |
| 在系统文件管理器中打开文件所在目录 | `open_file_directory` / `openFileDirectory` | 入参 `{ path }`；校验存在性与普通文件，Windows 用 `explorer`、macOS 用 `open`、Linux 用 `xdg-open`，不经过 shell |
| 在系统浏览器中打开外部链接 | `open_external_url` / `openExternalUrl` | 入参 `{ url }`；仅接受 `http://` / `https://` / `mailto:`，其余协议直接拒绝 |
| 同步「单窗口模式」到 Rust 偏好镜像 | `set_single_window_mode` / `setSingleWindowMode` | 入参 `{ enabled }`；写入 `app_config_dir/preferences.json`，供之后启动的第二实例回调读取 |
| 取出第二实例转发的待打开文档 | `take_pending_open_documents` / `takePendingOpenDocuments` | 返回已校验存在的 Markdown 路径数组；前端首屏完成后排空，兜底事件早于监听注册的竞态 |

### 2.3 Rust 极速 Markdown 引擎（`src-tauri/src/markdown.rs`）

| 我要改的东西 | 关键函数 / 锚点 | 备注 |
|---|---|---|
| 配置 `comrak` 扩展（GFM/Alerts/Footnotes/Math/Sourcepos） | `build_comrak_options` | 开启 `sourcepos = true` 输出 `data-sourcepos="L1:C1-L2:C5"` |
| 渲染 HTML、注入标题锚点按钮并计算 4 维字数统计 | `render_markdown_payload` / `post_process_html` | 一次性产出安全 HTML、`TocItem` 列表与 `DocStats`（词数/字数/含空格字符/段落数/行数/任务进度） |
| 按源码行号精准切换任务列表状态 | `toggle_task_at_line` | 仅修改 `line_number`（1-based）所在行的 `- [ ]` / `- [x]`，保持 CRLF/LF 原样 |

### 2.4 文件编码与目录操作（`src-tauri/src/fs_ops.rs`）

| 我要改的东西 | 关键函数 / 锚点 | 备注 |
|---|---|---|
| 自动识别 UTF-8 / UTF-16 / GBK 编码读取文本 | `decode_bytes_lossless` | 优先检查 BOM，其次严格 UTF-8，回退 GBK（`encoding_rs::GBK`），杜绝中文乱码 |
| 按原文件编码写回磁盘 | `encode_text_with_encoding` | 根据读取时记录的编码标签原样编码写回，避免静默破坏旧文件编码 |
| 扫描当前文件所在目录的同级 `.md` 文件 | `list_sibling_markdown_files` | 只读同级单层 `.md`/`.markdown`/`.mdx`，按自然顺序排列供侧栏秒切 |
| 从第二实例参数中解析 Markdown 路径 | `extract_markdown_path_from_args` | 相对路径按回调 cwd 解析并 canonicalize；`extract_cli_markdown_path` 复用它处理首次启动参数 |
| 在系统浏览器中打开外部链接 | `open_external_url` | 先校验协议白名单（http / https / mailto），再用平台启动器打开，不经过 shell |

---

## 3. 重点链路详解（高频改动区 / 容易写错的地方）

### 3.1 双击 `.md` 极速首屏直出链路

- **需求语义**：用户在资源管理器双击 `.md` 或通过命令行 `MarkLeaf README.md` 启动时，首屏不等多次往返 IPC，一次调用直接拿到完整 HTML、TOC、统计与同级文件树。
- **关键坑**：MarkText 需要等 Electron 主进程启动 → 渲染进程加载庞大 Vue/Muya Bundle → 多轮 IPC 请求文件 → 前端 JS 解析构造 Block 树，耗时 1.5s~3s。
- **正确实现**：Rust 在 `startup_document` 中直接解析 `std::env::args_os()`，发现合法 `.md` 路径即在同一函数内完成 `fs::read` + `decode_bytes_lossless` + `render_markdown_payload` + `list_sibling_markdown_files` 并一次性返回 `DocumentSession`（涉及函数：`startup_document`、`load_document_from_path`）。
- **调用链**：`OS Args` → `commands::startup_document` → `fs_ops::extract_cli_markdown_path` → `fs_ops::load_document_from_path` → `markdown::render_markdown_payload` → `api::getStartupDocument` → `App.tsx`。

### 3.2 阅读态与编辑态的行号锚定（`data-sourcepos`）与无损保存

- **需求语义**：阅读态双击任意段落直接切入编辑态并定位到对应源码行；阅读态勾选复选框直接修改该行而不重排全文格式。
- **关键坑**：MarkText 把全文 parse 成状态树再 serialize，导致未修改段落的空行、列表缩进和标题风格被改写。
- **正确实现**：`comrak` 开启 `render.sourcepos = true`，所有块级元素自带 `data-sourcepos="起始行:列-结束行:列"`；双击时前端读取该属性算出 1-based 行号并跳转光标；勾选复选框调 `toggle_task_at_line` 仅替换该行第一个 `[ ]`/`[x]`，原文件其余字节纹丝不动。

### 3.3 第二实例合并到单窗口（单窗口模式）

- **需求语义**：设置中心开启「单窗口模式」后，在资源管理器双击 `.md` 不再启动新窗口，而是把文档作为新页签合并到已运行窗口；默认关闭时保持每次双击独立多开。
- **正确实现**：`lib.rs` 始终最先注册 `tauri-plugin-single-instance`（否则运行中开启模式后第一个实例没有监听目标）。第二实例被插件拦下后回调 `single_instance::handle_second_instance`：读取 `app_config_dir/preferences.json`，开启时把路径压入 Rust 静态队列、聚焦主窗口并发 `markleaf-open-documents`，前端排空队列后调 `openPathInTab`；关闭时用 `argv[0]`（回退 `current_exe`）重新 spawn 一个带 `MARKLEAF_MULTI_INSTANCE_CHILD` 的独立进程，子进程跳过插件以保留多开。
- **关键坑**：不能把插件改成按设置条件注册——运行中从未注册的一方无法接收合并请求；也不能只靠事件传路径——事件可能早于前端监听注册，必须由 Rust 队列兜底。
- **调用链**：资源管理器双击 → 第二实例 → `tauri-plugin-single-instance` → `single_instance::handle_second_instance` → `preferences::read_single_window_mode` → 入队 + `emit` → `api::onOpenDocumentsRequested` → `api::takePendingOpenDocuments` → `App.openPathInTab`。

---

## 4. 数据流 / 接口契约（模块边界）

| 调用方 | 路由 / 入口 | 鉴权 | 关键字段 / 约定 |
|---|---|---|---|
| `src/api.ts` | `app_info` | 内部 IPC | 返回 `{ name, version }` |
| `src/api.ts` | `startup_document` | 内部 IPC | 返回 `Option<DocumentSession>`（含 `path, fileName, content, encoding, html, toc, stats, siblings`） |
| `src/api.ts` | `open_markdown_file` | 内部 IPC + 路径校验 | 入参 `{ path }`；返回 `Result<DocumentSession, String>` |
| `src/api.ts` | `pick_markdown_file` | 原生文件框 | 弹出系统文件选择框并打开选中的 Markdown，返回 `Result<Option<DocumentSession>, String>` |
| `src/api.ts` | `save_markdown_file` | 内部 IPC + 路径校验 | 入参 `{ path, content, encoding }`；按原编码保存并返回更新后的 `DocumentSession` |
| `src/api.ts` | `save_markdown_dialog` | 原生保存框 | 入参 `{ defaultName, content }`；另存为新文件并返回 `Option<DocumentSession>` |
| `src/api.ts` | `render_markdown` | 内部 IPC | 入参 `{ content }`；纯内存极速渲染，返回 `RenderedMarkdown { html, toc, stats }` |
| `src/api.ts` | `toggle_markdown_task` | 内部 IPC | 入参 `{ content, lineNumber, path, encoding }`；切换指定行任务状态，若传了 `path` 则同步写盘 |
| `src/api.ts` | `open_file_directory` | 内部 IPC + 路径校验 | 入参 `{ path }`；在系统文件管理器中打开该文件所在目录 |
| `src/api.ts` | `open_external_url` | 内部 IPC + 协议校验 | 入参 `{ url }`；仅允许 `http` / `https` / `mailto`，用系统默认浏览器打开 |
| `src/api.ts` | `set_single_window_mode` | 内部 IPC | 入参 `{ enabled }`；写入 `app_config_dir/preferences.json` 的 `singleWindowMode` |
| `src/api.ts` | `take_pending_open_documents` | 内部 IPC | 返回 `string[]`；清空第二实例转发的待打开 Markdown 路径队列 |
| `src/api.ts` | Tauri 事件 `markleaf-open-documents` | 内部事件 | Rust 第二实例回调推送；前端收到后调用 `take_pending_open_documents` 排空并新开页签 |

**数据 / 单位约定**：所有行号（`line` / `lineNumber`）统一使用 **1-based**（与 `comrak` 的 `data-sourcepos` 一致）；文件编码使用标准名称（`"UTF-8"` / `"UTF-8 BOM"` / `"GBK"` / `"UTF-16LE"`）。

---

## 5. 样式 / 资源分段地图（`src/styles.css`）

| 区段 | 注释锚点（搜这个） | 内容 |
|---|---|---|
| 主题变量表 | `/* === [SECTION: THEMES] === */` | Paper、GitHub、Sepia、Solarized Light、Night、One Dark、Nord、Catppuccin Mocha 共 8 套亮/暗主题 CSS 变量 |
| 工作台壳体布局 | `/* === [SECTION: WORKBENCH] === */` | 无边框一体式标题栏与多页签栏、分组簇主工具栏、全局滚动条（透明轨道 + 主题滑块）、底部统计 Tip 与悬停明细卡片、三栏弹性工作区 |
| 印刷级正文排版 | `/* === [SECTION: PROSE] === */` | `.ml-prose` 5 档版心行宽、标题与 `#` 锚点按钮、GitHub Alerts、任务列表、代码块行号与折行、专注模式样式 |
| 便捷编辑器与模态框 | `/* === [SECTION: EDITOR] === */` | 格式化工具条、2D 网格建表选择器、同步滚动行号水槽、双栏偏好设置弹窗与图片灯箱样式 |

---

## 6. 运维 / 脚本（启停 / 配置 / 打包）—— 不碰业务即可独立维护

> 做运维任务只读本节 + `manager.sh` 及下列脚本，不用打开业务 / 前端代码。
> 具体操作步骤以 [`docs/02-使用说明.md`](docs/02-使用说明.md) 为准。

- **命令唯一来源**：`manager.sh`（`setup / dev / web / build / test / check / package / clean / check-docs`）；改命令先改它，再同步 README 与 AGENTS §4。
- **双击脚本**：根目录 `setup.bat dev.bat build.bat test.bat package.bat clean.bat`；`package.bat` 是纯 cmd 入口，直接调用 `scripts/package.mjs`（无需 Git Bash），其余经 `_manager.bat` 转交 `manager.sh`。`dev` 会先强制关闭运行中的实例，`package` 会列出进程并询问 Y 后才关闭。
- **版本号**：只在 `src-tauri/Cargo.toml` 的 `version`；`tauri.conf.json` 省略 `version`；`package.json` 固定 `0.0.0`。
- **可执行文件名**：`tauri.conf.json` 的 `mainBinaryName` 为 `MarkLeaf`；`scripts/package.mjs` 用该名称从 `target/<profile>/MarkLeaf.exe` 收集可执行文件，打包产物与 zip 内文件名一致。
- **App 标识**：`src-tauri/tauri.conf.json` 的 `identifier`（`dev.markleaf.app`）。
- **无边框窗口与权限**：`tauri.conf.json` 中 `decorations: false` 且 `visible: false`（首屏绘制后由前端 `show`），`src-tauri/capabilities/default.json` 中显式声明 `core:window:allow-minimize`、`core:window:allow-toggle-maximize`、`core:window:allow-close`、`core:window:allow-show`、`core:window:allow-set-focus`、`core:window:allow-start-dragging`、`core:window:allow-current-monitor`、`core:window:allow-inner-size`、`core:window:allow-outer-position`、`core:window:allow-set-size`、`core:window:allow-set-position`。
- **单窗口模式与多开**：`lib.rs` 最先注册 `tauri-plugin-single-instance`；该设置镜像在 `app_config_dir/preferences.json`，第二实例回调按值决定合并到主窗口或重新拉起独立子进程。详见 §3.3 与 §7。
- **出包产物**：前端在 `dist/web`；`package` 运行 `tauri build` + `--debug`，Debug 为 `dist/dev/<Product>_<版本>_<平台>-unpack-debug.zip`，Release 可执行文件放 `dist/release/unpack/`、安装包放 `dist/release/`，并生成 `SHA256SUMS.txt` 与 `unpack-manifest.json`。
- **打包事务与版本过滤**：`scripts/package.mjs` 先写 `.runtime/staging`，再用 `publishPackageSet` 原子替换 `dist/dev`、`dist/release`（失败回滚）；`collectInstallers` 只收集与 `Cargo.toml` 版本一致的安装包，避免历史版本混入。
- **图标**：唯一矢量源是 `docs/icons/markleaf.svg`；执行 `python docs/icons/_build.py` 生成 PNG / ICO / ICNS 并安装到 `src-tauri/icons/`。不要手改生成文件或尺寸。
- **原生边框双击**：`window_edges.rs` 在 Windows setup 时子类化主窗口与 `TAURI_DRAG_RESIZE_BORDERS` 子窗口；命中边框后发 `window-edge-fill`，由 `TitleBar.tsx` 统一调用 `fillWindowFromEdge` 处理。子类化失败时内层 JS 边缘处理仍然可用。
- **窗口尺寸记忆**：`window_state.rs` 在 `CloseRequested` 时保存非最大化的 `inner_size` 到 `app_config_dir/window-size.json`；启动 setup 读取后按当前显示器工作区 clamp，再 `set_size` 恢复。

---

## 7. 易踩的坑 / 设计取舍

- **`tests/contract.test.mjs` 的正则匹配约束**：契约测试通过正则 `/#\[tauri::command\][\s\S]*?pub (?:async )?fn (\w+)/g` 扫描 `src-tauri/src/commands.rs`，并扫描 `src/api.ts` 中的 `/invoke<[^>]+>\('([^']+)'(?:,|\))/g`。因此**所有 Tauri 命令必须定义在 `commands.rs` 中，且 `src/api.ts` 中每个命令调用必须写成单行 `invoke<ReturnType>('cmd_name', ...)` 形式**。
- **禁止引入 `@tauri-apps/plugin-*` npm 包**：`tests/contract.test.mjs` 明确断言 `package.json` 不含 `@tauri-apps/plugin-*` 且 `capabilities/default.json` 只含 `core:*` 权限。因此文件打开/保存对话框直接在 Rust 侧用轻量 `rfd` crate 实现并走自有 IPC 命令，无边框窗口控制使用 `@tauri-apps/api/window` 内置的 `core:window:*` 权限。
- **不破坏原文件格式铁律**：阅读态勾选复选框绝不能用 AST 序列化回写全文，必须走 `markdown::toggle_task_at_line` 按行号原位替换，保留原文件全部空行、缩进与换行符（CRLF/LF）。
- **打包产物目录不能混用**：Vite `outDir` 必须是 `dist/web`，否则前端产物会和 `dist/dev`、`dist/release` 互相覆盖；契约测试会校验 `frontendDist` 与 `outDir`。
- **历史安装包会残留**：Tauri 打包不会清理旧版本文件，`package.mjs` 必须按 `Cargo.toml` 版本过滤。
- **窗口单向铺满必须用物理像素**：`currentMonitor().workArea`、`innerSize()`、`outerPosition()` 都是物理像素，`setSize` / `setPosition` 也传 `PhysicalSize` / `PhysicalPosition`；不要用 `screen.availWidth` 或逻辑像素混算，否则 HiDPI / 多显示器会偏。
- **原生 resize 边框会吞掉最外层双击**：`window_edges.rs` 必须同时子类化主窗口与 `TAURI_DRAG_RESIZE_BORDERS` 子窗口，只挂一处会导致部分边双击无效。
- **单向铺满要记录原始范围并区分自身事件**：铺满前把 `innerSize` / `outerPosition` 存进 `singleFillRef`；`onMoved` / `onResized` 会因 `setSize` / `setPosition` 自身触发，必须用 `fillTargetRef` 比对目标尺寸/位置，否则铺满瞬间会被误判为用户拖拽而立即还原。
- **设置弹窗类名必须与 `SettingsDialog.tsx` 对齐**：TSX 与 CSS 的导航/面板/主题预览类名不同步会让分类退化成按钮或预览空白，改类名时两处同步。
- **图标构建依赖无头 Edge**：`docs/icons/_build.py` 用 Edge 渲染 SVG 后把洋红背景抠成透明；找不到 Edge 时设置 `MARKLEAF_EDGE`。PNG / ICO / ICNS 是二进制，不要改成 Git LFS 指针。
- **窗口尺寸保存的是内容尺寸**：`window_state` 保存 `inner_size` 并跳过最大化状态；不要改成保存最大化后的 `outer_size`，否则会得到“看起来像最大化”的普通窗口。启动时会 clamp 到当前工作区。
- **主窗口必须隐藏启动、首屏就绪后再 show**：`visible: false`，`App.tsx` 在 bootstrap 结束调 `revealMainWindow()`（不依赖 rAF，隐藏的 WebView2 会暂停帧回调）；`lib.rs` setup 有 3 秒兜底显示线程，并预设暖色底防白屏。
- **全宽阅读仍由 `pageWidthMode` 驱动**：`.ml-prose.is-full` 只移除书页卡片边框与阅读区外边距，实际宽度仍是 `PAGE_WIDTH_MAP.full = 100%`；不要把全宽逻辑复制到 SettingsDialog 或 CSS 的其它类。
- **滚动条轨道保持透明**：全局滚动条使用透明 track + 主题 `--ml-border-strong` 滑块；不要给某个容器写死深色轨道底色，否则换主题后会突兀。
- **统计明细卡片唯一入口在右下角**：工具栏不再放统计胶囊，底部 `.ml-stats-status` 悬停展开 `.ml-stats-popover.is-up`，点击切换 `statsUnit`；不要再在别处复制一份统计行。
- **打包前先关闭正在运行的 MarkLeaf**：运行中的 `MarkLeaf.exe` 会被 Windows 锁定；`scripts/process-guard.mjs` 在打包前检测（`package` 询问 Y，非交互需 `MARKLEAF_FORCE_CLOSE=1`；`dev` 直接强制关闭），否则报「拒绝访问 (os error 5)」。
- **单窗口模式设置必须镜像到 Rust**：UI 源仍是 `localStorage` 的 `singleWindowMode`，但第二个实例的回调启动时前端还没加载，因此 `App.tsx` 启动与每次切换都要调 `set_single_window_mode` 写 `app_config_dir/preferences.json`；只改 `settings.ts` 不会生效。
- **单实例插件必须始终注册**：运行中开启单窗口模式后，未注册插件的首个实例无法成为合并目标；关闭模式时在回调里用 `argv[0]` / `current_exe` 重新 spawn 带 `MARKLEAF_MULTI_INSTANCE_CHILD` 的子进程，子进程跳过插件以保留多开。
- **第二实例路径不能只靠事件传递**：回调先入 Rust 静态队列再 `emit`，前端首屏完成后还要 `take_pending_open_documents` 排空；事件可能早于监听注册，只用事件会在启动竞态丢文档。
- **事件名与命令名是 Rust ↔ TS 契约**：`markleaf-open-documents`、`set_single_window_mode`、`take_pending_open_documents` 三处（Rust 实现 / `src/api.ts` / 契约测试）要同步，不要动态拼名称。单实例插件不新增前端权限：`core:default` 已含 `core:event:default`，不需要 `@tauri-apps/plugin-*` npm 包。
- **文档内链接不能交给 WebView 默认导航**：本地链接按 `activeTab.dirPath` 解析（去 `#`/`?`、URL 解码、处理 `..`）后调 `openPathInTab`，页内 `#锚点` 保留默认；外部只允许 `http(s)`/`mailto` 由 Rust 打开。
- **`tabs` 允许为空**：关闭最后一个页签后 `activeTab` 为 `undefined`，所有渲染分支必须用 `activeTab ?` / 可选链保护，并提供 `.ml-empty-stage` 空工作台；不要恢复「自动补欢迎页」逻辑（用户明确要求移除）。
- **最近打开列表独立于打开页签持久化**：`markleaf.recentFiles.v1` 在关闭页签后仍需保留，写入点在 `sessionToTabState`（覆盖打开、启动、另存为），不要改成跟随 `tabs` 重建，否则关闭页签会把记录一并清掉。
- **视图模式按页签保存而非全局单例**：`viewMode` 由活跃页签的 `DocTabState.viewMode` 推导，切换只改当前页签并通过 `rememberDefaultViewMode` 同步 `settings.defaultViewMode`；`sessionToTabState` 内用 `loadSettings()` 现读默认值而不是把 `settings.defaultViewMode` 放进依赖，避免 bootstrap effect 随视图切换重复执行。另存为替换页签状态时必须保留原 `viewMode`。
- **Ctrl +/- 字号覆盖按页签临时保存**：`DocTabState.editorFontSizeOverride` / `proseFontSizeOverride` 为 `null` 时跟随 `settings.editorFontSize` / `settings.proseFontSize`，非空时只影响当前页签（编辑区含行号水槽与行高计算，阅读区作用于 `.ml-prose` 正文字号）；另存为替换页签状态时必须保留覆盖值，不要写回 `settings` 或 `localStorage`。
- **CodeMirror 状态跨页签缓存**：`SourceEditor.tsx` 按 `tabId` 缓存 `EditorState` 保留撤销历史，`updateListener` 必须经模块级 `editorCallbacks` 查当前回调，不能闭包捕获实例 ref/props；关闭页签由 `pruneSourceEditorStates` 清理。主题/字号/行号/折行/自动配对/缩进用 Compartment 热重配，不重建状态。
- **Ctrl+G / Ctrl+P 需抢先于浏览器默认行为**：编辑器聚焦时由 SourceEditor 的 `Mod-g` keymap 处理（否则 searchKeymap 会当成查找下一个），其余由 App 全局 keydown 兜底；开头跳过 `e.defaultPrevented`。
- **实时预览**：`livePreview.ts` 用 `StateField` 按选区行重建 Decoration，非活动行隐藏格式符并套样式/Widget，活动行显示原文；块级 Widget 点击由 `revealBlockEffect` 揭示源码。
- **Mermaid 渲染不能随 activeLine 重跑**：effect 依赖 activeLine 会因滚动频繁执行，须用 `WeakMap` 缓存 `source/theme/status`；主题变化重绘。SVG 须经 DOMPurify 消毒并设 `securityLevel: 'strict'`、`htmlLabels: false`。
- **阅读区行号依赖顶层块的 `data-line-number`**：`.ml-prose.show-reader-ln > [data-line-number]::before` 用 `content: attr(data-line-number)` 显示顶层块源码起始行；该属性由 `App.tsx` 中渲染后处理 effect 写入，切换回阅读视图时靠 effect 的 `viewMode` 依赖补写，新增渲染容器或调整 effect 依赖时不要破坏它。
- **侧栏卡片合并与懒加载**：分组按目录连通分量（同目录或祖先/后代；仅共享上层祖先不算）且根取 LCA；`SidebarDirectoryTree` 按归一化路径缓存单层结果、展开才请求；实时聚焦用 `relativeDirSegments` 逐级懒加载并展开目录链后滚动定位；拖拽宽度除以 `uiZoom/100`，在 pointerup 持久化。
