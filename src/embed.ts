export interface GameDomain {
  id: string;
  domain: string;
  source: 'store' | 'link';
  verified: boolean;
  txt: { name: string; value: string };
}

function escape(text: string) {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

/** A static HTTPS landing document. The ONVO origin handles playback and login. */
export function gameSiteDocument(binding: GameDomain, title: string) {
  if (!binding.verified || !/^[a-f0-9]{48}$/.test(binding.id)) throw Error('Verify the game domain first');
  const label = escape(title);
  return '<!doctype html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">' +
    '<meta name="referrer" content="no-referrer">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; frame-src https://onvo.me; style-src \'unsafe-inline\'; base-uri \'none\'">' +
    '<title>' + label + '</title><style>body{margin:0;background:#000}iframe{display:block;width:100%;height:100vh;height:100dvh;border:0}</style>' +
    '</head><body><iframe title="' + label + '" src="https://onvo.me/embed/' + binding.id +
    '" referrerpolicy="no-referrer" allow="fullscreen; autoplay; gamepad" allowfullscreen></iframe></body></html>';
}
