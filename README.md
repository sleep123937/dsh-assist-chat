# dsh-assist-chat

English | [中文](README.zh.md)

Side chat for DeepSeek Harness. It opens a second conversation in the right dock, with the context of the current conversation already in it. Ask a follow-up without derailing the main thread.

## The problem it solves

You are in the middle of a task and a question comes up that is not part of it:

- "what does this error actually mean?"
- "would this approach even work?"
- "what is that function supposed to do?"

There are three ways to ask it:

| Option | Knows your context | Keeps your main thread clean |
| --- | --- | --- |
| Open a new conversation | ❌ You have to explain everything again | ✅ |
| Ask in the main thread | ✅ | ❌ The question and answer are written into the transcript, and the agent is pulled off task |
| Side chat | ✅ It forks the conversation | ✅ Nothing you say reaches the main thread |

A side chat is the third option: a tab in the right dock, backed by a real conversation that runs alongside the main one. It is not a modal, and it never takes over the main area. The same idea exists in [ZCode](https://github.com/zai-org/ZCode).

## What it feels like

1. You are in a conversation with some history. A Side chat button sits in the session header.
2. Click it. The right dock opens a tab called Side chat, with a copy of the conversation's history already in it.
3. Ask your question. It answers with the context you have already built up.
4. Close the tab. The main conversation has not changed.

From the keyboard, `Ctrl+Shift+B` (`Cmd+Shift+B` on macOS) does the same thing wherever the focus is, and focuses the tab if it is already open.

The panel does not reimplement chat. It mounts the product's own Conversation view, so streaming, markdown, tool cards, approvals, Stop and the composer work as they do in the main conversation.

## Features

- Every side chat forks the main conversation as it is when you open it. You do not need to explain the context again.
- It has its own Session, agent and transcript. Nothing you ask there appears in the main thread.
- It uses the product's own Conversation view: messages, streaming, tool calls, code blocks, Stop and the composer all behave as they do in the main conversation.
- Side chats belong to their conversation. Side chats from conversation A do not appear in conversation B.
- The tab and the branch share one lifecycle. One branch while the tab is open (through tab switches and dock collapse), archived when you close the tab. While open, it is hidden from the left session list.
- `Ctrl+Shift+B` (`Cmd+Shift+B` on macOS) opens the current conversation's side chat, or focuses it if it is already open. On Desktop it is a normal command you can rebind in the shortcut settings. On the Web build, where the host already claims that chord, the plugin takes it first.
- The interface follows your system language: 中文, English, 日本語, Español, Français, Deutsch, Русский and Português, chosen from the first supported language in `navigator.languages`.
- Bring back quotes the side chat's last settled answer verbatim in the main composer. You can edit it before sending. The text is the original answer, not an AI summary.
- New side chat opens another independent branch for the same conversation, in its own numbered tab.
- Refresh snapshot re-forks the latest main conversation in the same tab without closing it. The old branch is archived.

### Side-chat toolbar

A row at the top of each side-chat tab has three buttons: Refresh snapshot, New side chat and Bring back.

1. Open a conversation and click Side chat in its header (or press `Ctrl+Shift+B`).
2. New side chat keeps more than one live branch for the same conversation. Tab titles are numbered.
3. Refresh snapshot replaces this tab's branch with a fresh fork of the current main thread.
4. Bring back quotes the side chat's last settled answer verbatim in the main composer (the original answer text, not an AI summary). Edit it or send it as usual.

## Roadmap

These are directions, not promises:

- Nested side chats: ask a follow-up from inside a side chat.
- Save as a real conversation: move a branch into the normal session list.
- Choose model and permissions: pick which model and permission mode a branch inherits when it forks, instead of always mirroring the main thread.

## Maintenance and open-source commitment

Maintenance follows a monthly cadence: the author aims to ship at least one update in every calendar month, covering bug fixes, compatibility work, documentation and feature changes. Releases are recorded in both [CHANGELOG.md](CHANGELOG.md) and [CHANGELOG.zh.md](CHANGELOG.zh.md).

The project is permanently open source: its source code and releases remain publicly available under the current license.

## Install

From the plugin marketplace, search for `dsh-assist-chat` under Plugins → Discover.

From npm:

```sh
dsh plugin --profile desktop add dsh-assist-chat
```

From the repository:

```sh
dsh plugin --profile desktop add github:sleep123937/dsh-assist-chat
```

From a local checkout:

```sh
dsh plugin --profile desktop add link:/absolute/path/to/dsh-assist-chat
```

Use `--profile web` instead of `--profile desktop` for the browser build. Restart DeepSeek Harness after installing. The Side chat button then appears in the session header.

## FAQ

### Why can I not find a side chat in the left session list?

It is hidden while the tab is open. The branch is a real Session (it needs its own agent), but its catalog row stays out of the list. Closing the tab archives it.

### Does a side chat see what I say in the main thread afterwards?

No. A fork is a snapshot of the conversation up to the moment you opened it. For newer context, use Refresh snapshot in the side-chat toolbar, or close the tab and open a new one.

### Does what I ask there pollute the main conversation?

No. It has a separate Session and transcript. The main thread is unchanged.

### Can I keep several open?

Yes. Use New side chat in the side-chat toolbar to keep more than one live branch for the same conversation, each in a numbered tab. `Ctrl+Shift+B` and the header button open the conversation's side chat, or focus the most recently used one; pressing them again does not add a tab. Conversations A and B each keep their own set of side-chat tabs.

## How it works

This section is for people reading the source. You do not need it to use the plugin.

| Piece | Registration |
| --- | --- |
| Tab type | `ctx.sidebarRightTabs.register({ id, kind: "assistchat", multiple: true, keepMounted: true, guide })` |
| Tab body | `ctx.slots.register({ name: "sidebar.right.pane.tab", key: <id>, children })` |
| Chat surface | `renderFactorySlot("conversation.content", { variant: "embedded", phase, hero }, { slots: { views: FixedChatView } })` |
| Entry point | `conversation.session.header.actions` is a list seat; `.corner` is single and already taken |

Branch lifecycle: resolve the conversation on screen (`uiWorkspace.mainReference.sessionId`), call `sessions.fork({ sessionId, increaseTitle: true })`, then `sessions.retain(...)`. Release and archive the branch when the tab unmounts. The parent id lives in the tab navigation params, so the dock keeps the branch bound to its own conversation.

Since 0.2.0 the tab type sets `multiple: true` and each tab has an instance token. The side-chat toolbar offers Refresh snapshot (re-fork in place and archive the old branch), New side chat and Bring back. Bring back copies the text of the last settled durable `assistant/message` after the fork's inherited `session/end-seed` boundary, without summarizing it. Main-thread history is not treated as an answer.

### Two implementation constraints

An archived Session rejects every `agent/pre-step` in DSH: the message is queued and then silently dropped, with no error. A branch is archived only after its tab closes.

That means hiding has to be presentation-only. The catalog gives each row a `data-row-key="session:<id>"`, so the plugin marks its own rows and sets them to `display: none`; the Session itself stays writable. The plugin also removes hidden rows from the "expand N more" counter and suppresses the counter when nothing is left. This depends on the catalog's `session:<id>` and `overflow:<groupKey>` conventions, and changes the number inside the localized counter label.

## Compatibility

- DeepSeek Harness `>= 0.2.0` (`engines.dsh`).
- Pure client plugin API: no host-side code, no patched DSH files.
- Tested on 0.3.0-rc.2, desktop profile. The 0.2.0 additions use host surfaces present in 0.3.0-rc.2; the original side chat still uses the >=0.2.0 APIs only.

## Development

```sh
npm test        # run the test suite in a mocked host
npm run check   # syntax check only
```

`test/smoke.cjs` runs the shipped Client module in a `vm` sandbox with a mock React and a mock Cordis context. `test/features.cjs` covers the 0.2.0 additions. No GUI is needed.

## Feedback

Bug reports, feature ideas and "this does not work on my machine" are all welcome:

- [Report a bug](https://github.com/sleep123937/dsh-assist-chat/issues/new?template=bug_report.yml)
- [Request a feature](https://github.com/sleep123937/dsh-assist-chat/issues/new?template=feature_request.yml)
- [Browse existing issues](https://github.com/sleep123937/dsh-assist-chat/issues)

Prefer email? Write to zousleep@163.com.

## Contributing

Pull requests are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow.

## License

[MITNC-1.0 — MIT + NO CLAUDE License](LICENSE) (source-available; not OSI-approved)
