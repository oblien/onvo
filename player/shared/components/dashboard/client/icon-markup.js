let sequence = 0

// Only catalog values can reach an asset URL. Each instance needs its own
// mask so a hidden dialog or a removed feed item can't hide another icon.
export function maskMarkup(id, [src, x, y, width, height], cls = '') {
  const mask = 'png-ui-' + ++sequence
  const classes = String(cls).replace(/[^\w -]/g, '')
  return `<svg aria-hidden="true" focusable="false" class="${classes}" data-icon="${id}" viewBox="0 0 24 24"><defs><mask id="${mask}" x="0" y="0" width="24" height="24" maskUnits="userSpaceOnUse" style="mask-type:alpha"><image href="${src}" x="${x}" y="${y}" width="${width}" height="${height}"/></mask></defs><rect width="24" height="24" style="fill:currentColor;stroke:none" mask="url(#${mask})"/></svg>`
}
