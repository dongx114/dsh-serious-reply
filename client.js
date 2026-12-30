window.__ModuleLoader__.load({
  id: 'dsh-serious-reply',
  factory(require) {
    'use strict';
    const React = require('react');
    const h = React.createElement;
    const slot = 'conversation.chat.assistant-actions';
    const namespace = 'dsh-serious-reply';
    const instruction = '请重新回答原问题。先用一句话直接给结论；如果我问的是能不能做，就说清能不能、怎么做。接着用白话讲我最需要知道的重点，最后只补充会影响判断或操作的注意事项。能一句话说清就停，不用凑段落。';
    const words = {
      zh: {
        name: '认真回复', ask: '让 DSH 重新回答这条回复吗？', cancel: '取消', confirm: '确认发送',
        sending: '正在发送…', preview: '查看将发送的消息', failed: '发送失败，请检查会话状态后重试。',
        unavailable: '这条回复的内容尚未加载。请重新打开对话后再试。', wait: '请等当前回复完成。',
      },
      en: {
        name: 'Answer clearly', ask: 'Ask DSH to answer this question again?', cancel: 'Cancel', confirm: 'Confirm and send',
        sending: 'Sending…', preview: 'Preview message', failed: 'Could not send. Check the conversation and try again.',
        unavailable: 'This reply is unavailable. Reopen the conversation and try again.', wait: 'Wait for the current reply to finish.',
      },
    };

    const css = `
      .dsh-serious-action {
        order: 2; flex: none; display: inline-flex; justify-content: center; align-items: center;
        width: calc(28px + var(--dsh-content-font-delta, 0px)); height: calc(28px + var(--dsh-content-font-delta, 0px));
        border: 0; border-radius: var(--dsw-radius-sm, 6px); padding: 4px; background: transparent;
        color: var(--dsw-alias-label-tertiary); cursor: pointer;
      }
      .dsh-serious-action svg { width: calc(17px + var(--dsh-content-font-delta, 0px)); height: auto; }
      [data-turn-tail] [data-clock="end"]:has(> .dsh-serious-action) > :last-child { order: 3; }
      .dsh-serious-action:is(:hover, :focus-visible) { color: var(--dsw-alias-label-secondary); background: var(--dsw-alias-interactive-bg-hover); }
      .dsh-serious-action:disabled { opacity: .45; cursor: default; }
      .dsh-serious-dialog {
        position: fixed; inset: 0; margin: auto; box-sizing: border-box; width: min(380px, calc(100vw - 32px));
        max-height: calc(100dvh - 32px); overflow: auto; padding: 20px; border: 1px solid var(--dsw-alias-border-l2, #8885);
        border-radius: 14px; background: var(--dsw-alias-bg-base, Canvas); color: var(--dsw-alias-label-primary, CanvasText);
        box-shadow: 0 14px 42px #0003; font: 14px/1.55 system-ui, sans-serif;
      }
      .dsh-serious-dialog::backdrop { background: #0005; }
      .dsh-serious-dialog h2 { margin: 0; color: inherit; font: 600 17px/1.5 system-ui, sans-serif; }
      .dsh-serious-dialog p { margin: 10px 0; }
      .dsh-serious-dialog summary { cursor: pointer; color: var(--dsw-alias-label-secondary, inherit); }
      .dsh-serious-dialog pre { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 35vh; overflow: auto; margin: 8px 0; font: inherit; }
      .dsh-serious-buttons { display: flex; justify-content: flex-end; gap: 8px; margin-top: 18px; }
      .dsh-serious-buttons button { padding: 6px 13px; border: 1px solid var(--dsw-alias-border-l2, #8885);
        border-radius: 8px; background: transparent; color: inherit; cursor: pointer; font: inherit; }
      .dsh-serious-buttons button:last-child { background: #345edb; border-color: #345edb; color: white; }
      .dsh-serious-buttons button:disabled { cursor: default; opacity: .55; }
    `;

    function whale() {
      return h('svg', { viewBox: '0 0 40 40', fill: 'none', stroke: 'currentColor', strokeWidth: 2.15,
        strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: 'M2.4 22.5C2.4 15.8 7.6 11 14.1 11c5 0 8 2 11.2 6.5 ' +
          '1.7 2.4 3.8 2.8 5.1.9-2.9-1.7-4.1-4.6-3.6-8.2 ' +
          '3.1.3 5.4 2.2 6.1 5 1.4-1.9 3.2-2.7 5.6-2.7 ' +
          '0 3.9-1.8 6.9-5 7.9C31.6 28.4 24.8 34 15 34 7.9 34 2.4 29.3 2.4 22.5Z' }),
        h('path', { d: 'M2.7 24.8c1.7 1 4.3 1.1 6.2-.7M15.4 24.4c.5 3.3 3.8 4.9 7 3.2-.2-1.7-1.1-3-2.2-3.8' }),
        h('circle', { cx: 9.1, cy: 19.7, r: 1.45, fill: 'currentColor', stroke: 'none' }),
        h('path', { d: 'M9.6 5.1c1.8-.2 3.2.6 4.2 2.2M17.1 7.2c.7-2.6 2.4-4.1 4.8-4.1' }));
    }

    // Resolve on click from the same turn tail that owns the host's copy action.
    function readReply(nodes, messageId) {
      const items = nodes.values();
      const tail = items.find(node => node.kind === 'turn-tail' && node.data.closing?.finalNode.messageId === messageId);
      if (!tail) return null;
      const { turn, closing } = tail.data;
      const question = items.filter(node => (node.kind === 'user' || node.kind === 'steering')
        && node.location?.turn?.turn === turn && node.data.seq < closing.finalNode.seq)
        .sort((a, b) => a.data.seq - b.data.seq)
        .map(node => node.data.content.map(block => block.type === 'text' ? block.text :
          (block.type === 'image' ? '［图片］' : '［附件］')).join('')).join('\n');
      const answer = closing.blocks.map(block => {
        if (block.kind === 'text') return block.text;
        return block.kind === 'image' ? '［图片］' : '';
      }).join('');
      return { turn, question, answer };
    }

    function messageFor(reply, latestTurn) {
      if (!reply) return '';
      if (reply.turn === latestTurn) return instruction;
      const context = [`请针对下面选中的历史回复重新作答（第 ${reply.turn} 轮）。`];
      if (reply.question) context.push('当时的问题\n' + reply.question);
      if (reply.answer) context.push('当时的回复\n' + reply.answer);
      return [...context, instruction].join('\n\n');
    }

    // DSH 0.4.1 replaced the client pending-submission list with the reconciled Inbox display.
    function isBusy(session) {
      if (session.running) return true;
      if (session.inbox) {
        return session.inbox.hasUnsettled === true
          || (session.inbox.queue?.length ?? 0) > 0
          || (session.inbox.admitting?.length ?? 0) > 0
          || (session.inbox.steering?.length ?? 0) > 0;
      }
      return (session.pendingSubmissions?.length ?? 0) > 0;
    }

    function ConfirmDialog({ reply, latestTurn, send, blocked, close, t }) {
      const ref = React.useRef(null);
      const lock = React.useRef(false);
      const titleId = React.useId();
      const [busy, setBusy] = React.useState(false);
      const [failed, setFailed] = React.useState(false);
      const message = messageFor(reply, latestTurn);
      React.useLayoutEffect(() => {
        const dialog = ref.current;
        dialog.showModal();
        return () => dialog.close();
      }, []);
      async function confirm() {
        if (lock.current || blocked || !message) return;
        lock.current = true;
        setBusy(true);
        setFailed(false);
        try {
          await send(message);
          close();
        } catch {
          setFailed(true);
          setBusy(false);
          lock.current = false;
        }
      }
      return h('dialog', { ref, className: 'dsh-serious-dialog', 'aria-labelledby': titleId,
        onCancel: e => { e.preventDefault(); if (!lock.current) close(); } },
        h('h2', { id: titleId }, t('name')), h('p', null, t('ask')),
        message && h('details', null, h('summary', null, t('preview')), h('pre', null, message)),
        (!message || failed || blocked) && h('p', { role: 'alert' }, t(!message ? 'unavailable' : failed ? 'failed' : 'wait')),
        h('div', { className: 'dsh-serious-buttons' },
          h('button', { type: 'button', disabled: busy, onClick: close }, t('cancel')),
          h('button', { type: 'button', disabled: busy || blocked || !message, onClick: confirm }, t(busy ? 'sending' : 'confirm'))));
    }

    function Action({ messageId, send, useChat, useSession, useAccess, t }) {
      const nodes = useChat(s => s.nodes);
      const latestTurn = useChat(s => s.timeline.turnOrder.at(-1));
      const running = useSession(isBusy);
      const allowed = useAccess('session/prompt');
      const [request, setRequest] = React.useState(null);
      if (!allowed) return null;
      return h(React.Fragment, null,
        h('button', { type: 'button', className: 'dsh-serious-action', title: t(running ? 'wait' : 'name'),
          'aria-label': t('name'), 'aria-haspopup': 'dialog', disabled: running,
          onClick: () => setRequest({ reply: readReply(nodes, messageId) }) }, whale()),
        request && h(ConfirmDialog, { reply: request.reply, latestTurn, send, blocked: running,
          close: () => setRequest(null), t }));
    }

    return {
      inject: ['slots', 'locale', 'sessions', 'conversation'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(namespace, words), 'serious reply translations');
        ctx.effect(() => {
          const style = document.createElement('style');
          style.textContent = css;
          document.head.append(style);
          return () => style.remove();
        }, 'serious reply styles');
        ctx.slots.inject(slot, () => ctx.slots.register({
          name: slot, id: namespace, order: 40, locale: namespace,
          inject: sessionId => ({
            send: text => ctx.sessions.scope(sessionId).get('conversation').send(text),
          }),
        }, props => h(Action, { ...props, key: JSON.stringify([props.sessionId, props.messageId]) })));
      },
    };
  },
});
