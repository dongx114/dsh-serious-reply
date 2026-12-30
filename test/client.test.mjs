import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8');
const SLOT = 'conversation.chat.assistant-actions';
const INSTRUCTION = '请重新回答原问题。先用一句话直接给结论；如果我问的是能不能做，就说清能不能、怎么做。接着用白话讲我最需要知道的重点，最后只补充会影响判断或操作的注意事项。能一句话说清就停，不用凑段落。';

function createReactHarness() {
  let currentRender = null;
  let idCounter = 0;
  const Fragment = Symbol('Fragment');

  const React = {
    Fragment,
    createElement(type, props, ...children) {
      return {
        type,
        props: {
          ...(props ?? {}),
          children: children.filter((child) => child !== null && child !== undefined && child !== false),
        },
      };
    },
    useState(initial) {
      const frame = currentRender;
      const index = frame.cursor++;
      if (!(index in frame.store.hooks)) {
        frame.store.hooks[index] = typeof initial === 'function' ? initial() : initial;
      }
      return [frame.store.hooks[index], (next) => {
        frame.store.hooks[index] = typeof next === 'function' ? next(frame.store.hooks[index]) : next;
      }];
    },
    useRef(initial) {
      const frame = currentRender;
      const index = frame.cursor++;
      if (!(index in frame.store.hooks)) frame.store.hooks[index] = { current: initial };
      return frame.store.hooks[index];
    },
    useId() {
      const frame = currentRender;
      const index = frame.cursor++;
      if (!(index in frame.store.hooks)) frame.store.hooks[index] = ':r' + idCounter++ + ':';
      return frame.store.hooks[index];
    },
    useLayoutEffect(effect, deps) {
      const frame = currentRender;
      const index = frame.cursor++;
      const previous = frame.store.hooks[index];
      const changed = !previous || !deps || deps.length !== previous.deps?.length
        || deps.some((value, at) => !Object.is(value, previous.deps[at]));
      if (!changed) return;
      frame.store.pending.push(() => {
        if (previous?.cleanup) previous.cleanup();
        const cleanup = effect();
        frame.store.hooks[index] = { deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
        return typeof cleanup === 'function' ? cleanup : () => {};
      });
    },
  };

  function render(component, props, store) {
    const frame = { cursor: 0, store };
    store.pending = [];
    const previous = currentRender;
    currentRender = frame;
    let tree;
    try {
      tree = component(props);
    } finally {
      currentRender = previous;
    }
    const pending = store.pending;
    store.pending = [];
    return { tree, store, runEffects: () => pending.map((run) => run()) };
  }

  return { React, render, createStore: () => ({ hooks: [], pending: [] }) };
}

function walk(node, found = []) {
  if (node === null || node === undefined || node === false) return found;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, found);
    return found;
  }
  if (typeof node === 'object') {
    found.push(node);
    if (node.props) walk(node.props.children, found);
  }
  return found;
}

function textOf(node) {
  if (node === null || node === undefined || node === false) return '';
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  return node.props ? textOf(node.props.children) : '';
}

function findDialogElement(tree) {
  return walk(tree).find((node) => typeof node.type === 'function');
}

function iconButton(tree) {
  const button = walk(tree).find((node) => node.type === 'button'
    && node.props.className === 'dsh-serious-action');
  assert.ok(button, 'the whale action button should render');
  return button;
}

function makeDom() {
  const dom = { showModalCalls: 0, closeCalls: 0 };
  dom.showModal = () => { dom.showModalCalls += 1; };
  dom.close = () => { dom.closeCalls += 1; };
  return dom;
}

function loadClient() {
  let definition;
  const document = {
    head: { append() {} },
    createElement() { return { textContent: '', remove() {} }; },
  };
  const window = { __ModuleLoader__: { load(value) { definition = value; } } };
  vm.runInNewContext(source, { window, document });
  assert.ok(definition, 'client.js should call window.__ModuleLoader__.load');
  const react = createReactHarness();
  const plugin = definition.factory((name) => {
    assert.equal(name, 'react');
    return react.React;
  });
  return { definition, react, plugin };
}

