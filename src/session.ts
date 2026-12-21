import type { StepClock } from './physics/clock';
import type { Simulation } from './physics/simulation';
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
 * (dt, ε, merging and the clock speed live in the simulation and the clock
 * themselves; the controls read them from there.)
 */
export class Session {
  paused = false;
  /** Mass given to a star placed by hand. */
  starMass: number = STAR_MASS.initial;
  /** Requested number of bodies for the presets that take one. */
  bodyCount: number = BODY_COUNT.initial;
  /** The scene on screen: the preset that built it and the seed it was dealt from. */
  preset: Preset = INITIAL_PRESET;

  private seed = 0;

  /**
   * @param onSceneLoaded called after a scene replaced the old one, for whoever
   *   keeps state tied to the old scene (trails, colour scale)
   */
  constructor(
    private readonly sim: Simulation,
    private readonly clock: StepClock,
    private readonly camera: Camera,
    private readonly onSceneLoaded: () => void,
  ) {}

  /** Builds the preset's scene and makes it the simulation: bodies, parameters, clock speed and view. */
  loadPreset(preset: Preset, seed: number = randomSeed()): void {
    const scene = preset.build({ n: this.bodyCount, seed });
    this.sim.load((bodies) => bodies.copyFrom(scene.bodies), {
      dt: scene.dt,
      eps: scene.eps,
      mergeEnabled: scene.mergeEnabled,
    });
    this.clock.speed = scene.speed;
    this.camera.fit(scene.viewRadius * VIEW_MARGIN);
    this.preset = preset;
    this.seed = seed;
    this.onSceneLoaded();
  }

  /** Starts the current scene over: the same preset, seed and body count, so the same initial conditions. */
  reset(): void {
    this.loadPreset(this.preset, this.seed);
  }

  /** Sets the requested body count; a preset that depends on it is rebuilt from the same seed at the new size. */
  setBodyCount(n: number): void {
    this.bodyCount = n;
    if (this.preset.usesBodyCount) this.loadPreset(this.preset, this.seed);
  }

  togglePause(): void {
    this.paused = !this.paused;
  }

  /** Whether time is standing still because of the pause, or because there is nothing to move. */
  get idle(): boolean {
    return this.paused || this.sim.bodies.n === 0;
  }

  /** Advances the paused simulation by exactly one time step. */
  stepOnce(): void {
    if (this.paused && this.sim.bodies.n > 0) this.sim.step();
  }

  /** Frames the bodies: their centre of mass and the circle that holds most of them. */
  center(): void {
    const framing = framingOf(this.sim.bodies);
    if (framing) this.camera.frame(framing.x, framing.y, framing.radius * VIEW_MARGIN);
    else this.camera.fit(EMPTY_VIEW_RADIUS);
  }
}
