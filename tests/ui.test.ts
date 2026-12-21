import { describe, expect, it } from 'vitest';
import { wheelZoomFactor } from '../src/ui/cameraControls';
import { hotkeyAction } from '../src/ui/hotkeys';
import { StepMeter } from '../src/ui/meters';

describe('wheelZoomFactor', () => {
  it('scrolling up zooms in, down zooms out', () => {
    expect(wheelZoomFactor(-100, 0, false)).toBeGreaterThan(1);
    expect(wheelZoomFactor(100, 0, false)).toBeLessThan(1);
  });

  it('is exponential: opposite travel cancels and travel adds up', () => {
    expect(wheelZoomFactor(50, 0, false) * wheelZoomFactor(-50, 0, false)).toBeCloseTo(1, 12);
    expect(wheelZoomFactor(30, 0, false) * wheelZoomFactor(70, 0, false)).toBeCloseTo(wheelZoomFactor(100, 0, false), 12);
  });

  it('pinch (ctrlKey) is more sensitive than scrolling, and huge deltas are capped', () => {
    expect(wheelZoomFactor(-5, 0, true)).toBeGreaterThan(wheelZoomFactor(-5, 0, false));
    expect(wheelZoomFactor(-1e6, 0, false)).toBe(wheelZoomFactor(-400, 0, false));
  });

  it('line-mode wheels travel further per unit than pixel-mode ones', () => {
    expect(wheelZoomFactor(-3, 1, false)).toBeGreaterThan(wheelZoomFactor(-3, 0, false));
  });
});

describe('hotkeyAction', () => {
  it('maps the documented keys, by physical key', () => {
    expect(hotkeyAction('Space')).toEqual({ kind: 'togglePause' });
    expect(hotkeyAction('KeyR')).toEqual({ kind: 'reset' });
    expect(hotkeyAction('KeyC')).toEqual({ kind: 'center' });
    expect(hotkeyAction('Digit1')).toEqual({ kind: 'preset', index: 0 });
    expect(hotkeyAction('Digit5')).toEqual({ kind: 'preset', index: 4 });
    expect(hotkeyAction('Numpad3')).toEqual({ kind: 'preset', index: 2 });
  });

  it('ignores other keys', () => {
    expect(hotkeyAction('Digit0')).toBeNull();
    expect(hotkeyAction('KeyQ')).toBeNull();
    expect(hotkeyAction('Enter')).toBeNull();
  });
});

describe('StepMeter', () => {
  it('averages rate and cost over a window, and ignores the gap of a hidden tab', () => {
    const meter = new StepMeter();
    for (let k = 0; k <= 60; k++) meter.update(k, 5 * k, (k * 1000) / 60);
    expect(meter.stepsPerSecond).toBeCloseTo(60, 6);
    expect(meter.msPerStep).toBeCloseTo(5, 6);
    meter.update(61, 305, 60_000);
    expect(meter.stepsPerSecond).toBeCloseTo(60, 6);
  });
});
