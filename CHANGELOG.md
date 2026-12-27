# Changelog

English | [中文](CHANGELOG.zh.md)

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.2] — 2026-12-27

### Changed

- License changed from MIT to MITNC-1.0 — MIT + NO CLAUDE License (SPDX: `LicenseRef-MITNC-1.0`), the original MITNC license that excludes Anthropic, PBC and its Affiliates. The full terms are in `LICENSE`; `package.json` uses the same SPDX license reference.

## [0.2.1] — 2026-12-27

### Added

- System-language localization: every plugin string is localized in 中文, English, 日本語, Español, Français, Deutsch, Русский and Português. The UI copy selects the first supported locale from `navigator.languages` (OS language order), with the host locale as fallback; complete `locale/ja.json`, `es`, `fr`, `de`, `ru` and `pt` bundles are included.

### Changed

- Clarified the "Bring back" wording: it quotes the last settled answer **verbatim** — it is not an AI summary. UI copy now says "answer" instead of "conclusion".

## [0.2.0] — 2026-12-27

### Added

- **Bring the conclusion back** — **Bring back** in the side-chat toolbar quotes the last settled answer of the side chat into the main composer. The conclusion is read from durable `assistant/message` events after the fork boundary (`session/end-seed`, inherited); a running side chat or a missing conclusion disables the action.
- **Several side chats per conversation** — the tab type is now multi-instance (`multiple: true`). **New side chat** opens another independent branch in its own tab; tab titles are numbered. The header button and Ctrl+Shift+B still focus the existing side chat first.
- **Refresh the snapshot** — **Refresh snapshot** re-forks the latest main conversation in the same tab without closing it; the successful new branch replaces and archives the old one, and a failed refresh leaves the live branch untouched.
- Side-chat toolbar (刷新快照 / 新开侧聊 / 带回主线) with localized zh/en copy.
- A feature-level vm-mock suite (`test/features.cjs`) covers multi-tab, refresh success/failure and bring-back from the right boundary.

### Changed

- Side-chat tab registration now declares `multiple: true`; each tab carries its own navigation instance token and numbered title. The shortcut keeps the original open-or-focus behaviour.
- `sessions.retain` asks for the `conversation` facet for its retained side-chat reference.
- README.md and README.zh.md now document the 0.2.0 workflow and compatibility; package.json is 0.2.0.

### Fixed

- Corrected the 0.2.0 release notes: removed the duplicate selection-action implementation and its claims. DeepSeek Harness already provides selection-based questioning natively; this plugin does not register or claim that feature.

## [0.1.2] — 2026-11-06

### Added

- **Ctrl+Shift+B** (`Cmd+Shift+B` on macOS) — a configurable command that opens the side chat for the conversation on screen, or focuses the existing tab instead of opening a second copy. It ships a Desktop default binding and appears in the shortcut settings; on the Web build it claims the chord before the host's own right-sidebar shortcut.
- A marketplace icon: `assets/icon-180.png` (with `assets/icon-512.png` as the high-resolution source), referenced from `package.json.icon` and used as the storefront tile in awesome-dsh-plugin. `icon.svg` remains the vector source.
- A **Roadmap** section in both READMEs: the 0.2.0 directions (ask about a selection, bring the conclusion back to the main thread, several side chats per conversation, refresh the snapshot) and the 0.3.0+ directions (nested side chats, save a branch as a real conversation, choose model and permission inheritance). No dates are promised. The READMEs also document the new shortcut.

### Fixed

- **English UI**: the header button, right-dock tab title and guide card now follow the host locale instead of always falling back to Chinese (the real locale service exposes `bind`/`translate`, not `t`), and switching the language updates them live.
- The left session list's "expand N more" counter no longer includes hidden side-chat branches that fell into the collapsed tail, so the number matches what the list can actually reveal; an exhausted counter is suppressed instead of promising rows that never appear.

## [0.1.1] — 2026-10-30

### Added

- Localized plugin metadata: `meta.title` and `meta.description` in `locale/en.json` and `locale/zh.json`. The DSH plugin page now shows **Side chat** / **辅助对话** with a real description, instead of the bare package name.
- Issue templates for bug reports and feature requests, so reports arrive with the version, steps and console output already filled in.
- A feedback section in both READMEs, pointing at the issue tracker and an email fallback.

### Changed

- Contact address is now **zousleep@163.com** (was a personal QQ address).
- `README.md` rewritten: what problem the plugin solves, a comparison against the alternatives, a walkthrough, a FAQ, and clearer install instructions for npm, GitHub and local checkouts.
- `RELEASING.md` replaced with a generic release guide (versioning, publish steps, marketplace listing) instead of the author-specific scratch notes it used to hold.
- Commit author is now `sleep123937 <zousleep@163.com>`.

### Removed

- `restart-dsh.ps1` — a local helper that hard-coded absolute paths on one machine. It never shipped on npm (the `files` allowlist excluded it) and is now also gone from the repository and its history.

### Fixed

- Plugin display name falling back to the package name in the DSH plugin list.
- Repository history rewritten so the removed helper script is not recoverable from earlier commits.

### Notes

- No runtime behaviour changed in this release: `client.js`, `index.js` and `cordis.patch.yml` are byte-identical to 0.1.0.

## [0.1.0] — 2026-10-30

### Added

- First public release.
- A right-dock side chat that forks the current conversation into its own Session, so follow-up questions never touch the main thread.
- The branch inherits the product Conversation surface: streaming, tool calls, Stop and the composer all behave exactly like the main conversation.
- Per-conversation branch identity, tab lifecycle bound to branch lifecycle, and catalog rows hidden while the tab is open.
