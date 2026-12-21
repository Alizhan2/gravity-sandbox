import type { BodyView } from '../physics/bodies';

/** Percentiles of |v| that map to the two ends of the colour ramp. */
const LOW_PERCENTILE = 0.05;
const HIGH_PERCENTILE = 0.95;
/** Time constant with which the ends follow the current percentiles, in wall-clock seconds. */
const FOLLOW_SECONDS = 0.6;
/**
 * The ramp always spans at least this share of its midpoint speed: when every
 * star moves at about the same speed (one star; a circular binary), the small
 * differences are not blown up into the whole range of colours.
 */
const MIN_RELATIVE_SPAN = 0.5;

/**
 * Maps a star's speed to a position t ∈ [0, 1] on the colour ramp:
 *
 *   t = (|v| − v_lo) / (v_hi − v_lo)
 *
 * with v_lo, v_hi the 5th and 95th percentiles of |v| over all bodies. Being
 * percentiles they ignore the odd escaper or the heavy body at rest in the
 * middle, so every scene — a cold disc, a hot cluster, three bodies — spreads
 * over the whole ramp. The ends are eased in time, exponentially with a time
 * constant in seconds, so the colours do not flicker as the percentiles jitter
 * from frame to frame and look the same at 60 and 120 Hz.
 */
export class SpeedScale {
  /** Speeds at the two ends of the ramp; NaN until the first update. */
  low = Number.NaN;
  high = Number.NaN;

  private speeds = new Float64Array(0);

  /** Forgets the old scene: the next update takes the percentiles as they are. */
  reset(): void {
    this.low = Number.NaN;
    this.high = Number.NaN;
  }

  /** Follows the percentiles of the current speeds for `seconds` of wall-clock time. */
  update(bodies: BodyView, seconds: number): void {
    const { n, vx, vy } = bodies;
    if (n === 0) return;
    if (this.speeds.length < n) this.speeds = new Float64Array(Math.max(n, 2 * this.speeds.length));
    const speeds = this.speeds;
    for (let i = 0; i < n; i++) speeds[i] = Math.hypot(vx[i], vy[i]);
    const low = percentile(speeds, n, LOW_PERCENTILE);
    const high = percentile(speeds, n, HIGH_PERCENTILE);

    if (Number.isNaN(this.low)) {
      this.low = low;
      this.high = high;
      return;
    }
    const f = 1 - Math.exp(-Math.max(0, seconds) / FOLLOW_SECONDS);
    this.low += f * (low - this.low);
    this.high += f * (high - this.high);
  }

  /** Position on the ramp of a star moving at `speed`; 0.5 (the middle) before the first update. */
  position(speed: number): number {
    const mid = 0.5 * (this.low + this.high);
    if (!(mid > 0)) return 0.5;
    const half = Math.max(0.5 * (this.high - this.low), 0.5 * MIN_RELATIVE_SPAN * mid);
    const t = (speed - (mid - half)) / (2 * half);
    return t < 0 ? 0 : t > 1 ? 1 : t;
  }
}

/**
 * The p-quantile of values[0, n), linearly interpolated between order
 * statistics. Reorders the values in place (quickselect, O(n) on average, no
 * allocation): call it with a scratch copy.
 */
export function percentile(values: Float64Array, n: number, p: number): number {
  if (n === 0) return Number.NaN;
  const rank = p * (n - 1);
  const k = Math.floor(rank);
  const below = select(values, n, k);
  if (k + 1 >= n) return below;
  // After select(k) every value above index k is ≥ the k-th: the next order statistic is their minimum.
  let above = values[k + 1];
  for (let i = k + 2; i < n; i++) if (values[i] < above) above = values[i];
  return below + (rank - k) * (above - below);
}

/** Hoare's quickselect: puts the k-th smallest value at index k, smaller ones before it. */
function select(values: Float64Array, n: number, k: number): number {
  let left = 0;
  let right = n - 1;
  while (left < right) {
    // Median of three as the pivot: sorted or constant input stays O(n).
    const mid = (left + right) >> 1;
    const pivot = median3(values[left], values[mid], values[right]);
    let i = left;
    let j = right;
    while (i <= j) {
      while (values[i] < pivot) i++;
      while (values[j] > pivot) j--;
      if (i <= j) {
        const swap = values[i];
        values[i] = values[j];
        values[j] = swap;
        i++;
        j--;
      }
    }
    if (k <= j) right = j;
    else if (k >= i) left = i;
    else break;
  }
  return values[k];
}

function median3(a: number, b: number, c: number): number {
  return a < b ? (b < c ? b : a < c ? c : a) : a < c ? a : b < c ? c : b;
}
