# 更新记录

本项目的重要变更都记录在这里。格式遵循 [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)，并遵循 [Semantic Versioning](https://semver.org/spec/v2.0.0.html)。

[English](CHANGELOG.md) | 中文

## [0.2.2] — 2026-12-27

### 变更

- 许可证从 MIT 改为 MITNC-1.0 — MIT + NO CLAUDE License（SPDX：`LicenseRef-MITNC-1.0`），即最初排除 Anthropic, PBC 及其关联方的 MITNC 许可证。完整条款见 `LICENSE`；`package.json` 使用同一 SPDX 许可证标识。

## [0.2.1] — 2026-12-27

### 新增

- 系统语言本地化：所有插件文案均提供中文、English、日本語、Español、Français、Deutsch、Русский 和 Português 版本。界面文案按 `navigator.languages`（系统语言顺序）取第一个支持的语言，取不到则回退到 DSH 的 locale；并随包提供完整的 `locale/ja.json`、`es`、`fr`、`de`、`ru`、`pt` 词典。

### 变更

- 澄清「带回主线」措辞：引用的是最后一条已定稿回答的**原文**——不是 AI 总结。界面文案由「结论」改为「回答」。

## [0.2.0] — 2026-12-27

### 新增

- **结论回流**——侧聊工具栏的**带回主线**会把侧聊最后一条已定稿回答作为引用放进主对话输入框。回答取自 fork 边界（`session/end-seed`，inherited）之后的 durable `assistant/message` 事件；侧聊仍在运行或没有可用回答时该按钮禁用。
- **同会话多开**——标签类型改为多实例（`multiple: true`）。**新开侧聊**会在自己的标签里再开一条独立分支，标签标题带序号。header 按钮和 Ctrl+Shift+B 仍会优先聚焦已有的侧聊。
- **快照刷新**——**刷新快照**在当前标签里重新 fork 最新主对话、不关闭标签；成功的新分支会替代并归档旧分支，刷新失败则保留现有分支。
- 侧聊工具栏（刷新快照 / 新开侧聊 / 带回主线），中英文文案。
- 功能级 vm-mock 测试套件（`test/features.cjs`）覆盖多开、刷新成功/失败，以及从正确边界带回结论。

### 变更

- 侧聊标签注册现在声明 `multiple: true`；每个标签带自己的导航实例 token 和编号标题。快捷键保留原来的打开/聚焦行为。
- `sessions.retain` 为侧聊引用请求 `conversation` facet。
- README.md 和 README.zh.md 更新 0.2.0 的使用流程与兼容性说明；package.json 版本 0.2.0。

### 修复

- 更正 0.2.0 发布说明：移除重复的划词动作实现及其宣称。DeepSeek Harness 已原生提供划词提问；本插件不注册、也不宣称该功能。

## [0.1.2] — 2026-11-06

### 新增

- **Ctrl+Shift+B**（macOS 为 `Cmd+Shift+B`）——可配置命令：打开当前屏幕对话的辅助对话，或聚焦已有标签而不另开一份。Desktop 自带默认绑定并出现在快捷键设置里；Web 构建里它会抢先占用宿主同组合键。
- 插件市场图标：`assets/icon-180.png`（`assets/icon-512.png` 为高清原图），由 `package.json.icon` 引用并作为 awesome-dsh-plugin 的商店图。`icon.svg` 仍是矢量原图。
- 两份 README 增加 **Roadmap** 章节：0.2.0 方向（划词提问、结论回流主线、同会话多开、快照刷新）和 0.3.0+ 方向（嵌套侧聊、保存为正式会话、模型/权限继承选择）。不承诺日期。README 也写入了新快捷键。

### 修复

- **英文界面**：header 按钮、右栏标签标题和引导卡现在跟随宿主 locale，而不是总回退中文（真实 locale 服务暴露的是 `bind`/`translate`，不是 `t`），切换语言会实时更新。
- 左侧会话列表的「展开其余 N 个会话」计数不再把掉进折叠尾部的隐藏侧聊分支算进去；隐藏分支占完时计数会被隐藏，而不是承诺永远点不出来的行。

## [0.1.1] — 2026-10-30

### 新增

- 本地化插件元数据：`locale/en.json` 和 `locale/zh.json` 中的 `meta.title` 和 `meta.description`。DSH 插件页现在显示 **Side chat** / **辅助对话** 及真实描述，而不是包名。
- Bug 报告和功能请求的 issue 模板，让报告自带版本、步骤和控制台输出。
- 两份 README 的反馈章节：issue 链接和邮件兜底地址。

### 变更

- 联系地址改为 **zousleep@163.com**（原为私人 QQ 地址）。
- 重写 `README.md`：说明插件解决什么问题、和替代方案的对比、使用流程、FAQ，以及 npm / GitHub / 本地 checkout 的安装说明。
- `RELEASING.md` 换成通用的发布指南（版本策略、发布步骤、市场收录）。
- 提交作者改为 `sleep123937 <zousleep@163.com>`。

### 移除

- `restart-dsh.ps1` —— 一份硬编码了某台机器绝对路径的本地辅助脚本。它从未随 npm 发布（`files` 白名单没放它），现在也从仓库和提交历史中清除。

### 修复

- DSH 插件列表里显示名回退为包名。
- 重写仓库历史，让被移除的辅助脚本无法从旧提交中恢复。

### 备注

- 本版本不改变运行时行为：`client.js`、`index.js`、`cordis.patch.yml` 与 0.1.0 字节一致。

## [0.1.0] — 2026-10-30

### 新增

- 首次公开发布。
- 右侧栏辅助对话：把当前对话 fork 成独立 Session，追问不会碰主对话。
- 分支继承产品的 Conversation 界面：流式输出、工具调用、Stop、composer 都与主对话一致。
- 按对话的分支身份、标签生命周期绑定分支生命周期，标签打开期间隐藏目录行。
