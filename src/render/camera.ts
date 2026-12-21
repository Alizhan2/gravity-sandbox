/**
 * 2D camera: maps world coordinates (dimensionless N-body length units, y up)
 * to screen coordinates (CSS pixels from the canvas' top-left corner, y down).
 *
 *   sx = width/2  + (x − cx) · zoom
 *   sy = height/2 − (y − cy) · zoom
 *
 * The world point (cx, cy) is always drawn at the centre of the viewport.
 * Transforms are scalar on purpose: they run per body, per frame, and must not
 * allocate.
 */

/** Initial zoom: CSS pixels per world length unit. */
export const DEFAULT_ZOOM = 200;

/**
 * Zoom limits, in CSS pixels per world unit. At the lower end a unit-mass
 * cluster is a speck; at the upper end the smallest softening length the panel
 * offers (1e-3) is still tens of pixels across. Both keep every coordinate far
 * from the range where double precision starts to lose pixels.
 */
export const MIN_ZOOM = 0.02;
export const MAX_ZOOM = 50_000;

/** The view centre is kept within this distance of the origin, in world units. */
const MAX_CENTER = 1e6;

export class Camera {
  /** World point shown at the centre of the viewport. */
  cx = 0;
  cy = 0;
  /** CSS pixels per world length unit. */
  zoom = DEFAULT_ZOOM;
  /** Viewport size in CSS pixels. */
  width = 1;
  height = 1;

  setViewport(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }

  /**
   * Centres the view on (x, y) and zooms so that the circle of `radius` world
   * units about it fills the shorter side of the viewport.
   */
  frame(x: number, y: number, radius: number): void {
    this.cx = x;
    this.cy = y;
    this.zoom = clampZoom(Math.min(this.width, this.height) / (2 * radius));
    this.clampCenter();
  }

  /** Centres the view on the origin; see frame(). */
  fit(radius: number): void {
    this.frame(0, 0, radius);
  }

  /**
   * Multiplies the zoom by `factor` about the screen point (sx, sy): the world
   * point under that pixel stays under it. With w the world point there,
   *
   *   sx = W/2 + (w − c) · z   must hold before and after,
   *
   * so the new centre is c' = w − (sx − W/2) / z', with z' the new zoom.
   */
  zoomAt(sx: number, sy: number, factor: number): void {
    const wx = this.screenToWorldX(sx);
    const wy = this.screenToWorldY(sy);
    this.zoom = clampZoom(this.zoom * factor);
    this.cx = wx - (sx - 0.5 * this.width) / this.zoom;
    this.cy = wy + (sy - 0.5 * this.height) / this.zoom;
    this.clampCenter();
  }

  /** Moves the view so that the world follows a drag of (dx, dy) screen pixels. */
  panBy(dx: number, dy: number): void {
    this.cx -= dx / this.zoom;
    this.cy += dy / this.zoom;
    this.clampCenter();
  }

  worldToScreenX(x: number): number {
    return 0.5 * this.width + (x - this.cx) * this.zoom;
  }

  worldToScreenY(y: number): number {
    return 0.5 * this.height - (y - this.cy) * this.zoom;
  }

  screenToWorldX(sx: number): number {
    return this.cx + (sx - 0.5 * this.width) / this.zoom;
  }

  screenToWorldY(sy: number): number {
    return this.cy - (sy - 0.5 * this.height) / this.zoom;
  }

  private clampCenter(): void {
    this.cx = Math.min(MAX_CENTER, Math.max(-MAX_CENTER, this.cx));
    this.cy = Math.min(MAX_CENTER, Math.max(-MAX_CENTER, this.cy));
  }
}

function clampZoom(zoom: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
}
