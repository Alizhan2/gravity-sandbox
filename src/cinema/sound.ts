import type { Merger } from './merger';

export interface SoundOptions {
  sampleRate: number;
  /** Units of M that pass per second of the film. */
  timePerSecond: number;
  /** Length of one unit of M for the detector, in seconds. */
  unitSeconds: number;
  /** Factor on the true frequency. */
  pitch: number;
}

/** Overtones, so that small loudspeakers, which swallow the lowest notes, still give an impression of them. */
const OVERTONES = [1, 0.35, 0.16, 0.07];
const FADE_SECONDS = 0.4;

/**
 * The gravitational wave as sound. At every moment of the film the note has
 * the frequency the wave has at that moment (times `pitch`), however slowly
 * the film runs: like a recording that is stretched without changing its pitch.
 * If it runs at true speed with pitch 1 this is the wave itself, plus overtones.
 */
export function chirpSound(merger: Merger, options: SoundOptions): Float32Array<ArrayBuffer> {
  const { sampleRate, timePerSecond, unitSeconds, pitch } = options;
  const length = Math.ceil((merger.duration / timePerSecond) * sampleRate);
  const samples = new Float32Array(length);
  const full = OVERTONES.reduce((a, b) => a + b);
  const fade = Math.min(FADE_SECONDS, length / sampleRate / 10);
  let turns = 0;
  for (let i = 0; i < length; i++) {
    const seconds = i / sampleRate;
    const t = seconds * timePerSecond;
    // The wave has twice the frequency of the orbit.
    turns += (pitch * merger.at(merger.frequency, t)) / Math.PI / unitSeconds / sampleRate;
    let value = 0;
    OVERTONES.forEach((gain, k) => (value += gain * Math.sin(2 * Math.PI * (k + 1) * turns)));
    const envelope = Math.min(1, seconds / fade, (length - i) / sampleRate / fade);
    samples[i] = (value / full) * merger.at(merger.amplitude, t) * envelope;
  }
  return samples;
}

/** Plays sounds. The browser allows it only after the user has pressed something. */
export class SoundPlayer {
  private context: AudioContext | null = null;
  private source: AudioBufferSourceNode | null = null;
  private volume: GainNode | null = null;
  private startedAt = 0;
  muted = false;

  play(merger: Merger, options: Omit<SoundOptions, 'sampleRate'>): void {
    this.stop();
    const context = (this.context ??= new AudioContext());
    void context.resume();
    const samples = chirpSound(merger, { ...options, sampleRate: context.sampleRate });
    const buffer = context.createBuffer(1, samples.length, context.sampleRate);
    buffer.copyToChannel(samples, 0);
    this.source = context.createBufferSource();
    this.source.buffer = buffer;
    this.volume = context.createGain();
    this.volume.gain.value = this.muted ? 0 : 0.9;
    this.source.connect(this.volume).connect(context.destination);
    this.startedAt = context.currentTime;
    this.source.start();
  }

  /** Seconds since play() by the clock of the sound; null if it is not running. */
  get elapsed(): number | null {
    return this.source && this.context?.state === 'running' ? this.context.currentTime - this.startedAt : null;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.volume) this.volume.gain.value = muted ? 0 : 0.9;
  }

  stop(): void {
    this.source?.stop();
    this.source?.disconnect();
    this.source = null;
  }
}
