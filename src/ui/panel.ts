import { createControl, type Control, type ControlGroup } from './controls';
import { EnergyGraph } from './energyGraph';

/** How often the numeric readouts are rewritten; faster than this is unreadable. */
const READOUT_REFRESH_MS = 250;

export interface HudStats {
  fps: number;
  bodies: number;
  /** Simulation time, in N-body time units. */
  time: number;
  /** Integrator steps actually taken per wall-clock second. */
  stepsPerSecond: number;
}

/**
 * DOM overlay on top of the canvas: the stats readout (top-left), the controls
 * (top-right), the energy-error graph (bottom-left) and a usage hint.
 *
 * Controls are declared by the caller as groups of specs; the panel only lays
 * them out and keeps them in sync with the model.
 */
export class Panel {
  readonly energyGraph = new EnergyGraph();

  private readonly fpsValue: HTMLElement;
  private readonly bodiesValue: HTMLElement;
  private readonly timeValue: HTMLElement;
  private readonly stepRateValue: HTMLElement;
  private readonly controls: Control[] = [];
  private readoutsShownAt = Number.NEGATIVE_INFINITY;
  private bodiesShown = -1;

  constructor(root: HTMLElement, groups: ControlGroup[]) {
    const hud = document.createElement('dl');
    hud.className = 'hud';
    this.fpsValue = addStat(hud, 'FPS', 'stat-fps');
    this.bodiesValue = addStat(hud, 'Bodies', 'stat-bodies');
    this.timeValue = addStat(hud, 'Time', 'stat-time');
    this.stepRateValue = addStat(hud, 'Steps/s', 'stat-steps');

    const controls = document.createElement('div');
    controls.className = 'controls';
    for (const group of groups) {
      const section = document.createElement('section');
      if (group.columns === 2) section.className = 'two-columns';
      const title = document.createElement('h2');
      title.textContent = group.title;
      section.append(title);
      for (const spec of group.controls) {
        const control = createControl(spec, () => this.sync());
        this.controls.push(control);
        section.append(control.element);
      }
      controls.append(section);
    }

    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent = 'Click to place a star · drag to launch it';

    const footer = document.createElement('div');
    footer.className = 'footer';
    footer.append(this.energyGraph.element, hint);

    root.append(hud, controls, footer);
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
      setText(this.stepRateValue, stats.stepsPerSecond.toFixed(0));
    }
  }
}

function addStat(list: HTMLElement, label: string, id: string): HTMLElement {
  const term = document.createElement('dt');
  term.textContent = label;
  const value = document.createElement('dd');
  value.id = id;
  list.append(term, value);
  return value;
}

function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}
