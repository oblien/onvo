import { bubbleProps, chatReactions, fitChatField, submitChatKey } from '../shared/components/dashboard/client/chat-ui.js';
import { chatTimes } from '../shared/components/dashboard/client/chat-time.js';

import { glyph } from './icons.js';

export function chatUI({ $, t, session, open, name, people, signal, error, options: config }) {
  const messages = $('log'),
    input = $('message'),
    submit = $('compose').querySelector('button');
  function edit(value) {
    input.value = value;
    fitChatField(input);
    submit.disabled = input.disabled || !input.value.trim();
  }
  input.oninput = () => {
    fitChatField(input);
    submit.disabled = input.disabled || !input.value.trim();
  };
  input.onkeydown = submitChatKey;
  // Only transient previews live here. The full log remains available in chat.
  const floating = $('floatingChat'),
    toggle = $('togglePreview');
  const key = 'onvo:floating-chat';
  const previews = new Map();
  let enabled = true;
  try {
    enabled = localStorage.getItem(key) !== 'off';
  } catch {}
  function remove(node) {
    clearTimeout(previews.get(node)?.timer);
    previews.delete(node);
    node.remove();
  }
  function clearPreviews() {
    for (const node of previews.keys()) remove(node);
  }
  function preview(from, channel, label, text) {
    if (!enabled || document.hidden || !$('panel').hidden) return;
    if (floating.children.length >= 3) remove(floating.firstElementChild);
    const line = document.createElement('div'),
      words = document.createElement('span'),
      sender = document.createElement('bdi'),
      body = document.createElement('bdi');
    const prefix = channel === 'group' ? labels.get('group') + ' · ' : '';
    sender.textContent = prefix + label;
    body.textContent = text;
    words.append(sender, ' ', body);
    line.append(faceOf(from), words);
    floating.append(line);
    previews.set(line, { from, sender, prefix, timer: setTimeout(() => remove(line), 6000) });
  }
  signal.addEventListener('abort', clearPreviews, { once: true });
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) clearPreviews();
    },
    { signal },
  );
  toggle.setAttribute('aria-checked', String(enabled));
  toggle.onclick = () => {
    enabled = !enabled;
    toggle.setAttribute('aria-checked', String(enabled));
    if (!enabled) clearPreviews();
    try {
      localStorage.setItem(key, enabled ? 'on' : 'off');
    } catch {}
  };
  messages.dataset.empty = t('Be the first to say hello.');
  const picker = $('chatTargets'),
    actions = $('chatActions'),
    replying = $('chatReply'),
    history = [],
    unread = new Map();
  let active = '',
    boundary = '',
    selected,
    replyTo,
    labels = new Map();
  const audienceKey = ({ channel = 'room', from, to }) =>
    channel === 'direct' ? (from === session.snapshot().selfId ? to : from) : channel;
  const target = (key) => key === 'room' || key === 'group' ? { channel: key } : { channel: 'direct', to: key };
  // The server forwards references, not quoted text. Never resolve a reference
  // against another audience, even when supplied by an untrusted sender.
  const lookup = (key, id) => id && history.findLast((entry) => entry.key === key && entry.id === id);
  const excerpt = (entry) => entry.label.textContent + ' · ' + entry.body.textContent;
  // Somebody can leave while their words are still here.
  function faceOf(id) {
    const seat = session.snapshot()?.members.find((m) => m.id === id);
    return people.face(seat ?? { id });
  }
  function button(text, click) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = text;
    node.onclick = click;
    return node;
  }
  function setReply(entry) {
    replyTo = entry;
    replying.hidden = !entry;
    replying.firstElementChild.textContent = entry ? excerpt(entry) : '';
  }
  replying.lastElementChild.onclick = () => setReply();
  function select(entry) {
    selected?.menu.setAttribute('aria-expanded', 'false');
    selected = entry;
    actions.hidden = !entry;
    actions.replaceChildren();
    if (!entry) return;
    entry.menu.setAttribute('aria-expanded', 'true');
    for (const emoji of chatReactions) actions.append(voteButton(entry, emoji));
    actions.append(button(t('Reply'), () => {
      select();
      setReply(entry);
      input.focus({ preventScroll: true });
    }));
    // Right above the message, or below it when there is no room.
    const thread = $('thread').getBoundingClientRect(), bubble = entry.body.getBoundingClientRect();
    const top = bubble.top - thread.top - actions.offsetHeight - 8;
    actions.style.top = Math.max(0, top >= 0 ? top : Math.min(bubble.bottom - thread.top + 8, thread.height - actions.offsetHeight)) + 'px';
    actions.toggleAttribute('data-mine', entry.message.sender_id === session.snapshot().selfId);
  }
  messages.addEventListener('scroll', () => selected && select(), { passive: true });
  $('thread').addEventListener('click', (e) => {
    if (selected && !actions.contains(e.target) && !selected.line.contains(e.target)) select();
  });
  function voteButton(entry, emoji, count) {
    const mine = entry.votes?.get(session.snapshot().selfId) === emoji;
    const node = button(count ? emoji + ' ' + count : emoji, async () => {
      const room = session.room(), epoch = boundary;
      if (!room || input.disabled || active !== entry.key || !session.snapshot().reactions) return;
      select();
      try {
        await room.react(entry.id, mine ? null : emoji, target(entry.key));
      } catch (e) {
        if (room === session.room() && boundary === epoch && active === entry.key) error(e);
      }
    });
    node.setAttribute('aria-pressed', String(mine));
    return node;
  }
  function reaction(event) {
    if (!session.snapshot()?.reactions) return;
    const entry = lookup(audienceKey(event), event.message);
    if (!entry || !entry.menu) return;
    entry.votes ??= new Map();
    if (event.emoji === null) entry.votes.delete(event.from);
    else if (chatReactions.includes(event.emoji)) entry.votes.set(event.from, event.emoji);
    else return;
    const counts = new Map();
    for (const emoji of entry.votes.values()) counts.set(emoji, (counts.get(emoji) || 0) + 1);
    const pinned = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 55;
    entry.bar?.remove();
    if (counts.size) {
      entry.bar = document.createElement('div');
      entry.bar.className = 'room-reactions';
      for (const [emoji, count] of counts) entry.bar.append(voteButton(entry, emoji, count));
      entry.footer.before(entry.bar);
    }
    if (selected === entry) select(entry);
    if (pinned && active === entry.key) messages.scrollTop = messages.scrollHeight;
  }
  function resetEditor() {
    select();
    setReply();
    edit('');
  }
  function draw() {
    const node = document.createDocumentFragment();
    for (const entry of history) if (entry.key === active) node.append(entry.line);
    messages.replaceChildren(node);
    messages.scrollTop = messages.scrollHeight;
  }
  function options() {
    const focused = picker.contains(document.activeElement);
    picker.replaceChildren(...[...labels].map(([value, label]) => {
      const chip = button(label, () => choose(value));
      chip.dataset.target = value;
      chip.role = 'tab';
      chip.setAttribute('aria-selected', String(value === active));
      chip.toggleAttribute('data-unread', unread.has(value));
      return chip;
    }));
    const current = picker.querySelector('[aria-selected=true]');
    if (focused) current?.focus({ preventScroll: true });
    picker.hidden = !labels.size || (labels.size === 1 && active === 'room');
    const missed = [...unread.values()].reduce((sum, n) => sum + n, 0);
    $('unread').hidden = $('orbUnread').hidden = $('tabUnread').hidden = !missed;
    $('tabUnread').textContent = missed > 99 ? '99+' : String(missed);
  }
  const visible = () => !$('panel').hidden && !$('chatPane').hidden;
  function update({ profilesChanged = false } = {}) {
    const s = session.snapshot(),
      a = s?.audience;
    const muted = s?.members.find((m) => m.id === s.selfId)?.textMuted;
    const next = JSON.stringify([s?.id, s?.selfId, s?.reactions, a?.scope, a?.roomChat, a?.groupChat, a?.direct]);
    if (boundary !== next) {
      boundary = next;
      clear();
    }
    // Chat can arrive before the first batched profile lookup. Only touch the
    // bounded log when cards resolve, and keep departed players' last labels.
    if (profilesChanged && s && (history.length || previews.size)) {
      for (const entry of history) {
        if (!entry.face || !s.members.some((m) => m.id === entry.message.sender_id)) continue;
        const face = faceOf(entry.message.sender_id);
        entry.face.replaceWith(face);
        entry.face = face;
      }
      const current = new Map(s.members.filter(m => !m.guest && !m.anonymous && m.id !== s.selfId)
        .map(m => [m.id, name(m.id)]));
      for (const { message, label } of history) {
        const resolved = current.get(message.sender_id);
        if (resolved && resolved !== label.textContent) label.textContent = resolved;
      }
      for (const entry of history) {
        const source = entry.quote && lookup(entry.key, entry.reply);
        if (source) entry.quote.textContent = excerpt(source);
      }
      if (replyTo) setReply(replyTo);
      for (const { from, sender, prefix } of previews.values()) {
        const resolved = current.get(from);
        if (resolved) sender.textContent = prefix + resolved;
      }
    }
    labels = new Map();
    if (a?.roomChat) labels.set('room', t('Room'));
    if (a?.groupChat) labels.set('group', t('Group') + ' · ' + a.group.label);
    if (a?.direct)
      for (const m of s.members)
        if (m.connected && !m.spectator && m.id !== s.selfId)
          labels.set(m.id, t('Private') + ' · ' + name(m.id));
    if (!labels.has(active)) {
      active = labels.keys().next().value || '';
      resetEditor();
      draw();
    }
    for (const k of unread.keys()) if (!labels.has(k)) unread.delete(k);
    if (visible()) unread.delete(active);
    options();
    const canChat = !!active && a.canChat && s.status === 'connected';
    $('chatEmpty').hidden = !!s;
    $('thread').hidden = !s;
    input.disabled = !canChat;
    messages.toggleAttribute('data-interactive', !!(canChat && s.reactions));
    if (!canChat && selected) select();
    submit.disabled = !canChat || !input.value.trim();
    input.placeholder = t(
      canChat
        ? active === 'room'
          ? 'Message the room'
          : active === 'group'
            ? 'Message your group'
            : 'Private message'
        : muted
          ? 'You are muted'
          : s?.status === 'reconnecting'
            ? 'Reconnecting…'
            : active
              ? 'Read only'
              : 'Room chat is off',
    );
  }
  function choose(key) {
    if (key === active) return;
    active = key;
    resetEditor();
    draw();
    update();
    picker.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
  function show() {
    update();
    clearPreviews();
    fitChatField(input);
    messages.scrollTop = messages.scrollHeight;
    if (!input.disabled && !matchMedia('(pointer: coarse)').matches) input.focus({ preventScroll: true });
  }
  function receive(event) {
    const { id, from, text, channel = 'room', reply } = event;
    const snapshot = session.snapshot();
    const mine = from === snapshot.selfId;
    const key = audienceKey(event);
    if (!labels.has(key)) return;
    const stick = active === key && visible() &&
      (mine || messages.scrollHeight - messages.scrollTop - messages.clientHeight < 55);
    // Room messages are ephemeral. Group by local receipt time within one
    // audience only. Reuse the inbox layout without loading the DM client.
    const previous = history.findLast((entry) => entry.key === key);
    const message = { sender_id: from, created_at: new Date().toISOString() };
    const stamp = chatTimes(previous ? [previous.message, message] : [message], config.locale === 'ar').at(-1);
    const props = bubbleProps(mine, stamp.continued, false);
    const line = document.createElement('div'),
      stack = document.createElement('div'),
      label = document.createElement('small'),
      body = document.createElement('p'),
      footer = document.createElement('div'),
      time = document.createElement('time');
    line.className = props.className;
    if (props['data-continued']) {
      line.setAttribute('data-continued', '');
      previous.line.setAttribute('data-continues', '');
      previous.footer.setAttribute('data-compact', '');
    }
    stack.className = 'mail-stack';
    label.textContent = mine ? t('You') : name(from);
    label.dir = body.dir = 'auto';
    body.textContent = text;
    footer.className = 'mail-stamp';
    time.title = stamp.title;
    time.dateTime = message.created_at;
    time.textContent = stamp.time;
    footer.append(time);
    if (!mine) stack.append(label);
    const face = mine || props['data-continued'] ? undefined : faceOf(from);
    const entry = { id, line, key, footer, message, label, body, reply, face };
    if (snapshot.reactions && id) {
      const source = lookup(key, reply);
      if (source) {
        entry.quote = document.createElement('bdi');
        entry.quote.className = 'room-quote';
        entry.quote.textContent = excerpt(source);
        stack.append(entry.quote);
      }
      entry.menu = button('', () => select(selected === entry ? undefined : entry));
      entry.menu.append(glyph('more'));
      entry.menu.className = 'room-message-menu';
      entry.menu.setAttribute('aria-label', t('Message actions'));
      entry.menu.setAttribute('aria-expanded', 'false');
      line.append(entry.menu);
      // A finger has no place to point at a small menu. The message itself opens it.
      body.onclick = () => {
        if (matchMedia('(pointer: coarse)').matches && getSelection().isCollapsed) entry.menu.click();
      };
    }
    stack.append(body, footer);
    if (face) line.prepend(face);
    line.append(stack);
    history.push(entry);
    if (history.length > 100) {
      const first = history.shift();
      if (selected === first) select();
      if (replyTo === first) setReply();
      first.line.remove();
      history.find((entry) => entry.key === first.key)?.line.removeAttribute('data-continued');
    }
    if (active === key) messages.append(line);
    if (!mine && (!visible() || active !== key)) {
      unread.set(key, (unread.get(key) || 0) + 1);
      options();
      // Private messages stay inside the conversation picker, including on shared screens.
      if (channel !== 'direct') preview(from, channel, label.textContent, text);
    }
    if (stick) messages.scrollTop = messages.scrollHeight;
  }
  function clear() {
    clearPreviews();
    messages.replaceChildren();
    history.length = 0;
    unread.clear();
    active = '';
    resetEditor();
    for (const id of ['unread', 'orbUnread', 'tabUnread']) $(id).hidden = true;
  }
  $('joinChat').onclick = () => open('room');
  $('compose').onsubmit = async (e) => {
    e.preventDefault();
    const room = session.room(),
      recipient = active,
      epoch = boundary,
      reply = replyTo,
      text = input.value.trim();
    if (!room || !text || !recipient || input.disabled) return;
    resetEditor();
    try {
      await room.chat(text, target(recipient), reply?.id);
      $('error').hidden = true;
    } catch (e) {
      if (room === session.room() && active === recipient && boundary === epoch) {
        if (!input.value && !replyTo) {
          edit(text);
          if (reply && history.includes(reply)) setReply(reply);
        }
        error(e);
      }
    }
  };
  return {
    update,
    show,
    receive,
    reaction,
    clear,
  };
}
