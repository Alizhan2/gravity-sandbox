import { createControl, type Control, type ControlGroup } from './controls';
import type { EnergyGraph } from './energyGraph';

/** How often the numeric readouts are rewritten; faster than this is unreadable. */
const READOUT_REFRESH_MS = 250;

/** Steps/s below this share of the target count as "falling behind". */
const BEHIND_RATIO = 0.9;

export interface HudStats {
  fps: number;
  bodies: number;
  /** Simulation time, in N-body time units. */
  time: number;
  /** Integrator steps actually taken per wall-clock second. */
  stepsPerSecond: number;
  /** Steps per second the clock asks for. */
  targetStepsPerSecond: number;
  /** Wall-clock time one integrator step takes, in milliseconds; 0 if not known yet. */
  msPerStep: number;
  /** Where the physics runs and how its results get here. */
  mode: string;
  /** Bodies a black hole has swallowed; null if the scene has none. */
  captured: number | null;
  /** Whether time is running (not paused, something to move). */
  running: boolean;
}

/** Hotkeys and mouse gestures shown in the legend: [key, what it does]. */
const LEGEND: ReadonlyArray<readonly [string, string]> = [
  ['Space', 'pause'],
  ['R', 'reset'],
  ['1–7', 'preset'],
  ['C', 'center'],
  ['Wheel', 'zoom'],
  ['Right-drag', 'pan'],
];

/**
 * DOM overlay on top of the canvas: the stats readout (top-left), the
 * collapsible control panel (right), the energy-error graph (bottom-left) and a
 * usage hint.
 *
 * Controls are declared by the caller as groups of specs; the panel only lays
 * them out and keeps them in sync with the model.
 */
export class Panel {
  private readonly fpsValue: HTMLElement;
  private readonly bodiesValue: HTMLElement;
  private readonly timeValue: HTMLElement;
  private readonly stepRateValue: HTMLElement;
  private readonly stepCostValue: HTMLElement;
  private readonly modeValue: HTMLElement;
  private readonly capturedValue: HTMLElement;
  private readonly controls: Control[] = [];
  private readoutsShownAt = Number.NEGATIVE_INFINITY;
  private bodiesShown = -1;

  constructor(
    root: HTMLElement,
    groups: ControlGroup[],
    energyGraph: EnergyGraph,
  ) {
    const hud = document.createElement('dl');
    hud.className = 'hud';
    this.fpsValue = addStat(hud, 'FPS', 'stat-fps');
    this.bodiesValue = addStat(hud, 'Bodies', 'stat-bodies');
    this.timeValue = addStat(hud, 'Time', 'stat-time');
    this.stepRateValue = addStat(hud, 'Steps/s', 'stat-steps');
    this.stepCostValue = addStat(hud, 'ms/step', 'stat-step-ms');
    this.stepCostValue.title = 'Mean time the CPU core or the GPU spends on one time step';
    this.capturedValue = addStat(hud, 'Swallowed', 'stat-captured');
    this.capturedValue.title = 'Bodies that came within two Schwarzschild radii of the black hole';
    this.modeValue = addStat(hud, 'Physics', 'stat-mode');
    this.modeValue.classList.add('mode');

    const sections = document.createElement('div');
    sections.className = 'panel-body';
    sections.id = 'panel-body';
    for (const group of groups) {
      const section = document.createElement('section');
      if (group.columns) section.className = `columns-${group.columns}`;
      const title = document.createElement('h2');
      title.textContent = group.title;
      section.append(title);
      for (const spec of group.controls) {
        const control = createControl(spec, () => this.sync());
        this.controls.push(control);
        section.append(control.element);
      }
      sections.append(section);
    }
    sections.append(createLegend());

    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent = 'Click to place a star · drag to launch it · hold Space and drag to pan';

    const footer = document.createElement('div');
    footer.className = 'footer';
    footer.append(energyGraph.element, hint);

    root.append(hud, createPanel(sections), footer);
    this.sync();
  }

