// One listbox for the dashboard, design pages and standalone game player.
// The inert select only holds form values and dispatches the existing change event.
let opened;
let sequence = 0;
const mobile = () => matchMedia('(max-width: 640px), (pointer: coarse) and (max-width: 900px)').matches;
const text = (tag, cls, value = '') => {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = value;
  return node;
};

function labelFor(field) {
  const explicit = field.getAttribute('aria-label') || field.title;
  if (explicit) return explicit;
  const label = field.closest('label');
  return (
    [...(label?.childNodes ?? [])]
      .find((n) => n.nodeType === 3 && n.textContent.trim())
      ?.textContent.trim() ||
    label?.querySelector(':scope > span:not(:has(select))')?.textContent.trim() ||
    field.labels?.[0]?.innerText?.trim() ||
    ''
  );
}

// Shared by dashboard choices and the embedded player. Only ISO codes
// supplied by the country catalog can select an asset in this directory.
export function flagImage(code, label = '') {
  if (!/^[a-z]{2}$/i.test(code ?? '')) return null;
  const image = document.createElement('img');
  image.className = 'country-flag';
  image.alt = label;
  image.width = 20;
  image.height = 15;
  image.loading = 'lazy';
  image.src = '/flags/' + code.toLowerCase() + '.svg';
  return image;
}

export function syncChoice(field, trigger) {
  const option = field.selectedOptions[0];
  const value = option?.label || '';
  const country = option?.dataset.country;
  const current = trigger.firstElementChild;
  if (current?.textContent !== value || current?.dataset.country !== country) {
    const name = text('span', 'choice-value', value);
    const flag = flagImage(country);
    if (flag) {
      name.dataset.country = country;
      name.prepend(flag);
    }
    trigger.replaceChildren(name);
  }
  trigger.hidden = field.hidden;
  trigger.disabled = field.disabled;
  if (field.required) trigger.setAttribute('aria-required', 'true');
  else trigger.removeAttribute('aria-required');
  const label = labelFor(field);
  if (label) trigger.setAttribute('aria-label', label);
  if (opened?.field === field && (field.hidden || field.disabled)) opened.close(false);
}

