import { dot4, type Kerr, type Vec3, type Vec4 } from './kerr';

/**
 * What the shader needs to turn a direction in the picture into light: with s
 * the direction as the observer sees it (components along right, up, forward)
 * the light that comes from there has, at the unit frequency,
 *
 *   k_μ = u_μ − s_right R_μ − s_up U_μ − s_forward F_μ.
 *
 * R, U, F and the four-velocity u are perpendicular unit vectors in the curved
 * metric: the observer's own frame. Aberration, the Doppler effect of the
 * observer's motion and the gravitational shift are all contained in them.
 */
export interface Frame {
  velocity: Vec4;
  right: Vec4;
  up: Vec4;
  forward: Vec4;
}

/** The camera as a physical observer: hovering at rest, or falling freely after having let go. */
export class Observer {
  position: Vec3;
  /** Momentum per unit mass with lower indices, and the conserved energy E = −p_t. */
  private momentum: Vec3 = [0, 0, 0];
  private energy = 1;

  /** Starts at rest. That is possible only outside of the ergosphere, i.e. safely at r > 1. */
  constructor(
    readonly hole: Kerr,
    position: Vec3,
  ) {
    this.position = position;
    const { f, l } = hole.field(position);
    if (f >= 1) throw new RangeError('nothing can be at rest inside the ergosphere');
    const ut = 1 / Math.sqrt(1 - f);
    this.energy = (1 - f) * ut;
    this.momentum = [f * l[0] * ut, f * l[1] * ut, f * l[2] * ut];
  }

  get r(): number {
    return this.hole.radius(this.position);
  }

  /** Seconds that pass far away while one passes for somebody at rest here; null where nobody can be at rest. */
  get timeDilation(): number | null {
    const { f } = this.hole.field(this.position);
    return f < 1 ? 1 / Math.sqrt(1 - f) : null;
  }

  /** Speed in units of c as measured by somebody at rest here. */
  get speed(): number | null {
    const dilation = this.timeDilation;
    if (dilation === null) return null;
    const gamma = this.energy * dilation;
    return Math.sqrt(Math.max(0, 1 - 1 / (gamma * gamma)));
  }

  /** Falls freely for the proper time `dtau`. */
  fall(dtau: number): void {
    const next = this.hole.advance(this.position, this.momentum, this.energy, dtau);
    this.position = next.at;
    this.momentum = next.p;
  }

  /** Proper time until the fall reaches the radius `end`. */
  timeUntil(end: number): number {
    let state = { at: this.position, p: this.momentum };
    let tau = 0;
    for (let i = 0; i < 5000; i++) {
      const r = this.hole.radius(state.at);
      if (r <= end) break;
      const h = 0.03 * r ** 1.5;
      state = this.hole.advance(state.at, state.p, this.energy, h);
      tau += h;
    }
    return tau;
  }

  /**
   * The frame for a camera with these axes. They are given as in flat space,
   * as unit vectors (x, y, z); their components along the outward direction
   * and two others are kept, and those three are made perpendicular in the
   * curved metric, starting with the outward one (Gram–Schmidt).
   */
  frame(right: Vec3, up: Vec3, forward: Vec3): Frame {
    const { hole, position: at } = this;
    const { f, l } = hole.field(at);
    const p: Vec4 = [-this.energy, ...this.momentum];
    // u^μ = g^μν p_ν with g^μν = η^μν − f l^μ l^ν and l^t = −1.
    const q = this.energy + l[0] * p[1] + l[1] * p[2] + l[2] * p[3];
    const u: Vec4 = [this.energy + f * q, p[1] - f * q * l[0], p[2] - f * q * l[1], p[3] - f * q * l[2]];

    const length = Math.hypot(...at);
    const outward = at.map((c) => c / length) as Vec3;
    const flat = Math.hypot(at[0], at[1]) || 1e-12;
    const around: Vec3 = [-at[1] / flat, at[0] / flat, 0];
    const third: Vec3 = [
      outward[1] * around[2] - outward[2] * around[1],
      outward[2] * around[0] - outward[0] * around[2],
      outward[0] * around[1] - outward[1] * around[0],
    ];
    const local = [outward, third, around];

    const done: { up: Vec4; down: Vec4; norm: number }[] = [{ up: u, down: p, norm: -1 }];
    for (const axis of local) {
      let v: Vec4 = [0, ...axis];
      for (const other of done) {
        const share = dot4(v, other.down) * other.norm;
        v = v.map((c, i) => c - share * other.up[i]) as Vec4;
      }
      const size = Math.sqrt(dot4(v, hole.lower(at, v)));
      v = v.map((c) => c / size) as Vec4;
      done.push({ up: v, down: hole.lower(at, v), norm: 1 });
    }
    const combine = (axis: Vec3): Vec4 => {
      const sum: Vec4 = [0, 0, 0, 0];
      local.forEach((basis, k) => {
        const share = axis[0] * basis[0] + axis[1] * basis[1] + axis[2] * basis[2];
        for (let i = 0; i < 4; i++) sum[i] += share * done[k + 1].down[i];
      });
      return sum;
    };
    return { velocity: p, right: combine(right), up: combine(up), forward: combine(forward) };
  }
}
