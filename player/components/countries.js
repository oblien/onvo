import { countryName, countryOptions } from '../../src/countries.ts';
import { glyph } from './icons.js';
import { flagImage } from '../shared/components/dashboard/client/controls.js';

export function addFlag(node, code, locale) {
  const name = countryName(code, locale);
  const flag = name && flagImage(code, name);
  if (flag) node.prepend(flag, ' ');
}

export function roomTitle(node, room, locale) {
  node.textContent = room.name;
  addFlag(node, room.creatorCountry, locale);
}

export function countryPicker(root, t, locale, edit, error) {
  const panel = document.createElement('details'),
    summary = document.createElement('summary'),
    choices = document.createElement('select'),
    selection = document.createElement('div'),
    note = document.createElement('small');
  panel.className = 'countryPicker';
  choices.setAttribute('aria-label', t('Add a country'));
  const empty = new Option(t('Add a country'), '');
  empty.disabled = true;
  choices.add(empty);
  note.textContent = t('An empty list lets anyone join. Changes apply to new players.');
  const words = document.createElement('span');
  summary.append(glyph('flag'), words, glyph('down'));
  panel.append(summary, choices, selection, note);
  root.append(panel);
  let current, active;
  function show(codes = [], room) {
    if (room === active && codes.join() === current?.join()) return;
    if (active !== room) panel.open = false;
    active = room;
    current = [...codes];
    words.textContent = t('Allowed countries') + ' · ' + (current.length || t('Everyone'));
    for (const option of choices.options) option.disabled = !option.value || current.includes(option.value);
    selection.replaceChildren();
    for (const code of current) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'quiet';
      button.textContent = countryName(code, locale) + ' ×';
      addFlag(button, code, locale);
      button.setAttribute('aria-label', t('Remove') + ' ' + countryName(code, locale));
      button.onclick = () => update(current.filter((c) => c !== code));
      selection.append(button);
    }
  }
  async function update(next) {
    if (!edit) return show(next);
    const room = active;
    panel.inert = true;
    try {
      await edit(room, next);
    } catch (e) {
      if (active === room) error(e);
    } finally {
      panel.inert = false;
    }
  }
  panel.ontoggle = () => {
    if (!panel.open || choices.length > 1) return;
    for (const { code, name } of countryOptions(locale)) {
      const option = new Option(name, code);
      option.dataset.country = code;
      option.disabled = current.includes(code);
      choices.add(option);
    }
    choices.value = '';
  };
  choices.onchange = () => {
    const code = choices.value;
    choices.value = '';
    if (code && !current.includes(code)) update([...current, code]);
  };
  show();
  return { show, value: () => [...current] };
}