function applyPlugin() {
  const loaded = loadClient();
  const words = {};
  const cleanups = [];
  const removedStyles = [];
  const state = {
    slot: null,
    options: null,
    render: null,
    localeCleanups: [],
    sentViaSession: [],
  };
  const ctx = {
    effect(effect) {
      const cleanup = effect();
      if (typeof cleanup === 'function') cleanups.push(cleanup);
    },
    locale: {
      register(namespace, dictionary) {
        words[namespace] = dictionary;
        return () => { state.localeCleanups.push(namespace); };
      },
    },
    slots: {
      inject(slot, callback) {
        state.slot = slot;
        callback();
      },
      register(options, render) {
        state.options = options;
        state.render = render;
        return () => {};
      },
    },
    sessions: {
      scope(sessionId) {
        return {
          get(name) {
            return name === 'conversation'
              ? { send(text) { state.sentViaSession.push({ sessionId, text }); } }
              : undefined;
          },
        };
      },
    },
  };
  loaded.plugin.apply(ctx);
  return { ...loaded, words, cleanups, removedStyles, state };
}

function translate(harness, key) {
  const dictionary = harness.words['dsh-serious-reply'];
  return dictionary?.zh?.[key] ?? key;
}

function mountAction(harness, { chat, session, messageId, send, allowed = true }) {
  const props = {
    sessionId: 'session-1',
    messageId,
    send,
    useChat: (selector) => selector(chat),
    useSession: (selector) => selector(session),
    useAccess: (name) => {
      assert.equal(name, 'session/prompt');
      return allowed;
    },
    t: (key) => translate(harness, key),
  };
  const element = harness.state.render(props);
  const store = harness.react.createStore();
  const render = () => harness.react.render(element.type, element.props, store);
  return { element, render, store };
}

function renderDialog(harness, element, dom) {
  const store = harness.react.createStore();
  const renderAgain = () => harness.react.render(element.type, element.props, store);
  const first = renderAgain();
  assert.equal(first.tree.type, 'dialog');
  first.tree.props.ref.current = dom;
  const cleanups = first.runEffects().filter((cleanup) => typeof cleanup === 'function');
  return { ...first, renderAgain, unmount: () => cleanups.forEach((cleanup) => cleanup()) };
}

function userNode(turn, seq, kind, content) {
  return { kind, location: { turn: { turn } }, data: { seq, content } };
}

function tailNode(turn, seq, messageId, closingSeq, blocks) {
  return {
    kind: 'turn-tail',
    location: { turn: { turn } },
    data: {
      turn,
      seq,
      closing: { finalNode: { messageId, seq: closingSeq }, blocks },
    },
  };
}

function emptyInbox(overrides = {}) {
  return { queue: [], admitting: [], steering: [], hasUnsettled: false, latestLocalChat: null, steeringId: null, ...overrides };
}

function sessionState(overrides = {}) {
  return { running: false, inbox: emptyInbox(), ...overrides };
}

function legacySessionState(overrides = {}) {
  return { running: false, pendingSubmissions: [], ...overrides };
}

function latestChat() {
  return {
    nodes: {
      values: () => [
        tailNode(1, 3, 'm-latest', 3, [
          { kind: 'text', text: '先这样做。' },
          { kind: 'image' },
          { kind: 'tool-call' },
        ]),
        userNode(1, 1, 'user', [{ type: 'text', text: '怎么做？' }]),
      ],
    },
    timeline: { turnOrder: [1] },
  };
}

function historicalChat() {
  return {
    nodes: {
      values: () => [
        tailNode(5, 22, 'm-new', 22, [{ kind: 'text', text: '新回答' }]),
        userNode(2, 11, 'steering', [{ type: 'text', text: '补充要求' }, { type: 'file' }]),
        tailNode(2, 15, 'm-old', 15, [
          { kind: 'text', text: '旧回答' },
          { kind: 'image' },
          { kind: 'tool-result' },
        ]),
        userNode(2, 10, 'user', [{ type: 'text', text: '旧问题' }, { type: 'image' }]),
        userNode(5, 20, 'user', [{ type: 'text', text: '新问题' }]),
      ],
    },
    timeline: { turnOrder: [2, 5] },
  };
}

