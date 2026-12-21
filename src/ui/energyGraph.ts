import { SimEvent, type EnergySample } from '../physics/simulation';

/** Samples kept: at the 30 samples per second of the CPU physics, the last 20 seconds. */
const CAPACITY = 600;

/** Plot size in CSS pixels. */
const WIDTH = 300;
const HEIGHT = 116;
/** Margins around the plot area: decade labels on the left, time labels below. */
const MARGIN = { left: 38, right: 6, top: 6, bottom: 15 };

/** The log axis never goes below this decade: |ΔE/E₀| ~ 1e-16 is double-precision roundoff. */
const MIN_DECADE = -17;
const MAX_DECADE = 3;
/** Fewest decades shown, so a nearly constant error is not blown up into noise. */
const MIN_SPAN = 3;

const LINE_COLOR = '#9dbcff';
const GRID_COLOR = 'rgb(255 255 255 / 7%)';
const LABEL_COLOR = '#646b80';
const FONT = "10px ui-monospace, 'SF Mono', SFMono-Regular, Menlo, Consolas, monospace";

/** Marker colour per kind of event; when several coincide the first match wins. */
const MARKERS: ReadonlyArray<{ mask: number; color: string; label: string }> = [
  { mask: SimEvent.Merge, color: '#ff7a9a', label: 'merge / capture' },
  { mask: SimEvent.BodyAdded | SimEvent.BodyRemoved, color: '#ffcf7a', label: 'add / remove' },
  { mask: SimEvent.Softening | SimEvent.TimeStep, color: '#b79cff', label: 'ε or dt changed' },
];

/**
 * Real-time plot of the relative energy error |ΔE/E₀| on a logarithmic axis.
 *
 * This is the honesty check of the integrator: a symplectic scheme shows a
 * bounded, oscillating error whose level scales as dt², while a close
 * encounter that the step does not resolve shows up as a jump.
 *
 * Each point is the PEAK error since the previous sample, so nothing is hidden
 * between samples. (In GPU mode the energy is only known at the samples.) What
 * the numbers were computed with is written next to them: in single precision
 * the floor of the error is set by roundoff, not by the integrator. Events that change the energy for legitimate reasons are
 * drawn as vertical markers; the simulation keeps their energy jump out of the
 * error, and after a merge, a removal or a new dt the error is measured afresh,
 * so the curve drops at such a marker and builds up again. History is a fixed
 * ring buffer; drawing happens only when a sample arrives.
 */
export class EnergyGraph {
  readonly element: HTMLElement;

  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly quantity: HTMLElement;
  private readonly precision: HTMLElement;
  private readonly errorValue: HTMLElement;
  private readonly energyValue: HTMLElement;
  private dpr = 0;

  // Ring buffer: `head` is the slot the next sample goes into.
  private readonly peaks = new Float64Array(CAPACITY);
  private readonly times = new Float64Array(CAPACITY);
  private readonly events = new Uint8Array(CAPACITY);
  private head = 0;
  private count = 0;

  constructor() {
    this.element = document.createElement('figure');
    this.element.className = 'energy';

    const caption = document.createElement('figcaption');
    this.quantity = document.createElement('span');
    this.quantity.className = 'energy-quantity';
    this.errorValue = document.createElement('output');
    this.errorValue.id = 'energy-error';
    this.precision = document.createElement('span');
    this.precision.id = 'energy-precision';
    this.precision.className = 'energy-precision';
    caption.append(this.quantity, this.precision, this.errorValue);

    this.canvas = document.createElement('canvas');
    this.canvas.id = 'energy-graph';
    this.canvas.style.width = `${WIDTH}px`;
    this.canvas.style.height = `${HEIGHT}px`;
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'Relative energy error over time, logarithmic axis');
    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available in this browser');
    this.ctx = ctx;

    const footer = document.createElement('div');
    footer.className = 'energy-footer';
    const energy = document.createElement('span');
    energy.append('E = ');
    this.energyValue = document.createElement('output');
    this.energyValue.id = 'energy-total';
    energy.append(this.energyValue);
    const legend = document.createElement('span');
    legend.className = 'energy-legend';
    for (const marker of MARKERS) {
      const item = document.createElement('span');
      item.style.setProperty('--marker', marker.color);
      item.textContent = marker.label;
      legend.append(item);
    }
    footer.append(energy, legend);

