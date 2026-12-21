import type { Rgb } from './palette';

/**
 * How big a star is drawn, and the glow sprites it is drawn with.
 *
 * SIZE. A star is a bright core plus a wide, faint halo. Its core radius grows
 * with the logarithm of its mass, like a stellar magnitude:
 *
 *   r_core = 2.6 px + 0.3 px · log10(m)          (CSS pixels, clamped)
 *
 * A volume law r ∝ m^(1/3) would make the 1e-6 planets of the solar system 460
 * times smaller than its sun, and either the planets vanish or the sun becomes
 * a disc; on the log law the eight decades of mass the presets span become
 * 1 px to 3.2 px, and every doubling of mass is the same visible step. A merged
 * body still visibly grows.
 *
 * ZOOM. Sizes are in screen space, with a mild zoom response: relative to the
 * zoom the scene was framed at, they scale as zoom^(1/4), within a factor
 * 0.6–2. Stars are not resolved bodies: what the size has to show is mass, not
 * a physical radius. But zooming in should feel like getting closer, and
 * zooming out should not leave 3000 full-size stars on top of each other.
 */

/** Core radius of a unit-mass star, in CSS pixels, and the growth per decade of mass. */
const CORE_RADIUS_PX = 2.6;
const CORE_PX_PER_DECADE = 0.3;
const MIN_CORE_PX = 1;
const MAX_CORE_PX = 4.2;

/** Exponent and limits of the zoom response. */
const ZOOM_EXPONENT = 0.25;
const MIN_ZOOM_SCALE = 0.6;
const MAX_ZOOM_SCALE = 2;

/** Radius of the sprite (the end of the halo) in units of the core radius. */
export const HALO_RATIO = 5;

/** Core radius of a star of mass m at unit zoom response, in CSS pixels. */
export function coreRadius(m: number): number {
  const r = m > 0 ? CORE_RADIUS_PX + CORE_PX_PER_DECADE * Math.log10(m) : MIN_CORE_PX;
  return r < MIN_CORE_PX ? MIN_CORE_PX : r > MAX_CORE_PX ? MAX_CORE_PX : r;
}

/**
 * Heavy stars get a second, wide and faint glow: the same sprite drawn
 * FLARE_SCALE times larger at this opacity. It starts at m = 0.01 and grows by
 * FLARE_PER_DECADE per decade of mass, so a sun stands out from a crowd of
 * light cluster stars, which keep a tight glow and do not merge into a smear.
 */
export const FLARE_SCALE = 5;
const FLARE_FROM_MASS = 0.01;
const FLARE_PER_DECADE = 0.14;
const MAX_FLARE = 0.45;

/** Opacity of the wide glow of a star of mass m; 0 = none. */
export function flareAlpha(m: number): number {
  if (!(m > FLARE_FROM_MASS)) return 0;
  return Math.min(MAX_FLARE, FLARE_PER_DECADE * Math.log10(m / FLARE_FROM_MASS));
}

/** Size factor for the current zoom, relative to the zoom the scene was framed at. */
export function zoomScale(zoom: number, baseZoom: number): number {
  if (!(zoom > 0) || !(baseZoom > 0)) return 1;
  const s = (zoom / baseZoom) ** ZOOM_EXPONENT;
  return s < MIN_ZOOM_SCALE ? MIN_ZOOM_SCALE : s > MAX_ZOOM_SCALE ? MAX_ZOOM_SCALE : s;
}

/**
 * Opacity of the star sprites: 1 up to CROWD_START bodies, then (N/CROWD_START)^(−1/10).
 * Halos add up, and without this a 3000-star cluster core burns out to white.
 */
const CROWD_START = 150;
const CROWD_EXPONENT = -0.1;

/** Opacity of a star's sprite in a scene of n bodies. */
export function crowdAlpha(n: number): number {
  return Math.min(1, (n / CROWD_START) ** CROWD_EXPONENT);
}

/** Share of the core radius over which the centre turns white-hot. */
export const WHITE_CORE = 0.6;
/** How white the very centre is (0 = the star's own colour, 1 = pure white). */
export const WHITE_PEAK = 0.8;
/** Brightness of the halo next to the core, relative to the core's peak. */
export const HALO_GAIN = 0.3;
/** Radius at which the halo has fallen to half, in core radii. */
export const HALO_SCALE = 1.8;

