// 0.2.0 feature suite: multiple side-chat tabs, snapshot refresh and
// bring-back-to-main. Drives the real Client module in the mocked host.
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
  if (Array.isArray(tree)) {
    for (let i = 0; i < tree.length; i += 1) {
      const found = findBy(tree[i], predicate);
      if (found) return found;
    }
    return null;
  }
  if (predicate(tree)) return tree;
  return findBy(tree.children, predicate);
}

function findButton(tree, label) {
  return findBy(tree, function (node) {
    return node.type === 'button' && (textOf(node).indexOf(label) >= 0 || (node.props && node.props['aria-label'] === label));
  });
}

function richHost() {
  const host = h.createHost();
  const state = host.state;
  state.bindings = {};
  state.sessionSnapshots = {};
  state.events = {};
  state.subs = {};
  state.inputs = {};
  state.tabsBySession = { 'main-1': [] };
  state.focusCalls = [];
  state.activeTabId = null;
  state.tabSeq = 0;

  function ensureInput(id) {
    if (!state.inputs[id]) {
      state.inputs[id] = {
        quotes: [],
        focusCalls: 0,
        setDraftCalls: [],
        insertQuote: function (text, summary) { this.quotes.push({ text: text, summary: summary }); return true; },
        focus: function () { this.focusCalls += 1; },
        setDraft: function (text) { this.setDraftCalls.push(text); },
      };
    }
    return state.inputs[id];
  }

  function makeBinding(id) {
    const listeners = state.subs[id] || (state.subs[id] = new Set());
    return {
      sessionId: id,
      ctx: { __sessionId: id },
      session: { getSnapshot: function () { return state.sessionSnapshots[id] || { running: false }; } },
      eventSource: {
        getSnapshot: function () { return { entries: state.events[id] || [] }; },
        subscribe: function (fn) { listeners.add(fn); return function () { listeners.delete(fn); }; },
      },
    };
  }

  function ensureBinding(id) {
    if (!state.bindings[id]) state.bindings[id] = makeBinding(id);
    return state.bindings[id];
  }
  host.ensureBinding = ensureBinding;
  host.ensureInput = ensureInput;

  host.services.sessions.binding = function (id) { return state.bindings[id]; };
  const originalRetain = host.services.sessions.retain;
  host.services.sessions.retain = function (sessionId, options) {
    const reference = originalRetain(sessionId, options);
    reference.binding = ensureBinding(sessionId);
    return reference;
  };

  host.services.conversation = {
    input: {
      for: function (actx) {
        if (!actx || !actx.__sessionId) throw new Error('conversation.input.for requires a session scope');
        return ensureInput(actx.__sessionId);
      },
    },
  };
  host.services.uiWorkspace.openSession = function (id) { state.openedMain = (state.openedMain || []).concat(id); state.mainReference = { sessionId: id }; };

  host.services.sidebarRight.tabsIn = function (id) { return state.tabsBySession[id] || []; };
  host.services.sidebarRight.active = function () {
    const main = state.mainReference && state.mainReference.sessionId;
    const tabs = state.tabsBySession[main] || [];
    for (let i = 0; i < tabs.length; i += 1) if (tabs[i].id === state.activeTabId) return tabs[i];
    return undefined;
  };
  host.services.sidebarRight.focus = function (id) { state.focusCalls.push(id); state.activeTabId = id; };
  const originalOpenTab = host.services.sidebarRight.openTab;
  host.services.sidebarRight.openTab = function (kind, options) {
    originalOpenTab(kind, options);
    if (kind !== h.KIND) return;
    state.tabSeq += 1;
    const tab = { id: 'tab-' + state.tabSeq, kind: kind, title: '辅助对话' };
    state.tabsBySession['main-1'].push(tab);
    state.activeTabId = tab.id;
    state.lastOpenedTab = tab;
    state.lastOpenedOptions = options;
  };
  host.services.sidebarRightTabs.get = function (kind) {
    const list = state.tabTypes || [];
    for (let i = 0; i < list.length; i += 1) if (list[i].kind === kind) return list[i];
    return undefined;
  };

  host.emitEvent = function (id, ev) {
    (state.events[id] = state.events[id] || []).push(ev);
    const listeners = state.subs[id];
    if (listeners) Array.from(listeners).forEach(function (fn) { fn(); });
  };

  ensureBinding('main-1');
  return host;
}

