import {
  Benchmark,
  MEASURE_MS,
  RESULT_COLUMNS,
  WARM_UP_MS,
  holdsTarget,
  resultCells,
  toMarkdown,
  type FrameReport,
} from '../benchmark';

export interface BenchmarkActions {
  /** Takes over the application and returns the benchmark to run. */
  begin(): Benchmark;
  /** Puts everything back the way begin() found it. */
  end(): void;
  /** What the results depend on, one line each. */
  conditions(): string[];
  /** Why there will be no GPU results; empty if there will be. */
  gpuNote(): string;
  /** Number of cases begin() would run. */
  caseCount(): number;
}

/**
 * The benchmark's window: what it does, its progress, its results. Modal, so
 * that nothing else is touched while it measures; during the run it shrinks to
 * a strip at the bottom and leaves the scene in view.
 */
export class BenchmarkDialog {
  private readonly dialog = document.createElement('dialog');
  private benchmark: Benchmark | null = null;

  constructor(
    root: HTMLElement,
    private readonly actions: BenchmarkActions,
  ) {
    this.dialog.className = 'benchmark';
    this.dialog.id = 'benchmark';
    this.dialog.setAttribute('aria-labelledby', 'benchmark-title');
    // Escape: stops a run first, and only closes the window when nothing is running.
    this.dialog.addEventListener('cancel', (event) => {
      if (!this.benchmark) return;
      event.preventDefault();
      this.stop('Stopped.');
    });
    // Browsers let a second Escape through whatever the page says.
    this.dialog.addEventListener('close', () => this.stop(''));
    // Numbers from a hidden tab mean nothing: the browser stops drawing it.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.benchmark) this.stop('Stopped, because the tab was hidden.');
    });
    root.append(this.dialog);
  }

  get isOpen(): boolean {
    return this.dialog.open;
  }

  open(): void {
    if (this.isOpen) return;
    this.showIntro();
    this.dialog.showModal();
  }

  /** Call after every frame. */
  frame(report: FrameReport): void {
    const { benchmark } = this;
    if (!benchmark?.frame(report)) return;
    if (benchmark.current) this.showProgress(benchmark);
    else this.stop('');
  }

  private start(): void {
    this.benchmark = this.actions.begin();
    this.showProgress(this.benchmark);
  }

  private stop(note: string): void {
    const { benchmark } = this;
    if (!benchmark) return;
    this.benchmark = null;
    // Read before the scene is put back: they describe the run.
    const conditions = this.actions.conditions();
    this.actions.end();
    this.showResults(benchmark, conditions, note);
  }

  private showIntro(): void {
    const seconds = (this.actions.caseCount() * (WARM_UP_MS + MEASURE_MS)) / 1000;
    this.show(false, [
      heading('Benchmark'),
      paragraph(
        'Runs the Plummer cluster at 1× speed with a growing number of bodies and measures how many frames and ' +
          `integrator steps per second this machine reaches. Takes about ${Math.ceil(seconds / 10) * 10} seconds.`,
      ),
      paragraph('Plug in the charger, close other heavy tabs and keep this one in view. The current scene starts over afterwards.'),
      ...optional(this.actions.gpuNote()),
      buttons(button('Start', () => this.start(), true), button('Close', () => this.dialog.close())),
    ]);
  }

  private showProgress({ plan, position, current }: Benchmark): void {
    if (!current) return;
    const bar = document.createElement('progress');
    bar.max = plan.length;
    bar.value = position;
    bar.setAttribute('aria-label', 'Benchmark progress');
    this.show(true, [
      heading('Benchmark'),
      paragraph(
        `${current.backend.toUpperCase()} · ${current.n.toLocaleString('en-US')} bodies · ${position + 1} of ${plan.length}`,
      ),
      bar,
      buttons(button('Stop', () => this.stop('Stopped.'))),
    ]);
  }

  private showResults({ results, failed }: Benchmark, conditions: string[], note: string): void {
    const lost = failed.map(({ backend, n }) => `${backend.toUpperCase()} ${n.toLocaleString('en-US')}`).join(', ');
    const actions = [button('Run again', () => this.start()), button('Close', () => this.dialog.close())];
    if (results.length > 0) actions.unshift(this.copyButton(toMarkdown(results, conditions)));
    this.show(false, [
      heading('Benchmark results'),
      ...optional(note),
      ...(results.length > 0 ? [resultTable(results), list(conditions)] : []),
      ...optional(lost && `Could not be measured: ${lost}.`),
      ...optional(this.actions.gpuNote()),
      buttons(...actions),
    ]);
  }

  private copyButton(markdown: string): HTMLButtonElement {
    const copy = button(
      'Copy as Markdown',
      () => {
        navigator.clipboard.writeText(markdown).then(
          () => (copy.textContent = 'Copied'),
          () => (copy.textContent = 'Copying was not allowed'),
        );
      },
      true,
    );
    return copy;
  }

  private show(running: boolean, content: HTMLElement[]): void {
    this.dialog.classList.toggle('running', running);
    this.dialog.replaceChildren(...content);
    // Replacing the content drops the focus, and with it the keyboard.
    this.dialog.querySelector('button')?.focus({ preventScroll: true });
  }
}

function heading(text: string): HTMLElement {
  const element = document.createElement('h2');
  element.id = 'benchmark-title';
  element.textContent = text;
  return element;
}

function paragraph(text: string): HTMLElement {
  const element = document.createElement('p');
  element.textContent = text;
  return element;
}

/** A paragraph if there is something to say. */
function optional(text: string): HTMLElement[] {
  return text ? [paragraph(text)] : [];
}

function list(lines: readonly string[]): HTMLElement {
  const element = document.createElement('ul');
  for (const line of lines) {
    const item = document.createElement('li');
    item.textContent = line;
    element.append(item);
  }
  return element;
}

function button(label: string, onClick: () => void, primary = false): HTMLButtonElement {
  const element = document.createElement('button');
  element.type = 'button';
  element.className = primary ? 'control-button primary' : 'control-button';
  element.textContent = label;
  element.addEventListener('click', onClick);
  return element;
}

function buttons(...items: HTMLElement[]): HTMLElement {
  const element = document.createElement('div');
  element.className = 'benchmark-buttons';
  element.append(...items);
  return element;
}

function resultTable(results: Benchmark['results']): HTMLElement {
  const table = document.createElement('table');
  const head = table.createTHead().insertRow();
  for (const title of RESULT_COLUMNS) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = title;
    head.append(cell);
  }
  const body = table.createTBody();
  for (const result of results) {
    const row = body.insertRow();
    row.className = holdsTarget(result) ? 'holds' : 'misses';
    for (const text of resultCells(result)) row.insertCell().textContent = text;
  }
  return table;
}
