# 接力进度 / Handoff · markleaf

> **这是什么**：AI 断点续作的「交接包」。一次对话没干完，**下一个 AI 会话先读本文件**，就知道「做到哪、还剩什么、卡在哪、下一步从哪开始」。
>
> **维护规则见 AGENTS §5**（更新时机、收尾清理、信息去向）。要点：只留还在路上的内容；任务完结时在写入 CHANGELOG、ROADMAP 打 ✅ 的同一会话内删掉对应内容（标「已并入」不算删）；长期有效的坑与理由迁到 ARCH §7；全文不超过 8,000 字（按字符计，命令见 AGENTS §4）。
>
> **接手步骤**：读 `AGENTS.md` → 按「当前任务」的范围查 ARCH §0.5，只读相关文件 → 从「下一步」第 1 条开始 → 每完成一个子步骤就更新本文件。
>
> 文中「AGENTS §x」「ARCH §x」分别指 `AGENTS.md`、`ARCHITECTURE.md` 的章节。

---

## 状态快照

- **最近更新**：2026-12-17
- **整体状态**：✅ 无进行中任务（视图模式按文档记忆、阅读/编辑字号快捷键、阅读区行号、CodeMirror 源码编辑器已完成）
- **工作分支**：主分支
- **最后验证状态**：`sh manager.sh check` ✅ / `sh manager.sh test` ✅（10 项契约 + 9 项 Rust）

---

## 当前任务（In Progress）

- （无。）

---

## 进行中（子步骤 / 半成品）

- （无。）

## 待验收（代码已完成，等用户确认）

- 关闭最后一个页签后显示空工作台（「新建草稿 / 打开文件」入口），不再自动打开「欢迎使用」页签。
- 应用图标菜单 →「最近打开」二级子菜单：记录最近 15 个 Markdown 文件，重启后仍保留，点击在新页签打开。
- 阅读文档时点击文内本地链接会在新页签打开；`http(s)` / `mailto` 链接交由系统浏览器。
- README 已按 GitHub 开源仓库规范重写（特性 / 快速开始 / 快捷键 / 命令表 / 技术栈 / 结构 / 贡献 / 许可证）。
- 0.3.0 已发布：浅绿色系图标、窗口四边单向铺满/拖动恢复、设置中心排版与亮暗模式、底部统计 Tip、应用菜单对齐。
- 本轮优化：窗口尺寸记忆、阅读区「铺满」按钮、页签右键「打开文件所在目录」、滚动条透明轨道与主题滑块。
- 单窗口模式：设置中心「文件与大纲」新增开关（默认关闭）；开启后双击 `.md` 合并到已运行窗口新页签，关闭时保持独立多开。

## 阻塞 / 待决策（Blockers）

- （无。）

---

## 下一步（Next Steps）

1. 启动新构建的 `MarkLeaf.exe`，验收页签关闭后的空工作台、「最近打开」二级菜单、文档内链接新页签与外部链接跳转。
2. 下一阶段里程碑 M2 仍从 `ROADMAP.md` 的 `P1-1` 开始。

---

## 本任务验证（Verify）

- 2026-12-17 0.6.0 发布：左侧边栏增强（拖拽宽度、目录懒加载树、多文件树卡片、实时聚焦当前文档）、Mermaid 渲染、Ctrl+G 定位行、Ctrl+P 全文档搜索、编辑模式实时预览；`sh manager.sh check` 与 `sh manager.sh test` 全部通过。
- 2026-12-17 左侧边栏可调宽度、目录懒加载树与多文件树卡片：`sh manager.sh check` 与 `sh manager.sh test` 通过；桌面交互待实测。
- 2026-12-17 阅读态 Ctrl+G 不切模式 + 编辑模式实时预览（对齐 MarkFolio）：`sh manager.sh check` 与 `sh manager.sh test` 通过；桌面交互待实测。
- 2026-12-17 Mermaid 渲染、Ctrl+G 定位行与 Ctrl+P 全文档搜索：`sh manager.sh check` 与 `sh manager.sh test` 通过；桌面交互待实测。
- 2026-12-17 主界面工具栏移除主题下拉框与偏好设置按钮：`sh manager.sh check` 与 `sh manager.sh test` 通过。
- 2026-12-17 阅读区字号/行号与 CodeMirror 6 源码编辑器（对齐 MarkFolio）：`sh manager.sh check` 与 `sh manager.sh test` 通过；桌面交互待实测。
- 2026-12-17 编辑区字号 Ctrl +/-/0 临时调整与设置中心「显示行号」开关：`sh manager.sh check` 与 `sh manager.sh test` 通过；桌面交互待实测。
- 2026-12-17 视图模式命名（阅读 / 分屏 / 编辑）与按文档独立保存、记住上次切换：`sh manager.sh check` 与 `sh manager.sh test` 通过；桌面交互待实测。
- 2026-12-03 README 重写 + 页签关闭 / 最近打开 / 文档链接：`sh manager.sh check` 与 `sh manager.sh test` 通过；桌面交互待实测。
- `sh manager.sh check`：cargo fmt / clippy / tsc 全部通过。
- `sh manager.sh test`：10 项 Node 契约测试 + 10 项 Rust 单测全部通过。
- `sh check-docs.sh`：0 错误 0 警告。

---

## 本任务决策（Decisions）

- 长期架构决策与避坑经验已归档至 `ARCHITECTURE.md` §3.3 与 §7。

---

## 待解问题 / 给用户的提问（Open Questions）

- （无。）
