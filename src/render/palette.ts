/** Colour of a star when "colour by speed" is off. */
export const STAR_COLOR = '#e8eeff';

/** Slow, middling and fast stars: cool blue, white, warm orange. */
const STOPS: ReadonlyArray<readonly [number, number, number]> = [
  [74, 120, 255],
  [232, 238, 255],
  [255, 157, 92],
];

/** Number of colours stars are sorted into: one fill per colour keeps drawing cheap. */
export const SPEED_BINS = 12;

/** CSS colour of each speed bin, slowest first. */
export const SPEED_PALETTE: readonly string[] = Array.from({ length: SPEED_BINS }, (_, k) =>
  rampColor((k + 0.5) / SPEED_BINS),
);

/** Piecewise-linear blend through STOPS; t ∈ [0, 1]. */
function rampColor(t: number): string {
  const scaled = t * (STOPS.length - 1);
  const k = Math.min(STOPS.length - 2, Math.floor(scaled));
  const f = scaled - k;
  const [r, g, b] = STOPS[k].map((c, i) => Math.round(c + f * (STOPS[k + 1][i] - c)));
  return `rgb(${r} ${g} ${b})`;
}

/**
 * Colour bin of a star moving at `speed`, given a reference speed that sets the
 * scale (the system's rms speed):
 *
 *   t = v / (v + v_ref)
 *
 * It maps [0, ∞) smoothly onto [0, 1) with a star at the reference speed in the
 * middle, so the colours need no tuning per scene and a single fast escaper
 * cannot wash out the rest.
 */
export function speedBin(speed: number, reference: number): number {
  const total = speed + reference;
  const t = total > 0 ? speed / total : 0.5;
  return Math.min(SPEED_BINS - 1, Math.floor(t * SPEED_BINS));
}
