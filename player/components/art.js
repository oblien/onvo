/** The colors of a picture: a few of its pixels, which the browser draws large. Soft without a filter. */
export function softColors(canvas, image) {
  canvas.width = 8;
  canvas.height = 6;
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, 8, 6);
}
