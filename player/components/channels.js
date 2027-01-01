// The player only offers actions granted by the room worker. The worker checks every command again.
const powers = {
  admit: 'Join requests',
  lock: 'Lock room',
  mute: 'Mute',
  kick: 'Kick for 1 minute',
  ban: 'Ban from room',
  assign: 'Assign groups',
};
export function channelUI({ $, t, session, control, error, name }) {
  const allowed = (key) => session.snapshot()?.audience?.permissions.includes(key);
  const policy = () => session.snapshot().channels;
  let queue = Promise.resolve();
  function change(patch) {
    const owner = session.room();
    queue = queue.then(async () => {
      if (session.room() !== owner) return;
      try {
        await owner.setChannels({ ...policy(), ...(typeof patch === 'function' ? patch(policy()) : patch) });
      } catch (e) {
        if (session.room() === owner) {
          render(session.snapshot());
          error(e);
        }
      }
    });
    return queue;
  }
  $('textMode').onchange = (e) => change({ chat: e.target.value });
  $('voiceMode').onchange = (e) => change({ voice: e.target.value });
  $('listenTo').onchange = (e) =>
    session
      .room()
      .selectVoice(e.target.value)
      .catch((e) => {
        if (session.room()) render(session.snapshot());
        error(e);
      });
  $('allowDirect').onclick = () => change({ direct: !policy().direct });
  $('groupName').placeholder = t('Group name');
  $('voiceRange').placeholder = t('Off');
  $('voiceRange').onchange = ({ target }) => {
    if (!target.reportValidity()) return;
    change({ range: target.value ? target.valueAsNumber : undefined });
  };
  $('addGroup').onsubmit = (e) => {
    e.preventDefault();
    const label = $('groupName').value.trim();
    if (!label || policy().groups.length >= 16) return;
    $('groupName').value = '';
    change((c) => ({ groups: [...c.groups, { label, id: 'g' + crypto.randomUUID().slice(0, 12) }] }));
  };
  function render(s) {
    const c = s.channels,
      a = s.audience;
    $('channelSettings').hidden = !c || a.managed;
    $('voiceModeRow').hidden = $('voiceRangeRow').hidden = $('voiceRangeHint').hidden = !s.voiceAvailable;
    $('gameChannels').hidden = !a?.managed;
    const choice = s.voice && !a?.managed && c?.voice === 'choice' && a.group;
    $('listenRow').hidden = !choice;
    $('voiceAudience').hidden = !s.voice || !c || !!choice || (!a.managed && c.voice === 'room');
    if (!c) return;
    $('gameChannels').textContent = t('Game controls channels') + ' · ' + (a.group?.label || t('No group'));
    if (choice) {
      $('listenTo').replaceChildren(new Option(t('Room'), 'room'), new Option(a.group.label, 'group'));
      $('listenTo').value = a.voice;
    }
    $('voiceAudience').textContent =
      a.voice === null ? t('No voice channel') : a.voice === 'room' ? t('Room') : a.group.label;
    if (s.selfId !== s.hostId || a.managed) return;
    $('textMode').value = c.chat;
    $('voiceMode').value = c.voice;
    $('voiceRange').value = c.range ?? '';
    $('allowDirect').disabled = c.chat === 'group';
    $('allowDirect').setAttribute('aria-checked', String(c.chat !== 'group' && c.direct));
    $('addGroup').hidden = c.groups.length >= 16;
    $('groups').replaceChildren();
    for (const g of c.groups) {
      const row = document.createElement('div'),
        label = document.createElement('bdi');
      row.className = 'row';
      label.textContent = g.label + ' · ' + s.members.filter((m) => m.group === g.id).length;
      const remove = control('Remove', () => {
        if (window.confirm(t('Remove group and disconnect its channels?') + ' ' + g.label))
          return change((c) => ({ groups: c.groups.filter((item) => item.id !== g.id) }));
      });
      row.append(label, remove);
      $('groups').append(row);
    }
  }
  function assign(m, actions) {
    const select = document.createElement('select');
    select.className = 'assignGroup';
    select.setAttribute('aria-label', t('Group') + ' · ' + name(m.id));
    select.append(new Option(t('No group'), ''));
    for (const g of policy().groups) select.append(new Option(g.label, g.id));
    select.value = m.group ?? '';
    select.onchange = () =>
      session
        .room()
        .assignGroup(m.id, select.value || null)
        .catch((e) => {
          select.value = m.group ?? '';
          error(e);
        });
    actions.append(select);
  }
  function delegate(m, actions) {
    const box = document.createElement('fieldset'),
      title = document.createElement('legend');
    box.className = 'roomToggles';
    title.textContent = t('Moderator permissions');
    box.append(title);
    for (const [key, text] of Object.entries(powers)) {
      const label = document.createElement('label'),
        check = document.createElement('input');
      check.type = 'checkbox';
      check.value = key;
      check.checked = m.permissions.includes(key);
      check.onchange = () =>
        session
          .room()
          .setModerator(
            m.id,
            true,
            [...box.querySelectorAll(':checked')].map((e) => e.value),
          )
          .catch((e) => {
            check.checked = !check.checked;
            error(e);
          });
      label.append(check, t(text));
      box.append(label);
    }
    actions.append(box);
  }
  return {
    render,
    assign,
    delegate,
    allowed,
    canAssign: (s, eligible, me) =>
      eligible &&
      (!me || s.hostId === s.selfId) &&
      !s.audience?.managed &&
      allowed('assign') &&
      s.channels.groups.length > 0,
  };
}
