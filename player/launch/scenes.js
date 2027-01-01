import opening from './styles/opening.css';
import portal from './styles/portal.css';
import strip from './styles/strip.css';
import cards from './styles/cards.css';
import name from './styles/name.css';
import mosaic from './styles/mosaic.css';
import blinds from './styles/blinds.css';
import cinema from './styles/cinema.css';
import rise from './styles/rise.css';
import quiet from './styles/quiet.css';

const list = (length, draw) => Array.from({ length }, (_, i) => draw(i)).join('');
const drift = (art) => '<div class="launchDrift">' + art + '</div>';
const thread = '<div class="launchThread"></div>';
const window = ({ colors, art }) => colors + '<div class="launchShade"></div>' +
  '<div class="launchWindow"><div class="launchPane"><div class="launchLens"><div class="launchLook">' +
  drift(art) + '</div></div></div><svg class="launchLine"><rect/><rect pathLength="100"/></svg></div>';
// Tiles in an order that looks like none, and is the same every time.
const TILES = 60;
const chance = (i) => Math.abs(Math.sin((i + 1) * 12.9898) * 43758.5453) % 1;
const order = Array.from({ length: TILES }, (_, i) => i).sort((a, b) => chance(a) - chance(b));
const tile = (i) => '<i style="--t:' + ((order.indexOf(i) + 4) / (TILES + 6)).toFixed(3) + '"></i>';

/**
 * The ten loading screens. Each brings its own style, and only the one that is shown goes into the page.
 * art: one picture, eager, and copy the same once more. pictures(places): more of them, which the stage only loads when there is time.
 * steps: how far the places go to each side when they move on by themselves.
 */
export const scenes = {
  strip: {
    css: strip,
    thread,
    steps: { from: 2, to: -2, every: 1700 },
    draw: ({ colors, pictures }) => colors + '<div class="launchShade"></div><div class="launchStrip">' +
      pictures([-2, -1, 0, 1, 2]) + '</div>',
  },
  name: { css: name, light: true, artless: true, draw: () => '' },
  window: { css: opening, draw: window },
  portal: { css: opening + portal, round: true, draw: window },
  cards: {
    css: cards,
    thread,
    steps: { from: 3, to: -1, every: 1500 },
    draw: ({ colors, pictures }) => colors + '<div class="launchShade"></div><div class="launchDeck">' +
      pictures([0, 1, 2, 3]) + '</div>',
  },
  mosaic: {
    css: mosaic,
    draw: ({ art }) => drift(art) + '<div class="launchTiles">' + list(TILES, tile) + '</div><div class="launchShade"></div>',
  },
  blinds: {
    css: blinds,
    draw: ({ art, copy }) => '<div class="launchBlinds">' +
      list(7, (i) => '<div style="--i:' + i + ';--way:' + (i % 2 ? 1 : -1) + '">' + (i ? copy : art) + '</div>') +
      '</div><div class="launchShade"></div>',
  },
  cinema: {
    css: cinema,
    thread,
    draw: ({ art, colors }) => drift(art) + colors + '<div class="launchShade"></div><div class="launchBar"></div><div class="launchBar"></div>',
  },
  rise: {
    css: rise,
    artless: true,
    twin: true,
    draw: ({ title }) => '<div class="launchTwin"><span>' + title + '</span></div><div class="launchRise">' +
      '<svg viewBox="0 0 200 10" preserveAspectRatio="none"><path d="M0 10V5q12.500-6 25 0t25 0t25 0t25 0t25 0t25 0t25 0t25 0V10Z"/></svg>' +
      '<div class="launchTwin"><span>' + title + '</span></div></div>',
  },
  quiet: {
    css: quiet,
    thread,
    tile: true,
    draw: ({ colors }) => colors + '<div class="launchShade"></div>',
  },
};
