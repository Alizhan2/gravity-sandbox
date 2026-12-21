/*
 * Two black holes that do not spin circle each other, lose energy to
 * gravitational waves and merge. Units: total mass M = 1, G = c = 1.
 *
 *   inspiral   the post-Newtonian approximation: the orbital frequency Ω grows
 *              as dx/dt = (64 ν / 5) x⁵ (1 + … ), x = (M Ω)^(2/3), with all terms
 *              up to order 3.5 ("TaylorT4", see Boyle et al. 2007)
 *   merger     the "backwards one-body" formula of McWilliams (2019): a
 *   and        disturbance that leaks away from the orbit of light of the final
 *   ringdown   hole. Closed expressions for Ω(t) and the amplitude.
 *
 * The final hole follows from fits to numerical solutions of Einstein's
 * equations. The separation is a coordinate, and during the merger, where the
 * notion of two bodies fails, an interpolation for the picture.
 */

const EULER_GAMMA = 0.5772156649;
/** Orbital frequency M Ω at which the inspiral hands over: about the last stable orbit. */
const HANDOVER = 0.068;
/** Spacing of the table, in units of M. */
export const TIME_STEP = 0.5;
/** Length of the ringdown kept, in units of its decay time. */
const RINGDOWN = 9;

/** Mass of the final hole in units of M (fit of Khan et al. 2016 for holes without spin). */
export function finalMass(nu: number): number {
  return 1 - nu * (0.0559745 + nu * (0.580951 + nu * (-0.960673 + 3.35241 * nu)));
}

/** Its spin a/M (fit to numerical relativity for holes without spin; checked against Scheel et al. 2009 in the tests). */
export function finalSpin(nu: number): number {
  return nu * (2 * Math.sqrt(3) + nu * (-3.871 + 4.028 * nu));
}

/** Angular frequency and decay time of the fundamental mode of a hole of the given mass and spin (Berti et al. 2006). */
export function ringing(mass: number, spin: number): { omega: number; tau: number } {
  const omega = (1.5251 - 1.1568 * (1 - spin) ** 0.1292) / mass;
  const quality = 0.7 + 1.4187 * (1 - spin) ** -0.499;
  return { omega, tau: (2 * quality) / omega };
}

/** dx/dt during the inspiral. */
export function chirpRate(x: number, nu: number): number {
  const p = Math.PI;
  const x12 = Math.sqrt(x);
  const c2 = -(743 / 336 + (11 / 4) * nu);
  const c3 = 4 * p;
  const c4 = 34103 / 18144 + (13661 / 2016) * nu + (59 / 18) * nu * nu;
  const c5 = -p * (4159 / 672 + (189 / 8) * nu);
  const c6 =
    16447322263 / 139708800 -
    (1712 / 105) * EULER_GAMMA +
    (16 / 3) * p * p -
    (856 / 105) * Math.log(16 * x) +
    (-56198689 / 217728 + (451 / 48) * p * p) * nu +
    (541 / 896) * nu * nu -
    (5605 / 2592) * nu ** 3;
  const c7 = p * (-4415 / 4032 + (358675 / 6048) * nu + (91495 / 1512) * nu * nu);
  const series = 1 + x * (c2 + x12 * (c3 + x12 * (c4 + x12 * (c5 + x12 * (c6 + x12 * c7)))));
  return ((64 * nu) / 5) * x ** 5 * series;
}

/** Separation of a circular orbit, to second post-Newtonian order. */
function separationAt(x: number, nu: number): number {
  return 1 / (x * (1 + x * (1 - nu / 3 + x * (1 - (65 / 12) * nu))));
}

/** The course of a merger, tabulated every TIME_STEP. */
export class Merger {
  /** Symmetric mass ratio m₁ m₂ / M². */
  readonly nu: number;
  /** The two masses in units of M, the larger one first. */
  readonly masses: readonly [number, number];
  readonly finalMass: number;
  readonly finalSpin: number;
  /** Orbital phase, frequency, separation, and amplitude of the wave relative to its peak. */
  readonly phase: Float64Array;
  readonly frequency: Float64Array;
  readonly separation: Float64Array;
  readonly amplitude: Float64Array;
  /** Time of the strongest wave. */
  readonly peakTime: number;

