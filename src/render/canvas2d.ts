import type { BodyView } from '../physics/bodies';
import { Camera } from './camera';
import { NEUTRAL_STAR, SPEED_BINS, SPEED_COLORS, cssColor, speedBin, type Rgb } from './palette';
import { SpeedScale } from './speedScale';
import { FLARE_SCALE, HALO_RATIO, SpriteAtlas, coreRadius, crowdAlpha, flareAlpha } from './stars';
import { TrailLayer, trailAlpha, trailWidth } from './trails';
import { ViewTracker, type FrameInfo, type ViewOptions } from './view';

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
  /** Mass the star will have. */
  mass: number;
}

/** Background of the sky; the page behind the canvas has the same colour. */
export const BACKGROUND: Rgb = [5, 6, 10];
const BACKGROUND_CSS = cssColor(BACKGROUND);
/** Atlas row of the neutral star colour, after the speed colours. */
const NEUTRAL_ROW = SPEED_BINS;

// Launch arrow.
const ARROW_COLOR = 'rgb(236 241 255 / 0.85)';
const RING_COLOR = 'rgb(236 241 255 / 0.4)';
const LABEL_BACKGROUND = 'rgb(12 14 22 / 0.82)';
const LABEL_BORDER = 'rgb(255 255 255 / 0.14)';
const LABEL_TEXT = 'rgb(236 241 255 / 0.92)';
const LABEL_FONT = "500 11px ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace";
const ARROW_HEAD_PX = 9;
const ARROW_HALF_WIDTH_PX = 3.5;
/** Ring around the star about to be placed, in units of its core radius (and at least this many pixels). */
const RING_CORES = 3;
const MIN_RING_PX = 7;
const LABEL_GAP_PX = 14;
const LABEL_PAD_X = 6;
const LABEL_HEIGHT = 18;

/**
 * Canvas 2D renderer: glowing star sprites drawn additively, coloured by speed,
 * over a layer of fading trails.
 *
 * Per frame, nothing is allocated and no gradient is built: positions go into
 * reused typed arrays, every star is one drawImage from a sprite atlas made
 * once at start-up, and the colours are precomputed strings.
 *
 * While the scene is drawn by the GPU instead, this canvas lies on top of it as
 * a transparent overlay for the launch arrow, see renderOverlay().
 */
export class Canvas2DRenderer implements ViewOptions {
  readonly camera = new Camera();
  /** Stars are coloured by their speed instead of all being warm white. */
  colorBySpeed = true;

  private readonly ctx: CanvasRenderingContext2D;
  private readonly atlas = new SpriteAtlas([...SPEED_COLORS, NEUTRAL_STAR]);
  private readonly speedScale = new SpeedScale();
  /** Trail colour per atlas row. */
  private readonly trailColors = [...SPEED_COLORS, NEUTRAL_STAR].map((color) => cssColor(color));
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

  private readonly view = new ViewTracker(this.camera);
  /** Something is painted on the overlay that has to be wiped. */
  private overlayUsed = true;

  // Screen-space scratch for the visible bodies, reused every frame.
  private visible = 0;
  private px = new Float64Array(0);
  private py = new Float64Array(0);
  /** Screen velocity, in pixels per unit of simulation time (y down). */
  private pvx = new Float64Array(0);
  private pvy = new Float64Array(0);
  /** Sprite radius (end of the halo), in CSS pixels. */
  private pr = new Float64Array(0);
  /** Atlas row: speed bin, or the neutral colour. */
  private row = new Uint8Array(0);
  /** Opacity of the wide glow of heavy stars (0 = none). */
  private flare = new Float64Array(0);
  /** Bodies in the scene this frame (also off screen). */
  private bodyCount = 0;

  // The launch label's text is only rebuilt when the value shown changes.
  private labelSpeed = Number.NaN;
  private labelText = '';
  private labelWidth = 0;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available in this browser');
    this.ctx = ctx;

