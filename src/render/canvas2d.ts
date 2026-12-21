import type { Bodies } from '../physics/bodies';
import { Camera } from './camera';
import { SPEED_BINS, SPEED_PALETTE, STAR_COLOR, speedBin } from './palette';
import { TrailLayer } from './trails';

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

/** What the renderer needs to know about the frame, besides the bodies. */
export interface FrameInfo {
  /** requestAnimationFrame timestamp, in milliseconds. */
  now: number;
  /** Simulation time being shown, including the extrapolated `lead`. */
  time: number;
  /**
   * Simulation time elapsed since the last physics step. Bodies are drawn at
   * x + v·lead so that motion stays smooth when the display rate and the fixed
   * physics step do not line up. Display only — the state is untouched.
   */
  lead: number;
}

const BACKGROUND = '#05060a';
const ARROW_COLOR = '#ffcf7a';
/** Radius of a unit-mass star, in CSS pixels. */
const STAR_RADIUS_PX = 2.5;
const MIN_STAR_RADIUS_PX = 1;
const MAX_STAR_RADIUS_PX = 14;
const GHOST_RADIUS_PX = STAR_RADIUS_PX + 2.5;
const ARROW_HEAD_PX = 10;
const LABEL_OFFSET_PX = 16;
/** A frame that shows more simulation time than this (a stall, a scene change) draws no trail segment. */
const MAX_TRAIL_SPAN = 0.5;
/** Longest wall-clock interval one frame may fade the trails by, in seconds. */
const MAX_FADE_SECONDS = 0.1;
const TRAIL_ALPHA = 0.6;
/** Time constant with which the colour scale follows the rms speed, in seconds. */
const SPEED_SCALE_SECONDS = 0.5;
const LABEL_FONT = "11px ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace";

export class Canvas2DRenderer {
  readonly camera = new Camera();
  /** Stars are coloured by their speed instead of all being white. */
  colorBySpeed = false;

  private readonly ctx: CanvasRenderingContext2D;
  private trailLayer: TrailLayer | null = null;
  /** devicePixelRatio the backing store was last sized for. */
  private dpr = 0;
  /** Canvas size in CSS pixels. */
  private cssWidth = 1;
  private cssHeight = 1;
  /** Backing-store size in device pixels. */
  private pixelWidth = 1;
  private pixelHeight = 1;
  private sizeDirty = true;

  // Previous frame, to tell how much simulation and wall-clock time a frame covers.
  private lastTime = Number.NaN;
  private lastNow = Number.NaN;
  /** Camera state the trails were drawn under: they are meaningless after it changes. */
  private view = { cx: Number.NaN, cy: Number.NaN, zoom: Number.NaN, width: 0, height: 0 };
  /** Speed that sits in the middle of the colour ramp; follows the rms speed smoothly. */
  private speedScale = Number.NaN;

  // Screen-space scratch for the visible bodies, reused every frame.
  private visible = 0;
  private px = new Float64Array(0);
  private py = new Float64Array(0);
  /** Screen velocity, in pixels per unit of simulation time (y down). */
  private pvx = new Float64Array(0);
  private pvy = new Float64Array(0);
  private pr = new Float64Array(0);
  private bin = new Uint8Array(0);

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

  /** Whether the paths of the stars are drawn as fading trails. */
  get trails(): boolean {
    return this.trailLayer !== null;
  }

  set trails(on: boolean) {
    if (on === this.trails) return;
    if (!on) {
      this.trailLayer = null;
      return;
    }
    const layer = new TrailLayer();
    layer.resize(this.pixelWidth, this.pixelHeight, this.cssWidth, this.cssHeight);
    this.trailLayer = layer;
    this.lastTime = Number.NaN;
  }

  /** A new scene replaces the old one: forget its trails and colour scale. */
  reset(): void {
    this.trailLayer?.clear();
    this.speedScale = Number.NaN;
    this.lastTime = Number.NaN;
  }

  /** Draws one frame. */
  render(bodies: Bodies, frame: FrameInfo, launch: LaunchPreview | null): void {
    if (this.sizeDirty || window.devicePixelRatio !== this.dpr) this.applySize();

    const wall = Math.min((frame.now - this.lastNow) / 1000, MAX_FADE_SECONDS);
    const span = frame.time - this.lastTime;
    this.lastNow = frame.now;
    this.lastTime = frame.time;

    this.ctx.fillStyle = BACKGROUND;
    this.ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);

    if (this.colorBySpeed) this.followSpeedScale(bodies, wall);
    this.project(bodies, frame.lead);

    const layer = this.trailLayer;
    if (layer) {
      if (this.cameraMoved()) {
        layer.clear();
      } else if (span > 0 && span < MAX_TRAIL_SPAN && wall > 0) {
        layer.fade(wall, this.cssWidth, this.cssHeight);
        this.drawTrailSegments(layer.ctx, span);
      }
      this.ctx.drawImage(layer.canvas, 0, 0, this.cssWidth, this.cssHeight);
    }

