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
   * Centres the view on the origin and zooms so that the circle of `radius`
   * world units about it fills the shorter side of the viewport.
   */
  fit(radius: number): void {
    this.cx = 0;
    this.cy = 0;
    this.zoom = Math.min(this.width, this.height) / (2 * radius);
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
}
