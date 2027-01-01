import { personalLink } from './components/personal-link.js';
import linkCss from './styles/personal-link.css';
import { gameActions } from './components/game-actions.js';
import { hostNotice } from './controllers/host-notice.js';
import { gameReleases } from './controllers/releases.js';
import { peopleController } from './controllers/people.js';
import profilesCss from './styles/profiles.css';
import gamesCss from './styles/games.css';
import chatCss from './shared/components/dashboard/client/chat-ui.css';
import badgesCss from './shared/components/dashboard/client/badges.css';
import { choiceIcons } from './shared/components/dashboard/client/icon-player.js';
import { watchChoices } from './shared/components/dashboard/client/controls.js';
import controls from './shared/components/dashboard/client/controls.css';
import template from './components/player.html';
import { launchScreen } from './launch/index.js';
import { carry, launchStage } from './launch/stage.js';
import base from './styles/base.css';
import panels from './styles/panels.css';
import responsive from './styles/responsive.css';
import { icon } from './components/icons.js';
import { controlsUI } from './controllers/controls.js';
import { chatUI } from './components/chat.js';
import { roomUI } from './components/room.js';
import { panelUI } from './components/panel.js';
import { preferences } from './components/settings.js';
import { voiceUI } from './components/voice.js';
import { voicePlus } from './components/voice-plus.js';
import plusCss from './styles/voice-plus.css';
import { createVoice } from './controllers/voice.js';
import { gameActivity } from './controllers/activity.js';
import sponsorCss from './styles/sponsor.css';
import { createSession } from './controllers/session.js';
import { connectGame, fetchArchive } from './controllers/frame.js';
import { observeViewport } from './controllers/viewport.js';
import { translate, errors } from './language.js';

