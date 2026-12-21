import type { CameraControls } from './cameraControls';

export type HotkeyAction =
  | { kind: 'togglePause' }
  | { kind: 'reset' }
  | { kind: 'center' }
  | { kind: 'preset'; index: number };

export interface HotkeyHandlers {
  togglePause(): void;
  reset(): void;
  center(): void;
  /** Loads the preset at this position in the preset list (0-based). */
  loadPreset(index: number): void;
  /** Whether something in front of the simulation has the keyboard: all shortcuts are off. */
  isBlocked(): boolean;
}

/**
 * Maps a key to an action. Physical keys (`code`), not characters: the letter
 * shortcuts keep working whatever keyboard layout is active (Cyrillic, say),
 * and digits work on layouts where they need Shift.
 */
export function hotkeyAction(code: string): HotkeyAction | null {
  switch (code) {
    case 'Space':
      return { kind: 'togglePause' };
    case 'KeyR':
      return { kind: 'reset' };
    case 'KeyC':
      return { kind: 'center' };
  }
  const digit = /^(?:Digit|Numpad)([1-9])$/.exec(code);
  return digit ? { kind: 'preset', index: Number(digit[1]) - 1 } : null;
}

/**
 * Whether the focused element keeps this key for itself.
 *
 * Text fields keep every key. Buttons and check boxes are activated by Space
 * (and Enter), so a Space aimed at them is theirs: handling it as well would
 * act twice. Everything else — sliders, the page — passes keys through.
 */
export function elementOwnsKey(target: EventTarget | null, code: string): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
    return true;
  }
  if (target instanceof HTMLInputElement) {
    if (target.type === 'checkbox' || target.type === 'radio') return code === 'Space';
    return target.type !== 'range';
  }
  return target instanceof HTMLButtonElement && code === 'Space';
}

/**
 * Keyboard shortcuts: Space pause, R reset, C centre, 1–9 presets.
 *
 * Space has a second job: held down it is the pan key (left-drag moves the
 * camera). Pause therefore toggles when Space is *released*, and only if it was
 * not used for panning in between. Auto-repeat of a held key is ignored.
 */
export function installHotkeys(handlers: HotkeyHandlers, controls: CameraControls): void {
  window.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || handlers.isBlocked()) return;
    const action = hotkeyAction(event.code);
    if (!action || elementOwnsKey(event.target, event.code)) return;
    // Space would scroll the page, and a key that is handled must not also act elsewhere.
    event.preventDefault();
    if (event.repeat) return;

    switch (action.kind) {
      case 'togglePause':
        controls.holdPanKey();
        break;
      case 'reset':
        handlers.reset();
        break;
      case 'center':
        handlers.center();
        break;
      case 'preset':
        handlers.loadPreset(action.index);
        break;
    }
  });

  window.addEventListener('keyup', (event) => {
    if (event.code !== 'Space' || !controls.isPanKeyHeld) return;
    event.preventDefault();
    if (!controls.releasePanKey()) handlers.togglePause();
  });

  // Focus left while Space was down: its keyup will never arrive here.
  window.addEventListener('blur', () => {
    if (controls.isPanKeyHeld) controls.releasePanKey();
  });
}
