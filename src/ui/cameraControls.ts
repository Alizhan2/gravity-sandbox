import type { Camera } from '../render/camera';

/** Zoom per pixel of wheel travel: ln(factor) = −delta · rate. A mouse notch (~100 px) is about ×1.16. */
const WHEEL_ZOOM_RATE = 0.0015;
/**
 * Pinch on a trackpad arrives as a wheel event with ctrlKey set and small
 * deltas (a few pixels per event), so it needs a larger rate to feel the same.
 */
const PINCH_ZOOM_RATE = 0.01;
/** One wheel event never zooms by more than exp(0.0015 · 400) ≈ ×1.8. */
const MAX_WHEEL_DELTA = 400;
/** Pixels per line and per page for wheels that report their travel in those units (Firefox). */
const LINE_PIXELS = 33;
const PAGE_PIXELS = 400;

/**
 * Zoom factor for a wheel event: exponential in the travel, so that equal
 * travel always means an equal ratio and zooming in and out by the same amount
 * returns to the same view. Scrolling up (negative delta) zooms in.
 */
export function wheelZoomFactor(deltaY: number, deltaMode: number, pinch: boolean): number {
  const unit = deltaMode === 1 ? LINE_PIXELS : deltaMode === 2 ? PAGE_PIXELS : 1;
  const delta = Math.max(-MAX_WHEEL_DELTA, Math.min(MAX_WHEEL_DELTA, deltaY * unit));
  return Math.exp(-delta * (pinch ? PINCH_ZOOM_RATE : WHEEL_ZOOM_RATE));
}

interface PanGesture {
  pointerId: number;
  lastX: number;
  lastY: number;
}

/**
 * Camera input on the canvas: the wheel zooms towards the cursor, dragging with
 * the right (or middle) button pans, and so does dragging with the left button
 * while the pan key (Space) is held.
 *
 * It tells the star-placing tool which presses are its own through claims(),
 * so the two never act on the same press whatever order their listeners run in.
 */
export class CameraControls {
  private pan: PanGesture | null = null;
  private panKeyHeld = false;
  private panKeyUsed = false;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: Camera,
  ) {
    // Not passive: preventDefault stops the page (or the browser's pinch) from zooming.
    canvas.addEventListener('wheel', this.onWheel, { passive: false });
    canvas.addEventListener('contextmenu', (event) => event.preventDefault());
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerEnd);
    canvas.addEventListener('pointercancel', this.onPointerEnd);
    canvas.addEventListener('lostpointercapture', this.onPointerEnd);
  }

  /** The pan key went down: left-drag pans until it is released. */
  holdPanKey(): void {
    this.panKeyHeld = true;
    this.panKeyUsed = false;
    this.updateCursor();
  }

  /** The pan key went up. Returns whether it was used to pan, as opposed to tapped. */
  releasePanKey(): boolean {
    const used = this.panKeyUsed;
    this.panKeyHeld = false;
    this.panKeyUsed = false;
    this.updateCursor();
    return used;
  }

  get isPanKeyHeld(): boolean {
    return this.panKeyHeld;
  }

  /** Whether this press is a camera gesture rather than a star: right/middle button, Space + left, ctrl + left. */
  claims(event: PointerEvent): boolean {
    // Ctrl + click is the right button on a Mac.
    return event.button !== 0 || this.panKeyHeld || event.ctrlKey;
  }

  private readonly onWheel = (event: WheelEvent): void => {
    event.preventDefault();
    const rect = this.canvas.getBoundingClientRect();
    const factor = wheelZoomFactor(event.deltaY, event.deltaMode, event.ctrlKey);
    this.camera.zoomAt(event.clientX - rect.left, event.clientY - rect.top, factor);
  };

  private readonly onPointerDown = (event: PointerEvent): void => {
    if (this.pan || !event.isPrimary || !this.claims(event)) return;
    // Right and middle buttons would otherwise open the context menu or autoscroll.
    event.preventDefault();
    this.canvas.setPointerCapture(event.pointerId);
    this.pan = { pointerId: event.pointerId, lastX: event.clientX, lastY: event.clientY };
    if (this.panKeyHeld) this.panKeyUsed = true;
    this.updateCursor();
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const pan = this.pan;
    if (!pan || event.pointerId !== pan.pointerId) return;
    this.camera.panBy(event.clientX - pan.lastX, event.clientY - pan.lastY);
    pan.lastX = event.clientX;
    pan.lastY = event.clientY;
  };

  /** Release, cancel, or the pointer was taken away (it left the window, a system gesture): the drag is over. */
  private readonly onPointerEnd = (event: PointerEvent): void => {
    if (!this.pan || event.pointerId !== this.pan.pointerId) return;
    this.pan = null;
    this.updateCursor();
  };

  private updateCursor(): void {
    const { classList } = this.canvas;
    classList.toggle('panning', this.pan !== null);
    classList.toggle('pan-ready', this.panKeyHeld && this.pan === null);
  }
}
