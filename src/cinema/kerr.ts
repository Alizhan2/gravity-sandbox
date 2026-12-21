/*
 * The spacetime of a rotating black hole (Kerr 1963) and the motion of a
 * freely falling body in it. Units: r_s = 2 G M / c² = 1 and c = 1, so the mass
 * is M = 1/2. The hole rotates about the z axis with the spin parameter
 * a = J / (M c), 0 ≤ a < M.
 *
 * Kerr–Schild coordinates: the metric is flat space plus one simple term,
 *
 *   g_μν = η_μν + f l_μ l_ν,      f = 2 M r³ / (r⁴ + a² z²),
 *   l = (1, (r x + a y)/(r² + a²), (r y − a x)/(r² + a²), z/r),
 *
 * where r, the usual radial coordinate, solves r⁴ − (|x|² − a²) r² − a² z² = 0.
 * Nothing is singular at the horizon, so light and observers can cross it.
 *
 * Geodesics follow from H = ½ g^μν p_μ p_ν. With the conserved E = −p_t and
 * Q = E + l·p, for the space components:
 *
 *   dx/dλ = p − f Q l,      dp/dλ = ½ ∇(f Q²).
 */

export type Vec3 = [number, number, number];
/** t, x, y, z */
export type Vec4 = [number, number, number, number];

const M = 0.5;

/** Characteristic radii and frequencies for a given spin a/M, 0 … 0.998. */
export class Kerr {
  /** Spin parameter as a length. */
  readonly a: number;
  /** Event horizon. */
  readonly horizon: number;
  /** Inner horizon; 0 without rotation. */
  readonly innerHorizon: number;
  /**
   * Smallest radius at which light can circle the hole (in its plane, turning
   * with it). Light that is followed backwards and moves inwards below it has
   * no turning point left: it leads to the horizon.
   */
  readonly photonOrbit: number;
  /** Innermost stable circular orbit in the plane of the disc, turning with the hole (Bardeen, Press & Teukolsky 1972). */
  readonly isco: number;

  constructor(readonly spin: number) {
    this.a = spin * M;
    const root = Math.sqrt(M * M - this.a * this.a);
    this.horizon = M + root;
    this.innerHorizon = M - root;
    this.photonOrbit = 2 * M * (1 + Math.cos((2 / 3) * Math.acos(-spin)));
    const z1 = 1 + Math.cbrt(1 - spin * spin) * (Math.cbrt(1 + spin) + Math.cbrt(1 - spin));
    const z2 = Math.sqrt(3 * spin * spin + z1 * z1);
    this.isco = M * (3 + z2 - Math.sqrt((3 - z1) * (3 + z1 + 2 * z2)));
  }

  /** Angular velocity of a circular orbit in the plane of the disc. */
  orbitalFrequency(r: number): number {
    return Math.SQRT1_2 / (r ** 1.5 + this.a * Math.SQRT1_2);
  }

  /** The radial coordinate of a point. */
  radius([x, y, z]: Vec3): number {
    const b = 0.5 * (x * x + y * y + z * z - this.a * this.a);
    return Math.sqrt(b + Math.sqrt(b * b + this.a * this.a * z * z));
  }

  /** f and the space part of l at a point. */
  field(at: Vec3): { f: number; l: Vec3 } {
    const { a } = this;
    const [x, y, z] = at;
    const r = this.radius(at);
    const d = r * r + a * a;
    return {
      f: (2 * M * r ** 3) / (r ** 4 + a * a * z * z),
      l: [(r * x + a * y) / d, (r * y - a * x) / d, z / r],
    };
  }

  /** Right-hand sides of the equations of motion. */
  flow(at: Vec3, p: Vec3, E: number): { dx: Vec3; dp: Vec3 } {
    const { a } = this;
    const [x, y, z] = at;
    const r = this.radius(at);
    const r2 = r * r;
    const s = r2 * r2 + a * a * z * z;
    const d = r2 + a * a;
    const { f, l } = this.field(at);
    const q = E + l[0] * p[0] + l[1] * p[1] + l[2] * p[2];
    const gradR: Vec3 = [(r * r2 * x) / s, (r * r2 * y) / s, (r * (r2 + a * a) * z) / s];
    // ∇f, and ∇(l·p) at fixed p.
    const fr = (f * 3) / r - (f * 4 * r * r2) / s;
    const fz = (-2 * f * a * a * z) / s;
    const along = x * p[0] + y * p[1];
    const twist = y * p[0] - x * p[1];
    const lr = along / d - (2 * r * (r * along + a * twist)) / (d * d) - (z * p[2]) / r2;
    const direct: Vec3 = [(r * p[0] - a * p[1]) / d, (r * p[1] + a * p[0]) / d, p[2] / r];
    const dp = gradR.map(
      (g, i) => 0.5 * q * q * (fr * g + (i === 2 ? fz : 0)) + f * q * (lr * g + direct[i]),
    ) as Vec3;
    return { dx: [p[0] - f * q * l[0], p[1] - f * q * l[1], p[2] - f * q * l[2]], dp };
  }

  /** One Runge–Kutta step of 4th order along a geodesic. */
  advance(at: Vec3, p: Vec3, E: number, h: number): { at: Vec3; p: Vec3 } {
    const move = (u: Vec3, v: Vec3, s: number): Vec3 => [u[0] + s * v[0], u[1] + s * v[1], u[2] + s * v[2]];
    const k1 = this.flow(at, p, E);
    const k2 = this.flow(move(at, k1.dx, h / 2), move(p, k1.dp, h / 2), E);
    const k3 = this.flow(move(at, k2.dx, h / 2), move(p, k2.dp, h / 2), E);
    const k4 = this.flow(move(at, k3.dx, h), move(p, k3.dp, h), E);
    const mean = (key: 'dx' | 'dp'): Vec3 =>
      [0, 1, 2].map((i) => (k1[key][i] + 2 * k2[key][i] + 2 * k3[key][i] + k4[key][i]) / 6) as Vec3;
    return { at: move(at, mean('dx'), h), p: move(p, mean('dp'), h) };
  }

  /** Lowers the index of a vector: v_μ = g_μν v^ν. */
  lower(at: Vec3, v: Vec4): Vec4 {
    const { f, l } = this.field(at);
    const s = f * (v[0] + l[0] * v[1] + l[1] * v[2] + l[2] * v[3]);
    return [-v[0] + s, v[1] + s * l[0], v[2] + s * l[1], v[3] + s * l[2]];
  }
}

export function dot4(a: Vec4, b: Vec4): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
}
