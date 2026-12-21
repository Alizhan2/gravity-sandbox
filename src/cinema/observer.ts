/*
 * The camera as a physical observer near a black hole that does not spin.
 * Lengths are in Schwarzschild radii (r_s = 1), times in r_s / c.
 *
 * An observer who moves radially with conserved energy ε per unit mass has
 *
 *   dr/dτ = −w,   w = √(ε² − f),   f = 1 − 1/r.
 *
 * ε = √f, w = 0 is hovering at rest; ε = √f(r₀) is falling after having been let
 * go at r₀. Light that reaches this observer from the direction s (a unit
 * vector in their own frame, with s_r its outward component) has, per unit of
 * the photon energy they measure,
 *
 *   E = ε + w s_r            energy at infinity: 1/E is the shift of its frequency
 *   dr/dλ = w + ε s_r        followed backwards, away from the observer
 *   r dφ/dλ = s_t
 *
 * which satisfies the equation of null geodesics, (dr/dλ)² = E² − f (r dφ/dλ)²,
 * identically. Nothing here is singular at r = 1, so the observer can cross the
 * horizon. The shader takes it from there, see blackhole.frag.
 */
export interface Observer {
  /** Distance from the centre, as the circumference of the circle through here divided by 2π. */
  r: number;
  /** Conserved energy per unit mass ε. */
  energy: number;
}

export function lapse2(r: number): number {
  return 1 - 1 / r;
}

export function hovering(r: number): Observer {
  return { r, energy: Math.sqrt(Math.max(0, lapse2(r))) };
}

/** Inward velocity dr/dτ of the observer, without the sign. */
export function infall({ r, energy }: Observer): number {
  return Math.sqrt(Math.max(0, energy * energy - lapse2(r)));
}

/** Lets a falling observer age by `dτ` (midpoint rule). */
export function fall(observer: Observer, dtau: number): void {
  // From rest the velocity is zero, and the acceleration, d²r/dτ² = −1/(2r²), has to start the fall.
  const acceleration = 0.5 / (observer.r * observer.r);
  const half = Math.max(0, observer.r - infall(observer) * 0.5 * dtau - 0.125 * acceleration * dtau * dtau);
  const speed = infall({ r: Math.max(half, 1e-6), energy: observer.energy });
  observer.r = Math.max(0, observer.r - speed * dtau);
}

/**
 * Speed of the observer as measured by someone hovering at the same place, in
 * units of c. Nobody can hover inside the horizon: null there.
 */
export function localSpeed(observer: Observer): number | null {
  const f = lapse2(observer.r);
  return f > 0 ? infall(observer) / observer.energy : null;
}

/** Seconds that pass far away while one passes for somebody hovering at r. */
export function timeDilation(r: number): number {
  return 1 / Math.sqrt(lapse2(r));
}
