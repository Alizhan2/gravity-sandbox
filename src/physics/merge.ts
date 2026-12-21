import type { Bodies } from './bodies';

/**
 * Smallest squared separation a pair had during a drift of length `dt`.
 *
 * (dx, dy) is the separation at the END of the drift and (wx, wy) the relative
 * velocity during it. A drift is exactly linear, so τ before its end the
 * separation was d − w·τ, and |d − w·τ|² is a parabola in τ with its minimum
 * at τ* = (d·w) / |w|². Clamped to the drift, 0 ≤ τ ≤ dt:
 *
 *   d·w ≤ 0       the pair was still closing in at the end: the minimum is |d|²
 *   τ* ≥ dt       it was moving apart all along: the minimum is at the start
 *   otherwise     closest approach inside the step: |d|² − (d·w)² / |w|²
 */
export function sweptDistance2(dx: number, dy: number, wx: number, wy: number, dt: number): number {
  const closing = dx * wx + dy * wy;
  if (closing <= 0) return dx * dx + dy * dy;
  const tau = Math.min(closing / (wx * wx + wy * wy), dt);
  const cx = dx - wx * tau;
  const cy = dy - wy * tau;
  return cx * cx + cy * cy;
}

/**
 * Upper bound on how far any two bodies moved relative to each other during
 * the leapfrog step of length `dt` that just ended: 2·dt·max|v_drift|. A pair
 * that ends the step further apart than radius + this bound cannot have been
 * within the radius during it, which lets the caller skip the pair search.
 */
export function maxRelativeDrift(bodies: Bodies, dt: number): number {
  const { n, vx, vy, ax, ay } = bodies;
  const half = 0.5 * dt;
  let fastest2 = 0;
  for (let i = 0; i < n; i++) {
    const wx = vx[i] - ax[i] * half;
    const wy = vy[i] - ay[i] * half;
    const speed2 = wx * wx + wy * wy;
    if (speed2 > fastest2) fastest2 = speed2;
  }
  return 2 * dt * Math.sqrt(fastest2);
}

/**
 * Merges every group of bodies closer than `radius` into one body and returns
 * how many bodies were removed.
 *
 * A perfectly inelastic collision: the merged body carries the total mass and
 * sits at the centre of mass with the centre-of-mass velocity,
 *
 *   m = Σ m_k,   x = Σ m_k x_k / m,   v = Σ m_k v_k / m,
 *
 * so mass, linear momentum and the centre of mass are conserved. Kinetic
 * energy of the relative motion is lost (it would be heat) and the potential
 * changes, so the total energy jumps — the caller must re-reference its energy
 * bookkeeping and recompute accelerations.
 *
 * "Closer than `radius`" is tested in one of two ways:
 *
 *  - sweepDt = 0: the separation right now.
 *  - sweepDt > 0, straight after a leapfrog step of that length: the closest
 *    approach during the step. Looking only at the end of a step would miss
 *    every pair that crosses the merge zone between two samples, and a pair
 *    falling together does so at its top speed: once v·dt exceeds the radius,
 *    bodies fly through each other, the more easily the heavier they are. The
 *    integrator moves positions only in the drift, x += v_half·dt, which is a
 *    straight line, so the closest approach is known in closed form
 *    (sweptDistance2). The drift velocity is recovered from the synchronised
 *    state by undoing the closing half kick: v_half = v − a·dt/2, which
 *    requires ax, ay to be the accelerations at the current positions.
 *
 * Chains are resolved by transitivity: if A–B and B–C are both closer than the
 * radius, all three merge even when A–C is not. A group is a connected
 * component of the "closer than radius" graph (union–find), which does not
 * depend on the order in which pairs are visited, so the outcome is
 * deterministic. The merged body takes the slot of the group's lowest index
 * and the survivors keep their relative order.
 *
 * Two massless bodies are never merged with each other (their centre of mass
 * is undefined); a massless body is simply absorbed by a massive one.
 */
export function mergeCloseBodies(bodies: Bodies, radius: number, sweepDt = 0): number {
  const { n, x, y, vx, vy, ax, ay, m } = bodies;
  const radius2 = radius * radius;
  const half = 0.5 * sweepDt;
  // Pairs that end the step further apart than this cannot have touched during
  // it, so all but a few pairs are dismissed on their separation alone.
  const reach = radius + (sweepDt > 0 ? maxRelativeDrift(bodies, sweepDt) : 0);
  const reach2 = reach * reach;

  // parent[i] < i for every non-root, so each root is the lowest index of its group.
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (i: number): number => {
    while (parent[i] !== i) {
      parent[i] = parent[parent[i]]; // path halving
      i = parent[i];
    }
    return i;
  };

  let linked = false;
  for (let i = 0; i < n; i++) {
    const xi = x[i];
    const yi = y[i];
    // Velocity of body i during the drift (unused, and equal to v, when sweepDt = 0).
    const wxi = vx[i] - ax[i] * half;
    const wyi = vy[i] - ay[i] * half;
    for (let j = i + 1; j < n; j++) {
      const dx = x[j] - xi;
      const dy = y[j] - yi;
      let d2 = dx * dx + dy * dy;
      if (d2 >= reach2) continue;
      if (d2 >= radius2) {
        // Within reach only when sweeping (reach = radius otherwise).
        d2 = sweptDistance2(dx, dy, vx[j] - ax[j] * half - wxi, vy[j] - ay[j] * half - wyi, sweepDt);
      }
      if (d2 >= radius2 || m[i] + m[j] <= 0) continue;
      const ri = find(i);
      const rj = find(j);
      if (ri < rj) parent[rj] = ri;
      else if (rj < ri) parent[ri] = rj;
      linked = true;
    }
  }
  if (!linked) return 0;

  // Roots come before their members, so one ascending pass can turn a root
  // into mass-weighted sums the first time a member reaches it. Bodies that
  // are not part of any group are never touched (no roundoff from m·x/m).
  const summed = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (r === i) continue;
    if (summed[r] === 0) {
      summed[r] = 1;
      x[r] *= m[r];
      y[r] *= m[r];
      vx[r] *= m[r];
      vy[r] *= m[r];
    }
    x[r] += m[i] * x[i];
    y[r] += m[i] * y[i];
    vx[r] += m[i] * vx[i];
    vy[r] += m[i] * vy[i];
    m[r] += m[i];
  }

  // Normalise the merged bodies and close the gaps left by the absorbed ones.
  let w = 0;
  for (let i = 0; i < n; i++) {
    if (parent[i] !== i) continue;
    if (summed[i] === 1) {
      x[i] /= m[i];
      y[i] /= m[i];
      vx[i] /= m[i];
      vy[i] /= m[i];
    }
    if (w !== i) {
      x[w] = x[i];
      y[w] = y[i];
      vx[w] = vx[i];
      vy[w] = vy[i];
      ax[w] = ax[i];
      ay[w] = ay[i];
      m[w] = m[i];
    }
    w++;
  }
  bodies.n = w;
  return n - w;
}
