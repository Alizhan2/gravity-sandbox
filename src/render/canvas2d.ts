import type { Bodies } from '../physics/bodies';
import { Camera } from './camera';

/** Launch arrow shown while a new star is being dragged out (world units). */
export interface LaunchPreview {
  /** Where the star will be created. */
  x: number;
  y: number;
  /** World point under the cursor: the tip of the arrow. */
  tipX: number;
  tipY: number;
  /** Speed the star gets if released now; 0 means "placed at rest". */
  speed: number;
}

const BACKGROUND = '#05060a';
const STAR_COLOR = '#e8eeff';
const ARROW_COLOR = '#ffcf7a';
/** Radius of a unit-mass star, in CSS pixels. */
const STAR_RADIUS_PX = 2.5;
const MIN_STAR_RADIUS_PX = 1;
const MAX_STAR_RADIUS_PX = 14;
const GHOST_RADIUS_PX = STAR_RADIUS_PX + 2.5;
const ARROW_HEAD_PX = 10;
const LABEL_OFFSET_PX = 16;
const LABEL_FONT = "11px ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace";

export class Canvas2DRenderer {
  readonly camera = new Camera();

  private readonly ctx: CanvasRenderingContext2D;
  /** devicePixelRatio the backing store was last sized for. */
  private dpr = 0;
  /** Canvas size in CSS pixels. */
  private cssWidth = 1;
  private cssHeight = 1;
  /** Backing-store size in device pixels. */
  private pixelWidth = 1;
  private pixelHeight = 1;
  private sizeDirty = true;