function show(field, trigger, firstKey) {
  if (field.matches(':disabled') || !field.options.length) return;
  if (opened?.field === field) return opened.close();
  opened?.close(false);
  const ar = getComputedStyle(trigger).direction === 'rtl';
  const sheet = mobile();
  const controller = new AbortController();
  const on = (el, type, fn, capture = false) =>
    el.addEventListener(type, fn, { capture, signal: controller.signal });
  const layer = text('div', 'onvo-choice-layer');
  layer.setAttribute('popover', 'manual');
  layer.dir = ar ? 'rtl' : 'ltr';
  layer.style.fontFamily = getComputedStyle(trigger).fontFamily;
  layer.dataset.layout = sheet ? 'sheet' : 'menu';
  const scheme = getComputedStyle(trigger).colorScheme;
  layer.dataset.theme = scheme === 'light' || (scheme === 'light dark' && matchMedia('(prefers-color-scheme: light)').matches) ? 'light' : 'dark';
  const box = text('div', 'choice-panel');
  const label = labelFor(field) || trigger.dataset.choose || (ar ? 'اختر' : 'Choose');
  const list = text('div', 'choice-items');
  list.role = 'listbox';
  list.id = 'onvo-choice-' + ++sequence;
  list.setAttribute('aria-label', label);
  if (sheet) {
    const header = text('div', 'choice-title');
    const dismiss = text('button', 'choice-dismiss');
    dismiss.type = 'button';
    dismiss.setAttribute('aria-label', trigger.dataset.close || (ar ? 'إغلاق' : 'Close'));
    dismiss.tabIndex = -1;
    header.append(text('span', '', label), dismiss);
    box.append(header);
    on(dismiss, 'click', () => close());
  }
  box.append(list);
  layer.append(box);
  const options = [...field.options].filter((o) => !o.hidden && !o.closest('optgroup[hidden]'));
  const enabled = options.filter((o) => !o.matches(':disabled'));
  if (!enabled.length) return;
  let active = enabled.find((o) => o.selected) || enabled[0];
  const rows = new Map();
  let group;
  for (const option of options) {
    const parent = option.closest('optgroup');
    if (parent && parent !== group && parent.label) {
      const title = text('div', 'choice-group', parent.label);
      title.role = 'presentation';
      list.append(title);
    }
    group = parent;
    const row = text('div', 'choice-item');
    row.role = 'option';
    row.id = list.id + '-' + option.index;
    row.dataset.value = option.value;
    row.setAttribute('aria-selected', String(option.selected));
    if (option.matches(':disabled')) row.setAttribute('aria-disabled', 'true');
    const flag = flagImage(option.dataset.country);
    if (flag) row.append(flag);
    const image = option.dataset.image;
    if (image) {
      const art = document.createElement('img');
      art.src = image;
      art.alt = '';
      row.append(art);
    }
    const name = text('bdi', '', option.label);
    row.append(name);
    list.append(row);
    rows.set(option, row);
    on(row, 'click', () => choose(option));
  }
  function focus(option) {
    rows.get(active)?.removeAttribute('data-current');
    active = option;
    const row = rows.get(active);
    row.dataset.current = '';
    trigger.setAttribute('aria-activedescendant', row.id);
    const y = row.offsetTop,
      end = y + row.offsetHeight;
    if (y < list.scrollTop) list.scrollTop = y;
    else if (end > list.scrollTop + list.clientHeight) list.scrollTop = end - list.clientHeight;
  }
  function close(restore = true) {
    controller.abort();
    layer.remove();
    opened = undefined;
    trigger.removeAttribute('aria-activedescendant');
    trigger.removeAttribute('aria-controls');
    trigger.setAttribute('aria-expanded', 'false');
    if (restore && trigger.isConnected) trigger.focus({ preventScroll: true });
  }
  function choose(option) {
    if (!enabled.includes(option) || !field.contains(option) || field.matches(':disabled')) return;
    close();
    if (field.selectedIndex === option.index) return;
    field.selectedIndex = option.index;
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(new Event('change', { bubbles: true }));
    syncChoice(field, trigger);
  }
  function position() {
    if (sheet) return;
    const rect = trigger.getBoundingClientRect();
    const below = innerHeight - rect.bottom - 16;
    const above = rect.top - 16;
    box.style.minWidth = Math.min(innerWidth - 24, Math.max(rect.width, 212)) + 'px';
    const up = below < box.offsetHeight && above > below;
    box.style.maxHeight = Math.max(100, Math.min(380, up ? above : below)) + 'px';
    box.style.left =
      Math.max(
        12,
        Math.min(innerWidth - box.offsetWidth - 12, ar ? rect.right - box.offsetWidth : rect.left),
      ) + 'px';
    box.style.top = (up ? rect.top - 6 - box.offsetHeight : rect.bottom + 6) + 'px';
  }
  const host = trigger.closest('dialog[open],[role="dialog"],#onvo-player') || document.body;
  host.append(layer);
  if (layer.showPopover) layer.showPopover();
  else layer.removeAttribute('popover');
  opened = { field, close };
  trigger.focus({ preventScroll: true });
  trigger.setAttribute('aria-expanded', 'true');
  trigger.setAttribute('aria-controls', list.id);
  position();
  focus(active);
  let prefix = '',
    last = 0;
  function navigate(e) {
    if (e.key === 'Tab') return close(false);
    if (e.metaKey || e.ctrlKey || e.altKey || e.isComposing) return;
    e.stopPropagation();
    e.preventDefault();
    const index = enabled.indexOf(active);
    switch (e.key) {
      case 'Escape':
        return close();
      case 'Enter':
      case ' ':
        return choose(active);
      case 'Home':
        return focus(enabled[0]);
      case 'End':
        return focus(enabled.at(-1));
      case 'ArrowDown':
        return focus(enabled[(index + 1) % enabled.length]);
      case 'ArrowUp':
        return focus(enabled.at(index - 1));
      default: {
        if (e.key.length !== 1) return;
        const now = performance.now();
        prefix = (now - last < 650 ? prefix : '') + e.key.toLowerCase();
        last = now;
        const match = enabled.find((o) => o.label.toLowerCase().startsWith(prefix));
        if (match) focus(match);
      }
    }
  }
  on(window, 'keydown', navigate, true);
  if (firstKey) navigate(firstKey);
  // A tap generates a compatibility mousedown before click. Keep focus
  // on the combobox so a modal's focus trap doesn't dismiss its list.
  // Leave touchstart alone so long lists still scroll.
  on(layer, 'mousedown', (event) => event.preventDefault());
  on(layer, 'click', (e) => {
    e.stopPropagation();
    if (e.target === layer) close();
  });
  on(window, 'resize', () => close(false));
  // A touch scroll or focus can finish after the click that opens the
  // picker. Keep it anchored while its containing dialog settles.
  on(
    window,
    'scroll',
    (e) => {
      if (sheet || layer.contains(e.target)) return;
      const rect = trigger.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > innerHeight || !trigger.isConnected) close(false);
      else position();
    },
    true,
  );
  on(
    window,
    'focusin',
    (e) => {
      if (!layer.contains(e.target) && e.target !== trigger) close(false);
    },
    true,
  );
  on(
    window,
    'pointerdown',
    (e) => {
      if (!layer.contains(e.target) && !trigger.contains(e.target)) close(false);
    },
    true,
  );
}

