export type Slot = 'thumb' | 'card' | 'wide' | 'full';

// The named directory is part of the Oblien delivery contract. Legacy
// single-size uploads, external avatars and local object URLs pass through.
export function artworkSources(src: string, slot: Slot) {
  if (slot === 'full' || !src.startsWith('https://')) return { src };
  const path = src.split(/[?#]/, 1)[0]!;
  if (/\/header\/[^/]+$/.test(path)) {
    const compact = src.replace('/header/', '/header_compact/');
    if (slot === 'card' || slot === 'thumb') return { src: compact };
    return { src, srcSet: `${compact} 880w, ${src} 1920w`, sizes: '(max-width: 760px) 100vw, 1100px' };
  }
  if (!/\/game_full\/[^/]+$/.test(path)) return { src };
  const thumb = src.replace('/game_full/', '/game_thumb/');
  const card = src.replace('/game_full/', '/game_card/');
  if (slot === 'thumb') return { src: thumb };
  const sizes =
    slot === 'wide'
      ? '(max-width: 790px) 100vw, (max-width: 1400px) 65vw, 1200px'
      : '(max-width: 600px) 50vw, (max-width: 1100px) 33vw, 380px';
  return { src: card, srcSet: `${thumb} 480w, ${card} 896w, ${src} 1600w`, sizes };
}