  constructor(private readonly canvas: HTMLCanvasElement) {
    // The canvas is never transparent, so let the browser skip blending it.
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is not available in this browser');
    this.ctx = ctx;

    const rect = canvas.getBoundingClientRect();
    this.measure(rect.width, rect.height, null);

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry) return;
      const { width, height } = entry.contentRect;
      this.measure(width, height, entry.devicePixelContentBoxSize?.[0] ?? null);
    });
    try {
      // Reports the exact device-pixel size, and also fires when only
      // devicePixelRatio changes (browser zoom, window moved to another display).
      resizeObserver.observe(canvas, { box: 'device-pixel-content-box' });
    } catch {
      // Safari has no device-pixel-content-box; render() watches the ratio instead.
      resizeObserver.observe(canvas);
    }
  }

  /**
   * Draws one frame.
   *
   * @param lead simulation time elapsed since the last physics step. Bodies are
   *   drawn at x + v·lead so that motion stays smooth when the display rate and
   *   the fixed physics step do not line up. Display only — the state is untouched.
   */
  render(bodies: Bodies, lead: number, launch: LaunchPreview | null): void {
    if (this.sizeDirty || window.devicePixelRatio !== this.dpr) this.applySize();

    this.ctx.fillStyle = BACKGROUND;
    this.ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);

    this.drawStars(bodies, lead);
    if (launch) this.drawLaunch(launch);
  }

  private drawStars(bodies: Bodies, lead: number): void {
    const { ctx, camera } = this;
    const { n, x, y, vx, vy, m } = bodies;
    const maxX = this.cssWidth + MAX_STAR_RADIUS_PX;
    const maxY = this.cssHeight + MAX_STAR_RADIUS_PX;

    // One path, one fill: far cheaper than a fill call per star.
    ctx.fillStyle = STAR_COLOR;
    ctx.beginPath();
    for (let i = 0; i < n; i++) {
      const sx = camera.worldToScreenX(x[i] + vx[i] * lead);
      const sy = camera.worldToScreenY(y[i] + vy[i] * lead);
      if (sx < -MAX_STAR_RADIUS_PX || sx > maxX || sy < -MAX_STAR_RADIUS_PX || sy > maxY) continue;
      // Radius ∝ m^(1/3), as for spheres of equal density: a merged body visibly grows.
      const r = Math.min(MAX_STAR_RADIUS_PX, Math.max(MIN_STAR_RADIUS_PX, STAR_RADIUS_PX * Math.cbrt(m[i])));
      ctx.moveTo(sx + r, sy);
      ctx.arc(sx, sy, r, 0, 2 * Math.PI);
    }
    ctx.fill();
  }

  private drawLaunch(launch: LaunchPreview): void {
    const { ctx, camera } = this;
    const x0 = camera.worldToScreenX(launch.x);
    const y0 = camera.worldToScreenY(launch.y);

    // Ghost of the star about to be created.
    ctx.strokeStyle = ARROW_COLOR;
    ctx.fillStyle = ARROW_COLOR;
    ctx.lineWidth = 1.5;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.arc(x0, y0, GHOST_RADIUS_PX, 0, 2 * Math.PI);
    ctx.stroke();

    if (launch.speed === 0) return;

    const x1 = camera.worldToScreenX(launch.tipX);
    const y1 = camera.worldToScreenY(launch.tipY);
    const length = Math.hypot(x1 - x0, y1 - y0);
    const ux = (x1 - x0) / length;
    const uy = (y1 - y0) / length;
    const head = Math.min(ARROW_HEAD_PX, length);
    // Base of the arrowhead; the shaft stops there so the tip stays sharp.
    const bx = x1 - ux * head;
    const by = y1 - uy * head;
    const halfWidth = 0.4 * head;

    // The shaft runs from the rim of the ghost to the base of the head.
    if (length > GHOST_RADIUS_PX + head) {
      ctx.beginPath();
      ctx.moveTo(x0 + ux * GHOST_RADIUS_PX, y0 + uy * GHOST_RADIUS_PX);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }

    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(bx - uy * halfWidth, by + ux * halfWidth);
    ctx.lineTo(bx + uy * halfWidth, by - ux * halfWidth);
    ctx.closePath();
    ctx.fill();

    // Speed readout just past the tip, so neither the shaft nor the cursor covers it.
    ctx.font = LABEL_FONT;
    ctx.textBaseline = 'middle';
    ctx.textAlign = ux > 0.3 ? 'left' : ux < -0.3 ? 'right' : 'center';
    ctx.fillText(`v = ${launch.speed.toFixed(2)}`, x1 + ux * LABEL_OFFSET_PX, y1 + uy * LABEL_OFFSET_PX);
  }

  /** Records the size the canvas should have; applied at the next render(). */
  private measure(cssWidth: number, cssHeight: number, devicePixels: ResizeObserverSize | null): void {
    const dpr = window.devicePixelRatio;
    this.cssWidth = Math.max(1, cssWidth);
    this.cssHeight = Math.max(1, cssHeight);
    this.pixelWidth = backingStoreSize(cssWidth, dpr, devicePixels?.inlineSize);
    this.pixelHeight = backingStoreSize(cssHeight, dpr, devicePixels?.blockSize);
    this.dpr = dpr;
    this.sizeDirty = true;
    // Pointer input is mapped through the camera, so it must not lag the layout.
    this.camera.setViewport(this.cssWidth, this.cssHeight);
  }

  /**
   * Resizes the backing store to device pixels and sets the context transform
   * so that all drawing is done in CSS pixels. Deferred to render() because
   * resizing a canvas clears it: doing both in the same frame avoids a blank
   * flash while the window is being resized.
   */
  private applySize(): void {
    if (window.devicePixelRatio !== this.dpr) {
      // The ratio changed without a resize notification (window moved to another display).
      this.measure(this.cssWidth, this.cssHeight, null);
    }
    const { canvas } = this;
    if (canvas.width !== this.pixelWidth) canvas.width = this.pixelWidth;
    if (canvas.height !== this.pixelHeight) canvas.height = this.pixelHeight;
    this.ctx.setTransform(this.pixelWidth / this.cssWidth, 0, 0, this.pixelHeight / this.cssHeight, 0, 0);
    this.sizeDirty = false;
  }
}

/**
 * Backing-store length, in device pixels, for a CSS length.
 *
 * Prefers the exact size reported by ResizeObserver: at fractional pixel ratios
 * round(css · dpr) can be one pixel off, and the stretched image looks soft.
 * The exact size is only trusted when it agrees with css · dpr, because DevTools
 * device emulation reports it without the emulated ratio.
 */
function backingStoreSize(css: number, dpr: number, exact: number | undefined): number {
  const estimate = Math.round(css * dpr);
  const size = exact !== undefined && Math.abs(exact - estimate) <= 1 ? exact : estimate;
  return Math.max(1, size);
}
