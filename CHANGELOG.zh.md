# 更新记录

[English](CHANGELOG.md) | 中文

本项目的重要变更都记录在这里。格式遵循 [Keep a Changelog](https://keepachangelog.com/en/1.1.0/)，并遵循 [Semantic Versioning](https://semver.org/spec/v2.0.0.html)。

## [0.2.3] - 2026-12-28

### 变更

- 性能：回答读取在第一遍之后只处理新增的事件窗口条目，快照版本不变时直接复用缓存结果。左侧目录观察器不再响应无关的 DOM 变更，工作区归属改用预先建好的索引。4,000 条事件的基准从 17,230 ms 降到 7.4 ms（Node 24.14.0 的 mock host，同一输入对比前后）。
- `npm test` 套件新增 `test/performance.cjs`。

## [0.2.2] - 2026-12-27

### 变更

- 许可证从 MIT 改为 MITNC-1.0（MIT + NO CLAUDE License，SPDX：`LicenseRef-MITNC-1.0`）。该许可证排除 Anthropic, PBC 及其关联方。完整条款见 `LICENSE`；`package.json` 使用同一 SPDX 标识。

## [0.2.1] - 2026-12-27

### 新增

- 界面翻译支持 中文、English、日本語、Español、Français、Deutsch、Русский 和 Português。界面从 `navigator.languages` 取第一个支持的语言，取不到则回退到宿主 locale。新增 `locale/ja.json`、`es.json`、`fr.json`、`de.json`、`ru.json` 和 `pt.json`。

### 变更

- 带回主线的文案由「结论」改为「回答」，并说明引用的是最后一条已定稿回答的原文，不是 AI 总结。

## [0.2.0] - 2026-12-27

### 新增

- 带回主线：把辅助对话最后一条已定稿的回答作为引用放进主对话输入框。回答取自 fork 边界（`session/end-seed`，继承）之后最后一条 durable `assistant/message`；辅助对话仍在运行或没有回答时，按钮不可用。
- 新开侧聊：在同一个对话下再开一条独立分支，放在自己的编号标签里。标题栏按钮和 Ctrl+Shift+B 仍会先聚焦已有侧聊。
- 刷新快照：在当前标签里重新 fork 最新主对话，不关闭标签。成功时新分支替代并归档旧分支；失败时保留当前分支。
- 含上述三个按钮的辅助对话工具栏。
- `test/features.cjs`：覆盖多标签、刷新成功与失败、从正确边界带回回答的 mock 测试。

### 变更

- 同一对话可以打开多个侧聊标签。
- `sessions.retain` 为侧聊引用请求 `conversation` facet。

## [0.1.2] - 2026-11-06

### 新增

- `Ctrl+Shift+B`（macOS 为 `Cmd+Shift+B`）打开当前屏幕对话的辅助对话，已经打开时聚焦其标签。该命令可配置，并出现在快捷键设置里。Web 构建会先于宿主自己的右侧栏快捷键接住这个组合键。
- 市场图标（`assets/icon-180.png`；`assets/icon-512.png` 是高清源），由 `package.json.icon` 引用。`icon.svg` 仍是矢量原图。

### 修复

- 英文界面：标题栏按钮、右栏标签标题和引导卡现在跟随宿主 locale，不再总回退中文；切换语言后立即更新。
- 左侧会话列表的「展开其余 N 个会话」不再把折叠尾部的隐藏侧聊分支算进去；没有可展开项时隐藏计数，而不是显示一个点不开的数字。

## [0.1.1] - 2026-10-30

### 新增

- 本地化插件元数据：`locale/en.json` 和 `locale/zh.json` 的 `meta.title` 和 `meta.description`。DSH 插件页显示 Side chat / 辅助对话 及描述，不再显示包名。
- 用于 bug 报告和功能请求的 issue 模板。

### 修复

- DSH 插件列表里的显示名不再回退为包名。

### 备注

- 本版本没有改动运行时代码：`client.js`、`index.js` 与 `cordis.patch.yml` 和 0.1.0 字节一致。

## [0.1.0] - 2026-10-30

### 新增

- 首次公开发布。
- 右侧栏辅助对话：把当前对话 fork 成独立 Session，追问不会碰主对话。
- 分支使用产品的 Conversation 界面：流式输出、工具调用、Stop 和输入框与主对话一致。
- 按对话区分分支身份，标签生命周期绑定分支生命周期，标签打开期间隐藏目录行。