    this.drawStars();
    if (launch) this.drawLaunch(launch);
  }

  /** True once after the view has changed (pan, zoom, resize): trails drawn before it no longer line up. */
  private cameraMoved(): boolean {
    const { camera, view } = this;
    const moved =
      camera.cx !== view.cx ||
      camera.cy !== view.cy ||
      camera.zoom !== view.zoom ||
      camera.width !== view.width ||
      camera.height !== view.height;
    if (moved) {
      view.cx = camera.cx;
      view.cy = camera.cy;
      view.zoom = camera.zoom;
      view.width = camera.width;
      view.height = camera.height;
    }
    return moved;
  }

  /** Eases the colour scale towards the rms speed v_rms = √(Σ v² / n). */
  private followSpeedScale(bodies: Bodies, wall: number): void {
    const { n, vx, vy } = bodies;
    if (n === 0) return;
    let sum = 0;
    for (let i = 0; i < n; i++) sum += vx[i] * vx[i] + vy[i] * vy[i];
    const rms = Math.sqrt(sum / n);
    this.speedScale = Number.isNaN(this.speedScale)
      ? rms
      : this.speedScale + (1 - Math.exp(-(wall || 0) / SPEED_SCALE_SECONDS)) * (rms - this.speedScale);
  }

  /** Screen position, size, velocity and colour bin of every body that is on screen. */
  private project(bodies: Bodies, lead: number): void {
    const { camera, colorBySpeed, speedScale } = this;
    const { n, x, y, vx, vy, m } = bodies;
    if (this.px.length < n) {
      const size = Math.max(n, 2 * this.px.length);
      this.px = new Float64Array(size);
      this.py = new Float64Array(size);
      this.pvx = new Float64Array(size);
      this.pvy = new Float64Array(size);
      this.pr = new Float64Array(size);
      this.bin = new Uint8Array(size);
    }
    const maxX = this.cssWidth + MAX_STAR_RADIUS_PX;
    const maxY = this.cssHeight + MAX_STAR_RADIUS_PX;

    let k = 0;
    for (let i = 0; i < n; i++) {
      const sx = camera.worldToScreenX(x[i] + vx[i] * lead);
      const sy = camera.worldToScreenY(y[i] + vy[i] * lead);
      if (sx < -MAX_STAR_RADIUS_PX || sx > maxX || sy < -MAX_STAR_RADIUS_PX || sy > maxY) continue;
      this.px[k] = sx;
      this.py[k] = sy;
      this.pvx[k] = vx[i] * camera.zoom;
      this.pvy[k] = -vy[i] * camera.zoom;
      // Radius ∝ m^(1/3), as for spheres of equal density: a merged body visibly grows.
      this.pr[k] = Math.min(MAX_STAR_RADIUS_PX, Math.max(MIN_STAR_RADIUS_PX, STAR_RADIUS_PX * Math.cbrt(m[i])));
      this.bin[k] = colorBySpeed ? speedBin(Math.hypot(vx[i], vy[i]), speedScale) : 0;
      k++;
    }
    this.visible = k;
  }

  /** One fill (or stroke) per colour: far cheaper than a draw call per star. */
  private drawStars(): void {
    const { ctx, visible, px, py, pr, bin } = this;
    const colors = this.colorBySpeed ? SPEED_BINS : 1;
    for (let c = 0; c < colors; c++) {
      ctx.fillStyle = this.colorBySpeed ? SPEED_PALETTE[c] : STAR_COLOR;
      ctx.beginPath();
      for (let k = 0; k < visible; k++) {
        if (bin[k] !== c) continue;
        ctx.moveTo(px[k] + pr[k], py[k]);
        ctx.arc(px[k], py[k], pr[k], 0, 2 * Math.PI);
      }
      ctx.fill();
    }
  }

  /**
   * Draws, for every star, the path it covered during the last `span` units of
   * simulation time as a straight segment ending at its position now:
   *
   *   from  r − v · span   to  r
   *
   * Straight because the velocity is all a frame knows; over one frame the arc
   * is indistinguishable from it, and no per-body history has to be kept (body
   * indices change when bodies merge).
   */
  private drawTrailSegments(ctx: CanvasRenderingContext2D, span: number): void {
    const { visible, px, py, pvx, pvy, bin } = this;
    const colors = this.colorBySpeed ? SPEED_BINS : 1;
    ctx.lineWidth = 1;
    ctx.lineCap = 'round';
    ctx.globalAlpha = TRAIL_ALPHA;
    for (let c = 0; c < colors; c++) {
      ctx.strokeStyle = this.colorBySpeed ? SPEED_PALETTE[c] : STAR_COLOR;
      ctx.beginPath();
      for (let k = 0; k < visible; k++) {
        if (bin[k] !== c) continue;
        ctx.moveTo(px[k] - pvx[k] * span, py[k] - pvy[k] * span);
        ctx.lineTo(px[k], py[k]);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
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
    this.trailLayer?.resize(this.pixelWidth, this.pixelHeight, this.cssWidth, this.cssHeight);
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
