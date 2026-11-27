/**
 * Geometry and scale maths for the measurement viewport.
 *
 * These functions are deliberately pure so the mapping between screen space,
 * camera pixels and millimetres can be verified without a browser or a camera.
 * Every reading the UI shows is derived from them.
 */

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

/**
 * Rect a video frame occupies when fitted inside a pane with `object-contain`:
 * the whole frame is visible and the leftover space is letterboxed.
 */
export function computeContainRect(pane: Size, video: Size): Rect {
  if (!pane.width || !pane.height || !video.width || !video.height) {
    return { x: 0, y: 0, width: pane.width || 0, height: pane.height || 0 };
  }

  const videoAspect = video.width / video.height;
  const paneAspect = pane.width / pane.height;

  let width: number;
  let height: number;
  if (videoAspect > paneAspect) {
    width = pane.width;
    height = pane.width / videoAspect;
  } else {
    height = pane.height;
    width = pane.height * videoAspect;
  }

  return {
    x: (pane.width - width) / 2,
    y: (pane.height - height) / 2,
    width,
    height,
  };
}

/**
 * On-screen rect of the frame after a centred CSS scale, which is how software
 * zoom is rendered. Hardware zoom needs no correction: it happens in the sensor
 * pixels, so the frame rect does not move.
 */
export function applyZoom(rect: Rect, scale: number): Rect {
  const width = rect.width * scale;
  const height = rect.height * scale;
  return {
    x: rect.x + (rect.width - width) / 2,
    y: rect.y + (rect.height - height) / 2,
    width,
    height,
  };
}

/**
 * Clamps software pan offsets (in screen pixels) so a zoomed frame can reach
 * every edge of the sensor image without drifting past its borders.
 */
export function clampPan(baseRect: Rect, scale: number, panX: number, panY: number): Point {
  if (scale <= 1 || baseRect.width <= 0 || baseRect.height <= 0) {
    return { x: 0, y: 0 };
  }
  const maxX = ((scale - 1) * baseRect.width) / 2;
  const maxY = ((scale - 1) * baseRect.height) / 2;
  return {
    x: Math.max(-maxX, Math.min(maxX, panX)),
    y: Math.max(-maxY, Math.min(maxY, panY)),
  };
}

/**
 * On-screen rect of the frame after centred software zoom and clamped pan.
 */
export function applyZoomAndPan(rect: Rect, scale: number, panX = 0, panY = 0): Rect {
  const zoomed = applyZoom(rect, scale);
  const clamped = clampPan(rect, scale, panX, panY);
  return {
    x: zoomed.x + clamped.x,
    y: zoomed.y + clamped.y,
    width: zoomed.width,
    height: zoomed.height,
  };
}

/**
 * Screen coordinates to a percentage position inside the frame.
 * `pane` is the viewport rect in the same coordinate space.
 */
export function percentFromScreen(clientX: number, clientY: number, pane: Rect, frame: Rect): Point {
  return {
    x: ((clientX - pane.x - frame.x) / frame.width) * 100,
    y: ((clientY - pane.y - frame.y) / frame.height) * 100,
  };
}

/**
 * Screen coordinates to sensor-frame percentage `[0..100]`, accounting for
 * optical horizontal/vertical flip on C-mount stereo microscopes.
 */
export function percentFromScreenTransformed(
  clientX: number,
  clientY: number,
  pane: Rect,
  frame: Rect,
  flipH = false,
  flipV = false,
): Point {
  const raw = percentFromScreen(clientX, clientY, pane, frame);
  return {
    x: flipH ? 100 - raw.x : raw.x,
    y: flipV ? 100 - raw.y : raw.y,
  };
}

/**
 * Sensor-frame percentage `[0..100]` back to viewport-local pixel coordinates,
 * inverse of `percentFromScreenTransformed`.
 */
export function screenFromPercentTransformed(
  percentX: number,
  percentY: number,
  frame: Rect,
  flipH = false,
  flipV = false,
): Point {
  const visualPercentX = flipH ? 100 - percentX : percentX;
  const visualPercentY = flipV ? 100 - percentY : percentY;
  return {
    x: frame.x + (visualPercentX / 100) * frame.width,
    y: frame.y + (visualPercentY / 100) * frame.height,
  };
}

/** Percentage position inside the frame to camera pixels. */
export function nativeFromPercent(percent: number, dimension: number): number {
  return (percent / 100) * dimension;
}

/** Frame percentage to millimetres, using the calibrated scale. */
export function mmFromPercent(percent: number, dimension: number, pxPerMm: number): number {
  return nativeFromPercent(percent, dimension) / pxPerMm;
}

/** Millimetres to frame percentage, the inverse of `mmFromPercent`. */
export function percentFromMm(mm: number, dimension: number, pxPerMm: number): number {
  return ((mm * pxPerMm) / dimension) * 100;
}

/**
 * Scale from a known length: two marked points and the real distance between
 * them. Returns null rather than a misleading number when the input is unusable.
 */
export function computePxPerMm(a: Point, b: Point, knownMm: number): number | null {
  if (!isFinite(knownMm) || knownMm <= 0) return null;
  const distance = Math.hypot(b.x - a.x, b.y - a.y);
  if (!isFinite(distance) || distance <= 0) return null;
  return distance / knownMm;
}

/** How many screen pixels one millimetre covers, for grids and scale bars. */
export function screenPxPerMm(pxPerMm: number, frameWidth: number, videoWidth: number): number {
  return pxPerMm * (frameWidth / Math.max(1, videoWidth));
}