/**
 * Brightness of the sprite at distance ρ from its centre, ρ in units of the
 * sprite radius (the core radius is 1/HALO_RATIO):
 *
 *   I(ρ) = exp(−(ρ/ρc)²)  +  g · (1 + (ρ/ρh)²)⁻¹ · (1 − ρ²)²
 *
 * A Gaussian core and a Lorentzian halo — the shape of the glare of a point
 * source in an eye or a lens — tapered smoothly to exactly zero at the sprite's
 * edge so that no square outline is ever seen, however many sprites add up.
 */
export function glowProfile(rho: number): number {
  if (rho >= 1) return 0;
  const rc = 1 / HALO_RATIO;
  const rh = HALO_SCALE * rc;
  const core = Math.exp(-((rho / rc) ** 2));
  const taper = (1 - rho * rho) ** 2;
  return core + (HALO_GAIN * taper) / (1 + (rho / rh) ** 2);
}

/** How white the colour is at ρ: a white-hot centre fading into the star's colour. */
function whiteness(rho: number): number {
  return WHITE_PEAK * Math.exp(-((rho / (WHITE_CORE / HALO_RATIO)) ** 2));
}

/** Diameters, in device pixels, of the pre-rendered sizes: a draw never shrinks a sprite more than 2×. */
const LEVELS = [8, 16, 32, 64, 128] as const;
const CELL = LEVELS[LEVELS.length - 1] + 2;
/** Samples per pixel along each axis when the sprites are rendered. */
const SUPERSAMPLE = 4;

/**
 * Every glow sprite, rendered once into one atlas canvas: a row per colour, a
 * column per size. Drawing all stars from the same image lets the browser batch
 * the draws; the size levels keep downscaling to at most 2×, so a small star
 * is not aliased and a big one is not blurry.
 */
export class SpriteAtlas {
  readonly canvas: HTMLCanvasElement;
  /** Column offsets of the size levels inside a row. */
  private readonly levelX: number[] = [];

  constructor(colors: readonly Rgb[]) {
    this.canvas = document.createElement('canvas');
    let x = 0;
    for (const size of LEVELS) {
      this.levelX.push(x);
      x += size + 2;
    }
    this.canvas.width = x;
    this.canvas.height = colors.length * CELL;
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available in this browser');
    colors.forEach((color, row) => {
      LEVELS.forEach((size, level) => {
        ctx.putImageData(renderSprite(size, color), this.levelX[level], row * CELL);
      });
    });
  }

  /**
   * Draws the sprite of colour `row` centred at (x, y) with radius `radius`
   * (CSS pixels); `dpr` is the device-pixel ratio, to pick the size level.
   */
  draw(ctx: CanvasRenderingContext2D, row: number, x: number, y: number, radius: number, dpr: number): void {
    const diameter = 2 * radius * dpr;
    let level = 0;
    while (level < LEVELS.length - 1 && LEVELS[level] < diameter) level++;
    const size = LEVELS[level];
    ctx.drawImage(this.canvas, this.levelX[level], row * CELL, size, size, x - radius, y - radius, 2 * radius, 2 * radius);
  }
}

/** One sprite: unpremultiplied RGBA, colour shading to white in the core, alpha = brightness. */
function renderSprite(size: number, [r, g, b]: Rgb): ImageData {
  const image = new ImageData(size, size);
  const data = image.data;
  const half = size / 2;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let intensity = 0;
      let white = 0;
      // Average over sub-pixel samples, so the small sizes are exact pixel coverages.
      for (let sy = 0; sy < SUPERSAMPLE; sy++) {
        for (let sx = 0; sx < SUPERSAMPLE; sx++) {
          const dx = px + (sx + 0.5) / SUPERSAMPLE - half;
          const dy = py + (sy + 0.5) / SUPERSAMPLE - half;
          const rho = Math.hypot(dx, dy) / half;
          const i = glowProfile(rho);
          intensity += i;
          white += i * whiteness(rho);
        }
      }
      const samples = SUPERSAMPLE * SUPERSAMPLE;
      const w = intensity > 0 ? white / intensity : 0;
      const k = 4 * (py * size + px);
      data[k] = r + w * (255 - r);
      data[k + 1] = g + w * (255 - g);
      data[k + 2] = b + w * (255 - b);
      data[k + 3] = Math.min(255, (255 * intensity) / samples);
    }
  }
  return image;
}
