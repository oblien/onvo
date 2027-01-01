import { icon } from './icons.js';
import { watchCheckout, openStripe } from '../controllers/checkout.js';

// An offer belongs to the ONVO shell. Game files, guest nicknames and room
// messages can neither initiate checkout nor supply evidence of membership.
export function voicePlus({ $, session, root, frame, send, options, signal, toast, people }, invitation) {
  const ar = options.locale === 'ar';
  const t = (en, arabic) => ar ? arabic : en;
  let flow;
  const offered = () => {
    if (signal.aborted) return false;
    const s = session.snapshot();
    if (!s) return options.firstParty && session.online && !invitation();
    return s.policy?.tier === 'free' && !s.policy.voiceIncluded && !s.voice && !s.voiceAvailable;
  };
  const canApply = () => {
    const s = session.snapshot();
    return options.firstParty && !session.guest && (!s || (s.selfId === s.hostId && s.creatorHost === true));
  };
  // An open dashboard can relay its existing gift notification to the player.
  // Recheck the account and room. Only a host action can apply the benefits.
  if (options.firstParty && !session.guest && window.self === window.top) {
    try {
      const notice = new BroadcastChannel('onvo-gift-arrival');
      let checking = false, notified;
      signal.addEventListener('abort', () => notice.close(), { once: true });
      notice.onmessage = async ({ data }) => {
        const room = session.room();
        const current = () => room === session.room() && offered() && canApply() && session.isCurrent();
        if (data !== 'refresh' || !room || checking || notified === room || !current()) return;
        checking = true;
        try {
          const status = await session.billing(null, signal);
          if (!status.plus_active || !current()) return;
          notified = room;
          if (flow?.host) flow.ready();
          else toast(t('Plus is ready. Tap the mic to enable room voice.',
            'أصبح اشتراك بلس جاهزًا. اضغط على الميكروفون لتفعيل المحادثة الصوتية في الغرفة.'));
        } catch { /* The mic independently checks entitlement on every open. */ }
        finally { checking = false; }
      };
    } catch { /* BroadcastChannel is optional. */ }
  }
  // Only an authenticated player can choose to give Plus. A hidden or
  // transferred host must never resolve to the original owner's profile.
  function giftRecipient() {
    const s = session.snapshot();
    if (!options.firstParty || window.self !== window.top || session.guest || !session.isCurrent() ||
        s?.status !== 'connected' || s.selfId === s.hostId || s.creatorHost !== true || !offered()) return;
    return people.publicCard(s.hostId);
  }
  function dismiss() {
    flow?.dispose();
    flow = undefined;
  }
  function sync() {
    if (!flow) return;
    if (flow.room !== session.room() || (flow.host && !canApply())) return dismiss();
    if (!flow.host) {
      if (!offered() || !flow.valid()) return dismiss();
      flow.explain();
    } else if (session.snapshot()?.policy?.tier === 'plus') flow.confirm();
  }
  function open() {
    if (!offered()) return;
    if (flow) return flow.show();
    const room = session.room(), host = canApply();
    const life = new AbortController();
    const active = () => !life.signal.aborted && !signal.aborted && room === session.room();
    const sheet = document.createElement('dialog');
    sheet.id = 'voicePlus';
    sheet.dir = ar ? 'rtl' : 'ltr';
    sheet.setAttribute('aria-labelledby', 'voicePlusTitle');
    sheet.setAttribute('aria-describedby', 'voicePlusCopy');
    const add = (parent, tag, className, label) => {
      const node = document.createElement(tag);
      node.className = className;
      if (label) node.textContent = label;
      parent.append(node);
      return node;
    };
    const close = add(sheet, 'button', 'vpClose');
    close.setAttribute('aria-label', t('Close', 'إغلاق'));
    icon(add(close, 'i', ''), 'close');
    const feature = add(sheet, 'section', 'vpFeature');
    const cover = options.game.images?.[1] || options.game.images?.[0];
    if (cover) {
      const banner = add(feature, 'img', 'vpArt');
      banner.alt = '';
      banner.referrerPolicy = 'no-referrer';
      banner.src = cover;
    }
    const wave = add(feature, 'div', 'vpWave');
    wave.setAttribute('aria-hidden', 'true');
    for (const height of [9,20,13,31,54,24,39,0,39,24,54,31,13,20,9]) {
      if (height) add(wave, 'span', '').style.height = height + 'px';
      else icon(add(wave, 'i', 'vpMic'), 'mic');
    }
    const info = add(feature, 'div', 'vpInfo');
    add(info, 'strong', '', 'ONVO Plus').dir = 'ltr';
    const heading = add(info, 'h2', '');
    heading.id = 'voicePlusTitle';
    const copy = add(info, 'p', '');
    copy.id = 'voicePlusCopy';
    info.setAttribute('aria-live', 'polite');
    const actions = add(info, 'div', 'vpActions');
    const card = add(sheet, 'div', 'vpCard');
    const shadow = card.attachShadow({ mode: 'open' });
    const mount = add(shadow, 'div', '');
    let previous, paid = false, watching = false, busy = false, settled = false;
    let unmount, endWatch, popup, timer;
    function message(state, title, detail, action, fn) {
      sheet.dataset.step = state;
      heading.textContent = title;
      copy.textContent = detail;
      actions.replaceChildren();
      if (action) add(actions, 'button', 'primary', action).onclick = fn;
      if (state !== 'offer') {
        unmount?.();
        unmount = undefined;
      }
    }
    function show() {
      if (!active() || sheet.open) return;
      previous = document.activeElement;
      document.exitPointerLock?.();
      if ($('panel').hidden) {
        frame.inert = true;
        send('focus', { active: false });
      }
      sheet.showModal();
    }
    function hide() {
      if (!sheet.open) return;
      sheet.close();
      if (signal.aborted) return;
      if ($('panel').hidden) {
        frame.inert = false;
        send('focus', { active: true });
        frame.focus({ preventScroll: true });
      } else if (previous?.isConnected) previous.focus({ preventScroll: true });
    }
    function dispose() {
      life.abort();
      endWatch?.();
      clearTimeout(timer);
      unmount?.();
      hide();
      sheet.remove();
    }
    function minimize() {
      if (watching && !settled) hide();
      else dismiss();
    }
    close.onclick = minimize;
    sheet.oncancel = (e) => { e.preventDefault(); minimize(); };
    sheet.onclick = (e) => {
      if (e.target !== sheet) return;
      const r = sheet.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) minimize();
    };
    const done = t('Back to game','العودة إلى اللعبة');
    function confirm() {
      if (!active() || settled) return;
      settled = true;
      endWatch?.();
      clearTimeout(timer);
      const s = session.snapshot();
      const title = paid ? t('Welcome to Plus!', 'أهلًا بك في بلس!') : t('Plus is ready', 'بلس جاهز');
      const detail = !s ? t('Rooms you host now include voice for everyone.', 'يمكن للجميع التحدث في الغرف التي تستضيفها الآن.')
        : s.voice ? t('Your room has voice. Tap the mic when you’re ready to talk.', 'الصوت متاح في غرفتك. اضغط على الميكروفون عندما تريد التحدث.')
        : s.voiceAvailable ? t('Plus is active. The host can enable room voice.', 'بلس مفعّل. يمكن للمضيف تفعيل صوت الغرفة.')
        : t('Your room has Plus. Audio is temporarily unavailable.', 'تمت ترقية غرفتك إلى بلس. الصوت غير متاح مؤقتًا.');
      if (!sheet.open) {
        toast(title + ' ' + detail);
        return dismiss();
      }
      icon(wave.querySelector('i'), 'check');
      message('success', title, detail, done, dismiss);
    }
    function failed() {
      if (!active() || settled) return;
      endWatch?.();
      watching = false;
      busy = false;
      if (!sheet.open) return dismiss();
      message('error', t('Let’s check again', 'لنتحقق مرة أخرى'),
        t('We couldn’t confirm your room upgrade. Check your status before paying again.',
          'لم نتمكن من تأكيد ترقية الغرفة. تحقّق من حالة اشتراكك قبل الدفع مجددًا.'),
        t('Check status', 'تحقق من الحالة'), check);
    }
    async function apply() {
      if (!active() || !canApply() || !session.isCurrent() || settled) return;
      endWatch?.();
      if (!room || session.snapshot()?.policy?.tier === 'plus') return confirm();
      message('applying', t('Adding Plus to your room…','جارٍ تفعيل بلس في غرفتك…'),
        t('Everyone stays in the game.', 'سيبقى الجميع في اللعبة.'));
      try {
        await session.applyPlus(room.id);
        // Wait for the authoritative snapshot, not an optimistic HTTP update.
        if (active() && !settled) {
          if (session.snapshot()?.policy?.tier === 'plus') confirm();
          else timer = setTimeout(failed, 9000);
        }
      } catch { failed(); }
    }
    function wait() {
      if (!active() || settled || watching) return;
      watching = true;
      paid = true;
      message('waiting', t('Waiting for Plus…', 'في انتظار تفعيل بلس…'),
        t('Finish checkout in Stripe. You can keep playing while we confirm payment.',
          'أكمل الدفع في Stripe. يمكنك مواصلة اللعب أثناء تأكيد الدفع.'),
        t('Keep playing', 'متابعة اللعب'), hide);
      add(actions, 'button', 'vpSecondary', t('Check status','تحقق من الحالة')).onclick = () => endWatch?.refresh();
      endWatch = watchCheckout({
        session, popup, signal: life.signal,
        confirmed: apply, timeout: failed,
        resume: () => {
          if (!active() || settled) return;
          watching = false;
          busy = false;
          if (!sheet.open) return dismiss();
          void check();
        },
      });
    }
    async function checkout(plan) {
      if (busy || !active() || !sheet.open || !canApply() || !session.isCurrent()) return;
      busy = true;
      message('starting', t('Opening Stripe…','جارٍ فتح Stripe…'),
        t('Your room stays open.', 'ستبقى غرفتك مفتوحة.'));
      try {
        popup = await openStripe(session, plan, life.signal, heading.textContent);
        if (!active()) return;
        wait();
      } catch (e) {
        if (!active()) return;
        if (e.message === 'popup_blocked') {
          busy = false;
          message('error', t('Allow a new tab', 'اسمح بفتح تبويب جديد'),
            t('Allow pop-ups for ONVO to open Stripe. No checkout was started.',
              'اسمح بالنوافذ المنبثقة لفتح Stripe. لم تبدأ عملية الدفع.'),
            t('Try again', 'حاول مجددًا'), () => checkout(plan));
        } else failed();
      }
    }
    async function check() {
      if (busy || !active() || settled) return;
      busy = true;
      message('checking', t('Voice chat', 'المحادثة الصوتية'), t('Checking Plus…','جارٍ التحقق من بلس…'));
      try {
        const status = await session.billing(null, life.signal);
        if (!active() || !session.isCurrent() || !canApply()) return failed();
        if (status.plus_active) return apply();
        if (['opening','pending'].includes(status.checkout?.state)) return wait();
        if (!status.web_available || !status.web_offers || ['due','grace','active'].includes(status.checkout?.state)) return failed();
        const pricing = await import(new URL('/onvo-plus.js', location.origin).href);
        if (!active() || settled) return;
        busy = false;
        const resume = status.checkout?.state === 'open';
        message('offer', t('Talk while you play', 'تحدّثوا أثناء اللعب'), resume
          ? t('Your checkout is still open. Resume it to bring voice to everyone here.', 'لديك عملية دفع غير مكتملة. أكملها لتفعيل الصوت للجميع.')
          : room ? t('One Plus host unlocks voice for everyone here, even guests. Keep this room and your progress.',
            'اشتراك المضيف يتيح الصوت لكل من في الغرفة، حتى الضيوف. ستحتفظ بغرفتك وتقدّمك.')
          : t('Everyone in rooms you host can talk, even guests.', 'يمكن للجميع التحدث في الغرف التي تستضيفها، حتى الضيوف.'));
        if (!shadow.querySelector('style')) add(shadow,'style','',pricing.styles);
        unmount = pricing.mount(mount, { ar, offers: status.web_offers, initial: resume ? status.checkout.plan : undefined, choose: checkout });
      } catch { failed(); }
    }
    let gifting, shown;
    const valid = () => !gifting || giftRecipient()?.id === gifting;
    async function gift() {
      const card = giftRecipient();
      if (!active() || gifting || !card?.id) return;
      gifting = card.id;
      message('checking', t('Gift ONVO Plus', 'أهدِ اشتراك ONVO Plus'), t('Loading…', 'جارٍ التحميل…'));
      try {
        const pricing = await import(new URL('/onvo-plus.js', location.origin).href);
        if (!active()) return;
        if (!valid()) return dismiss();
        sheet.dataset.step = 'gift';
        sheet.removeAttribute('aria-describedby');
        sheet.setAttribute('aria-label', heading.textContent);
        sheet.removeAttribute('aria-labelledby');
        add(shadow, 'style', '', pricing.styles);
        unmount = pricing.mountGift(mount, {
          ar, recipientId: gifting, room: true, request: session.gift, close: dismiss,
          current: () => active() && valid(),
        });
      } catch {
        if (!active()) return;
        gifting = undefined;
        message('error', t('Gift ONVO Plus', 'أهدِ اشتراك ONVO Plus'),
          t('Couldn’t load this gift.', 'تعذّر تحميل هذه الهدية.'), t('Try again', 'أعد المحاولة'), gift);
      }
    }
    let detail = room
      ? t('This room is on Free. Voice depends on the room owner’s plan. Once they enable it, everyone can talk, including guests.',
        'تستخدم هذه الغرفة الباقة المجانية. تعتمد المحادثة الصوتية على باقة مالك الغرفة. عند تفعيلها يمكن للجميع التحدث، بمن فيهم الضيوف.')
      : t('Join a room hosted with Plus to talk on any plan.', 'انضم إلى غرفة بلس للتحدث مهما كانت باقتك.');
    async function describeMembership() {
      if (!room || !options.firstParty || session.guest || window.self !== window.top || !session.isCurrent()) return;
      try {
        const status = await session.billing(null, life.signal);
        if (!active() || !session.isCurrent() || !status.plus_active || sheet.dataset.step !== 'info') return;
        detail = status.plan?.startsWith('creator_')
          ? t('Your Creator plan includes Plus. This room is on Free. The room owner needs Plus to enable voice.',
            'تشمل باقة المنشئ اشتراك بلس. تستخدم هذه الغرفة الباقة المجانية، ويحتاج مالكها إلى اشتراك بلس لتفعيل المحادثة الصوتية.')
          : t('You already have Plus. Voice depends on the room owner’s plan.',
            'لديك اشتراك بلس بالفعل. تعتمد المحادثة الصوتية على باقة مالك الغرفة.');
        copy.textContent = detail;
      } catch { /* The room policy can still be explained without the account. */ }
    }
    function explain() {
      if (gifting) return;
      const recipient = giftRecipient();
      if (sheet.dataset.step === 'info' && shown === recipient?.id) return;
      shown = recipient?.id;
      message('info', t('Room voice', 'صوت الغرفة'), detail,
        recipient ? t('Gift Plus to the host', 'أهدِ المضيف اشتراك بلس') : done,
        recipient ? gift : dismiss);
      if (recipient) add(actions, 'button', 'vpSecondary', done).onclick = dismiss;
    }
    function ready() {
      if (!active() || busy || watching || settled) return;
      message('ready', t('Plus is ready', 'بلس جاهز'),
        t('Enable voice for everyone in this room.', 'فعّل المحادثة الصوتية للجميع في هذه الغرفة.'),
        t('Enable room voice', 'تفعيل صوت الغرفة'), check);
    }
    flow = { host, room, dispose, show, confirm, valid, explain, ready };
    root.append(sheet);
    show();
    if (host) void check();
    else {
      explain();
      void describeMembership();
    }
  }
  signal.addEventListener('abort', dismiss, { once: true });
  return { offered, canApply, open, sync, dismiss };
}
