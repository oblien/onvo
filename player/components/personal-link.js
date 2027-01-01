import { personalGamePath } from '../../src/platform.ts';

// Only the parent knows the audience and link ID. Frame messages can choose
// game data, never an endpoint, a different player, a token or a user ID.
export function personalLink({ root, frame, session, options, signal, toast }) {
  const { game, locale } = options;
  const text = (en, ar) => locale === 'ar' ? ar : en;
  const preview = Boolean(options.solo || !options.firstParty);
  const localKey = 'onvo:interactive:preview:' + game.game + ':' + (game.sha256 || game.version || 0);
  let sample;
  if (preview) {
    try { sample = JSON.parse(sessionStorage.getItem(localKey)); } catch {}
  }
  let link = preview ? sample?.link : options.instance;
  let role = link?.role ?? 'setup';
  let pending = false, retry, dialog;
  const base = '/g/' + encodeURIComponent(game.game);
  const fail = code => { throw Error(code); };
  const make = (tag, content, parent) => {
    const node = document.createElement(tag);
    node.textContent = content;
    parent.append(node);
    return node;
  };
  const toolbar = make('button', '', root.querySelector('.dock'));
  toolbar.id = 'personalLink';
  function draw() {
    toolbar.hidden = role === 'setup';
    toolbar.textContent = preview ? text('Test link', 'اختبار الرابط')
      : role === 'manage' ? text('Share link', 'شارك الرابط') : text('Create yours', 'أنشئ رابطك');
  }
  function sheet(title, description) {
    if (dialog?.open) fail('busy');
    const box = document.createElement('dialog');
    dialog = box;
    box.id = 'instanceSheet';
    box.dir = root.dir;
    box.setAttribute('aria-labelledby', 'instanceTitle');
    make('small', preview ? text('ONVO · Preview', 'ONVO · معاينة') : 'ONVO', box);
    make('h2', title, box).id = 'instanceTitle';
    make('p', description, box);
    box.addEventListener('close', () => box.remove(), { once: true });
    root.append(box);
    return box;
  }
  const cancel = text('Cancel', 'إلغاء');
  function button(box, label, action, primary = false) {
    const el = make('button', label, box);
    if (primary) el.className = 'primary';
    el.onclick = action;
    return el;
  }
  function confirmWrite(creating, title) {
    const audience = game.guests
      ? text('Anyone with the link can see your setup and participate.', 'يمكن لأي شخص لديه الرابط رؤية إعداداتك والمشاركة.')
      : text('People with the link must sign in to see your setup and participate.', 'على من يحصل على الرابط تسجيل الدخول لرؤية إعداداتك والمشاركة.');
    const box = sheet(creating ? text('Create your link?', 'إنشاء رابطك؟') : text('Send your response?', 'إرسال مشاركتك؟'),
      preview ? text('Only this preview tab will see your test data.', 'ستظهر بيانات الاختبار في علامة التبويب هذه فقط.')
        : creating ? audience + text(' You can pause responses in Library.', ' يمكنك إيقاف المشاركات من المكتبة.')
        : text('The owner of this link will see your response. ONVO won’t attach your profile.', 'سيرى صاحب الرابط مشاركتك دون إرفاق ملفك الشخصي.'));
    if (title) make('bdi', title, box);
    return new Promise(resolve => {
      button(box, creating ? text('Create link', 'إنشاء الرابط') : text('Send', 'إرسال'), () => box.close('ok'), true);
      button(box, cancel, () => box.close());
      const timer = setTimeout(() => box.close(), 45000);
      box.onclose = () => { clearTimeout(timer); resolve(box.returnValue === 'ok'); };
      box.showModal();
    });
  }
  function savePreview() {
    try { sessionStorage.setItem(localKey, JSON.stringify(sample)); } catch { fail('storage_unavailable'); }
  }
  function share() {
    if (signal.aborted || dialog?.open) return;
    if (preview) {
      const owner = role === 'manage';
      const box = sheet(text('Test your link', 'اختبر رابطك'), text('Switch roles in this tab. No live link or notification is created.', 'بدّل دورك هنا دون إنشاء رابط فعلي أو إرسال إشعارات.'));
      button(box, owner ? text('Try as visitor', 'جرّب كزائر') : text('View results', 'عرض النتائج'), () => {
        sample.link.role = owner ? 'participate' : 'manage';
        savePreview();
        location.reload();
      }, true);
      button(box, text('Start over', 'البدء من جديد'), () => { sessionStorage.removeItem(localKey); location.reload(); });
      button(box, cancel, () => box.close());
      box.showModal();
      return;
    }
    const url = new URL(personalGamePath(game.game, link.id), location.origin).href;
    const box = sheet(text('Your link is ready', 'رابطك جاهز'), text('Send it to friends. Open this link again to see their responses.', 'شاركه مع أصدقائك. افتحه مجددًا لعرض المشاركات.'));
    const field = make('input', '', box);
    field.dir = 'ltr';
    field.readOnly = true;
    field.setAttribute('aria-label', text('Your link', 'رابطك'));
    field.value = url;
    field.onclick = () => field.select();
    field.setSelectionRange(0, 0);
    if (navigator.share) button(box, text('Share', 'مشاركة'), async () => {
      try { await navigator.share({ title: game.title, url }); box.close(); } catch {}
    }, true);
    button(box, text('Copy link', 'نسخ الرابط'), async () => {
      try {
        await navigator.clipboard.writeText(url);
        box.close();
        toast(text('Link copied', 'تم نسخ الرابط'));
      } catch { field.focus(); field.select(); }
    }, !navigator.share);
    button(box, text('Done', 'تم'), () => box.close());
    box.showModal();
    box.querySelector('button').focus();
    field.scrollLeft = 0;
  }
  toolbar.onclick = () => {
    if (preview || role === 'manage') return share();
    location.assign(base);
  };
  signal.addEventListener('abort', () => { dialog?.close(); toolbar.remove(); }, { once: true });
  draw();
  const view = ({ title, config, count, paused, questions }) => ({ role, title, config, count, paused, questions });
  const api = fn => session.withInstances(fn);
  async function run({ action, input }, gesture) {
    if (signal.aborted || (!preview && (!options.firstParty || window.self !== window.top))) fail('unavailable');
    if (action === 'read') {
      if (!link) return null;
      const current = preview ? link : await api(client => client.get(game.game, link.id));
      if (current.role !== role) fail('session_changed');
      link = current;
      return view(current);
    }
    if (action === 'results' && role === 'manage') {
      if (input !== undefined && (!Number.isSafeInteger(input) || input < 1)) fail('invalid_cursor');
      if (!preview) return api(client => client.results(game.game, link.id, { before: input }));
      const rows = sample.entries.filter(item => !input || item.position < input);
      return { items: rows.slice(0, 20), next: rows.length > 20 ? rows[19].position : null };
    }
    const creating = action === 'create' && role === 'setup';
    if (!creating && !(role === 'participate' && action === 'submit')) fail('forbidden');
    if (!gesture) fail('gesture_required');
    if (pending) fail('busy');
    if (link?.paused) fail('paused');
    const payload = JSON.stringify(creating
      ? { title: input?.title?.trim(), config: input?.config, answer_key: input?.answerKey }
      : { data: input?.data, answers: input?.answers });
    const body = JSON.parse(payload);
    const answers = creating ? body.answer_key : body.answers;
    if (answers !== undefined && (!Array.isArray(answers) || !answers.length || answers.length > 32 ||
        answers.some(value => typeof value !== 'string' || value.length > 80))) fail('validation_failed');
    if (creating && (!body.title || body.title.length > 72)) fail('validation_failed');
    if (!creating && (answers?.length ?? 0) !== link.questions) fail('validation_failed');
    const doc = JSON.stringify(creating ? body.config : body.data);
    if (doc === undefined || new TextEncoder().encode(doc).length > (creating ? 16384 : 4096)) fail('validation_failed');
    pending = true;
    try {
      if (!await confirmWrite(creating, body.title) || signal.aborted) fail('cancelled');
      if (retry?.payload !== payload) retry = { payload, id: crypto.randomUUID() };
      const request = { ...body, request_id: retry.id, version: game.version };
      if (creating) {
        if (preview) {
          link = { role: 'manage', title: body.title, config: body.config, questions: answers?.length ?? 0, count: 0, paused: false };
          sample = { link, key: answers, entries: [] };
          savePreview();
        } else {
          link = await api(client => client.create(game.game, request));
          if (signal.aborted) fail('cancelled');
          history.replaceState(null, '', personalGamePath(game.game, link.id));
        }
        retry = undefined;
        role = 'manage';
        draw();
        share();
        return view(link);
      }
      let receipt;
      if (preview) {
        receipt = { position: ++link.count, score: sample.key ? sample.key.filter((a, i) => a === answers[i]).length : null };
        sample.entries.unshift({ ...receipt, data: body.data, created_at: new Date().toISOString() });
        savePreview();
      } else receipt = await api(client => client.submit(game.game, link.id, request));
      retry = undefined;
      return receipt;
    } finally { pending = false; }
  }
  return { context: () => ({ role, preview }), run };
}
