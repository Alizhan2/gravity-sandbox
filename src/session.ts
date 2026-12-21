import type { Backend } from './backend';
import type { Physics } from './physics/client';
import { INITIAL_PRESET, type Preset } from './presets';
import type { Camera } from './render/camera';
import { framingOf } from './render/framing';

/** Mass range offered for a hand-placed star, in N-body mass units; the default is the unit mass. */
export const STAR_MASS = { min: 0.001, max: 100, initial: 1 } as const;

/** The camera shows a scene's view radius plus this much: nothing touches the edge of the window. */
const VIEW_MARGIN = 1.1;
/** Radius shown when there is nothing to frame (empty space), in world units. */
const EMPTY_VIEW_RADIUS = 2;

/** A fresh 32-bit seed, for scenes that should differ from one click to the next. */
function randomSeed(): number {
  return Math.floor(Math.random() * 2 ** 32);
}

/**
 * What the user is doing with the simulation: what it runs on, which scene is
 * loaded, whether time runs, how heavy a new star is. The single place that owns this state;
 * panel, hotkeys and the frame loop read and change it only through here, so
 * the controls cannot disagree with each other.
 *
 * It holds what was asked for; the physics carries it out a moment later in
 * its worker or on the GPU. (dt, ε, merging and the speed are parameters of the physics; the
 * controls read and set them there.)
 */
export class Session {
  /** Mass given to a star placed by hand. */
  starMass: number = INITIAL_PRESET.starMass ?? STAR_MASS.initial;
  /** Requested number of bodies for the presets that take one; every backend has its own. */
  private readonly bodyCounts = new Map<Backend, number>();

  private currentPreset: Preset = INITIAL_PRESET;
  private seed = 0;
  private isPaused = false;
  private isSuspended = false;
  /** The backend whose picture is on screen: after a switch still the old one, until the new one has the scene. */
  private shownBackend: Backend;
  /** Scene the camera was last set up for. */
  private shownScene = 0;

  /**
   * @param onSceneShown called when a new scene is about to be drawn for the
   *   first time, for whoever keeps state tied to the old one (trails, colour scale)
   */
  constructor(
    private activeBackend: Backend,
    private readonly camera: Camera,
    private readonly onSceneShown: () => void,
  ) {
    this.shownBackend = activeBackend;
  }

  /** The backend in use: commands go here. */
  get backend(): Backend {
    return this.activeBackend;
  }

  /** The backend to draw. */
  get shown(): Backend {
    return this.shownBackend;
  }

  get physics(): Physics {
    return this.activeBackend.physics;
  }

  get bodyCount(): number {
    const { activeBackend: backend } = this;
    return this.bodyCounts.get(backend) ?? backend.bodyCount.initial;
  }

  set bodyCount(n: number) {
    this.bodyCounts.set(this.activeBackend, n);
  }

  /**
   * Carries on with another backend. The state is not handed over: the current
   * scene starts anew there, from the same seed, at a size that suits it. The
   * old backend stands still, and stays on screen until the new scene is ready.
   */
  use(backend: Backend): void {
    if (backend === this.activeBackend) return;
    this.physics.setSuspended(true);
    this.activeBackend = backend;
    this.physics.setSuspended(this.isSuspended);
    this.physics.setRunning(!this.isPaused);
    this.reset();
  }

  /** Runs a particular scene on a particular backend, at normal speed and not paused. */
  run(backend: Backend, preset: Preset, n: number, seed: number): void {
    this.bodyCounts.set(backend, n);
    this.currentPreset = preset;
    this.seed = seed;
    if (this.isPaused) this.togglePause();
    if (backend === this.activeBackend) this.reset();
    else this.use(backend);
  }

  /**
   * Remembers what is being run, and returns a function that goes back to it.
   * Like a reset it starts the scene over: stars added by hand are gone.
   * `replacement` is used if the backend has become unavailable in the meantime.
   */
  checkpoint(): (replacement?: Backend) => void {
    const { activeBackend, currentPreset, seed, isPaused } = this;
    const bodyCounts = [...this.bodyCounts];
    const params = { ...this.physics.params };
    return (replacement) => {
      const backend = replacement ?? activeBackend;
      this.bodyCounts.clear();
      for (const [key, n] of bodyCounts) this.bodyCounts.set(key, n);
      this.run(backend, currentPreset, this.bodyCounts.get(backend) ?? backend.bodyCount.initial, seed);
      // The preset brings its own parameters; these may have been changed since.
      if (backend === activeBackend) this.physics.setParams(params);
      if (isPaused) this.togglePause();
    };
  }

  /** Stops time while nobody is looking, without touching the pause. */
  setSuspended(suspended: boolean): void {
    this.isSuspended = suspended;
    this.physics.setSuspended(suspended);
  }

  /** The preset of the current scene. */
  get preset(): Preset {
    return this.currentPreset;
  }

  get paused(): boolean {
    return this.isPaused;
  }

  /** Makes the preset's scene the simulation: bodies, parameters, speed and view. */
  loadPreset(preset: Preset, seed: number = randomSeed()): void {
    if (preset !== this.currentPreset && (preset.starMass ?? this.currentPreset.starMass) !== undefined) {
      this.starMass = preset.starMass ?? STAR_MASS.initial;
    }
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
    if (this.shownBackend !== this.activeBackend && this.physics.settled) {
      this.shownBackend = this.activeBackend;
      // Scene numbers of different backends have nothing to do with each other.
      this.shownScene = -1;
    }
    const { scene, viewRadius } = this.shownBackend.physics.snapshot.info;
    if (scene !== this.shownScene) {
      this.shownScene = scene;
      this.camera.fit(viewRadius * VIEW_MARGIN);
      this.onSceneShown();
    }
    return changed;
  }
}