    this.element.append(caption, this.canvas, footer);
    this.setQuantity(true);
  }

  /** Whether the graph is on screen. History is still collected while it is hidden. */
  get visible(): boolean {
    return !this.element.hidden;
  }

  set visible(on: boolean) {
    if (on === this.visible) return;
    this.element.hidden = !on;
    if (on) this.draw();
  }

  /**
   * Appends a sample to the history and redraws.
   * @param precision where and with which numbers it was computed, e.g. "CPU f64"
   */
  push(sample: EnergySample, precision: string): void {
    setText(this.precision, precision);
    // A new scene has nothing to do with the old curve.
    if (sample.events & SimEvent.Reset) {
      this.head = 0;
      this.count = 0;
    }
    this.peaks[this.head] = sample.peak;
    this.times[this.head] = sample.time;
    this.events[this.head] = sample.events;
    this.head = (this.head + 1) % CAPACITY;
    if (this.count < CAPACITY) this.count++;

    this.setQuantity(sample.relativeToReference);
    setText(this.errorValue, formatError(sample.error));
    setText(this.energyValue, formatEnergy(sample.energy));
    if (this.visible) this.draw();
  }

  /** Names the plotted quantity: the fallback normalisation is shown when E₀ ≈ 0. */
  private setQuantity(relativeToReference: boolean): void {
    setText(this.quantity, relativeToReference ? 'Energy error |ΔE/E₀|' : 'Energy error |ΔE|/(T+|U|)');
  }

  /** Ring-buffer slot of the k-th oldest sample, k ∈ [0, count). */
  private slot(k: number): number {
    return (this.head - this.count + k + CAPACITY) % CAPACITY;
  }

  private draw(): void {
    const { ctx, count } = this;
    this.fitBackingStore();
    ctx.clearRect(0, 0, WIDTH, HEIGHT);

    const left = MARGIN.left;
    const right = WIDTH - MARGIN.right;
    const top = MARGIN.top;
    const bottom = HEIGHT - MARGIN.bottom;
    const [lo, hi] = this.decadeRange();
    const xOf = (k: number): number => right - ((count - 1 - k) * (right - left)) / (CAPACITY - 1);
    // Log axis; an exact zero (no error at all) sits on the bottom edge.
    const yOf = (value: number): number => {
      const decade = value > 0 ? Math.min(hi, Math.max(lo, Math.log10(value))) : lo;
      return bottom - ((decade - lo) / (hi - lo)) * (bottom - top);
    };

    // Decade grid, thinned out when many decades are visible.
    const stride = hi - lo <= 6 ? 1 : hi - lo <= 12 ? 2 : 4;
    ctx.font = FONT;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'right';
    ctx.lineWidth = 1;
    ctx.strokeStyle = GRID_COLOR;
    ctx.fillStyle = LABEL_COLOR;
    ctx.beginPath();
    for (let decade = hi; decade >= lo; decade -= stride) {
      const y = Math.round(yOf(10 ** decade)) + 0.5;
      ctx.moveTo(left, y);
      ctx.lineTo(right, y);
      ctx.fillText(`1e${decade}`, left - 5, y);
    }
    ctx.stroke();

    // Event markers behind the curve.
    for (const marker of MARKERS) {
      ctx.strokeStyle = marker.color;
      ctx.globalAlpha = 0.55;
      ctx.beginPath();
      for (let k = 0; k < count; k++) {
        if (this.markerOf(this.events[this.slot(k)]) !== marker) continue;
        const x = Math.round(xOf(k)) + 0.5;
        ctx.moveTo(x, top);
        ctx.lineTo(x, bottom);
      }
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    ctx.strokeStyle = LINE_COLOR;
    ctx.lineWidth = 1.25;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let k = 0; k < count; k++) {
      const x = xOf(k);
      const y = yOf(this.peaks[this.slot(k)]);
      if (k === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();

    // Simulation time at both ends of the visible history.
    if (count > 0) {
      ctx.fillStyle = LABEL_COLOR;
      ctx.textBaseline = 'bottom';
      ctx.textAlign = 'right';
      ctx.fillText(`t = ${this.times[this.slot(count - 1)].toFixed(2)}`, right, HEIGHT);
      const oldestX = xOf(0);
      if (oldestX < right - 130) {
        ctx.textAlign = 'left';
        ctx.fillText(this.times[this.slot(0)].toFixed(2), oldestX, HEIGHT);
      }
    }
  }

  /** Whole decades [lo, hi] that contain every visible non-zero value. */
  private decadeRange(): [number, number] {
    let min = Number.POSITIVE_INFINITY;
    let max = 0;
    for (let k = 0; k < this.count; k++) {
      const value = this.peaks[this.slot(k)];
      if (!(value > 0)) continue;
      if (value < min) min = value;
      if (value > max) max = value;
    }
    if (max === 0) return [-16, -16 + MIN_SPAN]; // nothing but exact zeros so far
    const hi = Math.min(MAX_DECADE, Math.max(MIN_DECADE + MIN_SPAN, Math.ceil(Math.log10(max))));
    const lo = Math.max(MIN_DECADE, Math.min(hi - MIN_SPAN, Math.floor(Math.log10(min))));
    return [lo, hi];
  }

  private markerOf(events: number): (typeof MARKERS)[number] | undefined {
    return MARKERS.find((marker) => (events & marker.mask) !== 0);
  }

  /** Sizes the backing store for the current devicePixelRatio; drawing stays in CSS pixels. */
  private fitBackingStore(): void {
    const dpr = window.devicePixelRatio;
    if (dpr === this.dpr) return;
    this.dpr = dpr;
    this.canvas.width = Math.round(WIDTH * dpr);
    this.canvas.height = Math.round(HEIGHT * dpr);
    this.ctx.setTransform(this.canvas.width / WIDTH, 0, 0, this.canvas.height / HEIGHT, 0, 0);
  }
}

function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

/** Scientific notation, e.g. 3.21e-7; an exact zero is printed as such. */
function formatError(error: number): string {
  return error === 0 ? '0' : error.toExponential(2);
}

function formatEnergy(energy: number): string {
  if (energy === 0) return '0';
  const magnitude = Math.abs(energy);
  return magnitude >= 1e-3 && magnitude < 1e5 ? energy.toPrecision(6) : energy.toExponential(4);
}
