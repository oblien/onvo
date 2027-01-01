import { icon, label } from './icons.js';

// The game selects capabilities. Labels, legal values and storage stay in ONVO.
const controls = [
  ['resolution', 'Resolution', ['Auto', 'Low', 'Balanced', 'High']],
  ['reflections', 'Reflections', ['Auto', 'On', 'Off']],
  ['rain', 'Rain', true],
  ['fps', 'Show frame rate', false],
];

export function preferences({ $, session, t, send, signal }) {
  const key = session.storage + ':settings';
  const graphics = {};
  const x = $('invertX'),
    y = $('invertY');
  let sound = true,
    resetTimer;
  try {
    const saved = JSON.parse(localStorage.getItem(key) || localStorage.getItem(session.storage + ':camera'));
    x.checked = saved?.x === true;
    y.checked = saved?.y === true;
    sound = saved?.sound !== false;
    for (const [id, , values] of controls) {
      const value = saved?.graphics?.[id];
      if (
        Array.isArray(values)
          ? values.some((name) => name.toLowerCase() === value)
          : typeof value === 'boolean'
      )
        graphics[id] = value;
    }
  } catch {}
  function apply() {
    icon($('sound').querySelector('i'), sound ? 'sound' : 'silent');
    $('sound').setAttribute('aria-pressed', String(sound));
    send('sound', { enabled: sound });
    if (!$('look').hidden) send('look', { x: x.checked ? -1 : 1, y: y.checked ? -1 : 1 });
  }
  function save() {
    apply();
    try {
      localStorage.setItem(key, JSON.stringify({ x: x.checked, y: y.checked, sound, graphics }));
    } catch {}
  }
  $('sound').onclick = () => {
    sound = !sound;
    save();
  };
  x.onchange = y.onchange = save;
  $('reset').onclick = () => {
    if (session.room()) return;
    if (!resetTimer) {
      label($('reset'), t('Confirm reset'));
      resetTimer = setTimeout(() => {
        resetTimer = null;
        label($('reset'), t('Reset solo progress'));
      }, 3600);
    } else {
      try {
        localStorage.removeItem(session.storage);
      } catch {}
      location.reload();
    }
  };
  signal.addEventListener('abort', () => clearTimeout(resetTimer), { once: true });
  return (hasLook, options = []) => {
    $('look').hidden = !hasLook;
    const active = {};
    for (const [id, title, values] of controls) {
      if (!options.includes(id)) continue;
      const field = document.createElement('label');
      const name = document.createElement('span');
      name.textContent = t(title);
      const choice = Array.isArray(values);
      const input = document.createElement(choice ? 'select' : 'input');
      input.id = 'graphics-' + id;
      if (choice) {
        for (const value of values) input.add(new Option(t(value), value.toLowerCase()));
        input.value = graphics[id] ?? values[0].toLowerCase();
      } else {
        input.type = 'checkbox';
        input.checked = graphics[id] ?? values;
      }
      const read = () => (choice ? input.value : input.checked);
      active[id] = read();
      input.onchange = () => {
        active[id] = graphics[id] = read();
        send('graphics', { settings: active });
        save();
      };
      field.append(name, input);
      $('graphicsFields').append(field);
    }
    if (Object.keys(active).length) {
      $('graphics').hidden = false;
      send('graphics', { settings: active });
    }
    apply();
  };
}
