/**
 * Declarative controls: a control is described by a small spec object that
 * reads and writes the model through `get` / `set`, and this module turns the
 * spec into DOM. The panel is then just a list of specs.
 */

interface BaseSpec {
  /** DOM id of the input element; also used to derive ids of its parts. */
  id: string;
  /** Tooltip explaining what the control does. A function is read on every sync. */
  hint?: string | (() => string);
  /** The control is greyed out while this returns false. */
  enabled?: () => boolean;
  /** The control is hidden while this returns false. */
  visible?: () => boolean;
}

export interface SliderSpec extends BaseSpec {
  kind: 'slider';
  label: string;
  min: number;
  max: number;
  /** 'log' spreads the range evenly in decades; it needs min > 0. */
  scale: 'linear' | 'log';
  /**
   * Linear sliders only: the value moves in multiples of `step` from `min`
   * (use it for counts). Without it the range has 1000 positions and values
   * are rounded to three significant digits.
   */
  step?: number;
  /** Positions of the slider when it has no `step` (default 1000): sets which values it can land on exactly. */
  positions?: number;
  /** Appended to the readout, e.g. "×". */
  suffix?: string;
  /**
   * The lowest position stands for exactly 0, which a log scale cannot reach
   * (softening switched off: point masses).
   */
  zeroAtMin?: boolean;
  get: () => number;
  set: (value: number) => void;
}

export interface ToggleSpec extends BaseSpec {
  kind: 'toggle';
  label: string;
  get: () => boolean;
  set: (value: boolean) => void;
}

export interface ButtonSpec extends BaseSpec {
  kind: 'button';
  /** Read on every sync, so the caption can follow the state ("Pause" / "Resume"). */
  label: () => string;
  /** Keyboard shortcut, shown on the button: a key name like "R" or "1". */
  key?: string;
  /** For a two-state button: whether it is currently "on". */
  pressed?: () => boolean;
  onClick: () => void;
}

export interface ChoiceOption {
  value: string;
  label: string;
  hint: () => string;
  enabled?: () => boolean;
}

/** A few exclusive options side by side. */
export interface ChoiceSpec extends BaseSpec {
  kind: 'choice';
  label: string;
  options: readonly ChoiceOption[];
  get: () => string;
  set: (value: string) => void;
  /** A line below the options for what the user should know; empty = none. */
  note?: () => string;
}

export type ControlSpec = SliderSpec | ToggleSpec | ButtonSpec | ChoiceSpec;

export interface ControlGroup {
  title: string;
  /** Buttons are laid out in this many columns (default 1); other controls take the full width. */
  columns?: 1 | 2 | 3;
  controls: ControlSpec[];
}

export interface Control {
  readonly element: HTMLElement;
  /** Re-reads the model: value, caption and enabled state. */
  sync(): void;
}

/** Resolution of a slider without a `step`: positions between its two ends. */
const SLIDER_STEPS = 1000;
/** Slider values are rounded to this many significant digits, so the readout is the value in use. */
const SLIDER_DIGITS = 3;

/**
 * Builds the DOM for `spec`. `changed` is called after the user changed the
 * model through this control, so the owner can re-sync dependent controls.
 */
export function createControl(spec: ControlSpec, changed: () => void): Control {
  switch (spec.kind) {
    case 'slider':
      return createSlider(spec, changed);
    case 'toggle':
      return createToggle(spec, changed);
    case 'button':
      return createButton(spec, changed);
    case 'choice':
      return createChoice(spec, changed);
  }
}

/** Shortest decimal form of `value` at slider precision: 0.005, 0.0123, 1.5. */
export function formatValue(value: number): string {
  return String(Number(value.toPrecision(SLIDER_DIGITS)));
}

function createSlider(spec: SliderSpec, changed: () => void): Control {
  if (spec.scale === 'log' && !(spec.min > 0)) {
    throw new RangeError(`Log slider "${spec.id}" needs min > 0, got ${spec.min}`);
  }
  // The slider position p ∈ [0, 1] maps to min + p·(max − min), or to
  // min·(max/min)^p on a log scale — equal travel per decade.
  const toValue = (p: number): number =>
    spec.scale === 'log' ? spec.min * (spec.max / spec.min) ** p : spec.min + p * (spec.max - spec.min);
  const toPosition = (value: number): number =>
    spec.scale === 'log'
      ? Math.log(value / spec.min) / Math.log(spec.max / spec.min)
      : (value - spec.min) / (spec.max - spec.min);
  const positions = spec.step ? Math.round((spec.max - spec.min) / spec.step) : (spec.positions ?? SLIDER_STEPS);

  const element = document.createElement('div');
  element.className = 'control control-slider';

  const label = document.createElement('label');
  label.htmlFor = spec.id;
  label.textContent = spec.label;

  const input = document.createElement('input');
  input.type = 'range';
  input.id = spec.id;
  input.min = '0';
  input.max = String(positions);
  input.step = '1';

  const output = document.createElement('output');
  output.id = `${spec.id}-value`;
  output.htmlFor.add(spec.id);

  /** Value a slider position stands for, rounded so that the readout shows exactly the value in use. */
  const valueAt = (position: number): number => {
    if (spec.zeroAtMin && position === 0) return 0;
    if (spec.step) return Math.min(spec.max, spec.min + position * spec.step);
    const raw = toValue(position / positions);
    return Math.min(spec.max, Math.max(spec.min, Number(raw.toPrecision(SLIDER_DIGITS))));
  };

  // The track left of the thumb is filled in the accent colour (see style.css).
  const showFill = (): void => {
    input.style.setProperty('--fill', `${(100 * Number(input.value)) / positions}%`);
  };

  input.addEventListener('input', () => {
    spec.set(valueAt(Number(input.value)));
    showFill();
    changed();
  });

  element.append(label, input, output);
  return {
    element,
    sync: () => {
      const value = spec.get();
      // Several neighbouring positions round to the same value. Move the thumb
      // only when it does not already stand for the model's value, otherwise
      // it would be pulled back under the user's hand.
      if (valueAt(Number(input.value)) !== value) {
        // A value below the scale (0 on a log slider) parks the thumb at the bottom.
        const position = Math.round(positions * (value > spec.min ? Math.min(1, toPosition(value)) : 0));
        // ... unless the bottom means 0 and the value is not: then the first notch above it.
        input.value = String(spec.zeroAtMin && value > 0 ? Math.max(1, position) : position);
      }
      showFill();
      const text = formatValue(value) + (spec.suffix ?? '');
      if (output.textContent !== text) output.textContent = text;
      input.setAttribute('aria-valuetext', text);
      syncCommon(element, input, spec);
    },
  };
}

