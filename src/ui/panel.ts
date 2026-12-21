/** How often the FPS readout is rewritten; faster than this is unreadable. */
const FPS_REFRESH_MS = 250;

/**
 * DOM overlay on top of the canvas: the stats readout (top-left) and a usage
 * hint. Controls for the simulation will live here too.
 */
export class Panel {
  private readonly fpsValue: HTMLElement;
  private readonly bodiesValue: HTMLElement;
  private fpsShownAt = Number.NEGATIVE_INFINITY;
  private bodiesShown = -1;

  constructor(root: HTMLElement) {
    const hud = document.createElement('dl');
    hud.className = 'hud';
    this.fpsValue = addStat(hud, 'FPS', 'stat-fps');
    this.bodiesValue = addStat(hud, 'Bodies', 'stat-bodies');

    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.textContent = 'Click to place a star · drag to launch it';

    root.append(hud, hint);
  }

  /** Call every frame; the DOM is only touched when a shown value changes. */
  update(now: number, fps: number, bodies: number): void {
    if (bodies !== this.bodiesShown) {
      this.bodiesShown = bodies;
      this.bodiesValue.textContent = bodies.toLocaleString('en-US');
    }
    if (now - this.fpsShownAt >= FPS_REFRESH_MS) {
      this.fpsShownAt = now;
      const text = fps > 0 ? fps.toFixed(0) : '–';
      if (text !== this.fpsValue.textContent) this.fpsValue.textContent = text;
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
