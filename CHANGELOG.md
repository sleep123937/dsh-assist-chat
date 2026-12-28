# Changelog

English | [中文](CHANGELOG.zh.md)

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.2.3] - 2026-12-28

### Changed

- Performance: the answer lookup reads only new event-window entries after its first pass and reuses the cached result while the snapshot revision is unchanged. The left catalog observer now ignores unrelated DOM changes, and workspace lookup uses a prebuilt index. A 4,000-event benchmark fell from 17,230 ms to 7.4 ms (Node 24.14.0 mock host, same input before and after).
- Added `test/performance.cjs` to the npm test suite.

## [0.2.2] - 2026-12-27

### Changed

- License changed from MIT to MITNC-1.0 (MIT + NO CLAUDE License, SPDX: `LicenseRef-MITNC-1.0`). The license excludes Anthropic, PBC and its affiliates. See `LICENSE`; `package.json` uses the same SPDX identifier.

## [0.2.1] - 2026-12-27

### Added

- Interface translations for 中文, English, 日本語, Español, Français, Deutsch, Русский and Português. The UI takes the first supported language from `navigator.languages` and falls back to the host locale. Added `locale/ja.json`, `es.json`, `fr.json`, `de.json`, `ru.json` and `pt.json`.

### Changed

- Bring back now says "answer" instead of "conclusion" and notes that it quotes the last settled answer verbatim, not an AI summary.

## [0.2.0] - 2026-12-27

### Added

- Bring back: quotes the side chat's last settled answer in the main composer. The answer is read from the durable `assistant/message` event after the fork boundary (`session/end-seed`, inherited); the button is disabled while the side chat is running or has no answer.
- New side chat: opens another independent branch for the same conversation in its own numbered tab. The header button and Ctrl+Shift+B still focus an existing side chat first.
- Refresh snapshot: re-forks the latest main conversation in the same tab without closing it. On success the new branch replaces and archives the old one; a failed refresh leaves the current branch as it is.
- Side-chat toolbar with these three buttons.
- `test/features.cjs`: mock tests for multiple tabs, refresh success and failure, and bringing back the answer from the right boundary.

### Changed

- Side chat tabs can be opened more than once per conversation.
- `sessions.retain` requests the `conversation` facet for its retained side-chat reference.

## [0.1.2] - 2026-11-06

### Added

- `Ctrl+Shift+B` (`Cmd+Shift+B` on macOS) opens the side chat for the conversation on screen, or focuses its tab if it is already open. The command is configurable and appears in the shortcut settings. On the Web build it takes this chord before the host's own right-sidebar shortcut.
- A marketplace icon (`assets/icon-180.png`; `assets/icon-512.png` is the high-resolution source), referenced from `package.json.icon`. `icon.svg` remains the vector source.

### Fixed

- English UI: the header button, right-dock tab title and guide card now follow the host locale instead of always falling back to Chinese, and update when the language changes.
- The left session list's "expand N more" counter no longer counts hidden side-chat branches in the collapsed tail; an exhausted counter is suppressed instead of showing a number that cannot be opened.

## [0.1.1] - 2026-10-30

### Added

- Localized plugin metadata: `meta.title` and `meta.description` in `locale/en.json` and `locale/zh.json`. The DSH plugin page shows Side chat / 辅助对话 and a description instead of the package name.
- Issue templates for bug reports and feature requests.

### Fixed

- Plugin display name no longer falls back to the package name in the DSH plugin list.

### Notes

- No runtime code changed in this release: `client.js`, `index.js` and `cordis.patch.yml` are byte-identical to 0.1.0.

## [0.1.0] - 2026-10-30

### Added

- First public release.
- A right-dock side chat that forks the current conversation into its own Session, so follow-up questions never touch the main thread.
- The branch uses the product's Conversation view: streaming, tool calls, Stop and the composer behave like the main conversation.
- Per-conversation branch identity, tab lifecycle tied to the branch lifecycle, and catalog rows hidden while the tab is open.
