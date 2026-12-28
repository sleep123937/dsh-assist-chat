// Assist chat — Client half.
//
// A right-dock seat that opens a *separate* Session: the side conversation has
// its own transcript, its own agent and its own context, so asking it something
// never disturbs the main thread. The panel reuses the product's own
// Conversation surface ("conversation.content") instead of redrawing a chat, so
// markdown, tool calls, approvals and streaming all behave exactly like the main
// conversation.
//
// Two product surfaces are patched from the outside, both through conventions
// the product keeps stable:
//   1. The left catalog renders one row per Session carrying
//      data-row-key="session:<id>" and a "show more" button carrying
//      data-row-key="overflow:<groupKey>". Branch rows are hidden with
//      display:none (an archived Session cannot run a model step, so hiding must
//      stay presentation-only), and the "show more" count is corrected so the
//      hidden rows are not promised to the user.
//   2. Ctrl+Shift+B (Cmd+Shift+B on macOS) opens or focuses the side chat. The
//      product registers commands through the shortcuts service, so the Desktop
//      shell gets a real, configurable command. The Web build already binds the
//      same chord to "collapse the right sidebar", therefore a capture-phase
//      window listener consumes the chord before the host's bubble-phase
//      dispatcher runs.
window.__ModuleLoader__.load({
  id: 'dsh-assist-chat',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const Fragment = React.Fragment;

    /* ------------------------------------------------------------------ *
     * Constants
     * ------------------------------------------------------------------ */

    /** Localization namespace, also used by the Client locale service. */
    const NS = 'dsh-assist-chat';
    /** Implementation id: loader id, tab-type registry key and style tag owner. */
    const IMPL_ID = 'dsh-assist-chat';
    /** Right-dock page kind. Since 0.2.0 the tab type is multi-instance; the shortcut focuses an existing chat first. */
    const KIND = 'assistchat';
    /** Key of the right-dock tab body slot owned by this plugin. */
    const TAB_SLOT = 'sidebar.right.pane.tab';
    /** Conversation slot mounted inside the tab body. */
    const CONV_SLOT = 'sidebar.assist.conversation';
    /** Session-header seat that carries the entry button. */
    const HEADER_SLOT = 'conversation.session.header.actions';
    /** Keyed slot through which a tab type supplies its live chip title. */
    const TAB_TITLE_SLOT = 'sidebar.right.pane.tab.title';

    /** Verbose tracing switch; warnings are always reported. */
    const DEBUG = false;

    /**
     * Global command that opens or focuses the side chat.
     * On Desktop the shell binds primary+shift+KeyB (Ctrl+Shift+B / Cmd+Shift+B).
     * Defaults are declared for desktop profiles only: the Web build already binds
     * the same chord to sidebar.right.toggle and shortcuts.register rejects
     * overlapping defaults across every profile, so a Web default would throw.
     */
    const SHORTCUT_ID = 'dsh-assist-chat.open';
    const SHORTCUT_KEY_CODE = 'KeyB';
    const SHORTCUT_MODIFIERS = ['primary', 'shift'];
    const SHORTCUT_REGIONS = ['page', 'editable', 'terminal'];
    /** Debounce between the native bridge command and the DOM fallback for one press. */
    const SHORTCUT_DEBOUNCE_MS = 250;
    function shortcutBinding() {
      return { code: SHORTCUT_KEY_CODE, modifiers: SHORTCUT_MODIFIERS.slice() };
    }
    const SHORTCUT_DEFAULTS = {
      'desktop:macos': shortcutBinding(),
      'desktop:windows': shortcutBinding(),
      'desktop:linux': shortcutBinding()
    };

    /** Left-catalog conventions (see dsh-client-ui-workspace: rows / overflow button). */
    const ROW_KEY_PREFIX = 'session:';
    const OVERFLOW_KEY_PREFIX = 'overflow:';
    const ROW_SELECTOR = '[data-row-key^="' + ROW_KEY_PREFIX + '"]';
    const OVERFLOW_SELECTOR = '[data-row-key^="' + OVERFLOW_KEY_PREFIX + '"]';
    /** Attribute and rule that hide our branch rows without archiving them. */
    const HIDE_ATTR = 'data-assist-hidden';
    /** Attribute that suppresses a counter whose remaining rows are all ours. */
    const OVERFLOW_EMPTY_ATTR = 'data-assist-overflow-empty';
    const HIDE_STYLE_TEXT = '[' + HIDE_ATTR + ']{display:none !important}[' + OVERFLOW_EMPTY_ATTR + ']{display:none !important}';

    /* ------------------------------------------------------------------ *
     * 0.2.0: side-chat toolbar actions and multi-tab bookkeeping
     * ------------------------------------------------------------------ */

    let quoteTokenSeq = 0;

    /** A private token carried in tab navigation params for one side-chat tab instance. */
    function newTabInstance() {
      quoteTokenSeq += 1;
      return 'assistchat-' + Date.now().toString(36) + '-' + quoteTokenSeq.toString(36);
    }

    /** Monotonic per-conversation numbering for side-chat tab titles (survives tab close). */
    const sideTabIndexCursor = new Map();
    function nextSideTabIndex(parentSessionId) {
      const count = sideTabsIn(parentSessionId).length;
      let next = sideTabIndexCursor.get(parentSessionId);
      if (next === undefined || next < count) next = count;
      next += 1;
      sideTabIndexCursor.set(parentSessionId, next);
      return next;
    }

    /** Side-chat tabs currently open for one main conversation. */
    function sideTabsIn(sessionId) {
      try {
        const sidebarRight = getService('sidebarRight');
        const tabs = sidebarRight && typeof sidebarRight.tabsIn === 'function' ? sidebarRight.tabsIn(sessionId) : null;
        if (!tabs) return [];
        const result = [];
        for (let i = 0; i < tabs.length; i += 1) {
          if (tabs[i] && tabs[i].kind === KIND) result.push(tabs[i]);
        }
        return result;
      } catch (e) {
        return [];
      }
    }

    /** Pick the side-chat tab to act on: the active one when it is a side chat, else the last. */
    function chooseSideTab(tabs) {
      if (!tabs || tabs.length === 0) return null;
      try {
        const sidebarRight = getService('sidebarRight');
        const active = sidebarRight && typeof sidebarRight.active === 'function' ? sidebarRight.active() : undefined;
        if (active && active.kind === KIND) {
          for (let i = 0; i < tabs.length; i += 1) {
            if (tabs[i].id === active.id) return tabs[i];
          }
        }
      } catch (e) {}
      return tabs[tabs.length - 1];
    }

    /**
     * Insert text as an atomic quote into one session's composer.
     * @param sessionId - target session.
     * @param text - quoted text.
     * @param reference - optional retained SessionReference already holding the session.
     * @returns whether the composer accepted the quote.
     */
    function insertQuoteIntoTarget(sessionId, text, reference) {
      if (typeof text !== 'string' || text.trim() === '') return false;
      try {
        let binding = reference && reference.binding ? reference.binding : undefined;
        if (!binding) {
          const sessions = sessionsService();
          binding = sessions && typeof sessions.binding === 'function' ? sessions.binding(sessionId) : undefined;
        }
        if (!binding || !binding.ctx) return false;
        const conversation = getService('conversation');
        if (!conversation || !conversation.input || typeof conversation.input.for !== 'function') return false;
        const input = conversation.input.for(binding.ctx);
        if (!input || typeof input.insertQuote !== 'function') return false;
        const inserted = input.insertQuote(text) === true;
        if (inserted && typeof input.focus === 'function') {
          try { input.focus(); } catch (e) {}
        }
        return inserted;
      } catch (error) {
        warn('insert quote failed', error);
        return false;
      }
    }

    /** Per-session reduction of the event window, consumed by latestSideConclusion. */
    const conclusionCache = new Map();

    /** A blank accumulator for one pass over conclusion-relevant events. */
    function newConclusionState() {
      return { boundary: -1, boundaryFound: false, bestSeq: -1, bestText: '' };
    }

    function cloneConclusionState(state) {
      return { boundary: state.boundary, boundaryFound: state.boundaryFound, bestSeq: state.bestSeq, bestText: state.bestText };
    }

    /**
     * Fold conclusion-relevant events into state. The boundary pass runs first
     * so an earlier message can never be accepted before a later boundary.
     */
    function scanConclusionEntries(state, entries, start) {
      for (let i = start || 0; i < entries.length; i += 1) {
        const entry = entries[i];
        const event = entry && entry.type === 'event' ? entry.event : null;
        if (event && event.type === 'session/end-seed' && event.data && event.data.inherited === true && typeof event.seq === 'number') {
          state.boundaryFound = true;
          if (event.seq > state.boundary) state.boundary = event.seq;
        }
      }
      for (let i = start || 0; i < entries.length; i += 1) {
        const entry = entries[i];
        const event = entry && entry.type === 'event' ? entry.event : null;
        if (!event || event.type !== 'assistant/message' || typeof event.seq !== 'number' || event.seq <= state.boundary) continue;
        if (event.surfaceOp !== undefined && event.surfaceOp !== 'append') continue;
        const message = event.data && event.data.message;
        const content = message && Array.isArray(message.content) ? message.content : [];
        const pieces = [];
        for (let j = 0; j < content.length; j += 1) {
          const block = content[j];
          if (block && block.type === 'text' && typeof block.text === 'string' && block.text.trim() !== '') pieces.push(block.text);
        }
        const text = pieces.join('\n\n').trim();
        if (text !== '' && event.seq > state.bestSeq) { state.bestSeq = event.seq; state.bestText = text; }
      }
      return state;
    }

    function conclusionResult(state, running) {
      if (!state.boundaryFound) return { state: 'empty', text: '' };
      if (running) return { state: 'running', text: state.bestText };
      if (state.bestText === '') return { state: 'empty', text: '' };
      return { state: 'ready', text: state.bestText };
    }

    /**
     * Read the side chat's own last conclusion from its durable events, ignoring the
     * inherited main-conversation history. Empty until the side chat has answered.
     * The event window is folded incrementally and cached per Session.
     * @returns { state: 'ready' | 'running' | 'empty' | 'unavailable', text }
     */
    function latestSideConclusion(sessionId) {
      try {
        const sessions = sessionsService();
        const binding = sessions && typeof sessions.binding === 'function' ? sessions.binding(sessionId) : undefined;
        if (!binding || !binding.eventSource) return { state: 'unavailable', text: '' };
        let running = false;
        try {
          const snap = binding.session && typeof binding.session.getSnapshot === 'function' ? binding.session.getSnapshot() : null;
          running = !!(snap && snap.running);
        } catch (e) {}
        const windowSnapshot = typeof binding.eventSource.getSnapshot === 'function' ? binding.eventSource.getSnapshot() : binding.eventSource;
        const revision = windowSnapshot && typeof windowSnapshot.revision === 'number' ? windowSnapshot.revision : null;
        let cached = conclusionCache.get(sessionId);
        let state;

        if (cached && revision !== null && cached.revision === revision && cached.state) {
          // Same immutable event-window snapshot: avoid re-reading (and, on the
          // real event source, re-materialising) the whole entry list.
          state = cached.state;
        } else if (cached && revision !== null && cached.revision === revision - 1 && windowSnapshot.change
          && windowSnapshot.change.kind === 'append' && Array.isArray(windowSnapshot.change.entries) && cached.state) {
          // Append-only change: fold only the new delta instead of rescanning
          // every earlier entry for every streamed event.
          state = cloneConclusionState(cached.state);
          scanConclusionEntries(state, windowSnapshot.change.entries, 0);
          conclusionCache.set(sessionId, { revision: revision, state: state });
        } else {
          const entries = (windowSnapshot && windowSnapshot.entries) || [];
          if (cached && revision === null && cached.entriesRef === entries && cached.state
            && entries.length >= cached.count && cached.lastEntry === entries[cached.count - 1]) {
            state = cloneConclusionState(cached.state);
            scanConclusionEntries(state, entries, cached.count);
          } else {
            state = newConclusionState();
            scanConclusionEntries(state, entries, 0);
          }
          conclusionCache.set(sessionId, {
            revision: revision, state: state, entriesRef: entries,
            count: entries.length, lastEntry: entries[entries.length - 1]
          });
        }
        return conclusionResult(state, running);
      } catch (error) {
        warn('read conclusion failed', error);
        return { state: 'unavailable', text: '' };
      }
    }

    /**
     * Bring the side chat's last conclusion back as one quote in the main composer.
     * The user reviews and sends it; this never sends on its own.
     */
    function returnConclusionToMain(sideSessionId, parentSessionId) {
      const info = latestSideConclusion(sideSessionId);
      if (info.state === 'running') return { ok: false, reason: 'running' };
      if (info.state === 'empty') return { ok: false, reason: 'empty' };
      if (info.state !== 'ready') return { ok: false, reason: 'unavailable' };
      const mainSessionId = parentSessionId || currentMainSessionId();
      if (!mainSessionId) return { ok: false, reason: 'noMain' };
      if (!insertQuoteIntoTarget(mainSessionId, info.text)) return { ok: false, reason: 'insertFailed' };
      try {
        const uiWorkspace = getService('uiWorkspace');
        if (uiWorkspace && typeof uiWorkspace.openSession === 'function' && currentMainSessionId() !== mainSessionId) {
          uiWorkspace.openSession(mainSessionId);
        }
      } catch (e) {}
      return { ok: true, text: info.text };
    }

    /** Open another independent side chat for a conversation. */
    function openNewSideChat(parentSessionId) {
      const parent = parentSessionId || currentMainSessionId();
      if (!parent) return false;
      const sidebarRight = getService('sidebarRight');
      if (!sidebarRight || typeof sidebarRight.openTab !== 'function') return false;
      try {
        sidebarRight.openTab(KIND, { params: { parent: parent, instance: newTabInstance(), index: nextSideTabIndex(parent) } });
        return true;
      } catch (error) {
        warn('open new side chat failed', error);
        return false;
      }
    }

    /* ------------------------------------------------------------------ *
     * Locale
     * ------------------------------------------------------------------ */

    const ZH = {
      'tab.title': '辅助对话',
      'guide.title': '辅助对话',
      'guide.description': '开一个与主对话隔离的旁支会话，随时追问而不打断主线',
      'header.button': '辅助对话',
      'header.buttonTitle': '在右侧栏开启辅助对话',
      'shortcut.open': '打开辅助对话',
      'shortcut.noSession': '当前没有可用的主对话',
      'status.creating': '正在准备辅助对话…',
      'status.error': '无法开启辅助对话',
      'retry': '重试',
      'toolbar.label': '辅助对话工具栏',
      'toolbar.refresh': '刷新快照',
      'toolbar.refreshTitle': '重新 fork 主对话的最新状态，并在当前标签里继续',
      'toolbar.refreshing': '正在刷新…',
      'toolbar.new': '新开侧聊',
      'toolbar.newTitle': '为当前主对话再开一个独立的辅助对话',
      'toolbar.return': '带回主线',
      'toolbar.returnTitle': '把辅助对话的最后一条已定稿回答作为引用插入主对话输入框',
      'toolbar.waiting': '回答完成后才能带回',
      'toolbar.noConclusion': '还没有可带回的回答',
      'toolbar.unavailable': '当前宿主不支持读取回答',
      'toolbar.returned': '最后一条回答已作为引用插入主对话输入框',
      'toolbar.returnFailed': '无法把回答插入主对话输入框',
      'toolbar.refreshFailed': '刷新快照失败，当前对话仍然保留'
    };
    const EN = {
      'tab.title': 'Side chat',
      'guide.title': 'Side chat',
      'guide.description': 'Open a side conversation isolated from the main thread',
      'header.button': 'Side chat',
      'header.buttonTitle': 'Open side chat in the right sidebar',
      'shortcut.open': 'Open side chat',
      'shortcut.noSession': 'No main conversation is available',
      'status.creating': 'Preparing side chat…',
      'status.error': 'Could not open side chat',
      'retry': 'Retry',
      'toolbar.label': 'Side chat toolbar',
      'toolbar.refresh': 'Refresh snapshot',
      'toolbar.refreshTitle': 'Re-fork the latest main conversation in this tab',
      'toolbar.refreshing': 'Refreshing…',
      'toolbar.new': 'New side chat',
      'toolbar.newTitle': 'Open another independent side chat for this conversation',
      'toolbar.return': 'Bring back',
      'toolbar.returnTitle': 'Insert the side chat\'s last settled answer as a quote into the main composer',
      'toolbar.waiting': 'Wait for the answer to finish',
      'toolbar.noConclusion': 'No answer to bring back yet',
      'toolbar.unavailable': 'This host does not expose answer data',
      'toolbar.returned': 'Last answer quoted in the main composer',
      'toolbar.returnFailed': 'Could not insert the answer into the main composer',
      'toolbar.refreshFailed': 'Could not refresh the snapshot; this side chat is still here'
    };
    const JA = {
      "tab.title": "サイドチャット",
      "guide.title": "サイドチャット",
      "guide.description": "メインスレッドから切り離されたサイド会話を開く",
      "header.button": "サイドチャット",
      "header.buttonTitle": "右サイドバーでサイドチャットを開く",
      "shortcut.open": "サイドチャットを開く",
      "shortcut.noSession": "利用できるメイン会話がありません",
      "status.creating": "サイドチャットを準備中…",
      "status.error": "サイドチャットを開けませんでした",
      "retry": "再試行",
      "toolbar.label": "サイドチャットツールバー",
      "toolbar.refresh": "スナップショット更新",
      "toolbar.refreshTitle": "このタブでメイン会話の最新状態を再フォーク",
      "toolbar.refreshing": "更新中…",
      "toolbar.new": "新しいサイドチャット",
      "toolbar.newTitle": "この会話の独立したサイドチャットをもう一つ開く",
      "toolbar.return": "メインに戻す",
      "toolbar.returnTitle": "サイドチャットの最後の回答を引用としてメインの入力欄に挿入",
      "toolbar.waiting": "回答が終わってから戻せます",
      "toolbar.noConclusion": "戻せる回答はまだありません",
      "toolbar.unavailable": "このホストは回答を読めません",
      "toolbar.returned": "最後の回答を引用としてメイン入力欄に挿入しました",
      "toolbar.returnFailed": "メイン入力欄に挿入できませんでした",
      "toolbar.refreshFailed": "スナップショットの更新に失敗しました。この会話はそのまま残ります"
    };

    const ES = {
      "tab.title": "Chat lateral",
      "guide.title": "Chat lateral",
      "guide.description": "Abrir una conversación lateral aislada del hilo principal",
      "header.button": "Chat lateral",
      "header.buttonTitle": "Abrir el chat lateral en la barra lateral derecha",
      "shortcut.open": "Abrir chat lateral",
      "shortcut.noSession": "No hay ninguna conversación principal disponible",
      "status.creating": "Preparando el chat lateral…",
      "status.error": "No se pudo abrir el chat lateral",
      "retry": "Reintentar",
      "toolbar.label": "Barra de herramientas del chat lateral",
      "toolbar.refresh": "Actualizar instantánea",
      "toolbar.refreshTitle": "Volver a bifurcar la conversación principal más reciente en esta pestaña",
      "toolbar.refreshing": "Actualizando…",
      "toolbar.new": "Nuevo chat lateral",
      "toolbar.newTitle": "Abrir otro chat lateral independiente para esta conversación",
      "toolbar.return": "Traer de vuelta",
      "toolbar.returnTitle": "Insertar la última respuesta del chat lateral como cita en el compositor principal",
      "toolbar.waiting": "Espera a que termine la respuesta",
      "toolbar.noConclusion": "Aún no hay respuesta para traer",
      "toolbar.unavailable": "Este host no expone datos de respuesta",
      "toolbar.returned": "La última respuesta se citó en el compositor principal",
      "toolbar.returnFailed": "No se pudo insertar la última respuesta en el compositor principal",
      "toolbar.refreshFailed": "No se pudo actualizar la instantánea; este chat lateral sigue aquí"
    };

    const FR = {
      "tab.title": "Chat latéral",
      "guide.title": "Chat latéral",
      "guide.description": "Ouvrir une conversation latérale isolée du fil principal",
      "header.button": "Chat latéral",
      "header.buttonTitle": "Ouvrir le chat latéral dans la barre latérale droite",
      "shortcut.open": "Ouvrir le chat latéral",
      "shortcut.noSession": "Aucune conversation principale disponible",
      "status.creating": "Préparation du chat latéral…",
      "status.error": "Impossible d’ouvrir le chat latéral",
      "retry": "Réessayer",
      "toolbar.label": "Barre du chat latéral",
      "toolbar.refresh": "Actualiser l’instantané",
      "toolbar.refreshTitle": "Reforker le dernier état de la conversation principale dans cet onglet",
      "toolbar.refreshing": "Actualisation…",
      "toolbar.new": "Nouveau chat latéral",
      "toolbar.newTitle": "Ouvrir un autre chat latéral indépendant pour cette conversation",
      "toolbar.return": "Ramener au fil principal",
      "toolbar.returnTitle": "Insérer la dernière réponse du chat latéral en citation dans le compositeur principal",
      "toolbar.waiting": "Attendez la fin de la réponse",
      "toolbar.noConclusion": "Aucune réponse à ramener pour l’instant",
      "toolbar.unavailable": "Cet hôte n’expose pas les données de réponse",
      "toolbar.returned": "La dernière réponse a été citée dans le compositeur principal",
      "toolbar.returnFailed": "Impossible d’insérer la dernière réponse dans le compositeur principal",
      "toolbar.refreshFailed": "Impossible d’actualiser l’instantané ; ce chat latéral est conservé"
    };

    const DE = {
      "tab.title": "Seitenchat",
      "guide.title": "Seitenchat",
      "guide.description": "Eine vom Haupt-Thread getrennte Seitenunterhaltung öffnen",
      "header.button": "Seitenchat",
      "header.buttonTitle": "Seitenchat in der rechten Seitenleiste öffnen",
      "shortcut.open": "Seitenchat öffnen",
      "shortcut.noSession": "Kein Hauptgespräch verfügbar",
      "status.creating": "Seitenchat wird vorbereitet…",
      "status.error": "Seitenchat konnte nicht geöffnet werden",
      "retry": "Wiederholen",
      "toolbar.label": "Seitenchat-Leiste",
      "toolbar.refresh": "Schnappschuss aktualisieren",
      "toolbar.refreshTitle": "Die neueste Hauptunterhaltung in diesem Tab neu verzweigen",
      "toolbar.refreshing": "Wird aktualisiert…",
      "toolbar.new": "Neuer Seitenchat",
      "toolbar.newTitle": "Einen weiteren unabhängigen Seitenchat für diese Unterhaltung öffnen",
      "toolbar.return": "Zurückholen",
      "toolbar.returnTitle": "Die letzte Antwort des Seitenchats als Zitat in den Haupt-Editor einfügen",
      "toolbar.waiting": "Warten, bis die Antwort abgeschlossen ist",
      "toolbar.noConclusion": "Noch keine Antwort zum Zurückholen",
      "toolbar.unavailable": "Dieser Host stellt keine Antwortdaten bereit",
      "toolbar.returned": "Letzte Antwort als Zitat im Haupt-Editor eingefügt",
      "toolbar.returnFailed": "Letzte Antwort konnte nicht in den Haupt-Editor eingefügt werden",
      "toolbar.refreshFailed": "Schnappschuss konnte nicht aktualisiert werden; der Seitenchat bleibt bestehen"
    };

    const RU = {
      "tab.title": "Боковой чат",
      "guide.title": "Боковой чат",
      "guide.description": "Открыть боковой разговор, изолированный от основной ветки",
      "header.button": "Боковой чат",
      "header.buttonTitle": "Открыть боковой чат в правой боковой панели",
      "shortcut.open": "Открыть боковой чат",
      "shortcut.noSession": "Нет доступного основного разговора",
      "status.creating": "Подготовка бокового чата…",
      "status.error": "Не удалось открыть боковой чат",
      "retry": "Повторить",
      "toolbar.label": "Панель бокового чата",
      "toolbar.refresh": "Обновить снимок",
      "toolbar.refreshTitle": "Заново ответвить последнее состояние основного разговора в этой вкладке",
      "toolbar.refreshing": "Обновление…",
      "toolbar.new": "Новый боковой чат",
      "toolbar.newTitle": "Открыть ещё один независимый боковой чат для этого разговора",
      "toolbar.return": "Вернуть в основное",
      "toolbar.returnTitle": "Вставить последний ответ бокового чата как цитату в поле ввода основного чата",
      "toolbar.waiting": "Дождитесь завершения ответа",
      "toolbar.noConclusion": "Пока нет ответа для возврата",
      "toolbar.unavailable": "Этот хост не предоставляет данные ответа",
      "toolbar.returned": "Последний ответ вставлен цитатой в основной ввод",
      "toolbar.returnFailed": "Не удалось вставить ответ в основной ввод",
      "toolbar.refreshFailed": "Не удалось обновить снимок; этот боковой чат остаётся"
    };

    const PT = {
      "tab.title": "Chat lateral",
      "guide.title": "Chat lateral",
      "guide.description": "Abrir uma conversa lateral isolada da linha principal",
      "header.button": "Chat lateral",
      "header.buttonTitle": "Abrir o chat lateral na barra lateral direita",
      "shortcut.open": "Abrir chat lateral",
      "shortcut.noSession": "Nenhuma conversa principal disponível",
      "status.creating": "Preparando o chat lateral…",
      "status.error": "Não foi possível abrir o chat lateral",
      "retry": "Tentar novamente",
      "toolbar.label": "Barra do chat lateral",
      "toolbar.refresh": "Atualizar instantâneo",
      "toolbar.refreshTitle": "Refazer o fork da conversa principal mais recente nesta aba",
      "toolbar.refreshing": "Atualizando…",
      "toolbar.new": "Novo chat lateral",
      "toolbar.newTitle": "Abrir outro chat lateral independente para esta conversa",
      "toolbar.return": "Trazer de volta",
      "toolbar.returnTitle": "Inserir a última resposta do chat lateral como citação no campo principal",
      "toolbar.waiting": "Aguarde a resposta terminar",
      "toolbar.noConclusion": "Ainda não há resposta para trazer de volta",
      "toolbar.unavailable": "Este host não expõe dados de resposta",
      "toolbar.returned": "Última resposta citada no campo principal",
      "toolbar.returnFailed": "Não foi possível inserir a última resposta no campo principal",
      "toolbar.refreshFailed": "Não foi possível atualizar o instantâneo; este chat lateral continua aqui"
    };

    const LOCALE_TABLES = { zh: ZH, en: EN, ja: JA, es: ES, fr: FR, de: DE, ru: RU, pt: PT };
    const LOCALE_IDS = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt'];

    let rootCtx = null;
    let localeSvc = null;
    let localeBound = null;
    let registryState = null;

    /**
     * Resolve the Client locale service lazily; it may mount after this plugin.
     * @returns the locale service, or null.
     */
    function localeService() {
      if (localeSvc) return localeSvc;
      try {
        const service = getService('locale');
        if (service && (typeof service.bind === 'function'
          || typeof service.translate === 'function'
          || typeof service.t === 'function')) {
          localeSvc = service;
        }
      } catch (e) {}
      return localeSvc;
    }

    /**
     * Translate one of our keys through the live Client locale service.
     *
     * The shipped service exposes bind(ns) (a function that resolves the active
     * locale on every call) and translate(ns, key, params); earlier builds exposed
     * t(ns, key, params). bind wins because it follows a locale switch without the
     * plugin being re-applied. The bundled tables remain the last resort so the
     * UI never shows a raw key.
     * @param key - message key.
     * @param vars - interpolation values for name placeholders.
     * @returns the localized string.
     */
    /**
     * The host system language, reduced to a locale id this plugin ships.
     * navigator.languages is the OS/browser preference list; we skip unknown ids.
     * @returns {string|null} a locale id from LOCALE_TABLES, or null.
     */
    let systemLocaleCacheKey = null;
    let systemLocaleCacheValue = null;

    function systemLocaleId() {
      try {
        const list = typeof navigator !== 'undefined' && navigator && Array.isArray(navigator.languages)
          ? navigator.languages : [];
        const key = list.join('\u0000');
        if (key === systemLocaleCacheKey) return systemLocaleCacheValue;
        let found = null;
        for (let i = 0; i < list.length; i += 1) {
          const base = String(list[i] || '').toLowerCase().replace(/_/g, '-').split('-')[0];
          if (LOCALE_TABLES[base]) { found = base; break; }
        }
        systemLocaleCacheKey = key;
        systemLocaleCacheValue = found;
        return found;
      } catch (e) {}
      return null;
    }

    function t(key, vars) {
      let value;
      const system = systemLocaleId();
      if (system && LOCALE_TABLES[system] && typeof LOCALE_TABLES[system][key] === 'string') {
        value = LOCALE_TABLES[system][key];
      }
      try {
        const service = localeService();
        if (value === undefined && service) {
          if (localeBound === null && typeof service.bind === 'function') {
            const bound = service.bind(NS);
            if (typeof bound === 'function') localeBound = bound;
          }
          if (typeof localeBound === 'function') value = localeBound(key, vars);
          else if (typeof service.translate === 'function') value = service.translate(NS, key, vars);
          else if (typeof service.t === 'function') value = service.t(NS, key, vars);
        }
      } catch (e) {}
      if (value === undefined || value === null) value = ZH[key] || EN[key] || key;
      if (vars) {
        value = String(value).replace(/\{(\w+)\}/g, function (m, k) {
          return vars[k] === undefined ? m : String(vars[k]);
        });
      }
      return String(value);
    }

    /**
     * The reactive translator a slot entry receives through its locale option;
     * hosts (and early renders) without the injected seat fall back to the
     * module-level translator.
     * @param props - slot entry props.
     * @returns a translate function.
     */
    function translatorOf(props) {
      // The product locale is a user preference; this plugin's small toolbar
      // copy follows the OS language list instead (falling back to the
      // product/i18n service only when the OS names no supported locale).
      if (systemLocaleId() !== null) return t;
      const injected = props && props.t;
      return typeof injected === 'function' ? injected : t;
    }

    /**
     * Slot-registration option opting an entry into the product's locale-bound
     * translator. Undefined on hosts whose locale service predates bind(): the
     * registration stays valid and the component falls back to the module one.
     * @returns the locale namespace, or undefined.
     */
    function slotLocale() {
      const service = localeService();
      return service && typeof service.bind === 'function' ? NS : undefined;
    }

    /* ------------------------------------------------------------------ *
     * Logging helpers
     * ------------------------------------------------------------------ */

    /** Debug-only trace; never throws. */
    function log() {
      if (!DEBUG) return;
      try { console.log.apply(console, ['[assist-chat]'].concat([].slice.call(arguments))); } catch (e) {}
    }

    /** Warning channel for degraded-but-recoverable paths; never throws. */
    function warn() {
      try { console.warn.apply(console, ['[assist-chat]'].concat([].slice.call(arguments))); } catch (e) {}
    }

    /** Human-readable message for a thrown value. */
    function errorMessage(error) {
      if (error === undefined || error === null) return 'unknown error';
      return String((error && error.message) || error);
    }

    /* ------------------------------------------------------------------ *
     * Session plumbing
     * ------------------------------------------------------------------ */

    /**
     * Branch Session ids that must not show up in the left catalog. Hidden at the
     * DOM level rather than archived: an archived Session cannot run a model
     * step, so hiding through data would silently make the side chat read-only.
     */
    const hiddenBranchIds = new Set();

    // Lifecycle of a branch is the lifecycle of its tab, deliberately:
    //   open the seat  -> fork the main conversation *as it is right now*
    //   keep it open   -> the same branch (keepMounted keeps it mounted)
    //   close the tab  -> retire that branch (archive it, so the catalog stays clean)
    // Caching per parent across openings would serve a stale snapshot forever,
    // which is exactly what a side chat must not do.

    /**
     * Resolve a Cordis service, tolerating a disposed or partially built context.
     * @param name - service name.
     * @returns the service, or undefined.
     */
    function getService(name) {
      try { return rootCtx ? rootCtx.get(name) : undefined; } catch (e) { return undefined; }
    }

    /** The Session catalog service, or null. */
    function sessionsService() {
      return getService('sessions') || null;
    }

    /**
     * Best-effort working directory for a fresh Session when no Workspace claims
     * the current conversation. Falls back to the most recently updated Session.
     * @param sessions - Session catalog service.
     * @returns a directory path, or undefined.
     */
    function pickCwd(sessions) {
      try {
        const snapshot = sessions.list.getSnapshot();
        const ids = (snapshot && snapshot.ids) || [];
        let best;
        for (let i = 0; i < ids.length; i += 1) {
          const row = snapshot.byId[ids[i]];
          if (!row || !row.cwd) continue;
          if (!best || (row.updatedAt || 0) > (best.updatedAt || 0)) best = row;
        }
        return best ? best.cwd : undefined;
      } catch (e) {
        return undefined;
      }
    }

    /**
     * The Workspace a side conversation should be filed under: the one holding
     * the main conversation, else the most recently touched one.
     * @returns a workspace id, or undefined.
     */
    function pickWorkspaceId() {
      try {
        const uiWorkspace = getService('uiWorkspace');
        if (!uiWorkspace) return undefined;
        const list = uiWorkspace.workspaces && uiWorkspace.workspaces.list;
        const items = (list && list.getSnapshot && list.getSnapshot().items) || [];
        if (!items.length) return undefined;
        const mainReference = uiWorkspace.mainReference;
        const currentId = mainReference && mainReference.sessionId;
        if (currentId) {
          const holder = items.find(function (item) {
            return item && item.sessionIds && item.sessionIds.indexOf(currentId) >= 0;
          });
          if (holder) return holder.workspaceId;
        }
        const sessions = sessionsService();
        const snapshot = sessions && sessions.list.getSnapshot();
        const byId = (snapshot && snapshot.byId) || {};
        let bestId;
        let bestAt = -1;
        for (let i = 0; i < items.length; i += 1) {
          const item = items[i];
          if (!item || !item.workspaceId) continue;
          const ids = item.sessionIds || [];
          let latest = 0;
          for (let j = 0; j < ids.length; j += 1) {
            const row = byId[ids[j]];
            if (row && (row.updatedAt || 0) > latest) latest = row.updatedAt || 0;
          }
          if (latest > bestAt) { bestAt = latest; bestId = item.workspaceId; }
        }
        return bestId || items[0].workspaceId;
      } catch (e) {
        return undefined;
      }
    }

    /**
     * An archived Session cannot run a model step: DSH's archived-session gate
     * rejects every pre-step. Earlier builds archived side conversations to keep
     * the catalog clean, which silently ate every message, so restore any branch
     * that is still archived before it is used.
     * @param sessionId - branch Session id.
     */
    function ensureWritable(sessionId) {
      try {
        const uiWorkspace = getService('uiWorkspace');
        if (!uiWorkspace || typeof uiWorkspace.unarchiveSession !== 'function') return;
        const archived = uiWorkspace.workspaces
          && uiWorkspace.workspaces.list.getSnapshot().archivedSessionIds;
        if (!archived || archived.indexOf(sessionId) < 0) return;
        const pending = uiWorkspace.unarchiveSession(sessionId);
        if (pending && typeof pending.catch === 'function') pending.catch(function (error) {
          warn('unarchive side session failed', error);
        });
      } catch (e) {
        warn('unarchive check failed', e);
      }
    }

    /* ------------------------------------------------------------------ *
     * Left-catalog presentation: hide branches and fix the "show more" count
     * ------------------------------------------------------------------ */

    /** Session id carried by a catalog row, or undefined when the key is foreign. */
    function rowSessionId(row) {
      try {
        const key = (row && typeof row.getAttribute === 'function' && row.getAttribute('data-row-key')) || '';
        return key.indexOf(ROW_KEY_PREFIX) === 0 ? key.slice(ROW_KEY_PREFIX.length) : undefined;
      } catch (e) {
        return undefined;
      }
    }

    /** Group key carried by the catalog's "show more" button, or undefined. */
    function overflowGroupKey(button) {
      try {
        const key = (button && typeof button.getAttribute === 'function' && button.getAttribute('data-row-key')) || '';
        return key.indexOf(OVERFLOW_KEY_PREFIX) === 0 ? key.slice(OVERFLOW_KEY_PREFIX.length) : undefined;
      } catch (e) {
        return undefined;
      }
    }

    /**
     * A consistent read of the two stores that describe the catalog: the Session
     * snapshot (what a row id means) and the Workspace list (which group a
     * Session belongs to). Returns undefined when either is unavailable, which
     * makes the caller fall back to a DOM-only correction.
     */
    function catalogSnapshot() {
      try {
        const sessions = sessionsService();
        if (!sessions || !sessions.list || typeof sessions.list.getSnapshot !== 'function') return undefined;
        const list = sessions.list.getSnapshot();
        if (!list || !list.byId) return undefined;
        const uiWorkspace = getService('uiWorkspace');
        const workspaceList = uiWorkspace && uiWorkspace.workspaces && uiWorkspace.workspaces.list;
        if (!workspaceList || typeof workspaceList.getSnapshot !== 'function') return undefined;
        const state = workspaceList.getSnapshot();
        if (!state || !Array.isArray(state.items)) return undefined;
        const archivedSessionIds = Array.isArray(state.archivedSessionIds) ? state.archivedSessionIds : [];
        const groupBySession = new Map();
        for (let i = 0; i < state.items.length; i += 1) {
          const item = state.items[i];
          if (!item || !item.sessionIds) continue;
          for (let j = 0; j < item.sessionIds.length; j += 1) groupBySession.set(item.sessionIds[j], item.workspaceId);
        }
        return { list: list, items: state.items, archived: archivedSessionIds, archivedSet: new Set(archivedSessionIds), groupBySession: groupBySession };
      } catch (e) {
        return undefined;
      }
    }

    /**
     * Browser group of a Session: its Workspace id, or '' for the Ungrouped
     * bucket (the key the workspace browser itself uses).
     * @param items - workspaces snapshot items.
     * @param sessionId - Session id.
     * @returns the group key.
     */
    function owningGroupKey(items, sessionId) {
      try {
        for (let i = 0; i < items.length; i += 1) {
          const item = items[i];
          if (!item || !item.sessionIds) continue;
          if (item.sessionIds.indexOf(sessionId) >= 0) return item.workspaceId;
        }
      } catch (e) {}
      return '';
    }

    /**
     * Hidden branches the catalog could only show in a collapsed tail: the total
     * hidden branches per group. Subtracting the rendered hidden rows from this
     * yields the ones that inflate the counter.
     * @param snapshot - catalogSnapshot() result.
     * @returns group key -> hidden branch count.
     */
    function hiddenBranchTotals(snapshot) {
      const totals = new Map();
      if (!snapshot) return totals;
      hiddenBranchIds.forEach(function (sessionId) {
        const row = snapshot.list.byId && snapshot.list.byId[sessionId];
        if (!row || row.blank === true) return;
        if (snapshot.archivedSet ? snapshot.archivedSet.has(sessionId) : snapshot.archived.indexOf(sessionId) >= 0) return;
        const key = snapshot.groupBySession ? (snapshot.groupBySession.get(sessionId) || '') : owningGroupKey(snapshot.items, sessionId);
        totals.set(key, (totals.get(key) || 0) + 1);
      });
      return totals;
    }

    /**
     * Hidden row elements currently rendered, counted per browser group.
     * @param hiddenRows - row elements currently marked hidden.
     * @param snapshot - catalogSnapshot() result.
     * @returns group key -> rendered hidden row count.
     */
    function renderedHiddenTotals(hiddenRows, snapshot) {
      const totals = new Map();
      for (let i = 0; i < hiddenRows.length; i += 1) {
        const sessionId = rowSessionId(hiddenRows[i]);
        if (!sessionId) continue;
        const key = snapshot.groupBySession ? (snapshot.groupBySession.get(sessionId) || '') : owningGroupKey(snapshot.items, sessionId);
        totals.set(key, (totals.get(key) || 0) + 1);
      }
      return totals;
    }

    /**
     * DOM-only fallback used when the Session/Workspace stores are unavailable
     * (for example inside a unit-test mock): count hidden rows belonging to the
     * button's own group container.
     * @param button - "show more" button.
     * @param hiddenRows - row elements currently marked hidden.
     * @returns hidden row count for that container.
     */
    function containerHiddenCount(button, hiddenRows) {
      let container = null;
      try { container = button && button.parentElement ? button.parentElement : null; } catch (e) { container = null; }
      if (!container) return 0;
      let count = 0;
      for (let i = 0; i < hiddenRows.length; i += 1) {
        try {
          let node = hiddenRows[i].parentElement || null;
          while (node && node !== container) node = node.parentElement || null;
          if (node === container) count += 1;
        } catch (e) {}
      }
      return count;
    }

    /** Counter state store; WeakMap when available so re-rendered buttons restart clean. */
    const counterStates = typeof WeakMap === 'function' ? new WeakMap() : null;

    /** Read the counter patch bookkeeping for one button. */
    function readCounterState(button) {
      if (counterStates) return counterStates.get(button);
      return button && button.__assistCounterState;
    }

    /** Record the counter patch bookkeeping for one button. */
    function writeCounterState(button, state) {
      if (counterStates) { counterStates.set(button, state); return; }
      try { button.__assistCounterState = state; } catch (e) {}
    }

    /** Replace the button text without letting a failure escape the observer. */
    function setCounterText(button, text) {
      try { button.textContent = text; } catch (e) { warn('catalog counter patch failed', e); }
    }

    /** Hide the "show more" button while every row it would reveal is ours. */
    function markOverflowEmpty(button, empty) {
      try {
        if (empty) button.setAttribute(OVERFLOW_EMPTY_ATTR, '1');
        else if (typeof button.hasAttribute === 'function' && button.hasAttribute(OVERFLOW_EMPTY_ATTR)) button.removeAttribute(OVERFLOW_EMPTY_ATTR);
      } catch (e) {}
    }

    /**
     * Rewrite one "show more" label by subtracting hidden rows. Idempotent: the
     * product may re-render the original text at any time, so the base label is
     * remembered per button and re-derived only when the DOM text is not the one
     * we wrote last.
     * @param button - "show more" button.
     * @param hidden - hidden rows the label must not count.
     */
    function patchOverflowCounter(button, hidden) {
      let current = '';
      try { current = typeof button.textContent === 'string' ? button.textContent : String(button.textContent || ''); } catch (e) { return; }
      const state = readCounterState(button);
      const base = state && current === state.shown ? state.base : current;
      const match = /\d+/.exec(base);
      if (!match) {
        // Expanded ("show less") or a locale without a number: leave it alone.
        if (current !== base) setCounterText(button, base);
        writeCounterState(button, { base: base, shown: base });
        markOverflowEmpty(button, false);
        return;
      }
      const total = Number(match[0]);
      const next = Math.max(0, total - hidden);
      const target = next === total ? base : base.slice(0, match.index) + String(next) + base.slice(match.index + match[0].length);
      if (current !== target) setCounterText(button, target);
      writeCounterState(button, { base: base, shown: target });
      markOverflowEmpty(button, next === 0 && total > 0);
    }

    const CATALOG_SELECTOR = ROW_SELECTOR + ',' + OVERFLOW_SELECTOR;

    /** Collect every catalog row and overflow button in one document pass. */
    function catalogNodes() {
      let rows = [];
      let buttons = [];
      try {
        const nodes = document.querySelectorAll(CATALOG_SELECTOR) || [];
        for (let i = 0; i < nodes.length; i += 1) {
          const key = (nodes[i] && typeof nodes[i].getAttribute === 'function' && nodes[i].getAttribute('data-row-key')) || '';
          if (key.indexOf(ROW_KEY_PREFIX) === 0) rows.push(nodes[i]);
          else if (key.indexOf(OVERFLOW_KEY_PREFIX) === 0) buttons.push(nodes[i]);
        }
      } catch (error) {
        warn('catalog node query failed', errorMessage(error));
        rows = [];
        buttons = [];
      }
      return { rows: rows, buttons: buttons };
    }

    /**
     * Mark branch rows hidden and correct the per-group "show more" counters.
     * Uses the Session/Workspace stores when possible so only rows that were
     * really pushed into a collapsed tail are subtracted; falls back to counting
     * rendered hidden rows inside each button's own container.
     */
    function syncCatalogCategory() {
      const nodes = catalogNodes();
      const hiddenRows = [];
      for (let i = 0; i < nodes.rows.length; i += 1) {
        const row = nodes.rows[i];
        const sessionId = rowSessionId(row);
        if (!sessionId) continue;
        const hide = hiddenBranchIds.has(sessionId);
        try {
          if (hide) {
            hiddenRows.push(row);
            if (!row.hasAttribute(HIDE_ATTR)) row.setAttribute(HIDE_ATTR, '1');
          } else if (row.hasAttribute(HIDE_ATTR)) {
            row.removeAttribute(HIDE_ATTR);
          }
        } catch (error) {
          warn('catalog row hide failed', error);
        }
      }
      if (!nodes.buttons.length) return;
      const snapshot = catalogSnapshot();
      const rendered = snapshot ? renderedHiddenTotals(hiddenRows, snapshot) : null;
      const totals = snapshot ? hiddenBranchTotals(snapshot) : null;
      for (let i = 0; i < nodes.buttons.length; i += 1) {
        const button = nodes.buttons[i];
        try {
          const key = overflowGroupKey(button);
          if (key === undefined) continue;
          let hidden;
          if (snapshot && totals && rendered) {
            const total = totals.get(key) || 0;
            const visible = rendered.get(key) || 0;
            hidden = Math.max(0, total - visible);
          } else {
            hidden = containerHiddenCount(button, hiddenRows);
          }
          patchOverflowCounter(button, hidden);
        } catch (error) {
          log('catalog counter failed', error);
        }
      }
    }

    /** Whether a node is a catalog row/button or sits inside one. */
    function catalogNodeOrDescendant(node) {
      let current = node;
      for (let depth = 0; current && depth < 200; depth += 1) {
        try {
          if (current.nodeType === 1 && typeof current.getAttribute === 'function') {
            const key = current.getAttribute('data-row-key') || '';
            if (key.indexOf(ROW_KEY_PREFIX) === 0 || key.indexOf(OVERFLOW_KEY_PREFIX) === 0) return true;
          }
          current = current.parentElement || current.parentNode || null;
        } catch (e) { return false; }
      }
      return false;
    }

    /** A subtree the catalog just inserted may contain a row without being one. */
    function subtreeHasCatalogNode(node) {
      try {
        if (!node) return false;
        if (catalogNodeOrDescendant(node)) return true;
        if (node.nodeType !== 3 && typeof node.querySelector === 'function' && node.querySelector(ROW_SELECTOR)) return true;
      } catch (e) { return true; }
      return false;
    }

    /** True when a mutation batch can affect rows or counters. */
    function relevantCatalogMutation(records) {
      // A bare notification (some hosts and test doubles report "something
      // changed" without records) must still reach the sync pass.
      if (!records || records.length === 0) return true;
      for (let i = 0; i < records.length; i += 1) {
        const record = records[i];
        if (!record) continue;
        if (record.type === 'childList') {
          const added = record.addedNodes || [];
          const removed = record.removedNodes || [];
          // A record with no node list is a host/test-double "something changed" ping.
          if (added.length === 0 && removed.length === 0) return true;
          if (catalogNodeOrDescendant(record.target)) return true;
          for (let j = 0; j < added.length; j += 1) if (subtreeHasCatalogNode(added[j])) return true;
          for (let j = 0; j < removed.length; j += 1) if (subtreeHasCatalogNode(removed[j])) return true;
          continue;
        }
        if (record.type === 'characterData') {
          let parent = null;
          try { parent = record.target && record.target.parentElement ? record.target.parentElement : null; } catch (e) { parent = null; }
          if (!parent) return true;
          if (catalogNodeOrDescendant(parent)) return true;
          if (typeof parent.closest !== 'function') return true;
          try {
            if (parent.closest(OVERFLOW_SELECTOR) || parent.closest(ROW_SELECTOR)) return true;
          } catch (e) {
            return true;
          }
        }
      }
      return false;
    }

    /**
     * Keep our branches out of the left catalog without archiving them.
     *
     * The catalog renders one row per Session carrying a stable
     * data-row-key="session:<id>", plus one "show more" button carrying
     * data-row-key="overflow:<groupKey>" whose label is localized as
     * "Show {n} more sessions" / "展开其余 {n} 个会话". Hiding is presentation
     * only: the Session keeps running, keeps accepting prompts, and stays
     * reachable through its dock tab.
     * @returns disposer removing the observer, the style element and the frame.
     */
    function installCatalogHiding() {
      if (typeof document === 'undefined' || typeof MutationObserver !== 'function') {
        return function () {};
      }
      let raf = 0;
      let styleEl = null;
      let observer = null;

      const mark = function () {
        raf = 0;
        try {
          syncCatalogCategory();
        } catch (e) {
          warn('catalog sync failed', e);
        }
      };

      const schedule = function () {
        if (raf) return;
        try {
          raf = window.requestAnimationFrame(mark);
        } catch (e) {
          mark();
        }
      };

      try {
        styleEl = document.createElement('style');
        styleEl.setAttribute('data-plugin', IMPL_ID + '/catalog-hide');
        styleEl.textContent = HIDE_STYLE_TEXT;
        document.head.appendChild(styleEl);
      } catch (e) {
        warn('catalog hide style failed', e);
        styleEl = null;
      }

      try {
        observer = new MutationObserver(function (records) {
          if (relevantCatalogMutation(records)) schedule();
        });
        observer.observe(document.body, { childList: true, subtree: true, characterData: true });
      } catch (e) {
        warn('catalog observer failed', e);
      }
      mark();

      return function () {
        try { if (observer) observer.disconnect(); } catch (e) {}
        if (styleEl) { try { styleEl.remove(); } catch (e) {} }
        if (raf) { try { window.cancelAnimationFrame(raf); } catch (e) {} }
      };
    }

    /* ------------------------------------------------------------------ *
     * Session lifecycle
     * ------------------------------------------------------------------ */

    let sideCounter = 0;

    /** Give the side conversation a recognisable title in the session catalog. */
    function labelSideSession(sessions, sessionId) {
      sideCounter += 1;
      const title = t('tab.title') + ' ' + sideCounter;
      try {
        const renamed = sessions.rename(sessionId, title);
        if (renamed && typeof renamed.catch === 'function') renamed.catch(function () {});
        return title;
      } catch (e) {
        return undefined;
      }
    }

    /** The Session occupying the main column: the context a side chat must share. */
    function currentMainSessionId() {
      try {
        const uiWorkspace = getService('uiWorkspace');
        const reference = uiWorkspace && uiWorkspace.mainReference;
        const id = reference && reference.sessionId;
        return typeof id === 'string' && id !== '' ? id : undefined;
      } catch (e) {
        return undefined;
      }
    }

    /** Pull a Session id out of every shape the client contract has used. */
    function idOf(result) {
      if (typeof result === 'string' && result !== '') return result;
      if (result && typeof result.sessionId === 'string' && result.sessionId !== '') return result.sessionId;
      if (result && result.ok === true) {
        const value = result.value;
        if (value && typeof value.sessionId === 'string' && value.sessionId !== '') return value.sessionId;
        if (typeof value === 'string' && value !== '') return value;
      }
      const error = result && result.error;
      const details = error && (error.details || error.data);
      if (error && error.code === 'session/workspace-attach-failed' && details && details.sessionId) {
        return details.sessionId;
      }
      return undefined;
    }

    /** True when the Session has no turns yet, so forking it would inherit nothing. */
    function isBlankSession(sessions, sessionId) {
      try {
        const snapshot = sessions.list.getSnapshot();
        const row = snapshot && snapshot.byId && snapshot.byId[sessionId];
        if (!row) return false;
        return row.blank === true;
      } catch (e) {
        return false;
      }
    }

    /**
     * Fork the main conversation. The child carries the parent's whole transcript
     * up to this instant, which is exactly the point of a side chat: it already
     * knows what "this" and "that error above" refer to, and it can continue on
     * its own without touching the main thread.
     */
    function forkSideSession(sessions, parentSessionId) {
      return Promise.resolve()
        .then(function () {
          return sessions.fork({ sessionId: parentSessionId, increaseTitle: true });
        })
        .then(function (result) {
          const id = idOf(result);
          if (!id) throw new Error('assist-chat: fork returned no Session id');
          return id;
        });
    }

    /** Last resort: a brand-new Session in the current Workspace. */
    function createFreshSession(sessions) {
      const workspaceId = pickWorkspaceId();
      const cwd = workspaceId === undefined ? pickCwd(sessions) : undefined;
      const request = workspaceId !== undefined ? { workspaceId: workspaceId } : (cwd === undefined ? {} : { cwd: cwd });
      return Promise.resolve()
        .then(function () { return sessions.create(request); })
        .then(function (result) {
          const id = idOf(result);
          if (id) return id;
          let detail;
          try { detail = JSON.stringify(result); } catch (e) { detail = String(result); }
          const error = result && result.error;
          if (error) detail = '[' + [error.code, error.message].filter(Boolean).join(' / ') + '] ' + detail;
          throw new Error('assist-chat: create failed ' + (detail || 'unknown error').slice(0, 300));
        });
    }

    /** Whether the branch still exists in the catalog snapshot. */
    function isAlive(sessions, sessionId) {
      try {
        const snapshot = sessions.list.getSnapshot();
        return !!(snapshot && snapshot.byId && snapshot.byId[sessionId]);
      } catch (e) {
        return true;
      }
    }

    /**
     * Create the branch a tab body renders: a fork of the main conversation as it
     * is right now, or a fresh Session when there is no parent/blank parent.
     * @param parentSessionId - conversation to fork, if any.
     * @returns promise of the branch Session id.
     */
    function createSideSession(parentSessionId) {
      const sessions = sessionsService();
      if (!sessions) return Promise.reject(new Error('assist-chat: sessions service is unavailable'));
      const canFork = parentSessionId !== undefined && parentSessionId !== '' && !isBlankSession(sessions, parentSessionId);
      return Promise.resolve()
        .then(function () {
          if (!canFork) return undefined;
          return forkSideSession(sessions, parentSessionId).catch(function (error) {
            warn('fork failed, falling back to a fresh Session', error);
            return undefined;
          });
        })
        .then(function (forked) {
          if (forked !== undefined) return forked;
          return createFreshSession(sessions);
        })
        .then(function (sessionId) {
          if (!sessionId) throw new Error('assist-chat: no Session was produced for the side chat');
          hiddenBranchIds.add(sessionId);
          ensureWritable(sessionId);
          labelSideSession(sessions, sessionId);
          return sessionId;
        });
    }

    /**
     * Retire a branch whose tab was closed: archive it so the left catalog does
     * not grow one entry per visit. Safe here only because the branch is idle —
     * the archived-session gate rejects model steps, and we never step it again.
     * @param sessionId - branch Session id.
     */
    function retireSideSession(sessionId) {
      if (!sessionId) return;
      hiddenBranchIds.delete(sessionId);
      try {
        const uiWorkspace = getService('uiWorkspace');
        if (!uiWorkspace || typeof uiWorkspace.archiveSession !== 'function') return;
        const pending = uiWorkspace.archiveSession(sessionId);
        if (pending && typeof pending.catch === 'function') pending.catch(function (error) {
          warn('retire side session failed', error);
        });
      } catch (e) {
        warn('retire side session failed', e);
      }
    }

    /* ------------------------------------------------------------------ *
     * Components
     * ------------------------------------------------------------------ */

    function FixedChatView(props) {
      return h(Fragment, null, props.renderSlot('conversation.session', { view: 'chat' }));
    }

    function AssistConversation(props) {
      const parts = props || {};
      const tr = translatorOf(parts);
      const session = parts.useSession(function (value) { return value; });
      const conversation = parts.useConversation(function (value) { return value; });
      const summaryBlank = parts.useSessions
        ? parts.useSessions(function (state) { return state.byId[parts.sessionId] && state.byId[parts.sessionId].blank; })
        : undefined;
      const activeTargets = conversation && conversation.activeTargets ? conversation.activeTargets.size : 0;
      const shellPhase = activeTargets > 0 || (!session.blank && !session.awaitingFirstTurn) || session.running
        ? 'active'
        : (session.promptAttempted ? 'engaging' : 'blank');
      const settling = shellPhase === 'blank' && session.openState === 'loading' && summaryBlank !== true;
      const hero = shellPhase === 'blank' && (session.openState === 'open' || summaryBlank === true);
      if (typeof parts.renderFactorySlot !== 'function') {
        return h('div', { className: 'dac-status' },
          h('div', { className: 'dac-status-text' }, tr('status.error')));
      }

      const hasToolbar = parts.assistToolbar === true;
      const noticePair = React.useState(null);
      const notice = noticePair[0];
      const setNotice = noticePair[1];
      const noticeTimer = React.useRef(null);
      const viewPair = React.useState(0);
      const setView = viewPair[1];

      React.useEffect(function () {
        if (!hasToolbar) return undefined;
        try {
          const sessions = sessionsService();
          const binding = sessions && typeof sessions.binding === 'function' ? sessions.binding(parts.sessionId) : undefined;
          if (!binding || !binding.eventSource || typeof binding.eventSource.subscribe !== 'function') return undefined;
          let lastState = latestSideConclusion(parts.sessionId).state;
          return binding.eventSource.subscribe(function () {
            const nextState = latestSideConclusion(parts.sessionId).state;
            if (nextState !== lastState) { lastState = nextState; setView(function (n) { return n + 1; }); }
          });
        } catch (e) {
          return undefined;
        }
      }, [hasToolbar, parts.sessionId]);

      React.useEffect(function () {
        return function () {
          if (noticeTimer.current) {
            try { clearTimeout(noticeTimer.current); } catch (e) {}
            noticeTimer.current = null;
          }
        };
      }, []);

      const showNotice = function (tone, text) {
        setNotice({ tone: tone, text: text });
        if (noticeTimer.current) { try { clearTimeout(noticeTimer.current); } catch (e) {} }
        noticeTimer.current = setTimeout(function () {
          noticeTimer.current = null;
          try { setNotice(null); } catch (e) {}
        }, 4000);
      };

      const content = parts.renderFactorySlot('conversation.content', {
        variant: 'embedded',
        phase: settling ? 'settling' : (hero ? 'hero' : 'active'),
        hero: hero
      }, { slots: { views: FixedChatView } });
      if (!hasToolbar) return content;

      const conclusion = latestSideConclusion(parts.sessionId);
      const canReturn = conclusion.state === 'ready';
      const returnTitle = conclusion.state === 'running' ? tr('toolbar.waiting')
        : conclusion.state === 'empty' ? tr('toolbar.noConclusion')
          : conclusion.state === 'unavailable' ? tr('toolbar.unavailable')
            : tr('toolbar.returnTitle');

      return h('div', { className: 'dac-surface' },
        h('div', { className: 'dac-toolbar', role: 'toolbar', 'aria-label': tr('toolbar.label') },
          h('button', {
            type: 'button',
            className: 'dac-tool',
            disabled: parts.refreshing === true,
            title: tr('toolbar.refreshTitle'),
            'aria-label': tr('toolbar.refreshTitle'),
            onClick: function () { if (typeof parts.onRefresh === 'function') parts.onRefresh(); }
          }, tr(parts.refreshing === true ? 'toolbar.refreshing' : 'toolbar.refresh')),
          h('button', {
            type: 'button',
            className: 'dac-tool',
            title: tr('toolbar.newTitle'),
            'aria-label': tr('toolbar.newTitle'),
            onClick: function () { if (typeof parts.onNewSideChat === 'function') parts.onNewSideChat(); }
          }, tr('toolbar.new')),
          h('button', {
            type: 'button',
            className: 'dac-tool',
            disabled: !canReturn,
            title: returnTitle,
            'aria-label': returnTitle,
            onClick: function () {
              if (!canReturn) return;
              const result = returnConclusionToMain(parts.sessionId, parts.parentSessionId);
              if (result.ok) showNotice('ok', tr('toolbar.returned'));
              else showNotice('error', tr(result.reason === 'running' ? 'toolbar.waiting'
                : result.reason === 'empty' ? 'toolbar.noConclusion'
                  : result.reason === 'unavailable' ? 'toolbar.unavailable' : 'toolbar.returnFailed'));
            }
          }, tr('toolbar.return')),
          notice ? h('span', { className: notice.tone === 'error' ? 'dac-notice dac-notice-error' : 'dac-notice', role: 'status' }, notice.text) : null,
          parts.refreshError ? h('span', { className: 'dac-notice dac-notice-error', role: 'status' }, tr('toolbar.refreshFailed')) : null
        ),
        h('div', { className: 'dac-surface-body' }, content)
      );
    }

    /**
     * Own the branch for one tab body: create it on mount, retain it while the tab
     * lives, release and archive it on unmount. Retrying restarts from scratch.
     * @param parentSessionId - conversation to fork.
     * @returns [state, retry].
     */
    function useSideSession(parentSessionId) {
      const statePair = React.useState({ phase: 'creating' });
      const setState = statePair[1];
      const attemptPair = React.useState(0);
      const setAttempt = attemptPair[1];
      const liveRef = React.useRef(null);
      const refreshRef = React.useRef(null);
      const refreshStatePair = React.useState({ busy: false, error: null });
      const setRefreshState = refreshStatePair[1];
      const generationRef = React.useRef(0);

      React.useEffect(function () {
        generationRef.current += 1;
        const generation = generationRef.current;
        let cancelled = false;
        let live = null;
        const controller = new AbortController();
        const sessions = sessionsService();
        setState({ phase: 'creating' });
        setRefreshState({ busy: false, error: null });
        if (!sessions) {
          setState({ phase: 'error', error: new Error('assist-chat: sessions service is unavailable') });
          return undefined;
        }
        (async function () {
          try {
            // Always a fresh fork: the seat shows the main conversation as it is
            // at the moment you open it, never a snapshot from an earlier visit.
            const sessionId = await createSideSession(parentSessionId);
            if (cancelled || generation !== generationRef.current) { retireSideSession(sessionId); return; }
            const reference = sessions.retain(sessionId, {
              source: IMPL_ID + '/sidebar', signal: controller.signal, facets: { conversation: true }
            });
            live = { sessionId: sessionId, reference: reference, controller: controller };
            liveRef.current = live;
            if (cancelled) return;
            setState({ phase: 'ready', sessionId: sessionId, reference: reference });
          } catch (error) {
            if (!cancelled) setState({ phase: 'error', error: error });
          }
        })();
        return function () {
          cancelled = true;
          generationRef.current += 1;
          try { controller.abort(); } catch (e) {}
          const pendingRefresh = refreshRef.current;
          if (pendingRefresh) {
            try { pendingRefresh.controller.abort(); } catch (e) {}
            refreshRef.current = null;
          }
          const current = liveRef.current || live;
          liveRef.current = null;
          if (current) {
            try { current.reference.release(); } catch (e) {}
            retireSideSession(current.sessionId);
          }
        };
      }, [attemptPair[0], parentSessionId]);

      const retry = React.useCallback(function () {
        setAttempt(function (n) { return n + 1; });
      }, []);

      // Re-fork the main conversation without closing this tab. The old branch
      // stays live until the new fork is retained; a failed refresh leaves it alone.
      const refresh = React.useCallback(function () {
        if (refreshRef.current) return;
        const current = liveRef.current;
        if (!current) return;
        const generation = generationRef.current;
        const sessions = sessionsService();
        if (!sessions) { setRefreshState({ busy: false, error: new Error('assist-chat: sessions service is unavailable') }); return; }
        const controller = new AbortController();
        const record = { controller: controller };
        refreshRef.current = record;
        setRefreshState({ busy: true, error: null });
        (async function () {
          let nextId;
          try {
            nextId = await createSideSession(parentSessionId);
            if (generation !== generationRef.current) { retireSideSession(nextId); return; }
            const reference = sessions.retain(nextId, {
              source: IMPL_ID + '/sidebar', signal: controller.signal, facets: { conversation: true }
            });
            if (generation !== generationRef.current) {
              try { reference.release(); } catch (e) {}
              retireSideSession(nextId);
              return;
            }
            const previous = liveRef.current;
            liveRef.current = { sessionId: nextId, reference: reference, controller: controller };
            if (previous) {
              try { previous.reference.release(); } catch (e) {}
              retireSideSession(previous.sessionId);
            }
            setState({ phase: 'ready', sessionId: nextId, reference: reference });
            setRefreshState({ busy: false, error: null });
          } catch (error) {
            if (nextId !== undefined) retireSideSession(nextId);
            if (generation === generationRef.current) setRefreshState({ busy: false, error: error });
          } finally {
            if (refreshRef.current === record) refreshRef.current = null;
          }
        })();
      }, [parentSessionId]);

      return [statePair[0], retry, refresh, refreshStatePair[0].busy, refreshStatePair[0].error];
    }

    function AssistTab(props) {
      const parts = props || {};
      const tr = translatorOf(parts);
      // The dock's layout is per-Session, so the seat knows which main
      // conversation it belongs to through its own tab navigation params.
      // The guide-page entry has no params, so fall back to whatever the main
      // column is showing right now.
      const useTabInfo = parts.useTabInfo;
      const tabInfo = typeof useTabInfo === 'function' ? useTabInfo() : null;
      const navigation = tabInfo && tabInfo.tab ? tabInfo.tab.navigation : null;
      const params = navigation ? navigation.params : null;
      const parentParam = params && typeof params.parent === 'string' ? params.parent : '';
      const scopeSessionId = typeof parts.sessionId === 'string' ? parts.sessionId : '';
      const parentSessionId = parentParam !== '' ? parentParam : (scopeSessionId !== '' ? scopeSessionId : currentMainSessionId());
      const sideState = useSideSession(parentSessionId);
      const state = sideState[0];
      const retry = sideState[1];
      const refresh = sideState[2];
      const refreshing = sideState[3];
      const refreshError = sideState[4];

      if (state.phase !== 'ready') {
        const failed = state.phase === 'error';
        const detail = failed && state.error ? String((state.error && state.error.message) || state.error) : '';
        return h('div', { className: 'dac-status' },
          h('div', { className: 'dac-status-text' }, failed ? tr('status.error') : tr('status.creating')),
          detail ? h('div', { className: 'dac-status-detail' }, detail) : null,
          failed ? h('button', { type: 'button', className: 'dac-btn', onClick: retry }, tr('retry')) : null
        );
      }
      if (typeof parts.renderSlot !== 'function' || !parts.SessionProvider) {
        return h('div', { className: 'dac-status' },
          h('div', { className: 'dac-status-text' }, tr('status.error')));
      }
      return h('div', { className: 'dac-root', 'data-assist-chat': '' },
        h(parts.SessionProvider, { session: state.reference }, parts.renderSlot(CONV_SLOT, {
          assistToolbar: true,
          parentSessionId: parentSessionId,
          onRefresh: refresh,
          onNewSideChat: function () { openNewSideChat(parentSessionId); },
          refreshing: refreshing,
          refreshError: refreshError
        }))
      );
    }

    function AssistGlyph() {
      return h('svg', {
        width: 16, height: 16, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': 'true'
      },
        h('path', { d: 'M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z' }),
        h('path', { d: 'M12 8v6M9 11h6' }));
    }

    /**
     * Live tab-chip title. The title a tab is opened with is captured once, so a
     * locale switch would leave an already-open chip reading the old language.
     * This entry registers into the product's keyed title slot instead; the slot
     * outlet re-renders on a locale revision and its injected translator is
     * re-derived, keeping the chip current without reopening the tab.
     * @param props - slot props carrying the locale-bound translator.
     * @returns the localized chip label.
     */
    function AssistTabTitle(props) {
      const tr = translatorOf(props || {});
      let index;
      try {
        if (typeof props.useTabInfo === 'function') {
          const info = props.useTabInfo();
          const np = info && info.tab && info.tab.navigation ? info.tab.navigation.params : null;
          if (np && typeof np.index === 'number' && np.index > 0) index = np.index;
        }
      } catch (e) {}
      return h(Fragment, null, index ? tr('tab.title') + ' ' + index : tr('tab.title'));
    }

    function AssistHeaderButton(props) {
      const tr = translatorOf(props);
      return h('button', {
        type: 'button',
        className: 'dac-header-btn',
        title: tr('header.buttonTitle'),
        'aria-label': tr('header.buttonTitle'),
        onClick: function (event) {
          try {
            if (event) { event.preventDefault(); event.stopPropagation(); }
          } catch (e) {}
          openSideChat();
        }
      }, h(AssistGlyph, null), h('span', { className: 'dac-header-btn-text' }, tr('header.button')));
    }

    /* ------------------------------------------------------------------ *
     * Navigation + global shortcut
     * ------------------------------------------------------------------ */

    /**
     * Open or focus the side-chat seat for the conversation on screen.
     *
     * 0.2.0 turns the tab type into a multi-instance page: openTab mints a new
     * tab per call. To keep the 0.1.2 shortcut contract, this entry point first
     * looks for a side-chat tab of the current conversation and focuses it;
     * explicit "New side chat" entry points call with forceNew: true. Each tab
     * carries its own instance token in navigation params, so its body owns
     * its own branch and its own title number. The right dock's layout is per
     * Session, so session A's side chats never appear while B is on screen.
     * @param options - requireMain refuses to open without a main Session; forceNew opens another tab.
     * @returns the path used ("focus"/"openTab"/"openRightbar"), or false when nothing opened.
     */
    function openSideChat(options) {
      const settings = options || {};
      const parentSessionId = settings.parentSessionId || currentMainSessionId();
      if (settings.requireMain === true && !parentSessionId) {
        warn('no main Session on screen; side chat ignored');
        return false;
      }
      const sidebarRight = getService('sidebarRight');
      if (sidebarRight && typeof sidebarRight.openTab === 'function') {
        try {
          if (settings.forceNew !== true && parentSessionId) {
            const existing = sideTabsIn(parentSessionId);
            if (existing.length > 0) {
              const current = chooseSideTab(existing);
              if (current && typeof sidebarRight.focus === 'function') {
                sidebarRight.focus(current.id);
                return 'focus';
              }
            }
          }
          if (parentSessionId) {
            sidebarRight.openTab(KIND, { params: {
              parent: parentSessionId,
              instance: newTabInstance(),
              index: nextSideTabIndex(parentSessionId)
            } });
          } else {
            sidebarRight.openTab(KIND);
          }
          return 'openTab';
        } catch (error) {
          warn('openTab failed', error);
        }
      } else {
        warn('sidebarRight service is unavailable');
      }
      // Fall back to just revealing the dock; the seat renders its own state.
      const layout = getService('layout');
      try {
        if (layout && typeof layout.openRightbar === 'function') {
          layout.openRightbar();
          return 'openRightbar';
        }
      } catch (e) {
        warn('openRightbar failed', e);
      }
      return false;
    }

    /** Open another independent side chat (0.2.0). */
    function newSideChat(parentSessionId) {
      return openNewSideChat(parentSessionId || currentMainSessionId());
    }

    /** The command definition handed to the product's shortcut registry. */
    function shortcutDefinition() {
      return {
        id: SHORTCUT_ID,
        label: function () { return t('shortcut.open'); },
        aliases: ['side chat', 'assist chat', '辅助对话'],
        defaults: SHORTCUT_DEFAULTS,
        regions: SHORTCUT_REGIONS,
        modals: [],
        resolve: shortcutResolve
      };
    }

    /**
     * Shortcut resolution: only a real main conversation gets a side chat. With
     * no Session on screen the command is blocked (and the host reports the
     * localized reason) instead of opening a panel nobody asked for.
     * @returns an object with status handled or blocked.
     */
    function shortcutResolve() {
      if (!currentMainSessionId()) return { status: 'blocked', reason: t('shortcut.noSession') };
      return {
        status: 'handled',
        run: function () { openSideChat({ requireMain: true }); }
      };
    }

    /**
     * Register the command with the product's shortcut service. Optional: older
     * hosts and unit-test mocks may not expose it, in which case the capture-phase
     * fallback below is the only trigger.
     * @param shortcuts - Client shortcuts service.
     * @returns disposer, or null when registration was not possible.
     */
    function registerShortcutCommand(shortcuts) {
      if (!shortcuts || typeof shortcuts.register !== 'function') return null;
      try {
        const dispose = shortcuts.register(shortcutDefinition());
        return typeof dispose === 'function' ? dispose : function () {};
      } catch (error) {
        warn('shortcut registration failed', error);
        return null;
      }
    }

    /**
     * Wire the shortcut command through the service, waiting for it when the host
     * exposes ctx.inject. The DOM fallback is installed separately and always.
     * @param ctx - plugin context.
     * @returns disposer releasing the command.
     */
    function installShortcutCommand(ctx) {
      let disposeCommand = null;
      const release = function () {
        try { if (disposeCommand) disposeCommand(); } catch (e) {}
        disposeCommand = null;
      };
      const adopt = function (shortcuts) {
        if (disposeCommand) return true;
        const dispose = registerShortcutCommand(shortcuts);
        if (!dispose) return false;
        disposeCommand = dispose;
        return true;
      };
      try {
        if (typeof ctx.inject === 'function') {
          // Cordis starts a nested plugin and calls back once the dependency is
          // mounted; the nested fiber is disposed with this plugin.
          ctx.inject(['shortcuts'], function assistChatShortcut(scope) {
            try {
              let shortcuts;
              try {
                shortcuts = scope && (scope.shortcuts || (typeof scope.get === 'function' ? scope.get('shortcuts') : undefined));
              } catch (e) { shortcuts = undefined; }
              if (!adopt(shortcuts)) warn('shortcuts service is unavailable; the keydown fallback stays in charge');
            } catch (error) {
              warn('shortcut service wiring failed', error);
            }
          });
          return release;
        }
        if (!adopt(getService('shortcuts'))) warn('shortcuts service is unavailable; the keydown fallback stays in charge');
      } catch (error) {
        warn('shortcut wiring failed', error);
      }
      return release;
    }

    /**
     * Capture-phase Ctrl+Shift+B fallback.
     *
     * The Web build binds the same chord to sidebar.right.toggle and dispatches it
     * from a bubble-phase window listener. A capture listener therefore runs
     * first and can consume the event, so the plugin action wins instead of
     * collapsing the dock. The listener only consumes the exact chord, only when
     * a main conversation is on screen, and only when not composing in an input
     * method; plain typing never matches because Ctrl/Cmd and Shift are required.
     * @returns disposer removing the listener.
     */
    function installShortcutFallback() {
      if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
        return function () {};
      }
      let lastRunAt = 0;
      const onKeyDown = function (event) {
        try {
          if (!event || event.defaultPrevented || event.repeat === true || event.isComposing === true) return;
          if (event.code !== SHORTCUT_KEY_CODE) return;
          if (event.shiftKey !== true || event.altKey === true) return;
          if (event.ctrlKey !== true && event.metaKey !== true) return;
          // Never fight a modal or a focused embedded surface.
          const target = event.target;
          if (target && typeof target.closest === 'function') {
            try {
              if (target.closest('[role="dialog"], [aria-modal="true"]')) return;
            } catch (e) {}
          }
          if (!currentMainSessionId()) return;
          if (typeof event.preventDefault === 'function') event.preventDefault();
          if (typeof event.stopImmediatePropagation === 'function') event.stopImmediatePropagation();
          else if (typeof event.stopPropagation === 'function') event.stopPropagation();
          const now = Date.now();
          // Desktop routes the same command through the native bridge and may
          // also deliver DOM input; run the action once per press.
          if (now - lastRunAt < SHORTCUT_DEBOUNCE_MS) return;
          lastRunAt = now;
          openSideChat({ requireMain: true });
        } catch (error) {
          warn('shortcut fallback failed', error);
        }
      };
      try {
        window.addEventListener('keydown', onKeyDown, true);
      } catch (error) {
        warn('shortcut listener failed', error);
        return function () {};
      }
      return function () {
        try { window.removeEventListener('keydown', onKeyDown, true); } catch (e) {}
      };
    }

    /* ------------------------------------------------------------------ *
     * Styles
     * ------------------------------------------------------------------ */

    const CSS = [
      '.dac-root{display:flex;flex-direction:column;min-height:0;height:100%;width:100%;background:var(--dsw-alias-bg-base,transparent);color:var(--dsw-alias-label-primary,#111)}',
      '.dac-status{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;height:100%;padding:24px;font-size:13px;color:var(--dsw-alias-label-secondary,#6b7280)}',
      '.dac-status-text{text-align:center;line-height:1.6}',
      '.dac-status-detail{max-width:320px;text-align:center;line-height:1.5;font-size:11px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;color:var(--dsw-alias-label-tertiary,#9aa3ad);word-break:break-word}',
      '.dac-btn{font:inherit;font-size:12px;padding:5px 12px;border-radius:8px;cursor:pointer;border:1px solid var(--dsw-alias-border-l1,#dcdfe4);background:var(--dsw-alias-bg-layer-2,#f3f4f6);color:var(--dsw-alias-label-primary,#111)}',
      '.dac-btn:hover{filter:brightness(.97)}',
      '.dac-header-btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 9px;border:none;border-radius:8px;background:transparent;color:var(--dsw-alias-label-secondary,#6b7280);font:inherit;font-size:12px;line-height:1;cursor:pointer}',
      '.dac-header-btn:hover{background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05));color:var(--dsw-alias-label-primary,#111)}',
      '.dac-header-btn:active{transform:translateY(.5px)}',
      '.dac-header-btn svg{flex:none;opacity:.9}',
      '.dac-header-btn-text{white-space:nowrap}',
      '.dac-surface{display:flex;flex-direction:column;flex:1;min-height:0;height:100%;width:100%}',
      '.dac-toolbar{display:flex;align-items:center;gap:4px;flex:none;flex-wrap:wrap;padding:6px 8px;border-bottom:1px solid var(--dsw-alias-border-l1,#e5e7eb);font-size:12px}',
      '.dac-tool{font:inherit;font-size:11px;line-height:1;padding:4px 8px;border:1px solid var(--dsw-alias-border-l1,#dcdfe4);border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary,#6b7280);cursor:pointer}',
      '.dac-tool:hover:not(:disabled){background:var(--dsw-alias-bg-layer-2,rgba(0,0,0,.05));color:var(--dsw-alias-label-primary,#111)}',
      '.dac-tool:disabled{opacity:.45;cursor:default}',
      '.dac-notice{font-size:11px;color:var(--dsw-alias-label-secondary,#6b7280);line-height:1.4}',
      '.dac-notice-error{color:var(--dsw-alias-label-danger,#c2410c)}',
      '.dac-surface-body{display:flex;flex-direction:column;flex:1;min-height:0;overflow:hidden}',
      '.dac-surface-body>*{flex:1 1 0;min-height:0}'
    ].join('\n');

    /* ------------------------------------------------------------------ *
     * Plugin
     * ------------------------------------------------------------------ */

    return {
      inject: ['slots', 'layout', 'sessions', 'sidebarRight', 'sidebarRightTabs'],
      apply: function (ctx) {
        rootCtx = ctx;

        try {
          const service = ctx.get('locale');
          if (service && typeof service.register === 'function') {
            localeSvc = service;
            for (let i = 0; i < LOCALE_IDS.length; i += 1) {
              const id = LOCALE_IDS[i];
              try { service.register(NS, id, LOCALE_TABLES[id]); } catch (e) { warn('locale ' + id, e); }
            }
          }
        } catch (e) { warn('locale service', e); }

        ctx.effect(function () {
          const el = document.createElement('style');
          el.setAttribute('data-plugin', IMPL_ID);
          el.textContent = CSS;
          document.head.appendChild(el);
          return function () { try { el.remove(); } catch (e) {} };
        });

        ctx.effect(function () { return installCatalogHiding(); });
        ctx.effect(function () { return installShortcutCommand(ctx); });
        ctx.effect(function () { return installShortcutFallback(); });

        ctx.effect(function () {
          const registry = getService('sidebarRightTabs');
          if (!registry || typeof registry.register !== 'function') {
            registryState = { registered: false, error: 'sidebarRightTabs service is unavailable' };
            warn(registryState.error);
            return function () {};
          }
          const state = { registered: true, error: null };
          registryState = state;
          return withRegistry(registry, state);
        });

        function withRegistry(registry, state) {
          try {
            return registry.register({
              id: IMPL_ID,
              kind: KIND,
              // 0.2.0: openTab mints one independent tab per call; a per-tab
              // navigation token keeps each tab's branch and title number its own.
              multiple: true,
              priority: 'extension',
              // Kept mounted across tab switches and dock collapse so the branch
              // and its transcript survive until the tab itself is closed.
              keepMounted: true,
              title: function () { return t('tab.title'); },
              guide: [{
                id: 'assist',
                order: 30,
                title: function () { return t('guide.title'); },
                description: function () { return t('guide.description'); },
                icon: AssistGlyph
              }]
            });
          } catch (error) {
            state.registered = false;
            state.error = errorMessage(error);
            warn('tab type registration failed', error);
            return function () {};
          }
        }

        ctx.effect(function () {
          return ctx.slots.inject(TAB_SLOT, function () {
            return ctx.slots.register({
              name: TAB_SLOT,
              key: IMPL_ID,
              locale: slotLocale(),
              children: { 'sidebar.assist.conversation': { kind: 'single', scope: 'session' } }
            }, AssistTab);
          });
        });

        ctx.effect(function () {
          return ctx.slots.inject(CONV_SLOT, function () {
            return ctx.slots.register({ name: CONV_SLOT, locale: slotLocale() }, AssistConversation);
          });
        });

        ctx.effect(function () {
          return ctx.slots.inject(TAB_TITLE_SLOT, function () {
            return ctx.slots.register({
              name: TAB_TITLE_SLOT,
              key: IMPL_ID,
              locale: slotLocale()
            }, AssistTabTitle);
          });
        });

        ctx.effect(function () {
          return ctx.slots.inject(HEADER_SLOT, function () {
            return ctx.slots.register({
              name: HEADER_SLOT,
              id: 'assist-chat-open',
              order: 60,
              locale: slotLocale()
            }, AssistHeaderButton);
          });
        });

      }
    };
  }
});