  /** @param ratio larger mass / smaller mass; @param start separation at the beginning */
  constructor(
    readonly ratio: number,
    start: number,
  ) {
    this.masses = [ratio / (1 + ratio), 1 / (1 + ratio)];
    const nu = this.masses[0] * this.masses[1];
    this.nu = nu;
    this.finalMass = finalMass(nu);
    this.finalSpin = finalSpin(nu);

    const omega: number[] = [];
    const distance: number[] = [];
    const wave: number[] = [];
    let x = startOf(start, nu);
    const end = HANDOVER ** (2 / 3);
    while (x < end) {
      omega.push(x ** 1.5);
      distance.push(separationAt(x, nu));
      wave.push(x);
      const k1 = chirpRate(x, nu);
      const k2 = chirpRate(x + 0.5 * TIME_STEP * k1, nu);
      const k3 = chirpRate(x + 0.5 * TIME_STEP * k2, nu);
      const k4 = chirpRate(x + TIME_STEP * k3, nu);
      x += (TIME_STEP * (k1 + 2 * k2 + 2 * k3 + k4)) / 6;
    }

    // Ω⁴ rises along a tanh to its final value, half the frequency of the
    // ringing. Where on the tanh the inspiral joins follows from Ω and Ω̇ there.
    const { omega: ring, tau } = ringing(this.finalMass, this.finalSpin);
    const begin = x ** 1.5;
    const rate = 1.5 * Math.sqrt(x) * chirpRate(x, nu);
    const range = (ring / 2) ** 4 - begin ** 4;
    const lead = 0.5 * tau * Math.log(range / (2 * tau * begin ** 3 * rate) - 1);
    const k = range / (1 + Math.tanh(lead / tau));
    // |h| = |ψ₄| / (2Ω)², |ψ₄| ∝ sech; scaled to continue the inspiral.
    const shape = (s: number, w: number): number => 1 / (Math.cosh(s / tau) * w * w);
    const scale = x / shape(-lead, begin);
    for (let t = 0; t < lead + RINGDOWN * tau; t += TIME_STEP) {
      const s = t - lead;
      const w = (begin ** 4 + k * (Math.tanh(s / tau) + Math.tanh(lead / tau))) ** 0.25;
      omega.push(w);
      wave.push(scale * shape(s, w));
      distance.push(separationAt(w ** (2 / 3), nu) * Math.exp(-((t / (0.95 * lead)) ** 2)));
    }

    const top = Math.max(...wave);
    this.peakTime = wave.indexOf(top) * TIME_STEP;
    this.frequency = Float64Array.from(omega);
    this.separation = Float64Array.from(distance);
    this.amplitude = Float64Array.from(wave, (a) => a / top);
    this.phase = new Float64Array(omega.length);
    for (let i = 1; i < omega.length; i++) {
      this.phase[i] = this.phase[i - 1] + 0.5 * TIME_STEP * (omega[i - 1] + omega[i]);
    }
  }

  get duration(): number {
    return (this.phase.length - 1) * TIME_STEP;
  }

  /** Value of one of the tables at time t; the ends are held, except for the phase before the start, which goes on evenly. */
  at(table: Float64Array, t: number): number {
    const u = t / TIME_STEP;
    if (u <= 0) return table === this.phase ? u * TIME_STEP * this.frequency[0] : table[0];
    const i = Math.min(Math.floor(u), table.length - 2);
    const f = Math.min(1, u - i);
    return table[i] + f * (table[i + 1] - table[i]);
  }

  /** The wave as a detector measures it that sees the orbit from above, relative to the peak. */
  strain(t: number): number {
    return this.at(this.amplitude, t) * Math.cos(2 * this.at(this.phase, t));
  }
}

/** The x of a circular orbit with the given separation, by bisection. */
function startOf(separation: number, nu: number): number {
  let [low, high] = [1e-3, 0.2];
  for (let i = 0; i < 60; i++) {
    const middle = 0.5 * (low + high);
    if (separationAt(middle, nu) > separation) low = middle;
    else high = middle;
  }
  return low;
}

/** G M☉ / c³ in seconds, and G M☉ / c² in kilometres. */
export const SUN_SECONDS = 4.925491e-6;
export const SUN_KM = 1.476625;
