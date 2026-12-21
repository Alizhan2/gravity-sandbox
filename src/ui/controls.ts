/**
 * Declarative controls: a control is described by a small spec object that
 * reads and writes the model through `get` / `set`, and this module turns the
 * spec into DOM. The panel is then just a list of specs.
 */

interface BaseSpec {
  /** DOM id of the input element; also used to derive ids of its parts. */
  id: string;
  /** Tooltip explaining what the control does. */
  hint?: string;
  /** The control is greyed out while this returns false. */
  enabled?: () => boolean;
}

export interface SliderSpec extends BaseSpec {
  kind: 'slider';
  label: string;
  min: number;
  max: number;
  /** 'log' spreads the range evenly in decades; it needs min > 0. */
  scale: 'linear' | 'log';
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
  /** For a two-state button: whether it is currently "on". */
  pressed?: () => boolean;
  onClick: () => void;
}

export type ControlSpec = SliderSpec | ToggleSpec | ButtonSpec;

export interface ControlGroup {
  title: string;
  controls: ControlSpec[];
}

export interface Control {
  readonly element: HTMLElement;
  /** Re-reads the model: value, caption and enabled state. */
  sync(): void;
}

/** Resolution of a slider: positions between its two ends. */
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

  const element = document.createElement('div');
  element.className = 'control control-slider';
  if (spec.hint) element.title = spec.hint;

  const label = document.createElement('label');
  label.htmlFor = spec.id;
  label.textContent = spec.label;

  const input = document.createElement('input');
  input.type = 'range';
  input.id = spec.id;
  input.min = '0';
  input.max = String(SLIDER_STEPS);
  input.step = '1';

  const output = document.createElement('output');
  output.id = `${spec.id}-value`;
  output.htmlFor.add(spec.id);

  /** Value a slider position stands for, rounded so that the readout shows exactly the value in use. */
  const valueAt = (position: number): number => {
    const raw = toValue(position / SLIDER_STEPS);
    return Math.min(spec.max, Math.max(spec.min, Number(raw.toPrecision(SLIDER_DIGITS))));
  };

  input.addEventListener('input', () => {
    spec.set(valueAt(Number(input.value)));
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
        input.value = String(Math.round(SLIDER_STEPS * Math.min(1, Math.max(0, toPosition(value)))));
      }
      const text = formatValue(value);
      if (output.textContent !== text) output.textContent = text;
      input.setAttribute('aria-valuetext', text);
      setEnabled(element, input, spec);
    },
  };
}

function createToggle(spec: ToggleSpec, changed: () => void): Control {
  const element = document.createElement('label');
  element.className = 'control control-toggle';
  if (spec.hint) element.title = spec.hint;

  const input = document.createElement('input');
  input.type = 'checkbox';
  input.id = spec.id;
  input.addEventListener('change', () => {
    spec.set(input.checked);
    changed();
  });

  const caption = document.createElement('span');
  caption.textContent = spec.label;

  element.append(input, caption);
  return {
    element,
    sync: () => {
      input.checked = spec.get();
      setEnabled(element, input, spec);
    },
  };
}

function createButton(spec: ButtonSpec, changed: () => void): Control {
  const button = document.createElement('button');
  button.type = 'button';
  button.id = spec.id;
  button.className = 'control control-button';
  if (spec.hint) button.title = spec.hint;
  button.addEventListener('click', () => {
    spec.onClick();
    changed();
  });
  return {
    element: button,
    sync: () => {
      const text = spec.label();
      if (button.textContent !== text) button.textContent = text;
      if (spec.pressed) button.setAttribute('aria-pressed', String(spec.pressed()));
      setEnabled(button, button, spec);
    },
  };
}

function setEnabled(element: HTMLElement, input: HTMLInputElement | HTMLButtonElement, spec: BaseSpec): void {
  const enabled = spec.enabled ? spec.enabled() : true;
  input.disabled = !enabled;
  element.classList.toggle('is-disabled', !enabled);
}