export function attachChoice(field, trigger) {
  const abort = new AbortController();
  const { signal } = abort;
  trigger.type = 'button';
  trigger.classList.add('onvo-choice');
  trigger.setAttribute('role', 'combobox');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.setAttribute('aria-haspopup', 'listbox');
  field.dataset.choiceValue = '';
  field.inert = true;
  const refresh = () => syncChoice(field, trigger);
  refresh();
  trigger.addEventListener('click', () => show(field, trigger), { signal });
  trigger.addEventListener(
    'keydown',
    (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const open = ['Enter', ' ', 'ArrowDown', 'ArrowUp'].includes(e.key);
      if (!open && !['Home', 'End'].includes(e.key) && e.key.length !== 1) return;
      e.preventDefault();
      e.stopPropagation();
      show(field, trigger, open ? null : e);
    },
    { signal },
  );
  field.addEventListener('change', refresh, { signal });
  field.form?.addEventListener('reset', () => queueMicrotask(refresh), { signal });
  return () => {
    if (opened?.field === field) opened.close(false);
    abort.abort();
  };
}

// The fixture renderer and player replace chunks of HTML. Only enhance new
// controls in those trees. React binds its own controls in the layout effect.
export function watchChoices(root, signal) {
  const fields = new Map();
  function add(field) {
    if (field.hasAttribute('data-choice-value') || field.multiple) return;
    const trigger = document.createElement('button');
    if (field.dataset.select) trigger.dataset.select = field.dataset.select;
    field.before(trigger);
    const remove = attachChoice(field, trigger);
    fields.set(field, { trigger, remove });
  }
  function scan(node) {
    if (node.nodeType !== 1) return;
    if (node.matches('select')) add(node);
    else node.querySelectorAll('select').forEach(add);
  }
  function clear(field, binding) {
    binding.remove();
    binding.trigger.remove();
    field.removeAttribute('data-choice-value');
    field.inert = false;
    fields.delete(field);
  }
  scan(root);
  const observer = new MutationObserver((records) => {
    const changed = new Set();
    for (const entry of records) {
      const field = entry.target.closest?.('select');
      if (field) changed.add(field);
      entry.addedNodes.forEach(scan);
    }
    for (const [field, binding] of fields) {
      if (!root.contains(field)) clear(field, binding);
      // The player also updates individual form values programmatically
      // while rendering the room, without a change event.
      else if (
        changed.has(field) ||
        binding.trigger.firstElementChild?.textContent !== (field.selectedOptions[0]?.label || '')
      )
        syncChoice(field, binding.trigger);
    }
  });
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['disabled', 'hidden', 'selected', 'aria-label'],
  });
  signal?.addEventListener(
    'abort',
    () => {
      observer.disconnect();
      for (const [field, binding] of fields) clear(field, binding);
    },
    { once: true },
  );
}
