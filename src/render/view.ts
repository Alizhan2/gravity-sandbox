import type { Camera } from './camera';
import { zoomScale } from './stars';

/** What the renderer needs to know about the frame, besides the bodies. */
export interface FrameInfo {
  /** requestAnimationFrame timestamp, in milliseconds. */
  now: number;
  /** Simulation time being shown, including the extrapolated `lead`. */
  time: number;
  /**
   * Simulation time between the state given and the moment shown, from the
   * DisplayClock. Bodies are drawn at x + v·lead so that motion stays smooth
   * when the display rate and the fixed physics step do not line up. Display
   * only — the state is untouched.
   */
  lead: number;
  /** Body 0 is a black hole: it is not drawn as a star. */
  hasHole: boolean;
}

/** What the user can choose about the picture; the same for both renderers. */
export interface ViewOptions {
  readonly camera: Camera;
  /** The paths of the stars are drawn as fading trails. */
  readonly trails: boolean;
  /** Stars are coloured by their speed instead of all being warm white. */
  readonly colorBySpeed: boolean;
}

/** A frame that shows more simulation time than this (a stall, a scene change) draws no trail segment. */
const MAX_TRAIL_SPAN = 0.5;
/** Longest wall-clock interval one frame may account for, in seconds (a hidden tab, a stall). */
const MAX_FRAME_SECONDS = 0.1;

/** How a frame relates to the one drawn before it. */
export interface FrameStep {
  /** Wall-clock seconds since the last frame. */
  wall: number;
  /** Simulation time since the last frame, for which trail segments are due; 0 = draw none. */
  span: number;
  /** The view has changed (pan, zoom, resize): trails drawn before it no longer line up. */
  moved: boolean;
}

/** Follows time and camera from frame to frame. */
export class ViewTracker {
  private lastTime = Number.NaN;
  private lastNow = Number.NaN;
  /** Camera state the last frame was drawn under. */
  private last = { cx: Number.NaN, cy: Number.NaN, zoom: Number.NaN, width: 0, height: 0 };
  /** Zoom the scene was framed at: star sizes respond to zoom relative to it. */
  private baseZoom = Number.NaN;

  /** Reused for every frame. */
  private readonly step: FrameStep = { wall: 0, span: 0, moved: false };

  constructor(private readonly camera: Camera) {}

  /** The next frame starts new trail segments instead of continuing the last ones. */
  breakTrails(): void {
    this.lastTime = Number.NaN;
  }

  /** A new scene has been framed: its zoom sets the size scale. */
  newScene(): void {
    this.breakTrails();
    this.baseZoom = this.camera.zoom;
  }

  /** Factor on all star sizes at the current zoom. */
  get sizeScale(): number {
    return zoomScale(this.camera.zoom, this.baseZoom);
  }

  /** Call once per frame drawn. The result is valid until the next call. */
  begin(frame: FrameInfo): FrameStep {
    if (Number.isNaN(this.baseZoom)) this.baseZoom = this.camera.zoom;
    const elapsed = (frame.now - this.lastNow) / 1000;
    const span = frame.time - this.lastTime;
    this.lastNow = frame.now;
    this.lastTime = frame.time;

    const { last, camera, step } = this;
    step.wall = elapsed > 0 ? Math.min(elapsed, MAX_FRAME_SECONDS) : 0;
    step.span = span > 0 && span < MAX_TRAIL_SPAN ? span : 0;
    step.moved =
      camera.cx !== last.cx ||
      camera.cy !== last.cy ||
      camera.zoom !== last.zoom ||
      camera.width !== last.width ||
      camera.height !== last.height;
    if (step.moved) {
      last.cx = camera.cx;
      last.cy = camera.cy;
      last.zoom = camera.zoom;
      last.width = camera.width;
      last.height = camera.height;
    }
    return step;
  }
}
