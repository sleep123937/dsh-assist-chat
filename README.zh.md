# dsh-assist-chat

[English](README.md) | 中文

DeepSeek Harness 的右侧栏辅助对话。它在右侧栏打开第二个对话，并带上当前对话的上下文：正在做的事、刚遇到的报错、刚改过的文件。你可以在这里追问，不影响主线程。

## 为什么需要它

正在做一件事的时候，常会冒出一个不属于这件事的问题：

- 「这个报错到底是什么意思？」
- 「这种做法行得通吗？」
- 「这个函数是做什么的？」

有三种问法：

| 方式 | 知道上下文 | 主线程保持干净 |
| --- | --- | --- |
| 新开一个对话 | ❌ 要从头解释一遍 | ✅ |
| 直接在主对话里问 | ✅ | ❌ 问答会写进 transcript，agent 也会被带偏 |
| 辅助对话 | ✅ 它 fork 当前对话 | ✅ 你说的话不会进主线程 |

辅助对话是第三种做法：右侧栏里的一个标签页，背后是一条与主任务并行的真实对话。它不是弹窗，也不会占用主区域。ZCode 也有同样的设计：[ZCode](https://github.com/zai-org/ZCode)。

## 用起来是什么样

1. 打开一个已有内容的对话，会话标题栏里有一个辅助对话按钮。
2. 点它。右侧栏会打开一个辅助对话标签页，里面已经带着这份对话此前的全部内容。
3. 直接问。它会用你已有的上下文来回答。
4. 关掉标签页。主对话没有变化。

键盘上按 `Ctrl+Shift+B`（macOS 为 `Cmd+Shift+B`）也可以，焦点在哪都生效；标签页已经打开时会聚焦它。

面板没有另写一套聊天界面，它挂载产品自带的 Conversation 界面，所以流式输出、Markdown、工具卡片、审批、Stop 和输入框都和主对话一样工作。

## 特性

- 每次打开辅助对话，都会 fork 当前时刻的主对话，不用重新交代上下文。
- 独立的 Session、agent 和 transcript。在这里说的话不会出现在主线程。
- 用的是产品自带的 Conversation 界面：消息、流式输出、工具调用、代码块、Stop 和输入框，都与主对话一致。
- 辅助对话属于所在的对话：A 对话的辅助对话不会出现在 B 对话里。
- 标签和分支共用一套生命周期。标签开着，就是同一条分支（切换标签、收起面板都不会重建）；关掉标签，分支归档。存活期间它不会出现在左侧会话列表里。
- `Ctrl+Shift+B`（macOS 为 `Cmd+Shift+B`）打开当前对话的辅助对话，已经打开时直接聚焦。Desktop 上是可以在快捷键设置里改键的普通命令；Web 上宿主已经占用了这个组合键，由插件先接。
- 界面跟随系统语言：中文、English、日本語、Español、Français、Deutsch、Русский 和 Português，按 `navigator.languages` 里第一个支持的语言选择。
- 带回主线把辅助对话最后一条已定稿的回答按原文引用到主对话输入框，发送前可以改。引用的是回答原文，不是 AI 总结。
- 新开侧聊为同一个对话再开一条独立分支，放在自己的编号标签里。
- 刷新快照在不关闭标签的情况下重新 fork 最新的主对话，旧分支会被归档。

### 辅助对话工具栏

辅助对话标签顶部有一行三个按钮：刷新快照、新开侧聊、带回主线。

1. 打开一个对话，点标题栏的辅助对话（或按 `Ctrl+Shift+B`）。
2. 新开侧聊让同一个对话可以同时保留多条分支，标签标题带编号。
3. 刷新快照把当前标签的分支换成当前主线程最新状态的 fork。
4. 带回主线把辅助对话最后一条已定稿的回答原文引到主对话输入框（逐字引用，不是 AI 总结），再改再发。

## 路线图

以下是方向，不是承诺：

- 嵌套侧聊：在辅助对话里再开一条分支追问。
- 保存为正式会话：把分支移到正常的会话列表里。
- 选择模型和权限：fork 时选择分支继承的模型和权限模式，而不是始终沿用主线的设置。

## 维护与开源承诺

作者会尽可能在每个自然月发布至少一次更新，内容包括缺陷修复、兼容性维护、文档更新和功能迭代。每次更新同时记入 [CHANGELOG.md](CHANGELOG.md) 和 [CHANGELOG.zh.md](CHANGELOG.zh.md)。

项目永久开源：源代码和发布版本始终公开，并沿用当前许可证。

## 安装

在插件 → 发现里搜 `dsh-assist-chat`，或添加索引源后安装。

从 npm 安装：

```sh
dsh plugin --profile desktop add dsh-assist-chat
```

从仓库安装：

```sh
dsh plugin --profile desktop add github:sleep123937/dsh-assist-chat
```

从本地目录安装：

```sh
dsh plugin --profile desktop add link:/本地绝对路径/dsh-assist-chat
```

浏览器版把 `--profile desktop` 换成 `--profile web`。装完重启 DeepSeek Harness，标题栏里就会出现辅助对话按钮。

## 常见问题

### 为什么左侧会话列表里找不到辅助对话？

标签开着时它被隐藏了。分支是一个真实的 Session（得有自己的 agent），但它在目录里的那一行不会显示。关掉标签就会归档。

### 打开之后我在主对话里说的话，它能看到吗？

不能。fork 是打开那一刻的快照。想要新内容，用辅助对话工具栏的刷新快照，或者关掉标签再开一个。

### 在辅助对话里问的东西会弄脏主对话吗？

不会。Session 和 transcript 都是独立的，主线程没有变化。

### 可以同时开多个吗？

可以。用辅助对话工具栏的新开侧聊给同一个对话保留多条分支，每条在自己的编号标签里。`Ctrl+Shift+B` 和标题栏按钮会打开这个对话的辅助对话，或聚焦最近使用的那个；再按不会多开标签。对话 A 和对话 B 各有一组自己的侧聊标签。

## 实现要点

这一节写给读源码的人，使用插件不需要。

| 部件 | 注册方式 |
| --- | --- |
| 标签类型 | `ctx.sidebarRightTabs.register({ id, kind: "assistchat", multiple: true, keepMounted: true, guide })` |
| 标签正文 | `ctx.slots.register({ name: "sidebar.right.pane.tab", key: <id>, children })` |
| 聊天界面 | `renderFactorySlot("conversation.content", { variant: "embedded", phase, hero }, { slots: { views: FixedChatView } })` |
| 入口 | `conversation.session.header.actions` 是 list 槽；`.corner` 是 single 且已被占用 |

分支的生命周期：取屏幕上当前会话（`uiWorkspace.mainReference.sessionId`），调用 `sessions.fork({ sessionId, increaseTitle: true })`，再 `sessions.retain(...)`。标签卸载时 release 并归档。父会话 id 放在标签导航参数里，dock 因此把分支绑在它自己的对话上。

0.2.0 起，标签类型设为 `multiple: true`，每个标签有实例 token。辅助对话工具栏提供刷新快照（原地重新 fork 并归档旧分支）、新开侧聊和带回主线。带回主线取 fork 的继承边界（`session/end-seed`）之后最后一条已定稿的 durable `assistant/message` 的原文，不做摘要；主对话历史不会被当成回答。

### 两个实现上的约束

DSH 的 `archived-session-gate` 会拒绝已归档 Session 的每一个 `agent/pre-step`：消息进了队列，然后没有任何报错地消失。所以只能在标签关闭之后归档。

这决定了隐藏只能是显示层的。目录每行都有 `data-row-key="session:<id>"`，插件给自己造的行设 `display: none`，Session 本身仍然可写。插件也会把掉进折叠尾部的隐藏行从「展开其余 N 个会话」的计数里移掉，没有剩余可展开时直接隐藏该计数。这依赖目录的 `session:<id>` 和 `overflow:<groupKey>` 约定，并且要改动本地化计数文案里的数字。

## 兼容性

- DeepSeek Harness `>= 0.2.0`（`engines.dsh`）。
- 纯 Client 插件：没有 host 侧代码，也不修改 DSH 的文件。
- 在 0.3.0-rc.2 的 desktop 配置上测试过。0.2.0 的新交互用了 0.3.0-rc.2 的宿主界面；原来的辅助对话仍只依赖 >=0.2.0 的 API。

## 开发

测试会在 mock 宿主里加载 client.js。

```sh
npm test        # 跑测试套件
npm run check   # 只检查语法
```

`test/smoke.cjs` 用 vm 沙盒、mock React 和 mock Cordis context 跑真实的 Client 模块。`test/features.cjs` 覆盖 0.2.0 的新增功能。不需要图形界面。

## 反馈

遇到 bug、有想法，或者遇到「在我机器上跑不起来」的问题，都欢迎：

- [报告问题](https://github.com/sleep123937/dsh-assist-chat/issues/new?template=bug_report.yml)
- [提个建议](https://github.com/sleep123937/dsh-assist-chat/issues/new?template=feature_request.yml)
- [看看别人提了什么](https://github.com/sleep123937/dsh-assist-chat/issues)

邮件联系：zousleep@163.com。

## 参与共建

欢迎提交 PR，具体流程见 [CONTRIBUTING.zh.md](CONTRIBUTING.zh.md)。

## 许可

[MITNC-1.0 — MIT + NO CLAUDE License](LICENSE)（source-available，非 OSI 认证）
