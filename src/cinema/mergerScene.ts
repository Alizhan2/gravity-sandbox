import type { Vec3 } from './kerr';
import { Merger, SUN_KM, SUN_SECONDS } from './merger';
import type { MergerView } from './renderer';
import { SoundPlayer } from './sound';

/** The first gravitational wave ever measured, GW150914: 36 and 29 suns, whose light-travel shift is 9 %. */
export const FIRST_RATIO = 36 / 29;
const TOTAL_SUNS = 65;
const REDSHIFT = 0.09;
/** One unit of M as it arrives at the Earth, in seconds. */
const UNIT_SECONDS = TOTAL_SUNS * (1 + REDSHIFT) * SUN_SECONDS;

const START_SEPARATION = 11;
/** Units of M per second of the slow film. */
const FILM_RATE = 80;
/** In the film the sound is two octaves higher than the wave: few loudspeakers can play it as low as it is. */
const FILM_PITCH = 4;
/** Entries of the table of the past that the waves are drawn from, and their spacing in M. */
export const PAST_ENTRIES = 256;
const PAST_STEP = 0.5;

/** The merger as a film with sound: which moment is shown, and what there is to say about it. */
export class MergerScene {
  readonly sound = new SoundPlayer();
  merger = new Merger(FIRST_RATIO, START_SEPARATION);
  waves = true;
  /** Units of M per second. */
  private rate = FILM_RATE;
  /** Time in M since the start of the film. */
  private time = 0;
  private readonly past = new Float32Array(2 * PAST_ENTRIES);

  constructor(private readonly graph: StrainGraph) {}

  /** Starts over; `slow` = film, otherwise at the speed at which it really happened. */
  play(slow: boolean): void {
    this.rate = slow ? FILM_RATE : 1 / UNIT_SECONDS;
    this.time = 0;
    this.sound.play(this.merger, {
      timePerSecond: this.rate,
      unitSeconds: UNIT_SECONDS,
      pitch: slow ? FILM_PITCH : 1,
    });
    this.graph.reset(this.merger, UNIT_SECONDS);
  }

  setRatio(ratio: number): void {
    this.merger = new Merger(ratio, START_SEPARATION);
    this.play(true);
  }

  advance(dt: number): void {
    // Some time is left for the last waves to leave the picture.
    const end = this.merger.duration + 400;
    // The sound sets the pace: picture and sound cannot drift apart.
    const { elapsed } = this.sound;
    this.time = Math.min(end, elapsed === null ? this.time + this.rate * dt : Math.max(this.time, elapsed * this.rate));
    this.graph.draw(this.time);
  }

  get merged(): boolean {
    return this.time >= this.merger.peakTime;
  }

  view(position: Vec3, axes: readonly number[]): MergerView {
    const { merger, time, past } = this;
    const angle = merger.at(merger.phase, time);
    // Schwarzschild radii: r_s = 2 M.
    const separation = merger.at(merger.separation, time) / 2;
    const [m1, m2] = merger.masses;
    // The waves carry some of the mass away.
    const left = this.merged ? merger.finalMass : 1;
    for (let i = 0; i < PAST_ENTRIES; i++) {
      const then = time - i * PAST_STEP;
      // Relative to now, and thereby small enough for float32.
      past[2 * i] = merger.at(merger.phase, then);
      past[2 * i + 1] = then > merger.duration ? 0 : merger.at(merger.amplitude, then);
    }
    const c = Math.cos(angle);
    const s = Math.sin(angle);
    return {
      position,
      axes,
      holes: [m2 * separation * c, m2 * separation * s, -m1 * separation * c, -m1 * separation * s],
      radii: [m1 * left, m2 * left],
      waves: this.waves,
      past,
      pastPerRadius: 2 / PAST_STEP,
    };
  }

  facts(): [string, string][] {
    const { merger, time } = this;
    const [m1, m2] = merger.masses;
    const lost = TOTAL_SUNS * (1 - merger.finalMass);
    if (time > merger.peakTime + 60) {
      return [
        ['New black hole', `${(TOTAL_SUNS * merger.finalMass).toFixed(0)} suns`],
        ['Its rotation', `${(100 * merger.finalSpin).toFixed(0)} %`],
        ['Turned into waves', `${lost.toFixed(1)} suns`],
      ];
    }
    const frequency = merger.at(merger.frequency, time);
    const speed = Math.cbrt(frequency);
    return [
      ['Masses', `${(TOTAL_SUNS * m1).toFixed(0)} + ${(TOTAL_SUNS * m2).toFixed(0)} suns`],
      ['Distance', `${Math.round(merger.at(merger.separation, time) * TOTAL_SUNS * SUN_KM)} km`],
      // Relative speed of the two, which means little once they touch.
      ['Speed', this.merged ? '–' : `${(100 * speed).toFixed(0)} % of light`],
      ['Frequency', `${(frequency / Math.PI / UNIT_SECONDS).toFixed(0)} Hz`],
    ];
  }
}

const GRAPH_WIDTH = 460;
const GRAPH_HEIGHT = 92;

/** The signal as a detector on Earth records it, drawn as it arrives. */
export class StrainGraph {
  readonly element = document.createElement('figure');
  private readonly canvas = document.createElement('canvas');
  private merger: Merger | null = null;
  private drawnUntil = 0;

  constructor() {
    this.element.className = 'cinema-strain';
    const caption = document.createElement('figcaption');
    caption.textContent = 'What a detector on Earth measures: space is stretched and squeezed';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.canvas.style.width = `${GRAPH_WIDTH}px`;
    this.canvas.style.height = `${GRAPH_HEIGHT}px`;
    this.element.append(this.canvas, caption);
  }

  reset(merger: Merger, unitSeconds: number): void {
    this.merger = merger;
    this.drawnUntil = 0;
    const ratio = window.devicePixelRatio;
    this.canvas.width = Math.round(GRAPH_WIDTH * ratio);
    this.canvas.height = Math.round(GRAPH_HEIGHT * ratio);
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(ratio, ratio);
    // One mark every tenth of a second, counted from the peak.
    ctx.fillStyle = 'rgb(255 255 255 / 35%)';
    ctx.font = '10px ui-monospace, Menlo, monospace';
    ctx.textAlign = 'center';
    for (let tenth = -20; tenth <= 5; tenth++) {
      const t = merger.peakTime + tenth / 10 / unitSeconds;
      if (t < 0 || t > merger.duration) continue;
      const x = (t / merger.duration) * GRAPH_WIDTH;
      ctx.fillRect(x, GRAPH_HEIGHT - 16, 1, 4);
      ctx.fillText(tenth === 0 ? 'merger' : `${(tenth / 10).toFixed(1)} s`, Math.min(x, GRAPH_WIDTH - 22), GRAPH_HEIGHT - 2);
    }
  }

  draw(time: number): void {
    const { merger } = this;
    const ctx = this.canvas.getContext('2d');
    const until = Math.min(time, merger?.duration ?? 0);
    if (!ctx || !merger || until <= this.drawnUntil) return;
    const middle = (GRAPH_HEIGHT - 16) / 2;
    ctx.strokeStyle = '#9dbcff';
    ctx.lineWidth = 1.5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    const step = merger.duration / GRAPH_WIDTH / 4;
    for (let t = this.drawnUntil; ; t = Math.min(t + step, until)) {
      const x = (t / merger.duration) * GRAPH_WIDTH;
      const y = middle - (middle - 3) * merger.strain(t);
      if (t === this.drawnUntil) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
      if (t >= until) break;
    }
    ctx.stroke();
    this.drawnUntil = until;
  }
}
