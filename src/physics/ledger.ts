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
 * E₀ can vanish for perfectly reasonable systems (a body at rest, a parabolic
 * encounter), where dividing by it says nothing about the integrator. When
 * |E₀| is negligible next to the energy scale T + |U|, the error is measured
 * against that scale instead; with no energy at all (T + |U| = 0) there is
 * nothing to violate and the error is 0.
 */
export function energyError(total: number, reference: number, kinetic: number, potential: number): EnergyError {
  const scale = kinetic + Math.abs(potential);
  const relativeToReference = Math.abs(reference) > DEGENERATE_REFERENCE * scale;
  const denominator = relativeToReference ? Math.abs(reference) : scale;
  return {
    value: denominator > 0 ? Math.abs(total - reference) / denominator : 0,
    relativeToReference,
  };
}

/**
 * Energy bookkeeping that separates integrator error from legitimate changes.
 *
 * The integrator conserves E = T + U only up to its truncation error, and
 * |E − E₀| measures exactly that. But adding a body, merging two, or changing
 * the softening length changes E for reasons that have nothing to do with the
 * integrator. Such an event is "rebased": the reference moves by the jump,
 *
 *   E₀ ← E₀ + (E_after − E_before),
 *
 * so E − E₀, the error accumulated by the integrator so far, is continuous
 * across the event. Loading a new scene resets the reference instead.
 *
 * The RELATIVE error can still step at an event, because its denominator |E₀|
 * changes: the same accumulated error is a larger fraction of a system that
 * has less energy left (say, after everything merged into one body).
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

  /** New scene: the current energy becomes the reference, the error is zero. */
  reset(kinetic: number, potential: number): void {
    this.kinetic = kinetic;
    this.potential = potential;
    this.reference = kinetic + potential;
    this.peak = 0;
    this.refresh();
  }

  /** Energy after an integrator step: any change is integrator error. */
  observe(kinetic: number, potential: number): void {
    this.kinetic = kinetic;
    this.potential = potential;
    this.refresh();
  }

  /** Energy after a non-Hamiltonian event: the jump is moved into E₀. */
  rebase(kinetic: number, potential: number): void {
    const before = this.total;
    this.kinetic = kinetic;
    this.potential = potential;
    this.reference += this.total - before;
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
