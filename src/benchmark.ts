import { BASE_STEPS_PER_SECOND } from './physics/clock';

export type BackendId = 'cpu' | 'gpu';

/** One line of the benchmark: a scene of `n` bodies on one backend. */
export interface BenchmarkCase {
  readonly backend: BackendId;
  readonly n: number;
}

export interface BenchmarkResult extends BenchmarkCase {
  /** Pictures drawn per second, averaged over the measurement. The display's refresh rate is the ceiling. */
  readonly fps: number;
  /** 95 % of the frames took no longer than this, in milliseconds: the mean hides stutter. */
  readonly frameMs95: number;
  /** Integrator steps per second; BASE_STEPS_PER_SECOND were asked for. */
  readonly stepsPerSecond: number;
  /** Mean time one step takes, in milliseconds. */
  readonly msPerStep: number;
}

/** What the benchmark needs from the application. */
export interface BenchmarkHost {
  /** Starts the benchmark scene. */
  load(target: BenchmarkCase): void;
  /** Whether that scene is running and on screen. */
  isReady(target: BenchmarkCase): boolean;
  /** False when the backend has dropped out, e.g. because the GPU device was lost. */
  isAvailable(backend: BackendId): boolean;
}

/** What the frame loop reports to the benchmark after every frame. */
export interface FrameReport {
  /** requestAnimationFrame timestamp, in milliseconds. */
  now: number;
  /** Whether a picture was drawn; the GPU renderer skips frames when it is behind. */
  drawn: boolean;
  /** Running totals of the physics. */
  totalSteps: number;
  totalStepMs: number;
}

/** Left out of the measurement: compiling, filling caches, clocks speeding up. */
export const WARM_UP_MS = 2000;
/** Length of the measurement. */
export const MEASURE_MS = 5000;
/** A scene that is not on screen by then is given up. */
const LOAD_TIMEOUT_MS = 30_000;

/** Rate that counts as holding 60 per second: averages of a 60 Hz display come out slightly below. */
const TARGET_RATE = 0.95 * BASE_STEPS_PER_SECOND;

const CPU_SIZES = [1000, 2000, 3000];
const GPU_SIZES = [10_000, 20_000, 30_000, 40_000, 50_000];

/** The cases for this machine. `maxGpuBodies` is 0 without a usable GPU. */
export function benchmarkPlan(maxGpuBodies: number): BenchmarkCase[] {
  return [
    ...CPU_SIZES.map((n): BenchmarkCase => ({ backend: 'cpu', n })),
    ...GPU_SIZES.filter((n) => n <= maxGpuBodies).map((n): BenchmarkCase => ({ backend: 'gpu', n })),
  ];
}

/** Smooth picture and a simulation that keeps up: both have to hold 60 per second. */
export function holdsTarget({ fps, stepsPerSecond }: BenchmarkResult): boolean {
  return fps >= TARGET_RATE && stepsPerSecond >= TARGET_RATE;
}

type Phase =
  | { kind: 'loading'; since: number }
  | { kind: 'warmUp'; since: number }
  | { kind: 'measuring'; begin: FrameReport; lastDrawn: number; frameMs: number[] };

/**
 * Runs the cases one after the other: load, warm up, measure. It has no timer
 * of its own; the frame loop drives it, so that it measures the application as
 * it is and adds nothing to the load.
 */
export class Benchmark {
  readonly results: BenchmarkResult[] = [];
  /** Cases that could not be measured. */
  readonly failed: BenchmarkCase[] = [];

  private index = 0;
  private phase: Phase | null = null;

  constructor(
    readonly plan: readonly BenchmarkCase[],
    private readonly host: BenchmarkHost,
  ) {}

  /** The case being worked on; null when all are done. */
  get current(): BenchmarkCase | null {
    return this.plan[this.index] ?? null;
  }

  /** Position of the current case in the plan, from 0. */
  get position(): number {
    return this.index;
  }

  /** Call after every frame. Returns true when the benchmark has moved on to another case or is finished. */
  frame(report: FrameReport): boolean {
    const { current, phase, host } = this;
    if (!current) return false;
    const { now } = report;

    if (!host.isAvailable(current.backend)) return this.next(false);
    if (!phase) {
      host.load(current);
      this.phase = { kind: 'loading', since: now };
      return false;
    }
    switch (phase.kind) {
      case 'loading':
        if (host.isReady(current)) this.phase = { kind: 'warmUp', since: now };
        else if (now - phase.since > LOAD_TIMEOUT_MS) return this.next(false);
        return false;

      case 'warmUp':
        // Begins and ends with a drawn frame, so that whole frame times are counted.
        if (now - phase.since >= WARM_UP_MS && report.drawn) {
          this.phase = { kind: 'measuring', begin: { ...report }, lastDrawn: now, frameMs: [] };
        }
        return false;

      case 'measuring': {
        if (!report.drawn) return false;
        phase.frameMs.push(now - phase.lastDrawn);
        phase.lastDrawn = now;
        const elapsed = now - phase.begin.now;
        if (elapsed < MEASURE_MS) return false;
        const steps = report.totalSteps - phase.begin.totalSteps;
        this.results.push({
          ...current,
          fps: (phase.frameMs.length * 1000) / elapsed,
          frameMs95: percentile(phase.frameMs, 0.95),
          stepsPerSecond: (steps * 1000) / elapsed,
          msPerStep: steps > 0 ? (report.totalStepMs - phase.begin.totalStepMs) / steps : 0,
        });
        return this.next(true);
      }
    }
  }

  private next(measured: boolean): true {
    if (!measured && this.current) this.failed.push(this.current);
    this.index++;
    this.phase = null;
    return true;
  }
}

/** Smallest value that at least the share `p` of all values does not exceed. */
function percentile(values: readonly number[], p: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? 0;
}

/** A result as the texts shown in the table, in the order of RESULT_COLUMNS. */
export function resultCells(result: BenchmarkResult): string[] {
  return [
    result.backend.toUpperCase(),
    result.n.toLocaleString('en-US'),
    result.fps.toFixed(0),
    result.frameMs95.toFixed(1),
    result.stepsPerSecond.toFixed(0),
    result.msPerStep.toFixed(2),
    holdsTarget(result) ? 'yes' : 'no',
  ];
}

export const RESULT_COLUMNS = ['Backend', 'Bodies', 'FPS', 'Frame p95, ms', 'Steps/s', 'ms/step', 'Holds 60'] as const;

/** The results as a Markdown table with the conditions they were measured under. */
export function toMarkdown(results: readonly BenchmarkResult[], conditions: readonly string[]): string {
  const row = (cells: readonly string[]): string => `| ${cells.join(' | ')} |`;
  return [
    ...conditions.map((line) => `- ${line}`),
    '',
    row(RESULT_COLUMNS),
    row(RESULT_COLUMNS.map((_, i) => (i === 0 ? '---' : '---:'))),
    ...results.map((result) => row(resultCells(result))),
    '',
  ].join('\n');
}
