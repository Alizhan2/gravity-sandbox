/**
 * Fading trails: an extra canvas of the same size as the view that the stars'
 * paths are drawn onto. Each frame the old content is faded a little, so the
 * oldest part of a path disappears first.
 *
 * It lives apart from the main canvas so that the trails can stand still while
 * the simulation is paused, and so that the launch arrow and the stars are
 * never smeared.
 */

/** Time over which a trail fades to 1/e of its brightness, in wall-clock seconds. */
const FADE_SECONDS = 1.5;

/**
 * Smallest fade applied in one go. The canvas stores 8 bits per channel and
 * rounds after every fade: a fade of 1 % leaves dim pixels (below ~50 of 255)
 * unchanged for ever, so they would never disappear. At 8 % the stuck level is
 * below 2 %, invisible against the background.
 */
const MIN_FADE = 0.08;

export class TrailLayer {
  readonly canvas = document.createElement('canvas');
  readonly ctx: CanvasRenderingContext2D;

  /** Time that has passed since the last fade, in seconds. */
  private unfaded = 0;

  constructor() {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available in this browser');
    this.ctx = ctx;
  }

  /** Matches the main canvas: same backing-store size, drawing in the same CSS pixels. */
  resize(pixelWidth: number, pixelHeight: number, cssWidth: number, cssHeight: number): void {
    this.canvas.width = pixelWidth;
    this.canvas.height = pixelHeight;
    this.ctx.setTransform(pixelWidth / cssWidth, 0, 0, pixelHeight / cssHeight, 0, 0);
  }

  clear(): void {
    this.unfaded = 0;
    this.ctx.save();
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.restore();
  }

  /**
   * Lets `seconds` of wall-clock time pass: the opacity of everything on the
   * layer decays as exp(−t/τ). The fade is applied in steps of at least MIN_FADE.
   */
  fade(seconds: number, cssWidth: number, cssHeight: number): void {
    this.unfaded += seconds;
    const amount = 1 - Math.exp(-this.unfaded / FADE_SECONDS);
    if (amount < MIN_FADE) return;
    this.unfaded = 0;
    const { ctx } = this;
    ctx.globalCompositeOperation = 'destination-out';
    ctx.fillStyle = `rgb(0 0 0 / ${amount})`;
    ctx.fillRect(0, 0, cssWidth, cssHeight);
    ctx.globalCompositeOperation = 'source-over';
  }
}
