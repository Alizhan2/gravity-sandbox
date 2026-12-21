import type { Camera } from '../render/camera';
import type { LaunchPreview } from '../render/canvas2d';

/**
 * Velocity given to a dragged-out star, per world length unit of drag:
 *
 *   v = LAUNCH_SPEED_PER_UNIT · (cursor − press point)      [world units]
 *
 * It has units of 1/time. With the value 1 the arrow is literally the
 * displacement the star covers in one time unit of free flight, and a drag of
 * one length unit gives speed 1 — the natural velocity scale when G = M = R = 1.
 * The drag is measured in world units, so the result does not depend on zoom.
 */
export const LAUNCH_SPEED_PER_UNIT = 1;

/**
 * Pointer travel, in CSS pixels, below which a press-and-release is a click
 * (star at rest) rather than a launch. Absorbs trackpad and finger jitter.
 */
const CLICK_SLOP_PX = 5;

export type PlaceStar = (x: number, y: number, vx: number, vy: number, m: number) => void;

interface Drag {
  pointerId: number;
  /** Press point in world units: stays put even if the camera moves mid-drag. */
  x: number;
  y: number;
  /** Cursor in CSS pixels relative to the canvas. */
  cursorX: number;
  cursorY: number;
}

/**
 * Pointer tool that places stars: a click drops a star at rest, a drag launches
 * it with a velocity proportional to the drag vector. The star's mass is read
 * when it is released, so the slider can be moved mid-drag.
 */
export class StarPlacer {
  private drag: Drag | null = null;
  private readonly launch: LaunchPreview = { x: 0, y: 0, tipX: 0, tipY: 0, speed: 0, mass: 0 };

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: Camera,
    private readonly placeStar: PlaceStar,
    private readonly mass: () => number,
    /** True for a press that belongs to another tool (camera pan) and must not start a star. */
    private readonly isClaimed: (event: PointerEvent) => boolean,
  ) {
    canvas.addEventListener('pointerdown', this.onPointerDown);
    canvas.addEventListener('pointermove', this.onPointerMove);
    canvas.addEventListener('pointerup', this.onPointerUp);
    canvas.addEventListener('pointercancel', this.onPointerLost);
    canvas.addEventListener('lostpointercapture', this.onPointerLost);
  }

  /** The launch being dragged out right now, or null. Valid until the next call. */
  preview(): LaunchPreview | null {
    const drag = this.drag;
    if (!drag) return null;
    const launch = this.launch;
    launch.x = drag.x;
    launch.y = drag.y;
    launch.tipX = this.camera.screenToWorldX(drag.cursorX);
    launch.tipY = this.camera.screenToWorldY(drag.cursorY);

    const dragLength = Math.hypot(launch.tipX - drag.x, launch.tipY - drag.y);
    const isClick = dragLength * this.camera.zoom < CLICK_SLOP_PX;
    launch.speed = isClick ? 0 : LAUNCH_SPEED_PER_UNIT * dragLength;
    launch.mass = this.mass();
    return launch;
  }

  private readonly onPointerDown = (event: PointerEvent): void => {
    // One placement at a time, primary button / first finger only.
    if (this.drag || !event.isPrimary || event.button !== 0 || this.isClaimed(event)) return;
    event.preventDefault();
    // Keep receiving moves and the release even if the cursor leaves the window.
    this.canvas.setPointerCapture(event.pointerId);
    const rect = this.canvas.getBoundingClientRect();
    const cursorX = event.clientX - rect.left;
    const cursorY = event.clientY - rect.top;
    this.drag = {
      pointerId: event.pointerId,
      x: this.camera.screenToWorldX(cursorX),
      y: this.camera.screenToWorldY(cursorY),
      cursorX,
      cursorY,
    };
  };

  private readonly onPointerMove = (event: PointerEvent): void => {
    const drag = this.drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const rect = this.canvas.getBoundingClientRect();
    drag.cursorX = event.clientX - rect.left;
    drag.cursorY = event.clientY - rect.top;
  };

  private readonly onPointerUp = (event: PointerEvent): void => {
    if (!this.drag || event.pointerId !== this.drag.pointerId) return;
    this.onPointerMove(event);
    const launch = this.preview();
    this.drag = null;
    if (!launch) return;
    // Inside the click slop the star is placed at rest.
    const k = launch.speed === 0 ? 0 : LAUNCH_SPEED_PER_UNIT;
    this.placeStar(launch.x, launch.y, k * (launch.tipX - launch.x), k * (launch.tipY - launch.y), launch.mass);
  };

  /** The gesture was taken away (system gesture, context menu…): place nothing. */
  private readonly onPointerLost = (event: PointerEvent): void => {
    if (this.drag && event.pointerId === this.drag.pointerId) this.drag = null;
  };
}