function createToggle(spec: ToggleSpec, changed: () => void): Control {
  const element = document.createElement('label');
  element.className = 'control control-toggle';

  // A check box underneath, drawn as a switch.
  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = spec.id;
  input.className = 'switch';
  input.setAttribute('role', 'switch');
  input.addEventListener('change', () => {
    spec.set(input.checked);
    changed();
  });
  input.addEventListener('click', releaseFocusAfterMouse);

  const caption = document.createElement('span');
  caption.textContent = spec.label;

  element.append(caption, input);
  return {
    element,
    sync: () => {
      input.checked = spec.get();
      syncCommon(element, input, spec);
    },
  };
}

function createButton(spec: ButtonSpec, changed: () => void): Control {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = spec.id;
  button.className = 'control control-button';
  button.addEventListener('click', (event) => {
    spec.onClick();
    changed();
    releaseFocusAfterMouse(event);
  });

  const caption = document.createElement('span');
  if (spec.key) {
    const key = document.createElement('kbd');
    key.textContent = spec.key;
    button.setAttribute('aria-keyshortcuts', spec.key);
    button.append(key);
  }
  button.append(caption);
  return {
    element: button,
    sync: () => {
      const text = spec.label();
      if (caption.textContent !== text) caption.textContent = text;
      if (spec.pressed) button.setAttribute('aria-pressed', String(spec.pressed()));
      syncCommon(button, button, spec);
    },
  };
}

function createChoice(spec: ChoiceSpec, changed: () => void): Control {
  const element = document.createElement('div');
  element.className = 'control control-choice';
  element.id = spec.id;

  const label = document.createElement('span');
  label.id = `${spec.id}-label`;
  label.textContent = spec.label;

  const row = document.createElement('div');
  row.className = 'choice';
  row.setAttribute('role', 'group');
  row.setAttribute('aria-labelledby', label.id);
  const buttons = spec.options.map((option) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = `${spec.id}-${option.value}`;
    button.textContent = option.label;
    button.addEventListener('click', (event) => {
      spec.set(option.value);
      changed();
      releaseFocusAfterMouse(event);
    });
    row.append(button);
    return button;
  });

  const note = document.createElement('p');
  note.className = 'choice-note';
  note.id = `${spec.id}-note`;
  note.setAttribute('role', 'status');

  element.append(label, row, note);
  return {
    element,
    sync: () => {
      const value = spec.get();
      spec.options.forEach((option, k) => {
        buttons[k].setAttribute('aria-pressed', String(option.value === value));
        buttons[k].disabled = option.enabled ? !option.enabled() : false;
        buttons[k].title = option.hint();
      });
      const text = spec.note?.() ?? '';
      if (note.textContent !== text) note.textContent = text;
      note.hidden = text === '';
      element.hidden = spec.visible ? !spec.visible() : false;
    },
  };
}

function syncCommon(element: HTMLElement, input: HTMLInputElement | HTMLButtonElement, spec: BaseSpec): void {
  const hint = typeof spec.hint === 'function' ? spec.hint() : (spec.hint ?? '');
  if (element.title !== hint) element.title = hint;
  const enabled = spec.enabled ? spec.enabled() : true;
  input.disabled = !enabled;
  element.classList.toggle('is-disabled', !enabled);
  element.hidden = spec.visible ? !spec.visible() : false;
}

/**
 * After a mouse click a button or check box would keep the keyboard focus, and
 * the next Space would press it again instead of pausing. Keyboard users
 * (click events with detail 0) keep their focus.
 */
function releaseFocusAfterMouse(event: Event): void {
  if (event instanceof MouseEvent && event.detail > 0 && event.currentTarget instanceof HTMLElement) {
    event.currentTarget.blur();
  }
}
