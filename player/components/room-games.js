import { artworkSources } from '../shared/components/dashboard/client/artwork.ts';
import { localizeGame } from '../shared/lib/game-listing.ts';
import { glyph } from './icons.js';
import { softColors } from './art.js';

const PAGE = 12;

function node(tag, className, text = '') {
  const item = document.createElement(tag);
  item.className = className;
  item.textContent = text;
  return item;
}

// The host takes the whole room to another game. All games open on a page of their own, like on
// the iPhone. The worker checks authority, occupied seats and policy again when it happens.
export function roomGames({ $, t, session, options, signal, error }) {
  const shelf = $('gameShelf'), list = $('gameChoices'), query = $('gameQuery');
  const footer = $('gameConfirm'), confirm = $('switchGame'), transfer = $('gameTransfer');
  const grid = node('div', 'posters');
  const status = node('div', 'shelfStatus');
  const end = node('i', '');
  const seen = new Set();
  let posters = [];
  // The room that the page was opened for, and the search whose answer still counts.
  let active, selected, timer, version = 0, offset = 0, more = false, loading = false;
  status.id = 'gameResults';
  status.setAttribute('role', 'status');
  list.append(grid, status, end);
  query.placeholder = t('Search games');

  function available(room) {
    return room?.status === 'connected' && Number.isSafeInteger(room.generation) && room.selfId === room.hostId &&
      options.firstParty && !options.solo;
  }
  function barrier(game) {
    const room = session.snapshot();
    if (game.capacity < room.occupied) return t('Too few seats');
    if ((game.min_players ?? 1) > room.switchCapacity) return t('Room limit too low');
    if (!game.guests && room.members.some((m) => m.guest)) return t('Requires sign-in');
  }

  function choose(poster) {
    selected?.button.setAttribute('aria-pressed', 'false');
    selected = poster;
    footer.hidden = !poster;
    if (!poster) return;
    poster.button.setAttribute('aria-pressed', 'true');
    const [before, after] = t('Switch everyone to {game}?').split('{game}');
    $('gameAsk').replaceChildren(before, node('bdi', '', poster.game.title), after);
    count(session.snapshot());
    poster.button.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function count(room) {
    if (!selected) return;
    const line = t('The round ends for everyone ({count}). Your room and invite stay the same.')
      .replace('{count}', room.members.filter((m) => m.connected).length);
    if (transfer.textContent !== line) transfer.textContent = line;
  }

  function poster(game) {
    const button = node('button', 'poster');
    button.type = 'button';
    button.setAttribute('aria-pressed', 'false');
    const src = game.images?.[0];
    if (src) {
      const colors = node('canvas', '');
      const art = node('img', '');
      const small = artworkSources(src, 'card').src;
      art.alt = '';
      art.referrerPolicy = 'no-referrer';
      art.loading = 'lazy';
      art.decoding = 'async';
      art.draggable = false;
      art.onload = () => softColors(colors, art);
      art.onerror = () => {
        if (art.getAttribute('src') !== src) art.src = src;
        else art.remove();
      };
      art.src = small;
      button.append(colors, art);
    }
    const mark = node('span', 'posterMark');
    mark.append(glyph('check'));
    const words = node('span', 'posterWords');
    const name = node('b', '');
    name.append(node('bdi', '', game.title));
    const note = node('small', '');
    words.append(name, note);
    button.append(mark, words);
    const item = { game, button, update };
    let last = null;
    function update() {
      const reason = barrier(game);
      if (reason === last) return;
      last = reason;
      button.disabled = !!reason;
      if (reason && item === selected) choose();
      const min = game.min_players ?? 1;
      const seats = node('bdi', '', min === game.capacity ? String(min) : min + '–' + game.capacity);
      seats.dir = 'ltr';
      note.replaceChildren(...(reason ? [reason] : [seats, ' ' + t('players')]));
    }
    update();
    button.onclick = () => choose(item === selected ? undefined : item);
    return item;
  }

  function say(text, action, run) {
    status.replaceChildren(text);
    if (!action) return;
    const button = node('button', '', action);
    button.type = 'button';
    button.onclick = run;
    status.append(button);
  }
  // Looks again whether the end of the list is on the screen, also when it never left it.
  const watcher = new IntersectionObserver(([entry]) => entry.isIntersecting && more && !loading && load(), {
    root: list, rootMargin: '300px',
  });
  function search() {
    clearTimeout(timer);
    version++;
    seen.clear();
    posters = [];
    offset = 0;
    more = loading = false;
    choose();
    say('');
    grid.replaceChildren(...Array.from({ length: 8 }, () => node('span', 'poster')));
    list.setAttribute('aria-busy', 'true');
    list.scrollTop = 0;
    load();
  }
  async function load() {
    const id = version, q = query.value.trim() || undefined;
    loading = true;
    watcher.unobserve(end);
    if (offset) say(t('Loading games…'));
    let page;
    try {
      page = await session.games({ online: true, limit: PAGE, offset, q });
    } catch {
      // Told below, with a way to try again.
    }
    if (id !== version || signal.aborted) return;
    loading = false;
    list.setAttribute('aria-busy', 'false');
    if (!offset) grid.replaceChildren();
    if (!page) {
      more = false;
      return say(t('Couldn’t load games.'), t('Try again'), load);
    }
    offset += PAGE;
    more = page.has_more;
    // The catalog can move between two pages. A private link is only for whoever has it.
    const games = page.items.filter(({ game, online }) =>
      online && game !== options.game.game && !game.startsWith('link_') && !seen.has(game) && seen.add(game));
    const next = games.map((game) => poster(localizeGame(game, options.locale)));
    next.sort((a, b) => a.button.disabled - b.button.disabled);
    posters.push(...next);
    grid.append(...next.map((item) => item.button));
    if (more) {
      say('');
      watcher.observe(end);
    } else if (posters.length) say('');
    else if (q) {
      say(t('No games found.'), t('Clear search'), () => {
        query.value = '';
        query.focus();
        search();
      });
    } else say(t('No other online games found.'));
  }

  function reset() {
    clearTimeout(timer);
    version++;
    watcher.disconnect();
    active = undefined;
    choose();
    posters = [];
    grid.replaceChildren();
    query.value = '';
    shelf.inert = false;
    confirm.removeAttribute('aria-busy');
    confirm.textContent = t('Switch everyone');
    if (shelf.open) shelf.close();
  }
  function update(room) {
    $('roomGames').hidden = !available(room);
    if (!active) return;
    // Somebody else may be the host by now.
    if ($('roomGames').hidden || active !== session.room()) return reset();
    for (const item of posters) item.update();
    count(room);
  }

  $('changeGame').onclick = () => {
    if (signal.aborted || !available(session.snapshot())) return;
    active = session.room();
    shelf.showModal();
    search();
  };
  $('closeShelf').onclick = () => shelf.close();
  shelf.onclick = (e) => {
    if (e.target === shelf) shelf.close();
  };
  shelf.oncancel = (e) => {
    if (shelf.inert) e.preventDefault();
  };
  shelf.onclose = () => active && reset();
  query.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(search, 180);
  };
  query.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.isComposing) query.blur();
  };

  confirm.onclick = async () => {
    const room = session.snapshot(), target = selected?.game, id = active;
    if (!target || shelf.inert || !available(room) || id !== session.room()) return;
    shelf.inert = true;
    confirm.setAttribute('aria-busy', 'true');
    confirm.textContent = t('Switching games…');
    try {
      await session.switchGame(room.id, target.game, room.generation);
      // The authenticated socket, never the button, triggers a handoff for everyone.
      if (id === active) reset();
    } catch (e) {
      if (id !== active || signal.aborted) return;
      reset();
      error(e);
    }
  };
  signal.addEventListener('abort', reset, { once: true });
  return { update, reset };
}