// A dedicated top-level document owns the player. Keep one game frame, one
// room subscription and one voice session mounted through all view changes.
export function createPlayer(options) {
  if (document.getElementById('onvo-player')) throw Error('ONVO player already mounted');
  options = { ...options };
  let { game } = options;
  // A room survives several games. Each release owns a fresh frame, message
  // ports, activity lease, settings, viewport observer and startup timer.
  let mounted, gameFrame, activity, releases;
  const plays = new Map();
  const controller = new AbortController(),
    { signal } = controller;
  const locale = options.locale === 'ar' ? 'ar' : 'en';
  const t = translate(locale);
  const root = document.createElement('main');
  root.id = 'onvo-player';
  root.lang = locale;
  root.dir = locale === 'ar' ? 'rtl' : 'ltr';
  root.innerHTML = template;
  const opening = options.firstParty && document.querySelector('#onvo-start > .onvoLaunch');
  if (opening)
    carry(opening, () => {
      root.prepend(opening);
      document.body.append(root);
    });
  else root.insertAdjacentHTML('afterbegin', launchScreen(game, locale, !!options.firstParty, options.logo));
  if (options.firstParty) root.classList.add('hosted');
  const style = document.createElement('style');
  style.textContent = base + chatCss + panels + gamesCss + responsive + choiceIcons + controls + badgesCss + profilesCss + plusCss + sponsorCss + linkCss;
  root.appendChild(style);
  const $ = (id) => root.querySelector('#' + id);
  for (const node of root.querySelectorAll('[data-text]')) node.textContent = t(node.dataset.text);
  for (const node of root.querySelectorAll('[data-label]')) {
    node.title = t(node.dataset.label);
    node.setAttribute('aria-label', node.title);
  }
  // Room communication starts enabled. Microphone capture still requires
  // a separate action from the player.
  for (const input of root.querySelectorAll('#startText, #startVoice, #startDirect')) {
    input.defaultChecked = true;
  }
  watchChoices(root, signal);
  for (const node of root.querySelectorAll('[data-icon]')) icon(node, node.dataset.icon);
  const frame = document.createElement('iframe');
  frame.id = 'game';
  frame.setAttribute('allow', "microphone 'none'; camera 'none'; display-capture 'none'; fullscreen 'none'");
  function renderGame() {
    const cover = $('launchCover');
    if (cover) {
      cover.onerror = () => cover.remove();
      if (cover.complete && !cover.naturalWidth) cover.remove();
    }
    for (const id of ['menuCover', 'thumbnail', 'orbCover', 'playingCover']) {
      const cover = $(id);
      function fallback() {
        cover.onerror = null;
        cover.classList.add('no-cover');
        cover.src = options.logo || '/logo.svg';
      }
      if (game.images?.[0]) {
        cover.classList.remove('no-cover');
        cover.onerror = fallback;
        cover.src = game.images[0];
      } else fallback();
    }
    $('menuTitle').textContent =
      $('identity').querySelector('span').textContent =
        game.title;
    frame.title = game.title;
    frame.setAttribute('sandbox', game.pointer_lock ? 'allow-scripts allow-pointer-lock' : 'allow-scripts');
    root.prepend(frame);
  }
  renderGame();
  if (!root.isConnected) document.body.append(root);
  let stage;
  function setStage() {
    const { scene, page } = game.player?.loading ?? {};
    stage?.close();
    stage = launchStage($('loading'), {
      page: scene === 'custom' ? page : undefined,
      // Its bytes come from the CDN, checked like a game.
      load: async (page, signal) => (await fetchArchive(page, signal, options.solo && !options.firstParty))[0].data.text(),
    });
  }
  setStage();
  signal.addEventListener('abort', () => stage.close(), { once: true });
  let timer;
  function toast(text) {
    $('toast').hidden = !text;
    $('toast').textContent = text;
    clearTimeout(timer);
    if (text) timer = setTimeout(() => ($('toast').hidden = true), 3200);
  }
  function error(e) {
    const text = t(typeof e === 'string' ? e : errors[e.code] || 'Unable to connect. Please try again.');
    if ($('panel').hidden) return toast(text);
    $('error').textContent = text;
    $('error').hidden = false;
  }
  function fail(message, failure) {
    if (signal.aborted) return;
    activity?.failed(failure);
    controller.abort();
    clearTimeout(timer);
    $('bar').hidden = $('panel').hidden = $('scrim').hidden = true;
    $('loading').hidden = false;
    stage.failed();
    $('status').textContent = t(message);
    $('loadPercent').hidden = $('loadProgress').hidden = true;
  }
  const name = (id) => people.name(id);
  const send = (type, data) => gameFrame?.send(type, data);
  let signature = '';
  function update(sync = true) {
    // World checkpoints may be frequent. Only diff the small presence and
    // policy data, without serializing world data or touching audio on motion.
    if (sync) gameFrame?.sync();
    const s = session.snapshot();
    const key = s
      ? JSON.stringify([
          s.members,
          s.chat,
          s.reactions,
          s.voiceAvailable,
          s.voice,
          s.voiceInstance,
          s.voiceRevision,
          s.policy?.tier,
          s.creatorHost,
          s.audience,
          s.channels,
          s.status,
          s.hostId,
          s.hostReturnAt,
          s.locked,
          s.banned,
          s.listed,
          s.requiresApproval,
          s.creatorCountry,
          s.allowedCountries,
          s.requests,
          s.playing,
          s.occupied,
        ])
      : 'solo';
    if (key === signature) return;
    signature = key;
    $('count').textContent = s ? s.members.filter((m) => m.connected && !m.spectator).length : 1;
    $('presence').textContent = t(!s ? 'Solo' : s.status === 'connected' ? 'Connected' : 'Reconnecting…');
    $('presence').dataset.solo = String(!s);
    $('presence').dataset.online = String(s?.status === 'connected');
    $('reset').hidden = !!s;
    people.sync(s);
    plus.sync();
    chat.update();
    rooms.badges(s);
    voice.sync();
    if (s && !$('panel').hidden && !$('roomPane').hidden) rooms.roster();
  }
  let expiryWarning;
  signal.addEventListener('abort', () => clearTimeout(expiryWarning), { once: true });
  function warnBeforeExpiry() {
    clearTimeout(expiryWarning);
    const policy = session.snapshot()?.policy;
    if (!policy?.expiresAt) return;
    const remaining = policy.expiresAt - Date.now();
    const delay = remaining - policy.warningSeconds * 1000;
    if (delay > 0) expiryWarning = setTimeout(warnBeforeExpiry, Math.min(delay, 2_000_000_000));
    else if (remaining > 0)
      toast(t('Room ends soon') + ' · ' + new Date(policy.expiresAt).toLocaleTimeString());
  }
  const session = createSession(
    { ...options, signal },
    {
      release: (notice) => releases?.notice(notice),
      switching() {
        activity?.flush();
        // Detaching first prevents even a delayed command or capture from the
        // old iframe from reaching the next game's storage or participants.
        mounted.abort();
        frame.removeAttribute('srcdoc');
        activity = gameFrame = releases = undefined;
        plus.dismiss();
        panel.close();
        voice.switchGame();
        $('bar').setAttribute('data-transfer', '');
        $('loading').hidden = false;
        stage.starting();
        $('loadProgress').removeAttribute('value');
        $('loadPercent').textContent = '';
        $('status').textContent = t('Switching games…');
      },
      switched(target) {
        showGame(target);
        rooms.switched();
        hostNoticeUI.sync(session.snapshot());
        signature = '';
        mountGame(true);
        update(false);
      },
      switchFailed() {
        fail('Could not switch games. Reload to return to the room.');
      },
      enter(joined, resumed) {
        if (joined && !resumed) activity?.joined(session.sessionId());
        plus.dismiss();
        hostNoticeUI.sync(session.snapshot());
        releases.room(true);
        warnBeforeExpiry();
        rooms.clearInvite();
        rooms.setAddress(session.room().id);
        update();
        if (joined) {
          panel.close();
          toast(t('Joined') + ' ' + session.snapshot().name);
        } else panel.open('room');
      },
      leave(reason, old, departure) {
        // The old frame is already gone. An interrupted handoff has no
        // solo world to return to, and must end media immediately.
        if (!releases) return fail('Could not switch games. Reload to return to the room.');
        plays.clear();
        plus.dismiss();
        hostNoticeUI.leave(reason, old, departure);
        releases.room(false);
        clearTimeout(expiryWarning);
        rooms.clearInvite();
        rooms.setAddress(null);
        chat.clear();
        update();
        panel.close();
        if (reason)
          toast(
            t(
              reason === 'session_moved'
                ? 'You joined another room.'
                : reason === 'host_timeout'
                ? 'The host didn’t return. Room closed.'
                : reason === 'room_expired'
                ? 'Room time limit reached'
                : reason === 'kicked'
                  ? 'Removed from room · Try again in one minute'
                  : reason === 'banned'
                    ? 'You are banned from this room'
                    : 'Room closed · Back in solo',
            ),
          );
      },
      change(s, old) {
        if (s.policy?.expiresAt !== old.policy?.expiresAt) warnBeforeExpiry();
        if (s.hostReturnAt !== old.hostReturnAt) hostNoticeUI.sync(s);
        if (old.status !== s.status) toast(t(s.status === 'reconnecting' ? 'Reconnecting…' : 'Connected'));
        else if (old.members.length !== s.members.length)
          toast(t(s.members.length > old.members.length ? 'A player joined' : 'A player left'));
        // Admission and moderation messages never enter the game channel.
        const playersChanged =
          s.members !== old.members &&
          (s.members.length !== old.members.length ||
            s.members.some((m, index) => {
              const before = old.members[index];
              return (
                before.id !== m.id ||
                before.connected !== m.connected ||
                before.guest !== m.guest ||
                before.anonymous !== m.anonymous ||
                before.guestName !== m.guestName ||
                before.spectator !== m.spectator ||
                before.country !== m.country ||
                before.gender !== m.gender
              );
            }));
        update(
          s.version !== old.version ||
            // A plan change updates the budget and expiry without writing a checkpoint.
            s.policy?.tier !== old.policy?.tier ||
            s.policy?.expiresAt !== old.policy?.expiresAt ||
            s.status !== old.status ||
            s.hostId !== old.hostId ||
            s.creatorCountry !== old.creatorCountry ||
            s.hostReturnAt !== old.hostReturnAt ||
            playersChanged ||
            (s.allowedCountries !== old.allowedCountries &&
              s.allowedCountries?.join() !== old.allowedCountries?.join()) ||
            s.audience?.scope !== old.audience?.scope ||
            s.audience?.group?.label !== old.audience?.group?.label ||
            s.channels?.range !== old.channels?.range ||
            s.audience?.rulesOnly !== old.audience?.rulesOnly,
        );
      },
      message: send,
      name: (id, seat) => people.name(id, seat),
      myName: () => people.myName(),
      solo: () => gameFrame?.sync(),
      chat: (e) => chat.receive(e),
      reaction: (e) => chat.reaction(e),
      pending(value) {
        rooms.pending(value);
        if (!session.room()) gameFrame?.sync();
      },
      waiting: (position) => rooms.waiting(position),
      error,
    },
  );
  const people = peopleController({
    $,
    t,
    session,
    options,
    signal,
    root,
    frame,
    send,
    toast,
    changed() {
      // Public cards can resolve after the first connected snapshot.
      // Deliver the labels through the existing players-changed signal.
      gameFrame?.sync();
      chat.update({ profilesChanged: true });
      plus.sync();
      if (session.room() && !$('panel').hidden && !$('roomPane').hidden) rooms.roster();
    },
  });
  const shared = { $, t, toast, error, name, people, session, signal, options, root, frame, send };
  const hostNoticeUI = hostNotice(shared);
  const plus = voicePlus(shared, () => rooms.hasInvite());
  const voice = createVoice({
    getRoom: session.room,
    loadVoice: options.loadVoice || (() => import(new URL('/onvo-voice.js', location.origin).href)),
    signal,
    ui: voiceUI(shared, plus),
  });
  let showActions;
  const panel = panelUI({
    ...shared,
    clearInvite: () => {
      rooms.dismiss();
    },
    showTab(tab) {
      rooms.tab(tab);
      if (tab === 'options') showActions?.();
      if (tab === 'chat') chat.show();
      if (tab === 'room') rooms.show();
    },
  });
  const rooms = roomUI({ ...shared, ...panel, voice });
  const chat = chatUI({ ...shared, ...panel });
  controlsUI(shared);
  if (!session.online) {
    for (const id of ['people', 'invite', 'chat', 'roomTab', 'chatTab', 'togglePreview']) $(id).hidden = true;
    root.querySelector('nav').hidden = true;
  }
  $('voiceMic').onclick = $('voice').onclick = () => {
    if (plus.offered()) return plus.open();
    const s = session.snapshot();
    if (s?.policy?.voiceIncluded && !s.voice) {
      if (!s.voiceAvailable) return toast(t('Room audio is temporarily unavailable.'));
      if (s.selfId !== s.hostId) return toast(t('Voice is off for this room.'));
      return session.room().setVoiceEnabled(true).catch(error);
    }
    if (s?.voice && s.audience?.voice === null) return toast(t('Voice is off for this room.'));
    voice.toggleMic();
  };
  $('voiceDevice').onchange = (e) => voice.selectInput(e.target.value);
  $('voiceListen').onclick = voice.retry;
  $('voice').onmousedown = (e) => {
    if (e.button === 0) e.preventDefault();
  };
  $('voice').addEventListener(
    'click',
    (e) => {
      if (e.detail > 0 && !frame.inert) frame.focus({ preventScroll: true });
    },
    { signal },
  );
  signal.addEventListener('abort', () => {
    mounted?.abort();
    clearTimeout(timer);
  }, { once: true });
  function showGame(target) {
    game = options.game = target;
    options.archive = undefined;
    document.title = game.title + ' · ONVO';
    $('loading').remove();
    root.insertAdjacentHTML('afterbegin', launchScreen(game, locale, true, options.logo));
    renderGame();
    setStage();
    rooms.showGame();
  }
  function mountGame(switched = false) {
    mounted = new AbortController();
    const { signal } = mounted;
    const context = { ...shared, signal };
    $('graphicsFields').replaceChildren();
    $('graphics').hidden = true;
    const settings = preferences(context);
    showActions = gameActions(context);
    if (!$('panel').hidden && !$('optionsPane').hidden) showActions();
    const viewport = observeViewport({ ...context, ...panel });
    releases = gameReleases({ options, $, t, signal });
    if (switched) releases.room(true);
    const key = game.game + ':' + game.version;
    if (!plays.has(key)) plays.set(key, { id: crypto.randomUUID(), elapsed: 0, acknowledged: 0 });
    activity = gameActivity(context, plays.get(key));
    let startup, step = 'network';
    signal.addEventListener('abort', () => clearTimeout(startup), { once: true });
    gameFrame = connectGame({
      instance: game.mode === 'interactive' ? personalLink({ ...shared, signal }) : undefined,
      activity,
      frame,
      signal,
      options,
      session,
      onProfile: people.open,
      onRoom: (tab) => panel.open(tab),
      onPositions: voice.mix,
      onFailure: (message) => fail(message, message.startsWith('Download stalled.') ? 'timeout' : step),
      onProgress(value, archiveBytes) {
        if (signal.aborted) return;
        if (typeof value === 'string') {
          activity?.timing?.downloaded(archiveBytes);
          step = 'archive';
          $('status').textContent = t(value);
          return;
        }
        if (value === 0) $('status').textContent = t('Downloading game…');
        stage.progress(value / 100);
        $('loadProgress').value = value;
        $('loadPercent').textContent = value + '%';
      },
      onMount() {
        activity?.timing?.mounted();
        step = 'runtime';
        stage.starting();
        $('status').textContent = t('Starting game…');
        startup = setTimeout(() => fail('Game failed to start. Try reloading.', 'timeout'), 30000);
      },
      onReady(hasLook, graphics) {
        clearTimeout(startup);
        releases.ready();
        activity?.ready();
        const opened = stage.open(frame);
        $('bar').removeAttribute('data-transfer');
        $('bar').hidden = false;
        settings(hasLook, graphics);
        viewport();
        update(false);
        if (!switched && session.online && (options.firstParty || rooms.hasInvite()))
          opened.then(() => signal.aborted || panel.open('room'));
        else frame.focus({ preventScroll: true });
      },
    });
  }
  // An old invitation may point to a different game. Resolve it before
  // downloading a potentially large archive or counting a play.
  if (options.firstParty && rooms.hasInvite()) {
    void rooms.resolveInvite(showGame).then(() => {
      if (!signal.aborted) mountGame();
    }).catch(() => fail('Could not switch games. Reload to return to the room.'));
  } else mountGame();
  return {
    destroy() {
      activity?.flush();
      controller.abort();
      root.remove();
    },
  };
}
