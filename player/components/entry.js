import { softColors } from './art.js';
import { countryName } from '../../src/countries.ts';
import { addFlag } from './countries.js';
import { icon } from './icons.js';
// Display public activity separately from a private room's roster. A usable
// invite may show the current host, never the roster, game state or credentials.
export function roomEntry({ $, t, session, signal, options, name, people, toast, error }) {
  let game = options.game;
  const panel = $('panel');
  let generation = 0,
    refreshTimer,
    latest = Date.now();
  let previous = new Set();
  let hasDirectory;
  function showGame() {
    game = options.game;
    latest = Date.now();
    hasDirectory = options.firstParty && session.online && !game.game.startsWith('link_');
    const cover = game.images?.[1] || game.images?.[0];
    const image = $('roomBanner');
    const tint = $('posterTint');
    tint.getContext('2d')?.clearRect(0, 0, tint.width, tint.height);
    image.hidden = !cover;
    if (cover) {
      // Stretch a tiny color sample into a soft backdrop once per poster.
      image.onload = () => {
        if (!signal.aborted) softColors(tint, image);
      };
      image.onerror = () => { image.hidden = true; };
      image.src = cover;
    } else image.removeAttribute('src');
    activity(game);
  }
  function activity(data) {
    const playing = data.players_online,
      rooms = data.public_rooms;
    const valid = Number.isInteger(playing) && Number.isInteger(rooms);
    const text = valid
      ? options.locale === 'ar'
        ? 'اللاعبون في الغرف العامة ' + playing + '  ·  الغرف ' + rooms
        : playing + ' playing in ' + rooms + ' ' + t(rooms === 1 ? 'public room' : 'public rooms')
      : '';
    // Nobody there, or nobody knows: then the line says nothing about it.
    $('gameActivity').hidden = !session.online || !valid || !rooms;
    $('loadActivity').hidden = !session.online || !valid || !playing;
    $('gameActivity').textContent = $('loadActivity').textContent = text;
  }
  showGame();
  function listed(items) {
    // Labs and live links have no Store entry. Count only complete room lists.
    if (!hasDirectory && items.length < 100)
      activity({
        players_online: items.reduce((sum, r) => sum + r.playing, 0),
        public_rooms: items.length,
      });
  }
  async function refresh() {
    if (
      !hasDirectory ||
      document.hidden ||
      Date.now() - latest < 12000 ||
      panel.hidden ||
      panel.dataset.pane !== 'room'
    )
      return;
    latest = Date.now();
    const current = game;
    try {
      const response = await fetch('/v3/games/' + encodeURIComponent(game.game), {
        signal,
        cache: 'no-store',
        redirect: 'error',
      });
      if (!response.ok) throw Error('offline');
      const { data } = await response.json();
      if (!signal.aborted && game === current) activity(data.version === game.version ? data : {});
    } catch {
      if (!signal.aborted && game === current) activity({});
    }
  }
  function tab(value) {
    clearInterval(refreshTimer);
    panel.dataset.pane = value || '';
    if (value === 'room' && hasDirectory) {
      refresh();
      refreshTimer = setInterval(refresh, 15000);
    }
  }
  signal.addEventListener(
    'abort',
    () => {
      generation++;
      clearInterval(refreshTimer);
    },
    { once: true },
  );
  function summary(r, invite = false) {
    const facts = [];
    const detail = document.createElement('span');
    const codes = r.allowedCountries ?? [];
    if (codes.length) {
      const names = codes.map((code) => countryName(code, options.locale));
      const separator = options.locale === 'ar' ? '، ' : ', ';
      detail.title = names.join(separator);
      detail.append(t('Allowed countries') + ' ');
      if (invite) detail.append(names.slice(0, 3).join(separator));
      else {
        const flags = document.createDocumentFragment();
        for (const code of codes.slice(0, 3).reverse()) addFlag(flags, code, options.locale);
        detail.append(flags);
      }
      if (codes.length > 3) detail.append(' +' + (codes.length - 3));
    }
    if (r.locked) facts.push(t('Locked'));
    if (!r.claimOwner && r.occupied >= r.capacity) facts.push(t('Full'));
    if (r.requiresCode) facts.push(t('Code required'));
    if (r.requiresApproval) facts.push(t('Approval required'));
    if (facts.length) detail.append((codes.length ? ' · ' : '') + facts.join(' · '));
    else if (!codes.length) detail.append(t('Open to join'));
    return detail;
  }
  function details(node, r) {
    node.replaceChildren();
    const labels = [
      t(r.listed ? 'Public' : 'Private link'),
      options.locale === 'ar' ? 'اللاعبون ' + r.playing : r.playing + ' ' + t('playing'),
      '\u2066' + r.occupied + ' / ' + r.capacity + '\u2069 ' + t('seats'),
    ];
    for (const text of labels) {
      const span = document.createElement('span');
      span.textContent = text;
      node.append(span);
    }
    // Admission checks only apply to new seats. A returning member may
    // reclaim a reserved place even in a full, locked or code-only room.
    if (r.resumeGame) return;
    if (
      r.allowedCountries?.length ||
      r.locked ||
      r.requiresCode ||
      r.requiresApproval ||
      (!r.claimOwner && r.occupied >= r.capacity)
    )
      node.append(summary(r, node === $('inviteFacts')));
  }
  function redirect(id, info) {
    if (signal.aborted || !options.firstParty || !info?.game || info.game.startsWith('link_') || info.game === game.game ||
        !/^[a-f0-9]{20}$/.test(id) || !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(info.game)) return false;
    location.replace('/games/' + info.game + '/rooms/' + id);
    return true;
  }
  async function preload(id) {
    try {
      const room = await session.info(id);
      if (!signal.aborted && !$('loading').hidden) {
        $('loadRoom').textContent = room.name;
        $('loadRoom').hidden = false;
      }
      return room;
    } catch {
      return null;
    }
  }
  function joinLabel(info) {
    if (info.resumeGame) return t('Return to room');
    if (info.claimOwner) return t(info.hostReturnAt ? 'Return to room' : 'Start hosting');
    return t(info.requiresApproval ? 'Request to join' : 'Join room');
  }
  async function invite(id, isBusy, initial, resolved, finished) {
    const seq = ++generation;
    $('create').disabled = true;
    people.inviteHost();
    $('inviteName').textContent = t('Checking invite…');
    $('inviteFacts').replaceChildren();
    try {
      const info = await (initial ?? session.info(id));
      if (seq !== generation) return;
      if (!info) throw Error('unavailable');
      if (redirect(id, info)) return;
      $('inviteName').textContent = info.name;
      people.inviteHost(info.host);
      details($('inviteFacts'), info);
      if (!isBusy()) {
        if (info.claimOwner) $('headline').textContent = t('Your room');
        $('create').textContent = joinLabel(info);
        $('code').hidden = info.claimOwner || info.resumeGame || !info.requiresCode;
        $('code').placeholder = t('Room code');
        resolved?.(info);
      }
    } catch {
      if (seq === generation) {
        $('inviteName').textContent = t('Room details unavailable');
        $('create').textContent = t('Try again');
      }
    } finally {
      if (seq === generation) finished();
    }
  }
  function badges(s) {
    const requests = s?.requests || [];
    for (const id of ['requestBadge', 'tabRequests', 'orbRequests']) {
      const badge = $(id);
      badge.hidden = !requests.length;
      badge.textContent = String(requests.length);
    }
    if (requests.some((r) => !previous.has(r.id)) && (panel.hidden || $('roomPane').hidden)) {
      toast(t('New join request'));
    }
    previous = new Set(requests.map((r) => r.id));
  }
  function roster(s, host) {
    if (s.locked) {
      const shut = document.createElement('span');
      shut.textContent = t('Locked');
      $('roomFacts').replaceChildren(shut);
    } else details($('roomFacts'), s);
    icon($('roomIcon'), s.locked ? 'locked' : s.listed ? 'globe' : 'link');
    $('roomLine').toggleAttribute('data-locked', !!s.locked);
    $('accessControls').hidden = !host;
    $('toggleListed').setAttribute('aria-checked', String(s.listed));
    $('toggleApproval').setAttribute('aria-checked', String(s.requiresApproval));
    const list = $('requestList'),
      active = session.room();
    $('requests').hidden = !s.requests?.length;
    list.replaceChildren();
    for (const r of s.requests || []) {
      const row = document.createElement('div'),
        label = document.createElement('span');
      label.textContent = (r.guestName || name(r.member)) + (r.spectator ? ' · ' + t('Spectator') : '');
      label.dir = 'auto';
      addFlag(label, r.country, options.locale);
      row.className = 'row';
      row.append(label);
      for (const yes of [false, true]) {
        const button = document.createElement('button');
        button.textContent = t(yes ? 'Approve' : 'Decline');
        if (yes) button.className = 'primary';
        button.onclick = async () => {
          if (active !== session.room()) return;
          row.inert = true;
          try {
            await active.decideRequest(r.id, yes);
          } catch (e) {
            if (active === session.room()) error(e);
          } finally {
            row.inert = false;
          }
        };
        row.append(button);
      }
      list.append(row);
    }
  }
  for (const [id, method, key] of [
    ['toggleListed', 'setListed', 'listed'],
    ['toggleApproval', 'setApprovalRequired', 'requiresApproval'],
  ]) {
    const button = $(id);
    button.onclick = async () => {
      const active = session.room();
      if (!active) return;
      button.disabled = true;
      try {
        await active[method](!session.snapshot()[key]);
      } catch (e) {
        if (active === session.room()) error(e);
      } finally {
        button.disabled = false;
      }
    };
  }
  return {
    tab,
    showGame,
    listed,
    summary,
    preload,
    invite,
    joinLabel,
    roster,
    badges,
    cancel() {
      generation++;
      people.inviteHost();
      $('inviteName').hidden = true;
      $('inviteName').replaceChildren();
      $('inviteFacts').replaceChildren();
    },
  };
}
