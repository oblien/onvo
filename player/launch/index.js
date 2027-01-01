import { artworkSources } from '../shared/components/dashboard/client/artwork.ts';
import base from './styles/base.css';
import { scenes } from './scenes.js';

export { launchStage } from './stage.js';
export { launchPreview } from './preview.js';
/** All screens in the order in which a creator sees them. The first one is what everybody starts with. */
export const launchScenes = Object.keys(scenes);

const escape = (value) => String(value).replace(/[&<>"']/g, (c) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
);
const tint = (value) => (/^#[0-9a-f]{6}$/i.test(value ?? '') ? value : undefined);

/** Ink or white, whichever can be read on this color. */
function contrast(color) {
  const [r, g, b] = [1, 3, 5].map((i) => (parseInt(color.slice(i, i + 2), 16) / 255) ** 2.2);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.24 ? '#1b1e17' : '#ffffff';
}

// How wide a word is in the bold letters of the title, in em. A little too wide rather than too narrow.
const widths = [[/[ijlI!:.,'’|]/, 0.3], [/[frt1()\-]/, 0.44], [/[mMWШЩщЖжس-ض]/, 1.02], [/[wCGOQ&@%A-ZА-Я]/, 0.76],
  [/[\u1100-\u11ff\u2e80-\u9fff\uac00-\ud7af\uff00-\uffef]/, 1.02], [/\p{M}/u, 0]];
const wide = (text) => Array.from(text).reduce((sum, letter) =>
  sum + (widths.find(([kind]) => kind.test(letter))?.[1] ?? 0.64), 0);
// The widest word fills the width and never breaks, and a long name stays at two or three lines.
function fit(title, most) {
  const words = title.split(/[^\S\u00a0]+/).map(wide);
  const size = Math.min(88 / Math.max(1.6, ...words), (84 * most) / wide(title));
  let lines = 1, line = 0;
  for (const word of words) {
    if (line && (line + 0.28 + word) * size > 90) lines++, line = word;
    else line += (line ? 0.28 : 0) + word;
  }
  // --tall: with that many lines it also fits into a flat window.
  return '--fit:' + size.toFixed(1) + 'cqw;--tall:' + (58 / lines).toFixed(1) + 'cqh';
}

function picture(src, slot, id = '') {
  const { src: url, srcSet, sizes } = artworkSources(src, slot);
  return '<img ' + id + 'class="launchArt" decoding="async" referrerpolicy="no-referrer" alt="" draggable="false"' +
    (srcSet ? ' srcset="' + escape(srcSet) + '" sizes="' + sizes + '"' : '') + ' src="' + escape(url) + '">';
}

// Used for the first HTML response and by the standalone SDK. The hosted player adopts the
// existing screen, so that a slow script does not reset the art.
export function launchScreen(game, locale, hosted, logo) {
  const ar = locale === 'ar';
  const { scene: wanted, color, logo: mark } = game.player?.loading ?? {};
  const images = (game.images ?? []).filter((src) => src && src !== 'data:,');
  const cover = images[0];
  // The creator's own page comes over the quiet screen. Without art, the name does the work.
  let key = wanted === 'custom' ? 'quiet' : scenes[wanted] ? wanted : 'strip';
  if (!cover && !scenes[key].artless) key = 'rise';
  const scene = scenes[key];
  const accent = tint(color) ?? '#c1fb55';
  // A sign between two words stays with the one before, so that no line starts with it.
  const title = game.title.trim().replace(/\s+(?=[^\p{L}\p{N}\s]+(\s|$))/gu, '\u00a0');
  const words = title.split(/[^\S\u00a0]+/).map(escape)
    .map((word, i) => '<span class="launchWord" style="--i:' + i + '"><span>' + word + '</span></span>').join(' ');
  const drawn = mark
    ? '<span class="launchLogo"><img alt="" src="' + escape(mark) + '"><img alt="" src="' + escape(mark) + '"></span>'
    : words;
  const pictures = (places) => places.map((at) => {
    const i = (at + images.length * places.length) % images.length;
    // The first one is there at once. The others wait, see the stage.
    const art = picture(images[i], 'card', at ? '' : 'id="launchCover" fetchpriority="high" ');
    return '<div style="--at:' + at + '">' +
      (at && i ? art.replace(' srcset=', ' data-srcset=').replace(/ src="([^"]*)">$/, ' data-src="$1">') : art) + '</div>';
  }).join('');
  const drawing = cover || scene.artless
    ? scene.draw({
        title: drawn,
        pictures,
        art: cover && picture(cover, 'wide', 'id="launchCover" fetchpriority="high" '),
        copy: cover && picture(cover, 'wide'),
        colors: cover && '<img class="launchColors" alt="" decoding="async" referrerpolicy="no-referrer" src="' +
          escape(artworkSources(cover, 'thumb').src) + '">',
      })
    : '';
  const vars = '--accent:' + accent + ';--on:' + contrast(accent) + ';' +
    fit(title, key === 'name' || key === 'rise' ? 3 : 2) +
    (key === 'name' && cover ? ";--art:url('" + encodeURI(decodeURI(artworkSources(cover, 'card').src)).replace(/['()\\]/g, (c) => '%' + c.charCodeAt(0).toString(16)) + "')" : '');
  return `<div id="loading" class="onvoLaunch waiting${hosted ? ' onvoHosted' : ''}" data-scene="${key}" dir="${ar ? 'rtl' : 'ltr'}" style="${escape(vars)}">
    <style>${base + scene.css}</style>
    <div class="launchScene" aria-hidden="true">${drawing}</div>
    <img class="launchWordmark" alt="ONVO" src="${escape(logo || '/logo.svg')}"${scene.light ? ' data-light' : ''}>
    <div class="launchCaption">
      ${scene.tile && cover ? '<div class="launchTile" aria-hidden="true">' + picture(cover, 'thumb') + '</div>' : ''}
      <strong id="loadGame" dir="auto"${mark || scene.twin ? '' : ' data-name="' + escape(title) + '"'}>${
        scene.twin || mark ? '<span class="launchName">' + escape(game.title) + '</span>' + (mark && !scene.twin ? drawn : '') : drawn
      }</strong>
      <bdi id="loadRoom" hidden></bdi>
      <small id="loadActivity" hidden></small>
      <div id="loadMeter">
        <progress id="loadProgress" aria-labelledby="status" max="100"></progress>
        ${scene.thread ?? ''}
        <div class="launchStatus">
          <span id="status" role="status">${ar ? 'جارٍ فتح اللعبة…' : 'Opening game…'}</span>
          <span id="loadPercent" dir="ltr" aria-hidden="true"></span>
        </div>
      </div>
      <a id="loadRetry" href="">${ar ? 'حاول مرة أخرى' : 'Try again'}</a>
    </div>
  </div>`;
}
