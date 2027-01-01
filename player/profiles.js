// Loaded only when a player opens a public member. Keep native profile
// navigation in one dialog so the game, voice, and room remain mounted.
export function profiles({ root, frame, send, signal, session, ar, marks, paint, $ }) {
  const local = (en, arabic) => (ar ? arabic : en);
  const dialog = document.createElement('dialog');
  dialog.className = 'socialSheet';
  dialog.dir = ar ? 'rtl' : 'ltr';
  dialog.setAttribute('aria-label', local('Player profile', 'حساب اللاعب'));
  root.append(dialog);
  let current, active, request, prior, entry, anonymous, me;
  const element = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  function button(label, action, cls = '') {
    const b = element('button', cls, label);
    b.type = 'button';
    b.onclick = async () => {
      if (b.disabled) return;
      b.disabled = true;
      try {
        await action(b);
      } catch (e) {
        if (e.name !== 'AbortError' && b.isConnected) b.textContent = local('Try again', 'حاول مرة أخرى');
      } finally {
        b.disabled = false;
      }
    };
    return b;
  }
  async function api(path, method = 'GET', data) {
    await session.ensure();
    const token = !anonymous && document.cookie.match(/(?:^|;\s*)onvo_access=([^;]+)/)?.[1];
    if (method !== 'GET' && !token) throw Error('account_required');
    const response = await fetch('/v3/' + path, {
      method,
      signal: request.signal,
      credentials: 'omit',
      cache: 'no-store',
      redirect: 'error',
      headers: {
        ...(token ? { authorization: 'Bearer ' + decodeURIComponent(token) } : {}),
        ...(data ? { 'content-type': 'application/json' } : {}),
      },
      body: data ? JSON.stringify(data) : undefined,
    });
    if (!response.ok) throw Error('unavailable');
    const result = await response.json();
    if (!session.isCurrent()) throw Error('session_changed');
    return result.data;
  }
  const problem = () =>
    element('p', 'profileEmpty', local('This content is unavailable.', 'هذا المحتوى غير متاح.'));
  const avatar = (card, cls = 'profilePicture') => {
    const a = element('b', cls, (card.display_name || card.username || '?').slice(0, 1));
    paint(a, card);
    return a;
  };
  function title(card) {
    const name = element('b', 'profileName', card.display_name || card.username);
    name.dir = 'auto';
    marks(name, card);
    return name;
  }
  async function show(card) {
    current = card;
    request?.abort();
    request = new AbortController();
    const guard = request.signal;
    const top = element('div', 'profileTop');
    top.append(button('‹  ' + local('Back to game', 'العودة إلى اللعبة'), dismiss, 'quiet'));
    const exit = button('×', dismiss, 'profileClose');
    exit.setAttribute('aria-label', local('Close', 'إغلاق'));
    top.append(exit);
    const head = element('div', 'profileHeader');
    head.append(avatar(card), title(card), element('small', null, '@' + card.username));
    const details = element('div', 'profileBody');
    details.setAttribute('aria-live', 'polite');
    details.append(element('p', 'profileEmpty', local('Loading…', 'جار التحميل…')));
    dialog.replaceChildren(top, head, details);
    dialog.scrollTop = 0;
    try {
      const p = await api('users/' + encodeURIComponent(card.id));
      if (guard.aborted || current !== card) return;
      if (!p || p.is_muted || p.viewer?.is_muted || p.unavailable) throw Error('unavailable');
      details.replaceChildren();
      if (p.bio) head.append(element('p', 'bio', p.bio));
      const actions = element('div', 'profileActions');
      const tabs = element('div', 'profileTabs');
      const list = element('div', 'profileItems');
      const full = element('a', 'profileLink', local('Open on ONVO ↗', 'فتح في أونفو ↗'));
      full.href = '/' + encodeURIComponent(p.username);
      full.target = '_blank';
      full.rel = 'noopener noreferrer';
      if (!anonymous && p.id !== me) {
        const label = () =>
          p.viewer?.follow_requested
            ? local('Requested', 'تم الطلب')
            : p.viewer?.is_following
              ? local('Following', 'متابَع')
              : local('Follow', 'متابعة');
        actions.append(
          button(
            label(),
            async (b) => {
              const remove = p.viewer?.is_following || p.viewer?.follow_requested;
              const state = await api('follows', remove ? 'DELETE' : 'POST', { target: p.id });
              p.viewer = { is_following: state.following, follow_requested: state.requested };
              b.textContent = label();
            },
            'primary',
          ),
        );
        if (!session.snapshot()?.audience?.managed && session.snapshot()?.audience?.direct && card.seat)
          actions.append(
            button(local('Message', 'رسالة'), () => {
              const seat = card.seat;
              dismiss();
              $('chatTab').click();
              const field = $('chatTarget');
              const option = [...field.options].find((o) => o.value === seat || o.value === 'direct:' + seat);
              if (option) {
                field.value = option.value;
                field.dispatchEvent(new Event('change', { bubbles: true }));
                $('message').focus();
              }
            }),
          );
      }
      // A new top-level tab would send the real account's profile-view
      // credentials even if the request inside this dialog was anonymous.
      if (!anonymous) actions.append(full);
      head.append(actions);
      if (anonymous)
        head.append(element('small', null, local('Browsing without your account', 'تصفح بدون إظهار حسابك')));
      let seq = 0;
      const views = [
        ['games', local('Games', 'الألعاب'), 'games?creator=' + encodeURIComponent(p.username) + '&limit=12'],
        ['posts', local('Posts', 'المنشورات'), 'users/' + p.id + '/posts?limit=12'],
        ...(!anonymous
          ? [
              ['followers', local('Followers', 'المتابعون'), 'users/follows/followers?user_id=' + p.id],
              ['following', local('Following', 'يتابع'), 'users/follows/following?user_id=' + p.id],
            ]
          : []),
      ];
      async function tab([id, , path]) {
        const op = ++seq;
        for (const x of tabs.children) x.setAttribute('aria-pressed', String(x.dataset.key === id));
        list.replaceChildren(element('p', 'profileEmpty', local('Loading…', 'جار التحميل…')));
        try {
          const data = await api(path);
          if (op !== seq || guard.aborted) return;
          const rows = Array.isArray(data) ? data : data.items || [];
          list.replaceChildren();
          if (!rows.length)
            list.append(element('p', 'profileEmpty', local('Nothing here yet', 'لا يوجد شيء هنا بعد')));
          for (const row of rows) {
            if (id === 'games') {
              const tile = element('a', 'profileTile');
              tile.target = '_blank';
              tile.rel = 'noopener noreferrer';
              tile.href = '/games/' + encodeURIComponent(row.game);
              if (row.images?.[0]) {
                const img = element('img');
                img.src = row.images[0];
                img.loading = 'lazy';
                img.alt = '';
                tile.append(img);
              }
              tile.append(element('b', null, row.title), element('span', null, '↗'));
              list.append(tile);
            } else if (id === 'posts') {
              const post = element('article', 'profilePost');
              post.dir = 'auto';
              post.append(element('p', null, row.body || row.message || local('View post', 'عرض المنشور')));
              const media = row.media?.url;
              if (typeof media === 'string' && /^https:\/\//.test(media) && row.media?.type === 'image') {
                const img = element('img');
                img.src = media;
                img.alt = '';
                img.loading = 'lazy';
                post.append(img);
              }
              list.append(post);
            } else {
              const person = button('', () => show(row), 'profileTile');
              person.append(avatar(row, 'seatPicture'), title(row));
              list.append(person);
            }
          }
        } catch (e) {
          if (op === seq && !guard.aborted) list.replaceChildren(problem());
        }
      }
      for (const view of views) {
        const b = button(view[1] + (p.counts?.[view[0]] != null ? ' ' + p.counts[view[0]] : ''), () =>
          tab(view),
        );
        b.dataset.key = view[0];
        tabs.append(b);
      }
      details.append(tabs, list);
      if (!anonymous && p.id !== me) {
        const report = button(
          local('Report player', 'إبلاغ عن اللاعب'),
          async (b) => {
            if (!confirm(local('Report this account to ONVO for review?', 'إرسال بلاغ عن هذا الحساب؟')))
              return;
            await api('reports', 'POST', { target_type: 'user', target_id: Number(p.id), reason: 'game' });
            b.replaceWith(element('small', null, local('Report sent', 'تم إرسال البلاغ')));
          },
          'quiet',
        );
        details.append(report);
      }
      await tab(views[0]);
    } catch {
      if (!guard.aborted) details.replaceChildren(problem());
    }
  }
  function dismiss(pop = true) {
    if (!dialog.open) return;
    request?.abort();
    dialog.close();
    dialog.replaceChildren();
    if (pop && history.state?.onvoSheet === entry) history.back();
    if ($('panel').hidden) {
      frame.inert = false;
      send('focus', { active: true });
      frame.focus({ preventScroll: true });
    } else if (prior?.isConnected) prior.focus({ preventScroll: true });
  }
  dialog.oncancel = (e) => {
    e.preventDefault();
    dismiss();
  };
  dialog.addEventListener('click', (e) => {
    if (
      e.target === dialog &&
      (e.clientX < dialog.getBoundingClientRect().left || e.clientX > dialog.getBoundingClientRect().right)
    )
      dismiss();
  });
  window.addEventListener('popstate', () => dismiss(false), { signal });
  signal.addEventListener(
    'abort',
    () => {
      request?.abort();
      dialog.remove();
    },
    { once: true },
  );
  return {
    dismiss,
    seat: () => active,
    open(card, accountId) {
      if (dialog.open || !card) return;
      const snap = session.snapshot();
      if (!snap) return;
      me = accountId;
      anonymous = session.guest || !!snap.members.find((m) => m.id === snap.selfId)?.anonymous;
      active = card.seat;
      prior = document.activeElement;
      entry = crypto.randomUUID();
      history.pushState({ ...history.state, onvoSheet: entry }, '', location.href);
      document.exitPointerLock?.();
      frame.inert = true;
      send('focus', { active: false });
      dialog.showModal();
      void show(card);
    },
  };
}
