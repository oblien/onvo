// Owned by the host. A game never handles reports, contact details or receipts.
export function roomSafety({ $, session, options, name, signal }) {
  const local = (en, ar) => options.locale === 'ar' ? ar : en;
  const help = options.firstParty ? '/safety' : 'https://onvo.me/safety';
  const notice = $('playSafety');
  const key = 'onvo.play.safety.v1';
  let seen = false;
  try { seen = localStorage.getItem(key) === '1'; } catch { /* Storage is optional. */ }
  if (!seen && session.online) {
    notice.hidden = false;
    notice.href = help;
    notice.textContent = local('Keep personal details private, even as a guest. Safety tips ↗',
      'احمِ بياناتك الشخصية حتى وأنت ضيف. نصائح السلامة ↗');
  }
  function joined() {
    if (notice.hidden) return;
    notice.hidden = true;
    try { localStorage.setItem(key, '1'); } catch { /* Remind on the next visit. */ }
  }

  function show(target) {
    const room = session.room();
    if (!room || signal.aborted || $('incident')) return;
    const dialog = document.createElement('dialog');
    dialog.id = 'incident';
    dialog.setAttribute('aria-labelledby', 'incidentTitle');
    const form = document.createElement('form');
    form.method = 'dialog';
    const title = document.createElement('h2');
    title.id = 'incidentTitle';
    title.textContent = target ? local('Report player', 'إبلاغ عن لاعب') + ' · ' + name(target)
      : local('Report room', 'إبلاغ عن الغرفة');
    const hint = document.createElement('small');
    hint.textContent = local('Describe what happened without private details. No audio is attached. For immediate danger, contact local emergency services.',
      'صف ما حدث دون بيانات خاصة. لن يُرفق أي صوت. في حال الخطر المباشر اتصل بالطوارئ المحلية.');
    const field = (label, node) => {
      const row = document.createElement('label');
      row.append(label, node);
      form.append(row);
      return node;
    };
    form.append(title, hint);
    const channel = field(local('Where?', 'أين؟'), document.createElement('select'));
    channel.add(new Option(local('Room or game', 'الغرفة أو اللعبة'), 'play'));
    channel.add(new Option(local('Text chat', 'الدردشة النصية'), 'chat'));
    channel.add(new Option(local('Voice chat', 'الدردشة الصوتية'), 'voice'));
    const reason = field(local('Reason', 'السبب'), document.createElement('select'));
    for (const [value, en, ar] of [
      ['harassment', 'Harassment or hate', 'مضايقة أو كراهية'],
      ['danger', 'Threats or risk of harm', 'تهديد أو خطر إيذاء'],
      ['terrorism', 'Terrorism or incitement to violence', 'إرهاب أو تحريض على العنف'],
      ['child_safety', 'Child safety', 'سلامة الأطفال'],
      ['privacy', 'Privacy violation', 'انتهاك الخصوصية'],
      ['fraud', 'Fraud or impersonation', 'احتيال أو انتحال شخصية'],
      ['other', 'Other', 'غير ذلك'],
    ]) reason.add(new Option(local(en, ar), value));
    const details = field(local('What happened?', 'ماذا حدث؟'), document.createElement('textarea'));
    details.required = true;
    details.maxLength = 2000;
    details.rows = 3;
    details.dir = 'auto';
    const message = document.createElement('small');
    message.setAttribute('role', 'status');
    const more = document.createElement('a');
    more.href = help + '#report';
    more.target = '_blank';
    more.rel = 'noopener noreferrer';
    more.textContent = local('Get help outside the room ↗', 'طلب المساعدة خارج الغرفة ↗');
    const done = document.createElement('button');
    done.type = 'button';
    done.textContent = local('Cancel', 'إلغاء');
    done.onclick = () => dialog.close();
    const send = document.createElement('button');
    send.type = 'submit';
    send.className = 'primary';
    send.textContent = local('Send report', 'إرسال البلاغ');
    const actions = document.createElement('div');
    actions.className = 'row';
    actions.append(done, send);
    form.append(message, more, actions);
    const submission = crypto.randomUUID();
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (send.disabled) return;
      if (!details.value.trim()) {
        message.textContent = local('Describe what happened.', 'صف ما حدث.');
        return;
      }
      send.disabled = channel.disabled = reason.disabled = details.disabled = true;
      message.textContent = local('Sending…', 'جارٍ الإرسال…');
      try {
        if (room !== session.room()) throw Error();
        const result = await session.report(room.id, {
          submission, channel: channel.value, category: reason.value, target, description: details.value.trim(),
        });
        if (!result?.receipt) throw Error();
        message.textContent = local('Report saved. Keep this reference private.', 'تم حفظ البلاغ. احتفظ بهذا الرقم لنفسك.');
        const reference = document.createElement('bdi');
        reference.textContent = result.receipt;
        done.textContent = local('Done', 'تم');
        form.replaceChildren(title, message, reference, done);
        done.focus();
      } catch {
        message.textContent = local('Couldn’t confirm receipt. Try again or use the help link.',
          'تعذّر تأكيد الاستلام. أعد المحاولة أو استخدم رابط المساعدة.');
        send.disabled = channel.disabled = reason.disabled = details.disabled = false;
      }
    };
    dialog.append(form);
    $('panel').parentElement.append(dialog);
    const close = () => dialog.close();
    dialog.onclose = () => {
      signal.removeEventListener('abort', close);
      dialog.remove();
    };
    signal.addEventListener('abort', close, { once: true });
    dialog.showModal();
  }
  $('reportRoom').textContent = local('Report room', 'إبلاغ عن الغرفة');
  $('reportRoom').onclick = () => show();
  return { joined, show, label: local('Report player', 'إبلاغ عن اللاعب') };
}
