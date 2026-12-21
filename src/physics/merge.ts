import type { Bodies } from './bodies';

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
 * changes, so the total energy jumps — the caller must rebase its energy
 * reference and recompute accelerations.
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
export function mergeCloseBodies(bodies: Bodies, radius: number): number {
  const { n, x, y, vx, vy, ax, ay, m } = bodies;
  const radius2 = radius * radius;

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
    for (let j = i + 1; j < n; j++) {
      const dx = x[j] - x[i];
      const dy = y[j] - y[i];
      if (dx * dx + dy * dy >= radius2 || m[i] + m[j] <= 0) continue;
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
