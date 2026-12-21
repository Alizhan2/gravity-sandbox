import { describe, expect, it } from 'vitest';
import {
  Benchmark,
  MEASURE_MS,
  WARM_UP_MS,
  benchmarkPlan,
  holdsTarget,
  toMarkdown,
  type BenchmarkCase,
  type BenchmarkHost,
  type BenchmarkResult,
} from '../src/benchmark';

/** An application that is ready `loadMs` after a load and draws every `frameMs`. */
class FakeApp implements BenchmarkHost {
  now = 0;
  steps = 0;
  loads: BenchmarkCase[] = [];
  gpuLost = false;
  loadMs = 100;
  private loadedAt = 0;

  load(target: BenchmarkCase): void {
    this.loads.push(target);
    this.loadedAt = this.now;
  }
  isReady(): boolean {
    return this.now - this.loadedAt >= this.loadMs;
  }
  isAvailable(backend: 'cpu' | 'gpu'): boolean {
    return backend === 'cpu' || !this.gpuLost;
  }

  /** One frame later, with `steps` more steps of `stepMs` each. */
  frame(benchmark: Benchmark, frameMs: number, steps: number, stepMs: number, drawn = true): boolean {
    this.now += frameMs;
    this.steps += steps;
    return benchmark.frame({ now: this.now, drawn, totalSteps: this.steps, totalStepMs: this.steps * stepMs });
  }
}

const CPU: BenchmarkCase = { backend: 'cpu', n: 1000 };
const GPU: BenchmarkCase = { backend: 'gpu', n: 30_000 };

describe('Benchmark', () => {
  it('measures frame rate, step rate and step time', () => {
    const app = new FakeApp();
    const benchmark = new Benchmark([CPU], app);
    // 50 frames per second with one step each.
    while (benchmark.current) app.frame(benchmark, 20, 1, 7);
    const [result] = benchmark.results;
    expect(result.fps).toBeCloseTo(50, 6);
    expect(result.stepsPerSecond).toBeCloseTo(50, 6);
    expect(result.msPerStep).toBeCloseTo(7, 6);
    expect(result.frameMs95).toBeCloseTo(20, 6);
    expect(app.now).toBeGreaterThanOrEqual(app.loadMs + WARM_UP_MS + MEASURE_MS);
  });

  it('leaves loading and warming up out of the result', () => {
    const app = new FakeApp();
    const benchmark = new Benchmark([CPU], app);
    while (app.now < WARM_UP_MS) app.frame(benchmark, 100, 0, 0);
    while (benchmark.current) app.frame(benchmark, 10, 1, 1);
    expect(benchmark.results[0].fps).toBeGreaterThan(95);
  });

  it('counts only frames that were drawn', () => {
    const app = new FakeApp();
    const benchmark = new Benchmark([CPU], app);
    for (let i = 0; benchmark.current; i++) app.frame(benchmark, 10, 1, 1, i % 2 === 0);
    expect(benchmark.results[0].fps).toBeCloseTo(50, 0);
    expect(benchmark.results[0].stepsPerSecond).toBeCloseTo(100, 0);
  });

  it('shows stutter in the 95th percentile, not only in the mean', () => {
    const app = new FakeApp();
    const benchmark = new Benchmark([CPU], app);
    for (let i = 0; benchmark.current; i++) app.frame(benchmark, i % 10 === 0 ? 60 : 10, 1, 1);
    expect(benchmark.results[0].frameMs95).toBe(60);
  });

  it('loads every case once and in order', () => {
    const app = new FakeApp();
    const benchmark = new Benchmark([CPU, GPU], app);
    while (benchmark.current) app.frame(benchmark, 20, 1, 1);
    expect(app.loads).toEqual([CPU, GPU]);
    expect(benchmark.results.map(({ n }) => n)).toEqual([1000, 30_000]);
  });

  it('skips a backend that drops out in the middle, without inventing a result', () => {
    const app = new FakeApp();
    const benchmark = new Benchmark([GPU, { ...GPU, n: 50_000 }, CPU], app);
    while (app.now < WARM_UP_MS + 1000) app.frame(benchmark, 20, 1, 1);
    app.gpuLost = true;
    while (benchmark.current) app.frame(benchmark, 20, 1, 1);
    expect(benchmark.failed.map(({ n }) => n)).toEqual([30_000, 50_000]);
    expect(benchmark.results.map(({ backend }) => backend)).toEqual(['cpu']);
  });

  it('gives up on a scene that never appears', () => {
    const app = new FakeApp();
    app.loadMs = Number.POSITIVE_INFINITY;
    const benchmark = new Benchmark([CPU], app);
    while (benchmark.current && app.now < 1e6) app.frame(benchmark, 100, 0, 0);
    expect(benchmark.failed).toEqual([CPU]);
    expect(benchmark.results).toEqual([]);
  });
});

describe('benchmark results', () => {
  const result: BenchmarkResult = { ...GPU, fps: 59.6, frameMs95: 17.04, stepsPerSecond: 60, msPerStep: 9.876 };

  it('holds the target only if both the picture and the simulation keep up', () => {
    expect(holdsTarget(result)).toBe(true);
    expect(holdsTarget({ ...result, fps: 40 })).toBe(false);
    expect(holdsTarget({ ...result, stepsPerSecond: 40 })).toBe(false);
  });

  it('plans GPU sizes only as far as the GPU goes', () => {
    expect(benchmarkPlan(0).every(({ backend }) => backend === 'cpu')).toBe(true);
    expect(benchmarkPlan(30_000).at(-1)).toEqual(GPU);
    expect(benchmarkPlan(50_000)).toHaveLength(8);
  });

  it('writes a Markdown table', () => {
    const lines = toMarkdown([result], ['Browser: Chrome 158']).split('\n');
    expect(lines[0]).toBe('- Browser: Chrome 158');
    expect(lines[4]).toBe('| GPU | 30,000 | 60 | 17.0 | 60 | 9.88 | yes |');
    expect(new Set(lines.slice(2, 5).map((line) => line.split('|').length)).size).toBe(1);
  });
});
