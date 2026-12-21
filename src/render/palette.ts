/** An sRGB colour, 0–255 per channel. */
export type Rgb = readonly [number, number, number];

/** Star colour when "colour by speed" is off: a neutral warm white. */
export const NEUTRAL_STAR: Rgb = [255, 238, 222];

/**
 * Colour-by-speed ramp, slowest first. It borrows the look of stellar
 * temperature — red, orange, warm white, blue-white, blue — so it reads as
 * "cool and slow" to "hot and fast" without a legend.
 */
const STOPS: readonly Rgb[] = [
  [255, 74, 54],
  [255, 150, 64],
  [255, 228, 196],
  [196, 216, 255],
  [92, 146, 255],
];

/**
 * Number of colours the ramp is cut into. Every colour has its own sprites, so
 * the per-frame cost does not depend on it; 32 steps are finer than the eye can
 * tell apart on a star a few pixels across.
 */
export const SPEED_BINS = 32;

/** Colour of every speed bin, slowest first, sampled at the bin centres. */
export const SPEED_COLORS: readonly Rgb[] = Array.from({ length: SPEED_BINS }, (_, k) =>
  rampColor((k + 0.5) / SPEED_BINS),
);

/** Bin of a position t ∈ [0, 1] on the ramp (values outside are clamped). */
export function speedBin(t: number): number {
  if (!(t > 0)) return 0;
  return Math.min(SPEED_BINS - 1, Math.floor(t * SPEED_BINS));
}

/** CSS form of a colour, with an optional opacity. */
export function cssColor([r, g, b]: Rgb, alpha = 1): string {
  return alpha === 1 ? `rgb(${r} ${g} ${b})` : `rgb(${r} ${g} ${b} / ${alpha})`;
}

/**
 * The ramp at t ∈ [0, 1], interpolated piecewise-linearly between the stops in
 * OKLab: a perceptually uniform space, so the blend between two stops has no
 * muddy or overly bright middle, which straight sRGB blending gives.
 */
export function rampColor(t: number): Rgb {
  const scaled = Math.min(1, Math.max(0, t)) * (STOPS.length - 1);
  const k = Math.min(STOPS.length - 2, Math.floor(scaled));
  const f = scaled - k;
  const a = toOklab(STOPS[k]);
  const b = toOklab(STOPS[k + 1]);
  return fromOklab([a[0] + f * (b[0] - a[0]), a[1] + f * (b[1] - a[1]), a[2] + f * (b[2] - a[2])]);
}

type Lab = [number, number, number];

/** sRGB transfer function, decoded: 0–255 to linear light 0–1. */
function toLinear(c: number): number {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function toSrgb(linear: number): number {
  const c = Math.min(1, Math.max(0, linear));
  const s = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  return Math.round(255 * s);
}

/** Björn Ottosson's OKLab, from linear sRGB. */
function toOklab([r8, g8, b8]: Rgb): Lab {
  const r = toLinear(r8);
  const g = toLinear(g8);
  const b = toLinear(b8);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromOklab([L, A, B]: Lab): Rgb {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    toSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    toSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    toSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}
