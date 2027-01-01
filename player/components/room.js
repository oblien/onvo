import { countryName } from '../../src/countries.ts';
import { addFlag, countryPicker, roomTitle } from './countries.js';
import { glyph, icon, label } from './icons.js';
import { channelUI } from './channels.js';
import { roomSafety } from './safety.js';
import { roomEntry } from './entry.js';
import { roomGames } from './room-games.js';
export function roomUI({ $, t, session, voice, open, close, error, toast, name, people, signal, options }) {
  let canonical = options.firstParty && location.pathname.startsWith('/games/');
  let join =
      location.pathname.match(/\/rooms\/([a-f0-9]{20})\/?$/)?.[1] ??
      new URL(location.href).searchParams.get('join'),
    sequence = 0,
    copied,
    preview = 0;
  let { game } = options;
  const startCountries = countryPicker($('startCountries'), t, options.locale);
  const roomCountries = countryPicker(
    $('roomCountries'),
    t,
    options.locale,
    (room, codes) => room === session.room() && room.setAllowedCountries(codes),
    error,
  );
  // Only request account limits when someone opens the creation options.
  // Older embedders and offline previews can still create rooms.
  $('roomSetup').addEventListener(
    'toggle',
    async () => {
      const hint = $('planPreview'),
        request = ++preview;
      hint.hidden = true;
      $('startVoiceRow').hidden = true;
      if (!$('roomSetup').open || join || !session.online) return;
      try {
        const b = await session.benefits();
        if (signal.aborted || request !== preview || !$('roomSetup').open || join) return;
        const included = b.voiceIncluded ?? b.tier === 'plus';
        $('startVoiceRow').hidden = !included;
        $('startVoice').disabled = !included;
        const duration =
          b.lifetimeSeconds === null
            ? t('No time limit')
            : Math.ceil(b.lifetimeSeconds / 60) + ' ' + t('min');
        hint.textContent = [
          b.tier === 'plus' ? 'Plus' : t('Free'),
          duration,
          b.hostedRooms + ' ' + t('hosted rooms'),
          b.playSessions + ' ' + t('reserved seats'),
          included
            ? Math.round(b.audioBitrate / 1000) + ' ' + t('kbps voice')
            : t('Voice requires a Plus room'),
          ...(b.prioritySeconds ? [t('Priority queue')] : []),
        ].join(' · ');
        hint.hidden = false;
      } catch {
        /* Optional display. Creation always checks the server. */
      }
    },
    { signal },
  );
  const safety = roomSafety({ $, session, options, name, signal });
  const entry = roomEntry({ $, t, session, signal, options, name, people, toast, error });
  const picker = roomGames({ $, t, session, options, signal, error });
  const channels = channelUI({ $, t, session, control, error, name });
  let waiting = false,
    busy = false;
  const path = (id) => {
    const room = id && session.snapshot();
    const slug = room && room.id === id && room.inviteGame ? room.inviteGame : game.game;
    return '/games/' + slug + (id ? '/rooms/' + encodeURIComponent(id) : '/play');
  };
  const invite = () =>
    canonical
      ? location.origin + path(session.room().id)
      : location.origin + location.pathname + '?join=' + encodeURIComponent(session.room().id);
  function setAddress(id) {
    if (!canonical) return;
    const next = !id && game.game.startsWith('link_') ? '/games/share/' + game.game : path(id);
    history.replaceState(history.state, '', next);
  }
  const hosted = options.firstParty && session.online;
  let welcome = hosted && !join, anonymous = false, verified, claiming = false, checkingInvite = false, invitation;
  const guestName = $('guestName');
  const fallbackName = t('Guest') + ' ' + crypto.randomUUID().slice(-4).toUpperCase();
  guestName.value = guestName.placeholder = fallbackName;
  guestName.onfocus = () => {
    if (guestName.value === fallbackName) guestName.select();
  };
  // Finishing a name or code on a phone must not submit an invitation.
  $('createForm').onkeydown = (event) => {
    if ((welcome || join) && event.target instanceof HTMLInputElement && event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      event.target.blur();
    }
  };
  function launchLabel() {
    if (!welcome) return;
    if (requiresLogin) return;
    const add = document.createElement('i');
    icon(add, 'add');
    $('create').replaceChildren(add, t(session.guest ? 'Sign in to host' : 'Create room'));
    $('configureRoom').hidden = session.guest;
    $('configureRoom').title = t('Room settings');
  }
  function select(hidden) {
    anonymous = hidden;
    $('asAccount').setAttribute('aria-pressed', String(!hidden));
    $('asHidden').setAttribute('aria-pressed', String(hidden));
    $('privateHint').hidden = !hidden;
    $('publicNameHint').hidden = !hosted || session.guest || hidden;
    $('seatLogin').hidden = !session.guest || welcome;
    $('guestSeat').hidden = !hosted || requiresLogin || !!$('create').dataset.login ||
      !(hidden || (session.guest && (welcome || join)));
    guestName.disabled = $('guestSeat').hidden;
  }
  $('asAccount').onclick = () => select(false);
  $('asHidden').onclick = () => select(true);
  let requiresLogin, playsAlone;
  function configureGame() {
    game = options.game;
    // A game that needs two or more players can't start without a room.
    playsAlone = (game.min_players ?? 1) < 2;
    $('playSolo').hidden = !playsAlone;
    $('guestAccessRow').hidden = !game.guests;
    $('startGuests').checked = !!game.guests;
    $('seats').min = String(Math.min(2, game.capacity));
    $('seats').max = $('seats').value = String(game.capacity);
    $('roomTitle').placeholder = t('Room');
    requiresLogin = session.guest && game.guests === false;
  }
  configureGame();
  // Start the invite lookup before a large world occupies the renderer.
  // This requests only the summary, never a seat, a socket or microphone access.
  let initialInvite = join && session.online && !requiresLogin ? entry.preload(join) : undefined;
  // Share the grant and profile promise with the launch card. Start the
  // read while assets download, so a busy mobile renderer can't delay it.
  if (hosted && !requiresLogin) void people.self().catch(() => {});
  function clearInvite() {
    initialInvite = undefined;
    invitation = undefined;
    sequence++;
    entry.cancel();
    delete $('create').dataset.login;
    $('create').disabled = busy;
    if (join && options.firstParty) {
      if (canonical) setAddress(null);
      const url = new URL(location.href);
      url.searchParams.delete('join');
      history.replaceState(history.state, '', url);
    }
    join = null;
    claiming = false;
    checkingInvite = false;
    guestName.readOnly = false;
    $('code').value = '';
    $('invitation').hidden = true;
    $('approval').checked = false;
    setAccess('public');
    $('link').hidden = true;
    $('link').value = '';
    $('roomSetup').open = false;
    clearTimeout(copied);
    showCopied(false);
  }
  signal.addEventListener(
    'abort',
    () => {
      sequence++;
      clearTimeout(copied);
    },
    { once: true },
  );
  function updateCode() {
    $('code').hidden = !join && $('access').value !== 'code';
    $('code').placeholder = t(join ? 'Room code, if required' : 'Choose a code · 4 to 32 characters');
  }
  function show() {
    const connected = !!session.room();
    if (connected) welcome = false;
    $('panel').classList.toggle('entryCard', !!(hosted && !connected && (welcome || join)));
    $('panel').classList.toggle('launchCard', !!welcome);
    $('entryFacts').hidden = !welcome;
    $('entryFacts').textContent = (session.guest ? '' : t('Invite only') + ' · ') +
      (options.locale === 'ar' ? 'حتى ' + game.capacity + ' لاعبين' : 'Up to ' + game.capacity + ' players');
    $('playModes').hidden = !welcome || (requiresLogin && !playsAlone);
    $('findRoom').hidden = requiresLogin;
    $('configureRoom').hidden = true;
    $('seatHeading').hidden = !!(welcome || (hosted && join)) && session.guest;
    $('admission').hidden = connected;
    $('roster').hidden = !connected;
    if (connected) return roster();
    if (waiting) return;
    $('playAs').hidden = !hosted || session.guest || claiming;
    const destination = join ? path(join) : game.game.startsWith('link_') ? '/games/share/' + game.game : path(null);
    $('seatLogin').href = '/login?next=' + encodeURIComponent(destination);
    $('inviteName').hidden = $('invitation').hidden = !join || requiresLogin;
    $('headline').textContent = t(welcome || (hosted && join) ? 'Play as' : join ? 'Join a friend' : 'Play together');
    $('accessRow').hidden = $('setupCard').hidden = welcome || !!join || session.guest;
    $('seats').disabled = welcome || !!join || session.guest;
    $('discover').hidden = welcome || !!join || requiresLogin;
    $('startHint').hidden =
      !!join || session.guest || game.player?.room_start !== 'solo' || !session.hasSave();
    $('cancel').hidden = !join || !playsAlone;
    $('create').textContent = t(
      requiresLogin
        ? 'Sign in to play online'
        : join
          ? 'Join room'
          : session.guest
            ? 'Sign in to create a room'
            : 'Create room',
    );
    updateCode();
    select(anonymous);
    launchLabel();
    if (hosted && !requiresLogin && !verified) {
      $('create').disabled = true;
      $('playSolo').disabled = true;
      if (welcome) $('create').textContent = t('Checking your account…');
      $('createForm').setAttribute('aria-busy', 'true');
      people.self().then((result) => {
        verified = result;
        launchLabel();
      }).catch((e) => {
        if (signal.aborted || $('panel').hidden) return;
        error(e);
        if (welcome) $('create').textContent = t('Try again');
      }).finally(() => {
        $('createForm').removeAttribute('aria-busy');
        $('playSolo').disabled = false;
        $('create').disabled = busy || checkingInvite;
      });
    }
    if (requiresLogin || (!join && session.guest)) $('code').hidden = true;
    if (join && !requiresLogin && !busy) {
      checkingInvite = true;
      invitation = undefined;
      $('code').hidden = true;
      entry.invite(
        join,
        () => busy,
        initialInvite,
        (info) => {
          invitation = info;
          if (info.claimOwner || info.resumeGame) {
            claiming = true;
            $('playAs').hidden = true;
            if (info.guestName) guestName.value = info.guestName;
            guestName.readOnly = !!(info.hostReturnAt || info.resumeGame);
            select(!!info.claimAnonymous);
          }
          if (info.allowGuests === false && session.guest) {
            $('guestSeat').hidden = true;
            $('create').textContent = t('Sign in to play online');
            $('code').hidden = true;
            $('create').dataset.login = '1';
          }
        },
        () => {
          checkingInvite = false;
          $('create').disabled = busy || $('createForm').hasAttribute('aria-busy');
        },
      );
      initialInvite = undefined;
    }
    if (!welcome && !join && !requiresLogin) list();
  }
  async function list() {
    const root = $('rooms'),
      token = ++sequence;
    root.textContent = t('Looking for open rooms…');
    try {
      const items = await session.list();
      if (sequence !== token) return;
      entry.listed(items);
      root.textContent = '';
      if (!items.length) {
        const note = document.createElement('div'),
          mark = document.createElement('i');
        note.className = 'empty-list';
        icon(mark, 'globe');
        note.append(mark, t('No open rooms right now.'));
        root.append(note);
      }
      for (const r of items) {
        const button = document.createElement('button'),
          title = document.createElement('bdi'),
          count = document.createElement('span');
        roomTitle(title, r, options.locale);
        const line = document.createElement('span'),
          detail = document.createElement('small');
        detail.append(entry.summary(r));
        count.dir = 'ltr';
        count.className = 'roomCount';
        count.textContent = r.playing + ' / ' + r.capacity;
        line.className = 'rowText';
        line.append(title, detail);
        button.append(line, count, glyph('next'));
        button.disabled = r.locked || r.occupied >= r.capacity;
        button.onclick = () => {
          if (options.firstParty || r.requiresCode || r.requiresApproval) {
            join = r.id;
            open('room');
            if (r.requiresCode) $('code').focus();
          } else session.enter(r.id, {});
        };
        root.append(button);
      }
    } catch (e) {
      if (token === sequence) {
        root.textContent = t('Room list unavailable.');
        error(e);
      }
    }
  }
  function lobby(settings) {
    if (busy) return;
    welcome = false;
    open('room');
    if (settings) {
      $('roomSetup').open = true;
      $('accessTiles').querySelector('[aria-checked=true]').focus({ preventScroll: true });
    } else {
      $('refresh').focus();
      $('discover').scrollIntoView({ block: 'nearest' });
    }
  }
  // One of three big choices instead of a list to open.
  const tiles = [...$('accessTiles').children];
  function setAccess(value) {
    $('access').value = value;
    for (const tile of tiles) {
      const chosen = tile.dataset.access === value;
      tile.setAttribute('aria-checked', String(chosen));
      tile.tabIndex = chosen ? 0 : -1;
    }
    updateCode();
  }
  for (const [index, tile] of tiles.entries()) {
    tile.onclick = () => {
      setAccess(tile.dataset.access);
      if (tile.dataset.access === 'code' && !matchMedia('(pointer: coarse)').matches) $('code').focus();
    };
    tile.onkeydown = (e) => {
      const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
      if (!step) return;
      e.preventDefault();
      const turn = e.key.startsWith('Arrow') && /Left|Right/.test(e.key) && options.locale === 'ar' ? -step : step;
      const next = tiles[(index + turn + tiles.length) % tiles.length];
      setAccess(next.dataset.access);
      next.focus();
    };
  }
  setAccess('public');
  // The button floats over a long form. Only then does it need a ground of its own.
  const floating = new IntersectionObserver(([end]) => {
    $('createForm').toggleAttribute('data-floating', !end.isIntersecting && end.boundingClientRect.top > 0);
  }, { root: $('roomPane') });
  floating.observe($('createEnd'));
  signal.addEventListener('abort', () => floating.disconnect(), { once: true });
  $('configureRoom').onclick = () => lobby(true);
  $('findRoom').onclick = () => lobby(false);
  $('playSolo').onclick = () => {
    if (busy) return;
    if (!verified) return close();
    if (!session.isCurrent()) return error({ code: 'session_changed' });
    const alias = nameForSeat();
    if (alias === null) return;
    session.chooseProfile(verified.kind === 'account' && !anonymous, alias);
    close();
  };
  function nameForSeat() {
    const alias = $('guestSeat').hidden ? undefined : (guestName.value.trim() || fallbackName);
    if (alias && (!/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(alias) || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}@]/u.test(alias))) {
      guestName.focus();
      error({ code: 'invalid_guest_name' });
      return null;
    }
    return alias;
  }
  $('createForm').onsubmit = (e) => {
    e.preventDefault();
    if (requiresLogin || $('create').dataset.login) return location.assign($('seatLogin').href);
    if ($('create').disabled) return;
    if ((hosted && !verified) || (join && !invitation)) {
      $('error').hidden = true;
      show();
      return;
    }
    if (session.guest && !join)
      return location.assign('/login?next=' + encodeURIComponent('/games/' + game.game + '?createRoom=1'));
    if (join && invitation?.resumeGame) return session.enter(join, {}, true);
    const alias = nameForSeat();
    if (alias === null) return;
    const presentation = claiming
      ? { guestName: guestName.readOnly ? undefined : alias }
      : { anonymous: anonymous || undefined, guestName: alias };
    const code = $('code').hidden ? '' : $('code').value.trim();
    if ((code || (!join && $('access').value === 'code')) && !/^[a-zA-Z0-9_-]{4,32}$/.test(code))
      return error('Use 4–32 letters, numbers, underscores or dashes.');
    // The title travels with the group, including when leaving an unlisted game.
    const title = $('roomTitle').value.trim() || t('Room') + ' · ' + crypto.randomUUID().slice(-4).toUpperCase();
    session.enter(
      join,
      join
        ? { code: code || undefined, ...presentation }
        : {
            ...presentation,
            allowGuests: $('startGuests').checked,
            code: code || undefined,
            name: title,
            capacity: Number($('seats').value),
            listed: $('access').value === 'public',
            requiresApproval: $('approval').checked,
            allowedCountries: startCountries.value(),
            chat: $('startText').checked,
            // Omit an unavailable preference. The worker always checks the creator.
            ...($('startVoice').disabled ? {} : { voice: $('startVoice').checked }),
            channels: { groups: [], chat: 'room', voice: 'room', direct: $('startDirect').checked },
          },
    );
  };
  function control(label, action, confirmFor, danger = false) {
    const button = document.createElement('button'),
      active = session.room();
    button.textContent = t(label);
    button.className = danger ? 'danger' : 'quiet';
    button.onclick = () => {
      if (
        active !== session.room() ||
        (confirmFor && !window.confirm(t(label) + ' · ' + name(confirmFor) + t('?')))
      )
        return;
      const menu = button.closest('details');
      if (menu) menu.open = false;
      Promise.resolve().then(action).catch(error);
    };
    return button;
  }
  function roster() {
    const room = session.room(),
      s = room.getSnapshot();
    const host = s.hostId === s.selfId;
    const manage = host || s.members.find((m) => m.id === s.selfId)?.moderator;
    safety.joined();
    entry.roster(s, host);
    picker.update(s);
    channels.render(s);
    roomTitle($('roomName'), s, options.locale);
    if (host) roomCountries.show(s.allowedCountries, room);
    $('roomPlan').hidden = !s.policy;
    if (s.policy) {
      const plan = s.policy.tier === 'plus' ? 'Plus' : t('Free');
      const end = s.policy.expiresAt
        ? t('Ends') +
          ' ' +
          new Date(s.policy.expiresAt).toLocaleString(undefined, {
            hour: 'numeric',
            minute: '2-digit',
            month: 'short',
            day: 'numeric',
          })
        : t('No time limit');
      $('roomPlan').textContent = [
        plan,
        end,
        ...(s.policy.voiceIncluded === false ? [t('Voice is off')] : []),
      ].join(' · ');
    }
    $('occupancy').dir = 'ltr';
    $('occupancy').textContent = s.occupied + ' / ' + s.capacity;
    seatRow(s);
    $('policies').hidden = $('endRoom').hidden = !host;
    $('toggleChat').setAttribute('aria-checked', String(s.chat));
    $('toggleVoice').setAttribute('aria-checked', String(s.voice));
    $('toggleVoice').hidden = !s.voiceAvailable;
    $('banList').hidden = !s.banned?.length;
    $('banned').replaceChildren();
    for (const id of s.banned ?? []) {
      const row = document.createElement('div');
      row.className = 'row';
      row.append(
        name(id),
        control('Unban', () => room.unban(id)),
      );
      $('banned').append(row);
    }
    $('playingTitle').textContent = game.title;
    const selected = $('members').querySelector('details[open]')?.dataset.id;
    $('members').replaceChildren();
    for (const m of s.members) {
      const me = m.id === s.selfId,
        canAct = manage && !me && m.id !== s.hostId && (host || !m.moderator);
      const row = document.createElement('div'),
        badge = people.face(m),
        info = document.createElement('div'),
        line = document.createElement('div'),
        role = document.createElement('small'),
        speaker = document.createElement('small');
      row.className = 'person';
      row.toggleAttribute('data-away', !m.connected);
      info.className = 'personInfo';
      line.className = 'personName';
      role.textContent = [
        countryName(m.country, options.locale),
        t(
          !m.connected
            ? 'Reconnecting'
            : m.id === s.hostId
              ? 'Owner'
              : m.moderator
                ? 'Moderator'
                : m.spectator
                  ? 'Spectator'
                  : 'Player',
        ),
        s.channels?.groups.find((g) => g.id === m.group)?.label,
        m.role ? t('Role') + ' · ' + m.role : '',
        m.muted ? t('Muted') : m.textMuted ? t('Text muted') : m.voiceMuted ? t('Mic muted') : '',
      ]
        .filter(Boolean)
        .join(' · ');
      if (!m.guest) addFlag(role, m.country, options.locale);
      speaker.dataset.speaker = m.id;
      const identity = document.createElement('span'),
        title = document.createElement('bdi');
      title.textContent = name(m.id);
      identity.append(title);
      people.decorate(m, badge, identity);
      line.append(identity);
      if (me) {
        const you = document.createElement('small');
        you.textContent = '· ' + t('You');
        line.append(you);
      }
      info.append(line, role, speaker);
      row.append(badge, info);
      const assign = channels.canAssign(s, me || canAct, me);
      if (!me || assign) {
        const menu = document.createElement('details'),
          summary = document.createElement('summary'),
          actions = document.createElement('div');
        menu.dataset.id = m.id;
        menu.setAttribute('name', 'memberMenu');
        menu.open = m.id === selected;
        summary.append(glyph('more'));
        summary.setAttribute('aria-label', t('Manage') + ' ' + name(m.id));
        actions.className = 'memberActions';
        if (s.voice && !me) {
          const local = control('Silence for me', () => voice.silence(m.id));
          local.dataset.listener = m.id;
          actions.append(local);
        }
        if (assign) channels.assign(m, actions);
        if (host && !me && !m.guest && m.connected && !m.spectator)
          actions.append(control('Make host', () => room.transferHost(m.id), m.id));
        if (canAct) {
          if (channels.allowed('mute')) {
            actions.append(control(m.muted ? 'Unmute' : 'Mute', () => room.mute(m.id, !m.muted)));
            actions.append(
              control(m.textMuted ? 'Allow text' : 'Mute text', () => room.mute(m.id, !m.textMuted, 'text')),
            );
            if (s.voiceAvailable)
              actions.append(
                control(m.voiceMuted ? 'Allow mic' : 'Mute mic', () =>
                  room.mute(m.id, !m.voiceMuted, 'voice'),
                ),
              );
          }
          if (host && !m.spectator && m.connected)
            actions.append(
              control(m.moderator ? 'Remove moderator' : 'Make moderator', () =>
                room.setModerator(m.id, !m.moderator),
              ),
            );
          if (host && m.moderator) channels.delegate(m, actions);
          if (channels.allowed('kick'))
            actions.append(control('Kick for 1 minute', () => room.kick(m.id), m.id, true));
          if (channels.allowed('ban'))
            actions.append(control('Ban from room', () => room.ban(m.id), m.id, true));
        }
        if (!me) actions.append(control(safety.label, () => safety.show(m.id), undefined, true));
        menu.append(summary, actions);
        row.append(menu);
      }
      $('members').append(row);
    }
    $('link').value = invite();
    // A phone shares through its own sheet, so a second button there only copies.
    $('share').hidden = !shares();
    $('copy').disabled = !!s.locked;
    $('lock').hidden = !channels.allowed('lock');
    $('lock').classList.toggle('danger', !!s.locked);
    label($('lock'), t(s.locked ? 'Unlock room' : 'Lock room'));
    icon($('lock').querySelector('i'), s.locked ? 'locked' : 'lock');
    $('shareNote').textContent = t(
      s.locked
        ? 'New players can’t join while the room is locked.'
        : s.requiresCode
          ? 'Send the code separately from the invite.'
          : s.listed
            ? 'Anyone can find this room.'
            : 'Only people with the invite link can find this room.',
    );
    voice.render();
  }
  // Everybody who is here, then the free seats. A tap on one of those invites somebody.
  function seatRow(s) {
    const row = $('seatRow'), most = 16;
    const here = s.members.filter((m) => m.connected || m.id === s.hostId);
    const shown = here.length > most ? here.slice(0, most - 1) : here;
    const free = Math.min(Math.max(0, s.capacity - s.occupied), Math.max(0, (here.length < 8 ? 8 : most) - shown.length));
    const key = JSON.stringify([shown.map((m) => [m.id, name(m.id, m), !!people.publicCard(m.id)]), free, s.locked, here.length]);
    if (row.dataset.key === key) return;
    row.dataset.key = key;
    row.style.setProperty('--seats', shown.length + free <= 6 ? 6 : 8);
    row.replaceChildren(...shown.map((m) => {
      const face = people.face(m);
      face.title = name(m.id, m);
      if (people.publicCard(m.id)) {
        face.classList.add('viewProfile');
        face.onclick = () => people.open(m.id);
      }
      return face;
    }));
    if (here.length > shown.length) {
      const more = document.createElement('b');
      more.className = 'avatar freeSeat';
      more.textContent = '+' + (here.length - shown.length);
      row.append(more);
    }
    for (let i = 0; i < free; i++) {
      const seat = document.createElement('button');
      seat.type = 'button';
      seat.className = 'avatar freeSeat';
      seat.tabIndex = -1;
      seat.disabled = !!s.locked;
      seat.append(glyph(s.locked ? 'locked' : 'add'));
      seat.onclick = () => $('copy').click();
      row.append(seat);
    }
  }
  $('refresh').onclick = list;
  $('cancel').onclick = close;
  $('leave').onclick = () => session.leave();
  $('lock').onclick = () => session.room().setLocked(!session.snapshot().locked).catch(error);
  $('toggleChat').onclick = () => session.room().setChatEnabled(!session.snapshot().chat).catch(error);
  $('toggleVoice').onclick = () => session.room().setVoiceEnabled(!session.snapshot().voice).catch(error);
  $('endRoom').onclick = () => {
    if (window.confirm(t('End this room for everyone?'))) session.room().end().catch(error);
  };
  const shares = () => !!navigator.share && matchMedia('(pointer: coarse)').matches;
  const shareInvite = () => navigator.share({ title: game.title, url: invite() }).catch(() => {});
  function showCopied(done) {
    label($('copy'), t(done ? 'Link copied' : 'Invite friends'));
    icon($('copy').querySelector('i'), done ? 'check' : 'friend');
  }
  async function copy() {
    const active = session.room();
    try {
      await navigator.clipboard.writeText(invite());
      if (active !== session.room()) return;
      showCopied(true);
      clearTimeout(copied);
      copied = setTimeout(() => showCopied(false), 1900);
    } catch {
      if (active !== session.room()) return;
      $('link').hidden = false;
      $('link').select();
    }
  }
  $('copy').onclick = () => (shares() ? shareInvite() : copy());
  $('share').onclick = copy;
  return {
    show,
    roster,
    setAddress,
    hasInvite: () => !!join,
    async resolveInvite(showGame) {
      const target = await session.resolveInviteGame(await initialInvite);
      if (!target || signal.aborted) return;
      showGame(target);
      // The target grant determines join rights and whether this account can resume.
      initialInvite = !requiresLogin ? entry.preload(join) : undefined;
    },
    showGame() {
      canonical = true;
      configureGame();
      entry.showGame();
      picker.reset();
    },
    switched() {
      clearInvite();
      setAddress(session.room().id);
      $('loadRoom').textContent = session.snapshot().name;
      $('loadRoom').hidden = false;
    },
    clearInvite,
    badges: entry.badges,
    tab: entry.tab,
    dismiss() {
      picker.reset();
      welcome = false;
      $('entryFacts').hidden = true;
      $('panel').classList.remove('entryCard', 'launchCard');
      entry.tab(null);
      sequence++;
      if (join) clearInvite();
    },
    waiting(position) {
      const panel = $('waiting');
      const capacity = position === 'capacity';
      panel.querySelector('strong').textContent = capacity
        ? t('Waiting to connect')
        : position
          ? t('Creating room') + ' · #' + position
          : t('Waiting for approval');
      panel.querySelector('small').textContent = t(
        capacity
          ? 'Trying again automatically. No seat has been reserved.'
          : position
            ? 'Waiting for capacity. Your place is saved.'
            : 'The owner or a moderator can let you in.',
      );
      const first = !waiting;
      waiting = true;
      $('waiting').hidden = false;
      $('createForm').hidden = $('cancel').hidden = true;
      $('withdraw').onclick = session.cancel;
      if (first && !$('roomPane').hidden) $('withdraw').focus();
    },
    pending(value) {
      busy = value;
      $('playModes').inert = $('playAs').inert = $('guestSeat').inert = value;
      $('configureRoom').disabled = value;
      if (busy) $('error').hidden = true;
      if (!busy && waiting) {
        waiting = false;
        $('waiting').hidden = true;
        $('createForm').hidden = false;
        $('cancel').hidden = !join || !playsAlone;
      }
      $('create').disabled = busy;
      $('create').setAttribute('aria-busy', String(busy));
      if (busy) $('create').textContent = t(join ? 'Joining room…' : 'Creating room…');
      else if (!session.room()) {
        if (welcome) launchLabel();
        else if (join && invitation) $('create').textContent = entry.joinLabel(invitation);
        else $('create').textContent = t(join ? 'Try again' : session.guest ? 'Sign in to create a room' : 'Create room');
      }
      $('rooms').inert = busy;
    },
  };
}
