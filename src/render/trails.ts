import { cssColor, type Rgb } from './palette';

/**
 * Fading trails by the classic method: instead of being cleared, the frame is
 * covered with a translucent fill of the background colour, so whatever was
 * drawn before decays towards the background and the oldest part of a path
 * disappears first.
 *
 * The trails live on a layer of their own that is copied onto the screen as
 * the frame's background; stars and the launch arrow are drawn over it fresh
 * every frame, so they are never smeared.
 *
 * Three known pitfalls, and what is done about them:
 *
 * 1. 8-bit residue. The layer stores 8 bits per channel and rounds after every
 *    fill: fading a pixel by a fraction a leaves it unchanged once it is less
 *    than 0.5/a levels above the background, so a plain fade leaves a grey
 *    ghost of every trail for ever. Here every fade is followed, at a fixed
 *    rate per second, by an exact integer subtraction towards the background,
 *
 *      x ← max(x − d, b)  =  |max(x, b + d) − d|       (per channel)
 *
 *    done with two fills that only take maxima and absolute differences
 *    ('lighten', then 'difference'), which round nothing; the same 'lighten'
 *    also catches pixels the translucent fill rounded to just below the
 *    background. The residue is gone
 *    a fraction of a second after the exponential fade has done its part, and
 *    the layer returns exactly to the background colour.
 * 2. Camera motion. A trail is drawn in screen space; after a pan or a zoom it
 *    no longer lies under the path, so the renderer clears the layer when the
 *    view changes and when a new scene is loaded.
 * 3. Display rate. The fade is a function of wall-clock time — a decay
 *    exp(−t/τ) — not of the number of frames, so 60 Hz and 120 Hz displays
 *    show trails of the same length.
 */

/** Time over which a trail fades to 1/e of its brightness, in seconds. */
export const FADE_SECONDS = 0.9;

/**
 * Opacity of a trail where it was just drawn: alpha = 1.2 · N^(−1/5), within
 * these limits. Trails add up where they cross, so a crowd of a thousand needs
 * fainter ones than three bodies alone on a dark sky.
 */
const MIN_TRAIL_ALPHA = 0.3;
const MAX_TRAIL_ALPHA = 0.85;
/** Width of a trail in CSS pixels; scenes of at most FEW_BODIES get bolder ones. */
const TRAIL_WIDTH_PX = 1.25;
const FEW_TRAIL_WIDTH_PX = 1.75;
const FEW_BODIES = 20;

/** Opacity of a fresh trail in a scene of n bodies. */
export function trailAlpha(n: number): number {
  return Math.min(MAX_TRAIL_ALPHA, Math.max(MIN_TRAIL_ALPHA, 1.2 * n ** -0.2));
}

/** Width of the trails in a scene of n bodies, in CSS pixels. */
export function trailWidth(n: number): number {
  return n <= FEW_BODIES ? FEW_TRAIL_WIDTH_PX : TRAIL_WIDTH_PX;
}

/**
 * Smallest exponential fade applied in one go. The 8-bit stuck band is 0.5/a
 * levels wide, so batching small fades into steps of 5 % keeps it at ten
 * levels, which the subtraction below clears in about half a second.
 */
export const MIN_FADE = 0.05;

/** Rate of the exact subtraction, in 8-bit levels per second. */
export const SUBTRACT_LEVELS_PER_SECOND = 20;

/** At most this many levels are subtracted at once (after a long frame). */
const MAX_SUBTRACT = 8;

/**
 * When to fade and by how much: accumulates wall-clock time and hands out an
 * exponential fade and a whole number of levels to subtract whenever enough
 * has built up. Pure arithmetic, so it can be tested without a canvas.
 */
export class FadeSchedule {
  /** Fraction to fade towards the background now (0 = none). */
  fade = 0;
  /** Levels to subtract now (0 = none). */
  subtract = 0;

  private unfaded = 0;
  private levels = 0;

  reset(): void {
    this.unfaded = 0;
    this.levels = 0;
    this.fade = 0;
    this.subtract = 0;
  }

  /** Lets `seconds` of wall-clock time pass; then read `fade` and `subtract`. */
  advance(seconds: number): void {
    this.unfaded += seconds;
    const amount = 1 - Math.exp(-this.unfaded / FADE_SECONDS);
    if (amount >= MIN_FADE) {
      this.fade = amount;
      this.unfaded = 0;
    } else {
      this.fade = 0;
    }

    this.levels += SUBTRACT_LEVELS_PER_SECOND * seconds;
    this.subtract = Math.min(MAX_SUBTRACT, Math.floor(this.levels));
    this.levels -= this.subtract;
    // Nothing can be owed for longer than one batch: a long stall does not build up a debt.
    if (this.levels > MAX_SUBTRACT) this.levels = 0;
  }
}

export class TrailLayer {
  readonly canvas = document.createElement('canvas');
  readonly ctx: CanvasRenderingContext2D;

  private readonly schedule = new FadeSchedule();
  private readonly background: string;
  /** Fill colours of the subtraction for d = 1 … MAX_SUBTRACT levels: b + d and d. */
  private readonly lightenColors: string[] = [];
  private readonly differenceColors: string[] = [];

  constructor(background: Rgb) {
    // Opaque: the layer is the frame's background, and an opaque canvas cannot
    // leave a fringe of partly transparent pixels.
    const ctx = this.canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D is not available in this browser');
    this.ctx = ctx;
    this.background = cssColor(background);
    for (let d = 0; d <= MAX_SUBTRACT; d++) {
      const [r, g, b] = background;
      this.lightenColors.push(cssColor([r + d, g + d, b + d]));
      this.differenceColors.push(cssColor([d, d, d]));
    }
    this.clear();
  }

  /** Matches the main canvas: same backing-store size, drawing in the same CSS pixels. Clears the layer. */
  resize(pixelWidth: number, pixelHeight: number, cssWidth: number, cssHeight: number): void {
    if (this.canvas.width !== pixelWidth) this.canvas.width = pixelWidth;
    if (this.canvas.height !== pixelHeight) this.canvas.height = pixelHeight;
    this.ctx.setTransform(pixelWidth / cssWidth, 0, 0, pixelHeight / cssHeight, 0, 0);
    this.clear();
  }

  /** Back to the plain background. */
  clear(): void {
    this.schedule.reset();
    const { ctx, canvas } = this;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = this.background;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();
  }

  /** Lets `seconds` of wall-clock time pass: the trails decay towards the background. */
  fade(seconds: number): void {
    const { schedule, ctx, canvas } = this;
    schedule.advance(seconds);
    if (schedule.fade === 0 && schedule.subtract === 0) return;
    ctx.save();
    // Whole backing store, in device pixels: no edge row is ever left out.
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (schedule.fade > 0) {
      ctx.globalAlpha = schedule.fade;
      ctx.fillStyle = this.background;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = 1;
    }
    // max(x, b + d), then − d. With d = 0 this is just max(x, b): the
    // translucent fill may round a level *below* the background (Chrome's
    // 8-bit blending does), and this puts such pixels back on it.
    const d = schedule.subtract;
    ctx.globalCompositeOperation = 'lighten';
    ctx.fillStyle = this.lightenColors[d];
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    if (d > 0) {
      ctx.globalCompositeOperation = 'difference';
      ctx.fillStyle = this.differenceColors[d];
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.restore();
  }
}
