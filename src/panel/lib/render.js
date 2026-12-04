/* Drawing frames out of the sheet. */

/**
 * Draw one frame's sprite with its full-frame box's top-left at (x, y).
 * Rotated atlas frames are stored turned 90° clockwise; they are turned back here.
 */
export function drawFrame(g, sheet, f, x, y) {
  const dx = x + f.ox;
  const dy = y + f.oy;
  if (f.rotated) {
    g.save();
    g.translate(dx, dy + f.h);
    g.rotate(-Math.PI / 2);
    g.drawImage(sheet, f.sx, f.sy, f.sw, f.sh, 0, 0, f.sw, f.sh);
    g.restore();
  } else {
    g.drawImage(sheet, f.sx, f.sy, f.sw, f.sh, dx, dy, f.sw, f.sh);
  }
}

/** Fit a frame into a square thumbnail canvas (whole-pixel steps when enlarging). */
export function drawThumb(canvas, sheet, f, box = 56) {
  let k = Math.min(box / f.fw, box / f.fh);
  if (k >= 1) k = Math.floor(k);
  canvas.width = Math.max(1, Math.round(f.fw * k));
  canvas.height = Math.max(1, Math.round(f.fh * k));
  const g = canvas.getContext('2d');
  g.imageSmoothingEnabled = k < 1;
  g.imageSmoothingQuality = 'high';
  g.save();
  g.scale(k, k);
  drawFrame(g, sheet, f, 0, 0);
  g.restore();
}
