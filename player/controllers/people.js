import { sampleBadge } from '../shared/components/dashboard/client/badges.js';
import { addFlag } from '../components/countries.js';
import { icon } from '../components/icons.js';
import { countryName } from '../../src/countries.ts';

export function peopleController({ $, t, session, options, signal, root, frame, send, changed, toast }) {
  const ar = options.locale === 'ar';
  const bySeat = new Map();
  const profileName = (card) => card?.display_name || card?.username;
  let me,
    currentRoom,
    identity,
    loading,
    generation = 0,
    rosterKey,
    overlay,
    opening = false;
  const enabled = options.firstParty && session.online;
  function paint(node, card) {
    // Never let an arbitrary external avatar host track room membership.
    if (
      !card?.avatar_url ||
      !/^https:\/\/(?:[a-z0-9-]+\.)*(?:cdn\.oblien\.com|cdn\.onvo\.me)\//i.test(card.avatar_url)
    )
      return;
    const image = document.createElement('img');
    image.alt = '';
    image.referrerPolicy = 'no-referrer';
    image.decoding = 'async';
    const fallback = node.textContent;
    image.onerror = () => {
      if (image.parentNode === node) node.textContent = fallback;
    };
    image.src = card.avatar_url;
    node.replaceChildren(image);
  }
  function inviteHost(host) {
    const photo = $('hostAvatar'), label = $('hostName'), handle = $('hostHandle');
    $('inviteHost').hidden = !host;
    photo.replaceChildren();
    label.textContent = handle.textContent = '';
    if (!host) return;
    if (host.identity === 'public') {
      label.textContent = host.displayName || host.username;
      handle.dir = 'ltr';
      handle.textContent = '@' + host.username;
      photo.textContent = Array.from(label.textContent)[0]?.toUpperCase() || '';
      paint(photo, { avatar_url: host.avatarUrl });
    } else {
      label.textContent = host.displayName || t('Guest');
      handle.dir = 'auto';
      handle.textContent = t('Hidden profile');
      photo.append($('asHidden').querySelector('svg').cloneNode(true));
    }
  }
  function marks(node, card) {
    const business = card.account_type === 'business';
    const icons = new Set(business ? ['business'] : []);
    for (const badge of card.badges || []) if (badge !== 'onvo') icons.add(badge);
    // Gold stands for a business, instead of the blue check for a person.
    // The crest of a crew stands for the Creator badge that everybody with a crew has.
    const leads = !business && card.badges?.includes('crew');
    if (!leads && (card.membership_badge === 'creator' || (card.membership_badge && !business))) icons.add(card.creator_badge || card.membership_badge);
    else if (card.is_verified && !business && !leads) icons.add('plus');
    for (const badge of icons) {
      // Only local, fixed SVG paths and strings from the ONVO badge catalog.
      node.insertAdjacentHTML(
        'beforeend',
        sampleBadge(badge, ar, badge === 'plus' && !card.membership_badge),
      );
    }
    // The logo of the business that somebody belongs to comes last.
    if (card.affiliation) {
      const logo = document.createElement('span');
      logo.className = 'business-logo';
      logo.title = card.affiliation.display_name || card.affiliation.username;
      paint(logo, card.affiliation);
      if (logo.firstChild) node.append(logo);
    }
  }
  function displayCountry(country) {
    const place = $('seatCountry');
    place.textContent = countryName(country, options.locale) || '';
    place.hidden = !place.textContent;
    addFlag(place, country, options.locale);
  }
  function self() {
    if (!enabled) return;
    if (identity) return Promise.resolve(identity);
    loading ??= session
      .identity()
      .then((verified) => {
        if (signal.aborted || !session.isCurrent() || session.guest !== (verified.kind === 'guest'))
          throw Object.assign(Error('session_changed'), { code: 'session_changed' });
        const { profile: card, country } = verified;
        if (verified.kind === 'guest') $('guestLabel').append($('seatCountry'));
        displayCountry(country);
        identity = verified;
        if (!card) return verified;
        me = card;
        $('seatAvatar').textContent = profileName(card).slice(0, 1).toUpperCase();
        paint($('seatAvatar'), card);
        $('seatName').textContent = profileName(card);
        marks($('seatName'), card);
        $('seatHandle').textContent = '@' + card.username;
        return verified;
      })
      .finally(() => {
        loading = null;
      });
    return loading;
  }
  // One batched lookup per change in membership. Checkpoint, movement,
  // moderation and voice updates do not cause profile reads.
  function sync(s) {
    if (!enabled) return;
    const seat = s?.members.find((m) => m.id === s.selfId);
    if (seat && identity && seat.country !== identity.country) {
      identity.country = seat.country;
      displayCountry(seat.country);
    }
    const key = s ? s.id + ':' + s.members.map((m) => m.id + (m.guest || m.anonymous ? '-' : '+')).join(',') : '';
    if (rosterKey === key) return;
    rosterKey = key;
    const stamp = ++generation;
    if (currentRoom !== s?.id) bySeat.clear();
    currentRoom = s?.id;
    for (const id of bySeat.keys())
      if (!s?.members.some((m) => m.id === id && !m.guest && !m.anonymous)) bySeat.delete(id);
    if (!s || !s.members.some((m) => m.id === overlay?.seat())) overlay?.dismiss();
    if (!s?.members.some((m) => !m.guest && !m.anonymous)) return;
    session
      .people(s.id)
      .then((rows) => {
        if (stamp !== generation || signal.aborted || !session.isCurrent()) return;
        bySeat.clear();
        for (const { seat, profile } of rows)
          if (s.members.some((m) => m.id === seat && !m.anonymous && !m.guest)) bySeat.set(seat, profile);
        changed();
      })
      .catch(() => {
        if (stamp === generation) rosterKey = undefined;
      });
  }
  // One display value for the roster, chat and game. Check presentation before
  // touching a card, especially for a signed-in player using a guest name.
  function name(id, seat) {
    const s = session.snapshot();
    const m = seat ?? s?.members.find((m) => m.id === id);
    if (m?.guest || m?.anonymous) {
      if (m.guestName) return m.guestName;
    } else if (m) {
      const card = (currentRoom === s.id && bySeat.get(id)) || (s.selfId === id && me);
      if (card) return profileName(card);
    }
    return t(m?.anonymous ? 'Anonymous' : m?.guest ? 'Guest' : 'Player') + ' ' + id.slice(-4).toUpperCase();
  }
  const cardOf = (m) => {
    if (m.guest || m.anonymous) return;
    const s = session.snapshot();
    return (currentRoom === s?.id && bySeat.get(m.id)) || (s?.selfId === m.id ? me : undefined);
  };
  // The photo of a player, the flag of a guest, or the mask of somebody who hides.
  function face(m) {
    const node = document.createElement('b');
    node.className = 'avatar';
    node.style.setProperty('--tone', String(parseInt(m.id.slice(-2), 16) * 1.41));
    if (m.guest) {
      node.classList.add('guestFlag');
      node.title = countryName(m.country, options.locale) || '';
      if (m.country) addFlag(node, m.country, options.locale);
      if (!node.firstChild) icon(node, 'globe');
    } else if (m.anonymous) {
      node.classList.add('guestFlag');
      node.append($('asHidden').querySelector('svg').cloneNode(true));
    } else {
      node.textContent = Array.from(name(m.id, m))[0]?.toUpperCase() || '';
      paint(node, cardOf(m));
    }
    return node;
  }
  async function open(id) {
    if (!enabled || opening || !bySeat.has(id)) return;
    const stamp = generation;
    opening = true;
    try {
      await session.ensure();
      if (stamp !== generation || signal.aborted) return;
      if (!overlay) {
        const { profiles } = await import(new URL('/onvo-social.js', location.origin).href);
        if (signal.aborted) return;
        overlay = profiles({ root, frame, send, signal, session, ar, marks, paint, $ });
      }
      if (stamp === generation && session.isCurrent()) overlay.open({ ...bySeat.get(id), seat: id }, me?.id);
    } catch {
      toast(ar ? 'تعذر فتح الحساب' : 'Could not open profile');
    } finally {
      opening = false;
    }
  }
  signal.addEventListener(
    'abort',
    () => {
      generation++;
      bySeat.clear();
    },
    { once: true },
  );
  return {
    self,
    myName: () => profileName(me),
    publicCard(id) {
      const s = session.snapshot();
      const member = s?.members.find((m) => m.id === id);
      if (currentRoom === s?.id && member && !member.guest && !member.anonymous) return bySeat.get(id);
    },
    inviteHost,
    sync,
    name,
    face,
    open,
    decorate(m, avatar, identity) {
      const card = bySeat.get(m.id);
      if (!card || m.anonymous || m.guest) return;
      marks(identity, card);
      identity.classList.add('accountName');
      identity.role = 'button';
      identity.tabIndex = 0;
      identity.title = '@' + card.username;
      identity.onclick = avatar.onclick = () => open(m.id);
      avatar.classList.add('viewProfile');
      identity.onkeydown = (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          open(m.id);
        }
      };
    },
  };
}
