import { maskMarkup } from '../shared/components/dashboard/client/icon-markup.js';
import { playerIcons } from '../shared/components/dashboard/client/icon-player.js';

const controls = {
  down: 'ChevronDown',
  next: 'ChevronRight',
  expand: 'Fullscreen',
  exit: 'Minimize',
  people: 'UsersRound',
  friend: 'UserRoundPlus',
  mic: 'Mic',
  muted: 'MicOff',
  wave: 'AudioLines',
  sound: 'Headphones',
  silent: 'VolumeX',
  chat: 'MessageCircle',
  add: 'Plus',
  close: 'X',
  tune: 'SlidersHorizontal',
  share: 'Share2',
  refresh: 'RefreshCw',
  reload: 'RotateCw',
  send: 'ArrowUp',
  globe: 'Globe',
  link: 'Link2',
  key: 'KeyRound',
  lock: 'Lock',
  locked: 'LockKeyholeSolid',
  hand: 'Hand',
  flag: 'Flag',
  groups: 'Layers',
  leave: 'LogOut',
  more: 'Ellipsis',
  feedback: 'SquarePen',
  game: 'Gamepad2',
  trash: 'Trash2',
  check: 'Check',
  search: 'Search',
};

export function icon(node, key) {
  if (node.firstChild && node.dataset.icon === key) return;
  const name = controls[key];
  node.dataset.icon = key;
  node.setAttribute('aria-hidden', 'true');
  node.innerHTML = maskMarkup(name, playerIcons[name]);
}

/** One icon as a node of its own. */
export function glyph(key) {
  const node = document.createElement('i');
  icon(node, key);
  return node;
}

/** The words of a button that also has an icon. Setting its text would take the icon away. */
export function label(button, text) {
  const words = button.querySelector(':scope > span');
  if (words.textContent !== text) words.textContent = text;
}
