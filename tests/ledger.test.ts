import { describe, expect, it } from 'vitest';
import { EnergyLedger, energyError } from '../src/physics/ledger';

describe('energyError', () => {
  it('is |E − E₀| / |E₀| for an ordinary bound system', () => {
    // T = 1, U = −3, E = −2; reference −2.002
    const { value, relativeToReference } = energyError(-2, -2.002, 1, -3);
    expect(value).toBeCloseTo(0.002 / 2.002, 15);
    expect(relativeToReference).toBe(true);
  });

  it('falls back to the energy scale T + |U| when E₀ is zero', () => {
    // A parabolic encounter: T = −U, so E₀ = 0 although plenty of energy is in play.
    const { value, relativeToReference } = energyError(1e-3, 0, 2.0005, -1.9995);
    expect(relativeToReference).toBe(false);
    expect(value).toBeCloseTo(1e-3 / 4, 15);
  });

  it('is zero, not NaN, when there is no energy at all', () => {
    expect(energyError(0, 0, 0, 0)).toEqual({ value: 0, relativeToReference: true });
  });

  it('is zero for a system with no energy scale, whatever the reference says', () => {
    // One body at rest: T = U = 0. A leftover reference must not turn into a 100 % error.
    expect(energyError(0, 0.05, 0, 0)).toEqual({ value: 0, relativeToReference: true });
  });
});

describe('EnergyLedger', () => {
  it('reports integrator error relative to the reference', () => {
    const ledger = new EnergyLedger();
    ledger.reset(1, -3);
    expect(ledger.reference).toBe(-2);
    expect(ledger.error).toBe(0);

    ledger.observe(1.01, -3);
    expect(ledger.total).toBeCloseTo(-1.99, 15);
    expect(ledger.error).toBeCloseTo(0.005, 12);
  });

  it('moves the jump of a non-Hamiltonian event into E₀, keeping E − E₀ continuous', () => {
    const ledger = new EnergyLedger();
    ledger.reset(1, -3);
    ledger.observe(1.01, -3); // integrator error so far: +0.01
    ledger.rebase(4, -10); // an event took E from −1.99 to −6
    expect(ledger.reference).toBeCloseTo(-6.01, 12);
    expect(ledger.total - ledger.reference).toBeCloseTo(0.01, 12);
    expect(ledger.error).toBeCloseTo(0.01 / 6.01, 12);
  });

  it('starts the measurement again on rereference, without forgetting the peak before it', () => {
    const ledger = new EnergyLedger();
    ledger.reset(1, -3);
    ledger.observe(1.04, -3); // error 0.02 so far
    ledger.rereference(0.5, -0.75); // what is left after the event: E = −0.25
    expect(ledger.reference).toBe(-0.25);
    expect(ledger.error).toBe(0);
    ledger.observe(0.5005, -0.75);
    expect(ledger.error).toBeCloseTo(0.002, 12); // relative to the new E₀, not 0.02 / 0.25
    expect(ledger.takePeak()).toBeCloseTo(0.02, 12); // the peak before the event is still reported
    expect(ledger.takePeak()).toBeCloseTo(0.002, 12);
  });

  it('holds the peak error between samples', () => {
    const ledger = new EnergyLedger();
    ledger.reset(1, -3);
    ledger.observe(1.02, -3); // error 0.01
    ledger.observe(1.002, -3); // error 0.001
    expect(ledger.takePeak()).toBeCloseTo(0.01, 12);
    // The next interval starts from the current error, not from the old peak.
    expect(ledger.takePeak()).toBeCloseTo(0.001, 12);
    ledger.reset(1, -3);
    expect(ledger.takePeak()).toBe(0);
  });
});