function tabProps(parentSessionId, options) {
  const opts = options || {};
  return {
    sessionId: '',
    useTabInfo: function () {
      return { tab: { id: opts.tabId || '', navigation: { params: { parent: parentSessionId, instance: opts.instance || '', index: opts.index || 1 } } } };
    },
    renderSlot: function (name, slotProps) { return { type: 'slot', name: name, props: slotProps || {} }; },
    SessionProvider: function SessionProvider() {},
  };
}

function convProps(overrides) {
  const base = {
    sessionId: 'side-1',
    useSession: function (sel) { return sel({ blank: false, running: false, awaitingFirstTurn: false, openState: 'open', promptAttempted: true }); },
    useConversation: function (sel) { return sel({ activeTargets: new Set() }); },
    useSessions: function (sel) { return sel({ byId: { 'side-1': { blank: false } } }); },
    renderFactorySlot: function (factory, props, extra) { return { type: 'factory', factory: factory, props: props, extra: extra }; },
    assistToolbar: true,
    parentSessionId: 'main-1',
    onRefresh: function () {},
    onNewSideChat: function () {},
    refreshing: false,
    refreshError: null,
  };
  return Object.assign(base, overrides || {});
}

function assistantMessage(seq, text) {
  return { type: 'event', event: { type: 'assistant/message', seq: seq, data: { message: { content: [{ type: 'text', text: text }] } } } };
}

