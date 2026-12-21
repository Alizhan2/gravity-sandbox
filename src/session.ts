import type { Physics } from './physics/client';
import { BODY_COUNT, INITIAL_PRESET, type Preset } from './presets';
import type { Camera } from './render/camera';
import { framingOf } from './render/framing';

/** Mass range offered for a hand-placed star, in N-body mass units; the default is the unit mass. */
export const STAR_MASS = { min: 0.01, max: 100, initial: 1 } as const;

/** The camera shows a scene's view radius plus this much: nothing touches the edge of the window. */
const VIEW_MARGIN = 1.1;
/** Radius shown when there is nothing to frame (empty space), in world units. */
const EMPTY_VIEW_RADIUS = 2;

/** A fresh 32-bit seed, for scenes that should differ from one click to the next. */
function randomSeed(): number {
  return Math.floor(Math.random() * 2 ** 32);
}

/**
 * What the user is doing with the simulation: which scene is loaded, whether
 * time runs, how heavy a new star is. The single place that owns this state;
 * panel, hotkeys and the frame loop read and change it only through here, so
 * the controls cannot disagree with each other.
 *
 * It holds what was asked for; the physics carries it out a moment later in
 * its worker. (dt, ε, merging and the speed are parameters of the physics; the
 * controls read and set them there.)
 */
export class Session {
  /** Mass given to a star placed by hand. */
  starMass: number = STAR_MASS.initial;
  /** Requested number of bodies for the presets that take one. */
  bodyCount: number = BODY_COUNT.initial;

  private currentPreset: Preset = INITIAL_PRESET;
  private seed = 0;
  private isPaused = false;
  /** Scene the camera was last set up for. */
  private shownScene = 0;

  /**
   * @param onSceneShown called when a new scene is about to be drawn for the
   *   first time, for whoever keeps state tied to the old one (trails, colour scale)
   */
  constructor(
    private readonly physics: Physics,
    private readonly camera: Camera,
    private readonly onSceneShown: () => void,
  ) {}

  /** The preset of the current scene. */
  get preset(): Preset {
    return this.currentPreset;
  }

  get paused(): boolean {
    return this.isPaused;
  }

  /** Makes the preset's scene the simulation: bodies, parameters, speed and view. */
  loadPreset(preset: Preset, seed: number = randomSeed()): void {
    this.currentPreset = preset;
    this.seed = seed;
    this.physics.loadPreset(preset.id, this.bodyCount, seed);
  }

  /** Starts the current scene over: the same preset, seed and body count, so the same initial conditions. */
  reset(): void {
    this.loadPreset(this.preset, this.seed);
  }

  /** Sets the requested body count; a preset that depends on it is rebuilt from the same seed at the new size. */
  setBodyCount(n: number): void {
    this.bodyCount = n;
    if (this.preset.usesBodyCount) this.reset();
  }

  togglePause(): void {
    this.isPaused = !this.isPaused;
    this.physics.setRunning(!this.isPaused);
  }

  /** Advances the paused simulation by exactly one time step. */
  stepOnce(): void {
    if (this.isPaused) this.physics.step();
  }

  /** Frames the bodies: their centre of mass and the circle that holds most of them. */
  center(): void {
    const framing = framingOf(this.physics.snapshot);
    if (framing) this.camera.frame(framing.x, framing.y, framing.radius * VIEW_MARGIN);
    else this.camera.fit(EMPTY_VIEW_RADIUS);
  }

  /**
   * Call once per frame, before drawing: takes in the newest state. The camera
   * moves to a new scene in the very frame its bodies appear. Returns whether
   * the parameters changed, so that the controls have to be re-read.
   */
  update(): boolean {
    const changed = this.physics.receive();
    const { scene, viewRadius } = this.physics.snapshot.info;
    if (scene !== this.shownScene) {
      this.shownScene = scene;
      this.camera.fit(viewRadius * VIEW_MARGIN);
      this.onSceneShown();
    }
    return changed;
  }
}