    const rect = canvas.getBoundingClientRect();
    this.measure(rect.width, rect.height, null);
    this.trails = true;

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
    const layer = new TrailLayer(BACKGROUND);
    layer.resize(this.pixelWidth, this.pixelHeight, this.cssWidth, this.cssHeight);
    this.trailLayer = layer;
    this.view.breakTrails();
  }

  /** A new scene replaces the old one: forget its trails and colour scale; its framing sets the size scale. */
  reset(): void {
    this.trailLayer?.clear();
    this.speedScale.reset();
    this.view.newScene();
  }

  /** Size of the canvas in device pixels, for a canvas that has to match it. */
  get deviceSize(): { width: number; height: number } {
    if (this.sizeDirty || window.devicePixelRatio !== this.dpr) this.applySize();
    return { width: this.pixelWidth, height: this.pixelHeight };
  }

  /** Draws only the launch arrow, on a transparent canvas: the scene is on the canvas below. */
  renderOverlay(launch: LaunchPreview | null): void {
    if (this.sizeDirty || window.devicePixelRatio !== this.dpr) this.applySize();
    if (this.overlayUsed) this.ctx.clearRect(0, 0, this.cssWidth, this.cssHeight);
    this.overlayUsed = launch !== null;
    if (launch) this.drawLaunch(launch);
  }

  /** Draws one frame. */
  render(bodies: BodyView, frame: FrameInfo, launch: LaunchPreview | null): void {
    if (this.sizeDirty || window.devicePixelRatio !== this.dpr) this.applySize();
    this.overlayUsed = true;
    const { wall, span, moved } = this.view.begin(frame);

    if (this.colorBySpeed) this.speedScale.update(bodies, wall);
    this.project(bodies, frame.lead, frame.hasHole ? 1 : 0);

    const { ctx } = this;
    const layer = this.trailLayer;
    if (layer) {
      if (moved) {
        layer.clear();
      } else {
        // Trails keep fading while time stands still: a paused scene is left with its stars only.
        if (wall > 0) layer.fade(wall);
        if (span > 0) this.drawTrailSegments(layer.ctx, span);
      }
      // The layer is the background: it covers every pixel.
      ctx.drawImage(layer.canvas, 0, 0, this.cssWidth, this.cssHeight);
    } else {
      ctx.fillStyle = BACKGROUND_CSS;
      ctx.fillRect(0, 0, this.cssWidth, this.cssHeight);
    }

    this.drawStars();
    if (launch) this.drawLaunch(launch);
  }

  /** Screen position, size, velocity and colour of every body from `first` on that is on screen. */
  private project(bodies: BodyView, lead: number, first: number): void {
    const { camera, colorBySpeed, speedScale } = this;
    const { n, x, y, vx, vy, m } = bodies;
    if (this.px.length < n) {
      const size = Math.max(n, 2 * this.px.length);
      this.px = new Float64Array(size);
      this.py = new Float64Array(size);
      this.pvx = new Float64Array(size);
      this.pvy = new Float64Array(size);
      this.pr = new Float64Array(size);
      this.row = new Uint8Array(size);
      this.flare = new Float64Array(size);
    }
    this.bodyCount = n;
    const sizeScale = HALO_RATIO * this.view.sizeScale;
    const { cssWidth, cssHeight } = this;

    let k = 0;
    for (let i = first; i < n; i++) {
      const sx = camera.worldToScreenX(x[i] + vx[i] * lead);
      const sy = camera.worldToScreenY(y[i] + vy[i] * lead);
      const r = coreRadius(m[i]) * sizeScale;
      const flare = flareAlpha(m[i]);
      // Off screen, halo and all: skipped.
      const reach = flare > 0 ? FLARE_SCALE * r : r;
      if (sx < -reach || sx > cssWidth + reach || sy < -reach || sy > cssHeight + reach) continue;
      this.flare[k] = flare;
      this.px[k] = sx;
      this.py[k] = sy;
      this.pvx[k] = vx[i] * camera.zoom;
      this.pvy[k] = -vy[i] * camera.zoom;
      this.pr[k] = r;
      this.row[k] = colorBySpeed ? speedBin(speedScale.position(Math.hypot(vx[i], vy[i]))) : NEUTRAL_ROW;
      k++;
    }
    this.visible = k;
  }

  /**
   * Every star is one sprite, added onto what is below ('lighter'): where
   * halos overlap the light adds up, as it does on a photograph, and a dense
   * cluster core glows instead of being painted over star by star.
   */
  private drawStars(): void {
    const { ctx, visible, px, py, pr, row, flare, atlas } = this;
    const dpr = this.pixelWidth / this.cssWidth;
    ctx.globalCompositeOperation = 'lighter';
    // Wide glows of the heavy stars first; only a handful of bodies have one.
    for (let k = 0; k < visible; k++) {
      if (flare[k] === 0) continue;
      ctx.globalAlpha = flare[k];
      atlas.draw(ctx, row[k], px[k], py[k], FLARE_SCALE * pr[k], dpr);
    }
    ctx.globalAlpha = crowdAlpha(this.bodyCount);
    for (let k = 0; k < visible; k++) atlas.draw(ctx, row[k], px[k], py[k], pr[k], dpr);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
  }

  /**
   * Draws, for every star, the path it covered during the last `span` units of
   * simulation time as a straight segment ending at its position now:
   *
   *   from  r − v · span   to  r
   *
   * Straight because the velocity is all a frame knows; over one frame the arc
   * is indistinguishable from it, and no per-body history has to be kept (body
   * indices change when bodies merge). One path per colour; drawn additively,
   * with flat caps so that consecutive segments do not double up where they meet.
   */
  private drawTrailSegments(ctx: CanvasRenderingContext2D, span: number): void {
    const { visible, px, py, pvx, pvy, row } = this;
    const n = this.bodyCount;
    ctx.lineWidth = trailWidth(n);
    ctx.lineCap = 'butt';
    ctx.globalAlpha = trailAlpha(n);
    ctx.globalCompositeOperation = 'lighter';
    const first = this.colorBySpeed ? 0 : NEUTRAL_ROW;
    const last = this.colorBySpeed ? SPEED_BINS - 1 : NEUTRAL_ROW;
    for (let c = first; c <= last; c++) {
      ctx.strokeStyle = this.trailColors[c];
      ctx.beginPath();
      let any = false;
      for (let k = 0; k < visible; k++) {
        if (row[k] !== c) continue;
        ctx.moveTo(px[k] - pvx[k] * span, py[k] - pvy[k] * span);
        ctx.lineTo(px[k], py[k]);
        any = true;
      }
      if (any) ctx.stroke();
    }
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
  }

  /** The star about to be placed, the velocity it will get as an arrow, and its speed. */
  private drawLaunch(launch: LaunchPreview): void {
    const { ctx, camera } = this;
    const x0 = camera.worldToScreenX(launch.x);
    const y0 = camera.worldToScreenY(launch.y);
    const core = coreRadius(launch.mass) * this.view.sizeScale;
    const ring = Math.max(MIN_RING_PX, RING_CORES * core);

    // The star itself, as it will look, inside a thin ring.
    const dpr = this.pixelWidth / this.cssWidth;
    ctx.globalCompositeOperation = 'lighter';
    const flare = flareAlpha(launch.mass);
    if (flare > 0) {
      ctx.globalAlpha = flare;
      this.atlas.draw(ctx, NEUTRAL_ROW, x0, y0, FLARE_SCALE * HALO_RATIO * core, dpr);
      ctx.globalAlpha = 1;
    }
    this.atlas.draw(ctx, NEUTRAL_ROW, x0, y0, HALO_RATIO * core, dpr);
    ctx.globalCompositeOperation = 'source-over';
    ctx.lineWidth = 1;
    ctx.strokeStyle = RING_COLOR;
    ctx.beginPath();
    ctx.arc(x0, y0, ring, 0, 2 * Math.PI);
    ctx.stroke();

    if (launch.speed === 0) return;

    const x1 = camera.worldToScreenX(launch.tipX);
    const y1 = camera.worldToScreenY(launch.tipY);
    const length = Math.hypot(x1 - x0, y1 - y0);
    const ux = (x1 - x0) / length;
    const uy = (y1 - y0) / length;
    const head = Math.min(ARROW_HEAD_PX, length);
    const halfWidth = (ARROW_HALF_WIDTH_PX * head) / ARROW_HEAD_PX;
    // Base of the arrowhead; the shaft stops there so the tip stays sharp.
    const bx = x1 - ux * head;
    const by = y1 - uy * head;

    ctx.strokeStyle = ARROW_COLOR;
    ctx.fillStyle = ARROW_COLOR;
    ctx.lineWidth = 1.25;
    ctx.lineCap = 'round';
    // The shaft runs from the ring to the base of the head.
    if (length > ring + head) {
      ctx.beginPath();
      ctx.moveTo(x0 + ux * ring, y0 + uy * ring);
      ctx.lineTo(bx, by);
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(bx - uy * halfWidth, by + ux * halfWidth);
    ctx.lineTo(bx + uy * halfWidth, by - ux * halfWidth);
    ctx.closePath();
    ctx.fill();

    this.drawSpeedLabel(launch.speed, x1 + ux * LABEL_GAP_PX, y1 + uy * LABEL_GAP_PX, ux, uy);
  }

  /** Speed readout in a small pill just past the arrow's tip, so neither the shaft nor the cursor covers it. */
  private drawSpeedLabel(speed: number, ax: number, ay: number, ux: number, uy: number): void {
    const { ctx } = this;
    ctx.font = LABEL_FONT;
    const shown = Math.round(speed * 100);
    if (shown !== this.labelSpeed) {
      this.labelSpeed = shown;
      this.labelText = `v ${(shown / 100).toFixed(2)}`;
      this.labelWidth = ctx.measureText(this.labelText).width;
    }
    const width = this.labelWidth + 2 * LABEL_PAD_X;
    // The pill extends away from the tip in the arrow's direction.
    const left = ax - width / 2 + (ux * width) / 2;
    const top = ay - LABEL_HEIGHT / 2 + (uy * LABEL_HEIGHT) / 2;
    const x = Math.round(left) + 0.5;
    const y = Math.round(top) + 0.5;
    ctx.beginPath();
    ctx.roundRect(x, y, Math.round(width), LABEL_HEIGHT, LABEL_HEIGHT / 2);
    ctx.fillStyle = LABEL_BACKGROUND;
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = LABEL_BORDER;
    ctx.stroke();
    ctx.fillStyle = LABEL_TEXT;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(this.labelText, x + Math.round(width) / 2, y + LABEL_HEIGHT / 2 + 0.5);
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