module.exports.run = async function run(ok) {
  /* ---------- 1: multiple side-chat tabs per conversation ---------- */
  const multi = richHost();
  multi.initialize();
  ok('features: tab type declares multiple instances', multi.tabType().multiple === true);

  const header = multi.render(multi.entry('conversation.session.header.actions').Component, {});
  header.tree.props.onClick({ preventDefault: function () {}, stopPropagation: function () {} });
  ok('features: first header click opens a side-chat tab', multi.state.tabsBySession['main-1'].length === 1
    && multi.state.openedTabs.length === 1, JSON.stringify(multi.state.openedTabs));
  const firstParams = multi.state.openedTabs[0].options.params;
  ok('features: new tab carries a private instance token and its index', typeof firstParams.instance === 'string'
    && firstParams.instance !== '' && firstParams.index === 1, JSON.stringify(firstParams));

  header.tree.props.onClick({ preventDefault: function () {}, stopPropagation: function () {} });
  ok('features: a repeat click focuses the existing side chat instead of opening another', multi.state.tabsBySession['main-1'].length === 1
    && multi.state.focusCalls.indexOf('tab-1') >= 0 && multi.state.openedTabs.length === 1,
    JSON.stringify({ focus: multi.state.focusCalls, opened: multi.state.openedTabs.length }));

  const titleEntry = multi.entry('sidebar.right.pane.tab.title');
  const title2 = multi.render(titleEntry.Component, { useTabInfo: function () { return { tab: { navigation: { params: { index: 2 } } } }; } }).tree;
  ok('features: numbered tab title shows its index', textOf(title2) === '辅助对话 2', textOf(title2));

  multi.state.nextSideId = 'side-1';
  const tabView1 = multi.mount(multi.entry('sidebar.right.pane.tab').Component,
    tabProps('main-1', { tabId: 'tab-1', instance: firstParams.instance, index: 1 }));
  await multi.flush();
  const slot1 = findBy(tabView1.tree, function (n) { return n.type === 'slot' && n.name === h.CONV_SLOT; });
  ok('features: ready tab passes the toolbar owners to the conversation seat', !!slot1 && slot1.props.assistToolbar === true
    && typeof slot1.props.onRefresh === 'function' && typeof slot1.props.onNewSideChat === 'function');
  ok('features: the retained branch asks for the conversation facet', multi.state.retained.length === 1
    && multi.state.retained[0].options.facets && multi.state.retained[0].options.facets.conversation === true);

  slot1.props.onNewSideChat();
  ok('features: new-side-chat opens another tab for the same conversation', multi.state.tabsBySession['main-1'].length === 2
    && multi.state.openedTabs.length === 2 && multi.state.openedTabs[1].options.params.index === 2,
    JSON.stringify(multi.state.openedTabs.map(function (e) { return e.options.params; })));

  multi.state.nextSideId = 'side-2';
  const secondParams = multi.state.openedTabs[1].options.params;
  const tabView2 = multi.mount(multi.entry('sidebar.right.pane.tab').Component,
    tabProps('main-1', { tabId: 'tab-2', instance: secondParams.instance, index: 2 }));
  await multi.flush();
  ok('features: a second mounted side-chat tab owns a separate branch', multi.state.retained.length === 2
    && multi.state.retained[1].sessionId === 'side-2', JSON.stringify(multi.state.retained.map(function (r) { return r.sessionId; })));

  /* ---------- 2: refresh snapshot in place ---------- */
  const refresh = richHost();
  refresh.state.nextSideId = 'side-1';
  refresh.initialize();
  const refreshView = refresh.mount(refresh.entry('sidebar.right.pane.tab').Component,
    tabProps('main-1', { tabId: 'tab-1', instance: 'refresh-instance', index: 1 }));
  await refresh.flush();
  let refreshSlot = findBy(refreshView.tree, function (n) { return n.type === 'slot' && n.name === h.CONV_SLOT; });
  refresh.state.nextSideId = 'side-2';
  refreshSlot.props.onRefresh();
  await refresh.flush();
  ok('features: refresh forks the main conversation again in the same tab', refresh.state.forkRequests.length === 2
    && refresh.state.retained.length === 2 && refresh.state.retained[1].sessionId === 'side-2');
  ok('features: refresh releases and archives the previous branch', refresh.state.released.indexOf('side-1') >= 0
    && refresh.state.archived.indexOf('side-1') >= 0);
  ok('features: after refresh the seat uses the new retained reference', !!findBy(refreshView.tree, function (n) { return n.props && n.props.session === refresh.state.retained[1]; }));

  refresh.state.forkImpl = function () { return Promise.reject(new Error('refresh fork boom')); };
  refresh.state.createImpl = function () { return Promise.reject(new Error('refresh create boom')); };
  refreshSlot = findBy(refreshView.tree, function (n) { return n.type === 'slot' && n.name === h.CONV_SLOT; });
  refreshSlot.props.onRefresh();
  await refresh.flush();
  const refreshedSlot = findBy(refreshView.tree, function (n) { return n.type === 'slot' && n.name === h.CONV_SLOT; });
  ok('features: a failed refresh leaves the live branch in place', refresh.state.retained.length === 2
    && refresh.state.archived.indexOf('side-2') < 0 && !!(refreshedSlot && refreshedSlot.props.refreshError));

  /* ---------- 4: bring the latest conclusion back to the main composer ---------- */
  const back = richHost();
  back.initialize();
  back.ensureBinding('side-1');
  back.ensureInput('side-1');
  back.state.sessionSnapshots['side-1'] = { running: false };
  back.state.events['side-1'] = [
    assistantMessage(1, 'old answer inherited from main'),
    { type: 'event', event: { type: 'session/end-seed', seq: 2, data: { inherited: true } } },
    assistantMessage(3, 'first side answer'),
    { type: 'event', event: { type: 'assistant/message', seq: 4, data: { message: { content: [{ type: 'text', text: 'the conclusion\nwith two lines' }] } } } },
  ];
  const backView = back.mount(back.entry(h.CONV_SLOT).Component, convProps({ sessionId: 'side-1', parentSessionId: 'main-1' }));
  let backButton = findButton(backView.tree, '带回主线');
  ok('features: bring-back button is enabled for a settled conclusion', !!backButton && backButton.props.disabled === false);
  backButton.props.onClick({});
  ok('features: bring-back inserts only the latest side-chat conclusion into the main composer',
    back.state.inputs['main-1'].quotes.length === 1
    && back.state.inputs['main-1'].quotes[0].text === 'the conclusion\nwith two lines'
    && back.state.inputs['side-1'].quotes.length === 0,
    JSON.stringify(back.state.inputs['main-1'].quotes));

  back.state.sessionSnapshots['side-1'] = { running: true };
  backView.rerender();
  backButton = findButton(backView.tree, '带回主线');
  ok('features: bring-back is disabled while the side chat is still running', !!backButton && backButton.props.disabled === true,
    backButton && String(backButton.props.disabled));

  const emptyBack = richHost();
  emptyBack.initialize();
  emptyBack.ensureBinding('side-2');
  emptyBack.state.sessionSnapshots['side-2'] = { running: false };
  emptyBack.state.events['side-2'] = [assistantMessage(1, 'only inherited text'), { type: 'event', event: { type: 'session/end-seed', seq: 2, data: { inherited: true } } }];
  const emptyView = emptyBack.mount(emptyBack.entry(h.CONV_SLOT).Component, convProps({ sessionId: 'side-2' }));
  const emptyButton = findButton(emptyView.tree, '带回主线');
  ok('features: inherited main history is never offered as the side-chat conclusion', !!emptyButton && emptyButton.props.disabled === true);

  const noBoundary = richHost();
  noBoundary.initialize();
  noBoundary.ensureBinding('side-4');
  noBoundary.state.sessionSnapshots['side-4'] = { running: false };
  noBoundary.state.events['side-4'] = [assistantMessage(1, 'a message without an inherited boundary')];
  const noBoundaryView = noBoundary.mount(noBoundary.entry(h.CONV_SLOT).Component, convProps({ sessionId: 'side-4' }));
  const noBoundaryButton = findButton(noBoundaryView.tree, '带回主线');
  ok('features: without an inherited boundary no message is offered as a conclusion', !!noBoundaryButton && noBoundaryButton.props.disabled === true);

  /* ---------- 5: toolbar controls ---------- */
  const bar = richHost();
  bar.initialize();
  bar.ensureBinding('side-5');
  bar.ensureInput('side-5');
  bar.state.sessionSnapshots['side-5'] = { running: false };
  bar.state.events['side-5'] = [
    { type: 'event', event: { type: 'session/end-seed', seq: 1, data: { inherited: true } } },
    assistantMessage(2, 'a settled conclusion'),
  ];
  let refreshCalls = 0;
  let newCalls = 0;
  const barView = bar.mount(bar.entry(h.CONV_SLOT).Component, convProps({
    sessionId: 'side-5', onRefresh: function () { refreshCalls += 1; }, onNewSideChat: function () { newCalls += 1; },
  }));
  findButton(barView.tree, '刷新快照').props.onClick({});
  findButton(barView.tree, '新开侧聊').props.onClick({});
  ok('features: toolbar refresh and new-side-chat buttons call their owners', refreshCalls === 1 && newCalls === 1);
  barView.setProps(convProps({ sessionId: 'side-5', refreshing: true, refreshError: new Error('boom') }));
  ok('features: refreshing disables the refresh control and shows the refresh error',
    !!findButton(barView.tree, '正在刷新…') && findButton(barView.tree, '正在刷新…').props.disabled === true
    && textOf(barView.tree).indexOf('刷新快照失败') >= 0);


  /* ---------- 6: system-language localization ---------- */
  const SYSTEM_CASES = [['zh-CN', 'zh'], ['en-US', 'en'], ['ja-JP', 'ja'], ['es-ES', 'es'], ['fr-FR', 'fr'], ['de-DE', 'de'], ['ru-RU', 'ru'], ['pt-BR', 'pt']];
  let systemLocaleFailures = [];
  for (const pair of SYSTEM_CASES) {
    const langId = pair[1];
    const localeFile = h.readLocaleFile(langId);
    const locHost = richHost();
    locHost.sandbox.navigator.languages = [pair[0]];
    locHost.initialize();
    const localizedTitle = locHost.tabType().title();
    const localizedHeader = textOf(locHost.render(locHost.entry('conversation.session.header.actions').Component, {}).tree);
    const locConv = locHost.mount(locHost.entry(h.CONV_SLOT).Component, convProps({ sessionId: 'nobody' }));
    const locText = textOf(locConv.tree);
    if (localizedTitle !== localeFile['tab.title'] || localizedHeader !== localeFile['header.button']
      || locText.indexOf(localeFile['toolbar.refresh']) < 0 || locText.indexOf(localeFile['toolbar.return']) < 0) {
      systemLocaleFailures.push(langId + ':' + JSON.stringify([localizedTitle, localizedHeader]));
    }
  }
  ok('features: toolbar follows the eight system languages via navigator.languages', systemLocaleFailures.length === 0, JSON.stringify(systemLocaleFailures));

  const dynamicLocale = richHost();
  dynamicLocale.initialize();
  const fallbackTitle = dynamicLocale.tabType().title();
  dynamicLocale.sandbox.navigator.languages = ['ja-JP', 'en-US'];
  ok('features: system language is read at call time and unknown host locale falls back to the dictionaries',
    fallbackTitle === '辅助对话' && dynamicLocale.tabType().title() === 'サイドチャット');

  const injectedHost = richHost();
  injectedHost.sandbox.navigator.languages = ['de-DE'];
  injectedHost.initialize();
  const injectedHeader = textOf(injectedHost.render(injectedHost.entry('conversation.session.header.actions').Component,
    { t: function () { return 'PRODUCT-LOCALE'; } }).tree);
  ok('features: system language wins over the product locale translator', injectedHeader === 'Seitenchat', injectedHeader);
};
