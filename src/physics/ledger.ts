/**
 * Below this fraction of the energy scale T + |U| the reference energy counts
 * as zero and the error is normalised by the scale instead (see below).
 */
const DEGENERATE_REFERENCE = 1e-6;

export interface EnergyError {
  /** |E − E₀| divided by |E₀|, or by T + |U| when E₀ is degenerate. */
  value: number;
  /** False when E₀ ≈ 0 and the fallback normalisation T + |U| was used. */
  relativeToReference: boolean;
}

/**
 * Relative energy error |E − E₀| / |E₀|, guarded against E₀ ≈ 0.
 *
 * E₀ can vanish for perfectly reasonable systems (a parabolic encounter has
 * T = −U), where dividing by it says nothing about the integrator. When |E₀|
 * is negligible next to the energy scale T + |U|, the error is measured
 * against that scale instead.
 *
 * A system with no energy scale at all (T + |U| = 0: nothing, or bodies at
 * rest that do not interact) has no dynamics for an integrator to get wrong,
 * so its error is 0 whatever the reference says.
 */
export function energyError(total: number, reference: number, kinetic: number, potential: number): EnergyError {
  const scale = kinetic + Math.abs(potential);
  if (scale === 0) return { value: 0, relativeToReference: true };
  const relativeToReference = Math.abs(reference) > DEGENERATE_REFERENCE * scale;
  return {
    value: Math.abs(total - reference) / (relativeToReference ? Math.abs(reference) : scale),
    relativeToReference,
  };
}

/**
 * Energy bookkeeping that separates integrator error from legitimate changes.
 *
 * Between events the system is closed, so the integrator should conserve
 * E = T + U and |E − E₀| measures exactly how well it does. Events change E
 * for reasons that have nothing to do with the integrator, and each of them
 * must leave the measured error alone. There are two ways to do that, and
 * which one is right depends on what the event does to the bodies:
 *
 * rebase() — the event adds to a system that otherwise carries on (a new body,
 * a different softening length). The reference moves by the jump,
 *
 *   E₀ ← E₀ + (E_after − E_before),
 *
 * so E − E₀, the error accumulated so far, is continuous across the event: an
 * encounter in progress keeps its place on the curve.
 *
 * rereference() — the event ends the system the error was measured in, and
 * E₀ ← E_after starts the measurement again from zero:
 *
 *  - A merge or a removal deletes degrees of freedom together with the energy
 *    AND the error they held. A merge happens at closest approach, where
 *    leapfrog's error is at a transient peak that lives almost entirely in the
 *    relative motion of the merging pair — the very motion the merge discards.
 *    Carrying E − E₀ across would freeze that transient into the ledger and
 *    then divide it by the little energy that is left: two stars that fall
 *    together and merge into one body at rest (E = 0, which no integrator can
 *    get wrong) would read |ΔE/E₀| = 1 forever.
 *  - A new time step is a new integrator. Leapfrog nearly conserves a shadow energy
 *    E + dt²·E₂(x, v) + …, so E − E₀ = dt²·(E₂(start) − E₂(now)): a function
 *    of the state, not a debt that grows. Keeping the offset left by the old
 *    step would hide the dt² scaling of the new one behind it.
 *
 * What is dropped is not hidden: the graph keeps its history and the peak
 * reached before the event is still reported (see takePeak()).
 */
export class EnergyLedger {
  kinetic = 0;
  potential = 0;
  /** Reference energy E₀. */
  reference = 0;
  /** Current relative error, see energyError(). */
  error = 0;
  /** False while E₀ ≈ 0 and the error is normalised by T + |U| instead. */
  relativeToReference = true;

  private peak = 0;

  get total(): number {
    return this.kinetic + this.potential;
  }

  /** New scene: the current energy becomes the reference and the peak is forgotten. */
  reset(kinetic: number, potential: number): void {
    this.peak = 0;
    this.rereference(kinetic, potential);
  }

  /** Energy after an integrator step: any change is integrator error. */
  observe(kinetic: number, potential: number): void {
    this.kinetic = kinetic;
    this.potential = potential;
    this.refresh();
  }

  /** Energy after an event the system carries on through: the jump is moved into E₀. */
  rebase(kinetic: number, potential: number): void {
    const before = this.total;
    this.kinetic = kinetic;
    this.potential = potential;
    this.reference += this.total - before;
    this.refresh();
  }

  /**
   * Energy after an event that starts the measurement again: E₀ becomes the
   * current energy. The peak reached before the event stays until it is read.
   */
  rereference(kinetic: number, potential: number): void {
    this.kinetic = kinetic;
    this.potential = potential;
    this.reference = kinetic + potential;
    this.refresh();
  }

  /**
   * Largest error seen since the previous call. The error oscillates within
   * every orbit, so a display that samples less often than the integrator
   * steps would otherwise miss the peaks and flatter the integrator.
   */
  takePeak(): number {
    const peak = this.peak;
    this.peak = this.error;
    return peak;
  }

  private refresh(): void {
    const { value, relativeToReference } = energyError(this.total, this.reference, this.kinetic, this.potential);
    this.error = value;
    this.relativeToReference = relativeToReference;
    if (value > this.peak) this.peak = value;
  }
}
