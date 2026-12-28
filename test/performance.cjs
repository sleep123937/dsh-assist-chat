// Performance-path regressions: the cheap paths that keep the plugin's
// catalog observer and answer lookup from going quadratic.
'use strict';

const h = require('./_harness.cjs');

function textOf(tree) {
  if (tree === null || tree === undefined) return '';
  if (typeof tree === 'string' || typeof tree === 'number') return String(tree);
  if (Array.isArray(tree)) return tree.map(textOf).join('');
  if (typeof tree === 'object') return textOf(tree.children);
  return '';
}

function findBy(tree, predicate) {
  if (!tree || typeof tree !== 'object') return null;
  if (Array.isArray(tree)) { for (let i = 0; i < tree.length; i += 1) { const found = findBy(tree[i], predicate); if (found) return found; } return null; }
  if (predicate(tree)) return tree;
  return findBy(tree.children, predicate);
}

function findButton(tree, label) {
  return findBy(tree, function (node) { return node.type === 'button' && (textOf(node).indexOf(label) >= 0 || (node.props && node.props['aria-label'] === label)); });
}

function convProps(sessionId) {
  return {
    sessionId: sessionId,
    useSession: function (sel) { return sel({ blank: false, running: false, awaitingFirstTurn: false, openState: 'open', promptAttempted: true }); },
    useConversation: function (sel) { return sel({ activeTargets: new Set() }); },
    useSessions: function (sel) { return sel({ byId: { [sessionId]: { blank: false } } }); },
    renderFactorySlot: function (factory, props, extra) { return { type: 'factory', factory: factory, props: props, extra: extra }; },
    assistToolbar: true,
    parentSessionId: 'main-1',
    onRefresh: function () {},
    onNewSideChat: function () {},
    refreshing: false,
    refreshError: null,
  };
}

module.exports.run = async function run(ok) {
  const host = h.createHost();
  host.initialize();
  const chat = host.addElement({ tag: 'div', className: 'chat-message' });
  const token = host.addElement({ tag: 'span', className: 'token' });
  const before = host.state.rafSeq;
  host.notifyMutations([{ type: 'childList', target: chat, addedNodes: [token], removedNodes: [] }]);
  ok('performance: unrelated chat childList does not schedule a catalog sync', host.state.rafSeq === before, host.state.rafSeq - before);

  const row = host.addSessionRow('side-perf-row');
  const beforeRow = host.state.rafSeq;
  host.notifyMutations([{ type: 'childList', target: host.document.body, addedNodes: [row], removedNodes: [] }]);
  ok('performance: a new catalog row still schedules a catalog sync', host.state.rafSeq > beforeRow, host.state.rafSeq - beforeRow);

  const beforeText = host.state.rafSeq;
  host.notifyMutations([{ type: 'characterData', target: { nodeType: 3, parentElement: row } }]);
  ok('performance: a catalog text change still schedules a catalog sync', host.state.rafSeq > beforeText, host.state.rafSeq - beforeText);

  const live = h.createHost();
  live.initialize();
  const quotes = [];
  live.services.conversation = { input: { for: function () { return { insertQuote: function (text) { quotes.push(text); return true; }, focus: function () {} }; } } };
  const boundary = { type: 'event', event: { type: 'session/end-seed', seq: 1, data: { inherited: true } } };
  const msg = function (seq, text) { return { type: 'event', event: { type: 'assistant/message', seq: seq, data: { message: { content: [{ type: 'text', text: text }] } } } }; };
  const entries = [boundary, msg(2, 'first answer')];
  let reads = 0;
  let snapshot = { revision: 0, change: { kind: 'replace', entries: entries } };
  Object.defineProperty(snapshot, 'entries', { get: function () { reads += 1; return entries; } });
  live.services.sessions.binding = function (id) { return { ctx: { __sessionId: id }, session: { getSnapshot: function () { return { running: false }; } }, eventSource: { getSnapshot: function () { return snapshot; }, subscribe: function () { return function () {}; } } }; };
  const view = live.mount(live.entry(h.CONV_SLOT).Component, convProps('side-perf-conv'));
  ok('performance: the initial revision reads the event window once', reads === 1, reads);
  view.rerender();
  ok('performance: a same-revision rerender does not touch the entries getter', reads === 1, reads);
  const delta = [msg(3, 'second answer')];
  entries.push(delta[0]);
  snapshot = { revision: 1, change: { kind: 'append', entries: delta } };
  Object.defineProperty(snapshot, 'entries', { get: function () { reads += 1; return entries; } });
  view.rerender();
  ok('performance: an append revision is folded from the delta without re-reading entries', reads === 1, reads);
  const button = findButton(view.tree, '带回主线');
  if (button) button.props.onClick({});
  ok('performance: the append fold still returns the newest answer', quotes[quotes.length - 1] === 'second answer', JSON.stringify(quotes));
  view.unmount();
  host.dispose(); live.dispose();
};