test('registers the locale, style, and assistant-actions slot', () => {
  const harness = applyPlugin();
  assert.equal(harness.definition.id, 'dsh-serious-reply');
  assert.deepEqual([...harness.plugin.inject], ['slots', 'locale', 'sessions', 'conversation']);
  assert.equal(harness.state.slot, SLOT);
  assert.equal(harness.state.options.name, SLOT);
  assert.equal(harness.state.options.id, 'dsh-serious-reply');
  assert.equal(harness.state.options.order, 40);
  assert.equal(harness.state.options.locale, 'dsh-serious-reply');
  assert.equal(translate(harness, 'name'), '认真回复');
  assert.equal(harness.words['dsh-serious-reply'].en.name, 'Answer clearly');
  assert.ok(harness.state.options.inject);
  harness.state.options.inject('session-42').send('你好');
  assert.deepEqual(harness.state.sentViaSession, [{ sessionId: 'session-42', text: '你好' }]);
  for (const cleanup of harness.cleanups) cleanup();
  assert.deepEqual(harness.state.localeCleanups, ['dsh-serious-reply']);
});

test('latest reply: confirms, sends only the instruction, and can be cancelled', async () => {
  const harness = applyPlugin();
  const sent = [];
  const action = mountAction(harness, {
    chat: latestChat(),
    session: sessionState(),
    messageId: 'm-latest',
    send: async (text) => { sent.push(text); },
  });

  let view = action.render();
  const icon = iconButton(view.tree);
  assert.equal(icon.props.title, '认真回复');
  assert.equal(icon.props.disabled, false);

  icon.props.onClick();
  view = action.render();
  const element = findDialogElement(view.tree);
  assert.ok(element, 'clicking the whale should open the confirmation');
  assert.equal(element.props.latestTurn, 1);
  assert.equal(element.props.reply.turn, 1);
  assert.equal(element.props.reply.question, '怎么做？');
  assert.equal(element.props.reply.answer, '先这样做。［图片］');

  const dom = makeDom();
  const dialog = renderDialog(harness, element, dom);
  assert.equal(dom.showModalCalls, 1);
  assert.ok(textOf(dialog.tree).includes('让 DSH 重新回答这条回复吗？'));
  const preview = walk(dialog.tree).find((node) => node.type === 'pre');
  assert.equal(textOf(preview), INSTRUCTION);
  const buttons = walk(dialog.tree).filter((node) => node.type === 'button');
  assert.equal(textOf(buttons[0]), '取消');
  assert.equal(textOf(buttons[1]), '确认发送');

  buttons[0].props.onClick();
  view = action.render();
  assert.equal(findDialogElement(view.tree), undefined);
  assert.equal(sent.length, 0);

  iconButton(view.tree).props.onClick();
  view = action.render();
  const dom2 = makeDom();
  const dialog2 = renderDialog(harness, findDialogElement(view.tree), dom2);
  const confirm = walk(dialog2.tree).filter((node) => node.type === 'button')[1];
  assert.equal(confirm.props.disabled, false);
  await confirm.props.onClick();
  assert.deepEqual(sent, [INSTRUCTION]);
  assert.equal(findDialogElement(action.render().tree), undefined);
  dialog2.unmount();
  assert.equal(dom2.closeCalls, 1);
});

test('historical reply: includes the original question, answer, and placeholders', async () => {
  const harness = applyPlugin();
  const sent = [];
  const action = mountAction(harness, {
    chat: historicalChat(),
    session: sessionState(),
    messageId: 'm-old',
    send: async (text) => { sent.push(text); },
  });

  iconButton(action.render().tree).props.onClick();
  const element = findDialogElement(action.render().tree);
  assert.equal(element.props.latestTurn, 5);
  assert.equal(element.props.reply.turn, 2);
  assert.equal(element.props.reply.question, '旧问题［图片］\n补充要求［附件］');
  assert.equal(element.props.reply.answer, '旧回答［图片］');

  const dom = makeDom();
  const dialog = renderDialog(harness, element, dom);
  const preview = walk(dialog.tree).find((node) => node.type === 'pre');
  const expected = [
    '请针对下面选中的历史回复重新作答（第 2 轮）。',
    '',
    '当时的问题',
    '旧问题［图片］',
    '补充要求［附件］',
    '',
    '当时的回复',
    '旧回答［图片］',
    '',
    INSTRUCTION,
  ].join('\n');
  assert.equal(textOf(preview), expected);

  const confirm = walk(dialog.tree).filter((node) => node.type === 'button')[1];
  await confirm.props.onClick();
  assert.deepEqual(sent, [expected]);
});

