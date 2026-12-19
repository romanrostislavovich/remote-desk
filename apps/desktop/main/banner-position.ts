export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Top center of the work area. */
export function initialBannerBounds(area: Rect, size: { width: number; height: number }): Rect {
  const width = Math.min(size.width, area.width);
  return { x: area.x + Math.round((area.width - width) / 2), y: area.y, width, ...heightOf(size) };
}

/** The banner can be moved along the top edge but never off the screen. */
export function clampBanner(bounds: Rect, area: Rect): Rect {
  const maxX = area.x + area.width - bounds.width;
  return { ...bounds, x: Math.max(area.x, Math.min(bounds.x, maxX)), y: area.y };
}

const heightOf = (size: { height: number }): { height: number } => ({ height: size.height });