  /** Re-reads the model into every control (after any change to the parameters). */
  sync(): void {
    for (const control of this.controls) control.sync();
  }

  /** Call every frame; the DOM is only touched when a shown value changes. */
  update(now: number, stats: HudStats): void {
    if (stats.bodies !== this.bodiesShown) {
      this.bodiesShown = stats.bodies;
      this.bodiesValue.textContent = stats.bodies.toLocaleString('en-US');
    }
    if (now - this.readoutsShownAt >= READOUT_REFRESH_MS) {
      this.readoutsShownAt = now;
      setText(this.fpsValue, stats.fps > 0 ? stats.fps.toFixed(0) : '–');
      setText(this.timeValue, stats.time.toFixed(2));
      setText(this.stepCostValue, stats.msPerStep > 0 ? formatMs(stats.msPerStep) : '–');
      setText(this.modeValue, stats.mode);
      const hasHole = stats.captured !== null;
      this.capturedValue.hidden = !hasHole;
      (this.capturedValue.previousElementSibling as HTMLElement).hidden = !hasHole;
      setText(this.capturedValue, (stats.captured ?? 0).toLocaleString('en-US'));

      // Slower than asked: the machine cannot keep up, and the simulation runs below its nominal speed.
      const behind = stats.running && stats.stepsPerSecond < BEHIND_RATIO * stats.targetStepsPerSecond;
      const rate = stats.stepsPerSecond.toFixed(0);
      setText(this.stepRateValue, behind ? `${rate} / ${stats.targetStepsPerSecond.toFixed(0)}` : rate);
      this.stepRateValue.classList.toggle('behind', behind);
      this.stepRateValue.title = behind ? 'The simulation cannot keep up with the requested speed.' : '';
    }
  }
}

/** The collapsible container: a header with the toggle button, and the sections below it. */
function createPanel(body: HTMLElement): HTMLElement {
  const panel = document.createElement('aside');
  panel.className = 'panel';
  panel.id = 'panel';
  panel.setAttribute('aria-label', 'Simulation controls');

  const title = document.createElement('h1');
  title.textContent = 'Gravity Sandbox';

  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.id = 'panel-toggle';
  toggle.className = 'panel-toggle';
  toggle.setAttribute('aria-controls', body.id);

  const header = document.createElement('header');
  header.append(title, toggle);

  const setCollapsed = (collapsed: boolean): void => {
    panel.classList.toggle('collapsed', collapsed);
    body.hidden = collapsed;
    const label = collapsed ? 'Show controls' : 'Hide controls';
    toggle.setAttribute('aria-expanded', String(!collapsed));
    toggle.setAttribute('aria-label', label);
    toggle.title = label;
  };
  toggle.addEventListener('click', (event) => {
    setCollapsed(!panel.classList.contains('collapsed'));
    // After a mouse click, hand the keyboard back to the hotkeys.
    if (event.detail > 0) toggle.blur();
  });
  setCollapsed(false);

  panel.append(header, body);
  return panel;
}

function createLegend(): HTMLElement {
  const section = document.createElement('section');
  section.className = 'legend';
  const title = document.createElement('h2');
  title.textContent = 'Hotkeys';
  const list = document.createElement('dl');
  for (const [key, action] of LEGEND) {
    const item = document.createElement('div');
    const cap = document.createElement('kbd');
    cap.textContent = key;
    item.append(cap, action);
    list.append(item);
  }
  section.append(title, list);
  return section;
}

function addStat(list: HTMLElement, label: string, id: string): HTMLElement {
  const term = document.createElement('dt');
  term.textContent = label;
  const value = document.createElement('dd');
  value.id = id;
  list.append(term, value);
  return value;
}

/** Milliseconds with a sensible number of digits: 0.0031, 0.42, 12.3. */
function formatMs(ms: number): string {
  return ms >= 10 ? ms.toFixed(1) : ms >= 0.1 ? ms.toFixed(2) : ms.toFixed(4);
}

function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}