test('button and confirmation are disabled while a reply is running or pending', async () => {
  for (const [label, session] of [
    ['new running', sessionState({ running: true })],
    ['new unsettled inbox', sessionState({ inbox: emptyInbox({ hasUnsettled: true }) })],
    ['new admitting', sessionState({ inbox: emptyInbox({ admitting: [{}] }) })],
    ['legacy running', legacySessionState({ running: true })],
    ['legacy pending', legacySessionState({ pendingSubmissions: [{}] })],
  ]) {
    const harness = applyPlugin();
    const sent = [];
    const action = mountAction(harness, {
      chat: latestChat(),
      session,
      messageId: 'm-latest',
      send: async (text) => { sent.push(text); },
    });
    let view = action.render();
    const icon = iconButton(view.tree);
    assert.equal(icon.props.disabled, true, label);
    assert.equal(icon.props.title, '请等当前回复完成。', label);

    icon.props.onClick();
    const element = findDialogElement(action.render().tree);
    const dialog = renderDialog(harness, element, makeDom());
    const alert = walk(dialog.tree).find((node) => node.type === 'p' && node.props.role === 'alert');
    assert.equal(textOf(alert), '请等当前回复完成。');
    const confirm = walk(dialog.tree).filter((node) => node.type === 'button')[1];
    assert.equal(confirm.props.disabled, true);
    await confirm.props.onClick();
    assert.equal(sent.length, 0);
  }
});

test('legacy session state without inbox still enables the action', () => {
  const harness = applyPlugin();
  const action = mountAction(harness, {
    chat: latestChat(),
    session: legacySessionState(),
    messageId: 'm-latest',
    send: async () => {},
  });
  const icon = iconButton(action.render().tree);
  assert.equal(icon.props.disabled, false);
  assert.equal(icon.props.title, '认真回复');
});

test('the action is hidden without the session/prompt permission', () => {
  const harness = applyPlugin();
  const action = mountAction(harness, {
    chat: latestChat(),
    session: sessionState(),
    messageId: 'm-latest',
    send: async () => {},
    allowed: false,
  });
  assert.equal(action.render().tree, null);
});

test('an unavailable reply cannot be sent and explains why', async () => {
  const harness = applyPlugin();
  const sent = [];
  const action = mountAction(harness, {
    chat: latestChat(),
    session: sessionState(),
    messageId: 'm-missing',
    send: async (text) => { sent.push(text); },
  });
  iconButton(action.render().tree).props.onClick();
  const element = findDialogElement(action.render().tree);
  assert.equal(element.props.reply, null);
  const dialog = renderDialog(harness, element, makeDom());
  assert.equal(walk(dialog.tree).some((node) => node.type === 'details'), false);
  const alert = walk(dialog.tree).find((node) => node.type === 'p' && node.props.role === 'alert');
  assert.equal(textOf(alert), '这条回复的内容尚未加载。请重新打开对话后再试。');
  const confirm = walk(dialog.tree).filter((node) => node.type === 'button')[1];
  assert.equal(confirm.props.disabled, true);
  await confirm.props.onClick();
  assert.equal(sent.length, 0);
});

test('a failed send shows an error and can be retried', async () => {
  const harness = applyPlugin();
  let attempts = 0;
  const sent = [];
  const send = async (text) => {
    sent.push(text);
    attempts += 1;
    if (attempts === 1) throw new Error('network down');
  };
  const action = mountAction(harness, {
    chat: latestChat(),
    session: sessionState(),
    messageId: 'm-latest',
    send,
  });
  iconButton(action.render().tree).props.onClick();
  const element = findDialogElement(action.render().tree);
  const dom = makeDom();
  const dialog = renderDialog(harness, element, dom);

  const first = walk(dialog.tree).filter((node) => node.type === 'button')[1];
  await first.props.onClick();
  assert.equal(sent.length, 1);
  assert.equal(dom.closeCalls, 0);

  const failed = dialog.renderAgain();
  const alert = walk(failed.tree).find((node) => node.type === 'p' && node.props.role === 'alert');
  assert.equal(textOf(alert), '发送失败，请检查会话状态后重试。');
  const retry = walk(failed.tree).filter((node) => node.type === 'button')[1];
  assert.equal(textOf(retry), '确认发送');
  assert.equal(retry.props.disabled, false);

  await retry.props.onClick();
  assert.equal(sent.length, 2);
  assert.equal(findDialogElement(action.render().tree), undefined);
  dialog.unmount();
  assert.equal(dom.closeCalls, 1);
});

test('host entry exports an inert plugin', async () => {
  const module = await import('../index.js');
  assert.equal(module.name, 'dsh-serious-reply');
  assert.equal(typeof module.apply, 'function');
  assert.equal(module.apply(), undefined);
});
