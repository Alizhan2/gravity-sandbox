import { Kerr, type Vec3 } from './kerr';
import { FIRST_RATIO, MergerScene, StrainGraph } from './mergerScene';
import { Observer } from './observer';
import { CinemaRenderer } from './renderer';

/** Schwarzschild radius of Sagittarius A*, the black hole in the middle of our galaxy (4.3 million suns), in km. */
const SGR_A_RADIUS_KM = 12.7e6;
/** r_s / c for it, in seconds. */
const SGR_A_SECONDS = 42.4;

/** Rotation of the hole, in units of the most that is possible. */
const FIRST_SPIN = 0.8;
/** Gas that falls in cannot spin a hole up any further (Thorne 1974). */
const MAX_SPIN = 0.998;
const START = { r: 21, latitude: 0.13, longitude: -1.9 };
/** The way we look at M87*: almost along its axis, 17 degrees off. */
const TELESCOPE = { r: 13.5, latitude: (73 * Math.PI) / 180, roll: -1.6 };
/** Hovering closer than this would take a rocket beyond all reason, and shows nothing but black. */
const NEAREST = 1.25;
const FARTHEST = 45;
const MAX_LATITUDE = 1.45;
/** r_s / c per second while hovering. */
const TIME_RATE = 4;
/** Slow flight around the hole until the user takes over, in radians per second. */
const DRIFT = 0.025;
const ROLL = -0.07;
const EXPOSURE = 1.7;
/** Where the merger is watched from. */
const MERGER = { r: 27, latitude: 0.36, longitude: 2.2 };
const MAX_RATIO = 6;
/**
 * The fall ends in front of the singularity, or, if the hole rotates, at its
 * inner horizon: what the equations say about the region behind it is not
 * believed to be true of real black holes.
 */
const END = 0.03;

/**
 * Resolution is traded for speed: the number of pixels is adjusted until the
 * frame rate is right, from this share of the display's upwards.
 */
const MIN_SCALE = 0.3;
const FIRST_PIXELS = 1.8e6;
const SLOW_MS = 21;
const FAST_MS = 17.8;

/**
 * Full-screen flight around a black hole, and into it. Independent of the
 * sandbox: nothing here is an N-body simulation, the picture is traced ray by
 * ray through curved spacetime (blackhole.frag).
 */
export class Cinema {
  private readonly root = document.createElement('div');
  private readonly canvas = document.createElement('canvas');
  private readonly facts = document.createElement('dl');
  private readonly message = document.createElement('p');
  private readonly subtitle = document.createElement('p');
  private readonly fallButton: HTMLButtonElement;
  private readonly telescopeButton: HTMLButtonElement;
  private readonly spinSlider = document.createElement('input');
  private renderer: CinemaRenderer | null = null;

  private hole = new Kerr(FIRST_SPIN);
  private distance = START.r;
  private observer = new Observer(this.hole, [START.r, 0, 0]);
  private targetRadius = START.r;
  private latitude = START.latitude;
  private longitude = START.longitude;
  /** Direction of view relative to the hole: sideways and up. */
  private yaw = 0;
  private pitch = 0;
  private roll = ROLL;
  /** Seconds since the telescope was switched on; null = off. */
  private telescope: number | null = null;
  private readonly graph = new StrainGraph();
  private readonly mergerScene = new MergerScene(this.graph);
  /** The merger is shown instead of the single hole. */
  private merging = false;
  private falling = false;
  /** The merger has been announced. */
  private said = false;
  /** The edge of the ergosphere has been announced. */
  private dragged = false;
  private fade = 0;
  private touched = false;
  private disc = true;
  private shift = true;
  private time = 0;

  private last = 0;
  private request = 0;
  private scale = 0;
  /** Largest scale that has not turned out to be too slow. */
  private ceiling = 1;
  private frameMs = 16;
  private judgedAt = 0;
  private factsAt = 0;

  /** @param onToggle called whenever the view has been opened or closed */
  constructor(
    parent: HTMLElement,
    private readonly onToggle: () => void,
  ) {
    const { root, canvas } = this;
    root.id = 'cinema';
    root.hidden = true;
    canvas.setAttribute('aria-label', 'Black hole with a glowing disc of gas. Drag to look around, scroll to move closer.');
    this.facts.className = 'cinema-facts';
    this.message.className = 'cinema-message';
    this.message.setAttribute('role', 'status');

    const title = document.createElement('header');
    const name = document.createElement('h1');
    name.textContent = 'Gravity Sandbox';
    title.append(name, this.subtitle);
    this.fallButton = this.button('cinema-fall', 'Fall in', () => (this.falling ? this.returnToOrbit() : this.letGo()));
    const shift = this.button('cinema-shift', 'Doppler & redshift', () => {
      this.shift = !this.shift;
      shift.setAttribute('aria-pressed', String(this.shift));
    });
    shift.title = 'The side of the disc that comes towards you is brighter and bluer. Switch it off to compare.';
    shift.setAttribute('aria-pressed', 'true');
    const disc = this.button('cinema-disc', 'Disc', () => {
      this.disc = !this.disc;
      disc.setAttribute('aria-pressed', String(this.disc));
    });
    disc.title = 'Hot gas around the black hole. Without it only the bent light of the stars is left.';
    disc.setAttribute('aria-pressed', 'true');
    this.telescopeButton = this.button('cinema-telescope', 'Telescope', () => this.setTelescope(this.telescope === null));
    this.telescopeButton.title = 'What a radio telescope as large as the Earth would see from 55 million light years away.';
    this.telescopeButton.setAttribute('aria-pressed', 'false');
    const merge = this.button('cinema-merger', 'Merger', () => this.showMerger(true));
    merge.title = 'Two black holes circle each other and merge. With sound.';
    const again = this.button('merger-again', 'Play again', () => this.playMerger(true));
    const real = this.button('merger-real', 'True speed', () => this.playMerger(false));
    real.title = 'As fast and as low as the wave really was. Best with headphones.';
    const waves = this.button('merger-waves', 'Waves', () => {
      this.mergerScene.waves = !this.mergerScene.waves;
      waves.setAttribute('aria-pressed', String(this.mergerScene.waves));
    });
    waves.title = 'Makes the gravitational waves visible, which they are not.';
    waves.setAttribute('aria-pressed', 'true');
    const sound = this.button('merger-sound', 'Sound', () => {
      this.mergerScene.sound.setMuted(!this.mergerScene.sound.muted);
      sound.setAttribute('aria-pressed', String(!this.mergerScene.sound.muted));
    });
    sound.setAttribute('aria-pressed', 'true');
    const back = this.button('merger-back', 'One black hole', () => this.showMerger(false));
    const leave = this.button('cinema-close', 'Open the sandbox', () => this.close());
    leave.classList.add('primary');
    const bar = document.createElement('div');
    bar.className = 'cinema-bar';
    const single = [this.fallButton, this.telescopeButton, this.createSpinControl(), shift, disc, merge];
    const double = [again, real, this.createRatioControl(), waves, sound, back];
    for (const element of single) element.classList.add('for-one');
    for (const element of double) element.classList.add('for-two');
    this.graph.element.classList.add('for-two');
    bar.append(...single, ...double, leave);
    const hint = document.createElement('p');
    hint.className = 'cinema-hint';
    hint.textContent = 'Drag to fly around · scroll to move closer';

    root.append(canvas, title, this.facts, this.message, this.graph.element, hint, bar);
    parent.append(root);
    this.listen();
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  open(): void {
    if (this.isOpen) return;
    try {
      this.renderer ??= new CinemaRenderer(this.canvas);
    } catch (error) {
      window.alert(`The 3D view cannot be shown: ${error instanceof Error ? error.message : String(error)}.`);
      return;
    }
    this.root.hidden = false;
    this.returnToOrbit();
    this.fade = 0;
    this.showMerger(false);
    this.telescope = null;
    this.telescopeButton.setAttribute('aria-pressed', 'false');
    this.latitude = START.latitude;
    this.longitude = START.longitude;
    this.last = performance.now();
    this.judgedAt = this.last;
    this.request = requestAnimationFrame(this.frame);
    this.onToggle();
  }

  close(): void {
    if (!this.isOpen) return;
    cancelAnimationFrame(this.request);
    this.mergerScene.sound.stop();
    this.root.hidden = true;
    this.onToggle();
  }

  private createSpinControl(): HTMLElement {
    const { spinSlider: input } = this;
    const label = document.createElement('label');
    label.className = 'cinema-spin';
    label.title = 'How fast the black hole rotates, compared to the fastest that is possible.';
    const value = document.createElement('output');
    Object.assign(input, { id: 'cinema-spin', type: 'range', min: '0', max: String(MAX_SPIN), step: '0.002', value: String(FIRST_SPIN) });
    const update = (): void => {
      const spin = Number(input.value);
      value.textContent = `${(100 * spin).toFixed(spin > 0.99 ? 1 : 0)} %`;
      this.hole = new Kerr(spin);
    };
    input.addEventListener('input', update);
    update();
    label.append('Rotation', input, value);
    return label;
  }

  private createRatioControl(): HTMLElement {
    const input = document.createElement('input');
    const label = document.createElement('label');
    label.className = 'cinema-spin';
    label.title = 'How much heavier one of the two is.';
    const value = document.createElement('output');
    Object.assign(input, { id: 'merger-ratio', type: 'range', min: '1', max: String(MAX_RATIO), step: '0.01', value: FIRST_RATIO.toFixed(2) });
    const show = (): void => {
      value.textContent = `${Number(input.value).toFixed(1)} : 1`;
    };
    input.addEventListener('input', show);
    // Starts the film over: only when the slider is let go.
    input.addEventListener('change', () => {
      this.mergerScene.setRatio(Number(input.value));
      this.announceMerger();
    });
    show();
    label.append('Masses', input, value);
    return label;
  }

  private showMerger(on: boolean): void {
    this.returnToOrbit();
    this.merging = on;
    this.root.classList.toggle('merging', on);
    this.subtitle.textContent = on
      ? 'Two black holes merge, as in the first gravitational wave ever measured.'
      : 'Every ray of light here follows Einstein’s equations.';
    const place = on ? MERGER : START;
    this.latitude = place.latitude;
    this.longitude = place.longitude;
    this.distance = place.r;
    this.targetRadius = place.r;
    this.touched = false;
    if (on) {
      if (this.telescope !== null) this.setTelescope(false);
      this.targetRadius = place.r;
      this.playMerger(true);
    } else {
      this.mergerScene.sound.stop();
    }
  }

  private playMerger(slow: boolean): void {
    this.mergerScene.play(slow);
    if (slow) this.announceMerger();
    else this.say('This is how it really was: over in less than half a second.');
  }

  private announceMerger(): void {
    this.said = false;
    this.say('Slowed down 36 times. The sound is the wave itself, two octaves higher.');
  }

  private setTelescope(on: boolean): void {
    if (on && this.falling) this.returnToOrbit();
    this.telescope = on ? 0 : null;
    this.telescopeButton.setAttribute('aria-pressed', String(on));
    this.targetRadius = on ? TELESCOPE.r : START.r;
    this.touched = on;
    this.say(on ? 'In radio light, first perfectly sharp, and then as blurred as a telescope as large as the Earth sees it.' : '');
  }

  private letGo(): void {
    if (this.telescope !== null) this.setTelescope(false);
    this.spinSlider.disabled = true;
    this.falling = true;
    this.dragged = false;
    this.fallButton.textContent = 'Back to orbit';
    this.say('You have let go. From now on you are weightless.');
  }

  private returnToOrbit(): void {
    this.falling = false;
    this.spinSlider.disabled = false;
    this.fallButton.textContent = 'Fall in';
    this.distance = START.r;
    this.targetRadius = START.r;
    this.yaw = 0;
    this.pitch = 0;
    this.fade = 0;
    this.say('');
  }

  private readonly frame = (now: number): void => {
    this.request = requestAnimationFrame(this.frame);
    const elapsed = now - this.last;
    this.last = now;
    // After a pause (hidden tab) time goes on where it stopped.
    const dt = Math.min(Math.max(elapsed, 0), 100) / 1000;
    this.advance(dt);
    this.adaptScale(elapsed, now);

    const ratio = window.devicePixelRatio;
    const width = Math.max(1, Math.round(this.canvas.clientWidth * ratio));
    const height = Math.max(1, Math.round(this.canvas.clientHeight * ratio));
    if (this.scale === 0) this.scale = Math.min(1, Math.max(MIN_SCALE, Math.sqrt(FIRST_PIXELS / (width * height))));

    if (this.merging) {
      const { position, axes } = this.flatCamera();
      this.renderer?.renderMerger(this.mergerScene.view(position, axes), EXPOSURE, Math.min(1, this.fade), width, height, this.scale);
      this.updateFacts(now);
      return;
    }
    const { observer, telescope } = this;
    this.renderer?.render(
      {
        observer,
        frame: this.frameOf(observer),
        time: this.time,
        disc: this.disc,
        shift: this.shift,
        exposure: EXPOSURE,
        fade: Math.min(1, this.fade),
        // The picture is shown sharp for a moment before it blurs.
        telescope: telescope === null ? null : smoothstep(3, 5.5, telescope),
      },
      width,
      height,
      this.scale,
    );
    this.updateFacts(now);
  };

  private updateFacts(now: number): void {
    if (now - this.factsAt <= 100) return;
    this.factsAt = now;
    this.showFacts();
  }

  private advance(dt: number): void {
    this.fade = Math.min(1, this.fade + dt / 1.5);
    if (!this.falling) {
      this.time += TIME_RATE * dt;
      if (!this.touched) this.longitude += DRIFT * dt;
      // Glide to the distance asked for.
      this.distance *= (this.targetRadius / this.distance) ** (1 - Math.exp(-5 * dt));
      const glide = 1 - Math.exp(-2.5 * dt);
      if (this.telescope !== null) {
        this.telescope += dt;
        if (this.telescope < 3) this.latitude += (TELESCOPE.latitude - this.latitude) * glide;
      }
      if (this.merging) {
        this.mergerScene.advance(dt);
        if (this.mergerScene.merged && !this.said) {
          this.said = true;
          this.say('For an instant it outshone all the stars of the visible universe together, without any light.');
        }
      }
      this.roll += ((this.telescope === null ? ROLL : TELESCOPE.roll) - this.roll) * glide;
      const flat = this.distance * Math.cos(this.latitude);
      this.observer = new Observer(this.hole, [
        flat * Math.cos(this.longitude),
        flat * Math.sin(this.longitude),
        this.distance * Math.sin(this.latitude),
      ]);
      return;
    }
    const { observer, hole } = this;
    const before = observer.r;
    // Slow motion, more so the closer it gets: the last stretch takes less than r_s / c.
    const dtau = dt * (0.07 + 0.28 * before ** 1.3);
    const parts = 8;
    const end = Math.max(END, 1.02 * hole.innerHorizon);
    for (let i = 0; i < parts && observer.r > end; i++) observer.fall(dtau / parts);
    this.time += dtau;
    const passed = (r: number): boolean => before > r && observer.r <= r;
    const rotates = hole.spin > 0.05;
    if (passed(hole.isco)) this.say('Last stable orbit. From here on in, nothing can circle the hole for long.');
    if (rotates ? observer.timeDilation === null && !this.dragged : passed(hole.photonOrbit)) {
      this.dragged = true;
      this.say(
        rotates
          ? 'Ergosphere. Space itself is dragged around here, and nobody can stand still.'
          : 'Photon sphere. Light itself goes round in circles here.',
      );
    }
    if (passed(hole.horizon)) this.say('Event horizon crossed. You felt nothing, and there is no way back.');
    if (passed(end + 0.3 * (hole.horizon - end))) this.say('All that is left of the universe is behind you.');
    if (observer.r <= end) {
      this.returnToOrbit();
      this.say(
        end > END
          ? 'That was the inner horizon. What lies behind it, nobody knows.'
          : 'That was the singularity. Known physics ends there.',
      );
    }
  }

  private frameOf(observer: Observer): ReturnType<Observer['frame']> {
    return observer.frame(...this.axesAt(observer.position));
  }

  /** The camera of the merger: far enough away for flat space to do. */
  private flatCamera(): { position: Vec3; axes: number[] } {
    const flat = this.distance * Math.cos(this.latitude);
    const position: Vec3 = [
      flat * Math.cos(this.longitude),
      flat * Math.sin(this.longitude),
      this.distance * Math.sin(this.latitude),
    ];
    return { position, axes: this.axesAt(position).flat() };
  }

  /** How the camera is held: right, up and forward. */
  private axesAt([x, y, z]: Vec3): [Vec3, Vec3, Vec3] {
    const length = Math.hypot(x, y, z);
    const flat = Math.hypot(x, y);
    let forward: Vec3 = [-x / length, -y / length, -z / length];
    let right: Vec3 = [-y / flat, x / flat, 0];
    let up = cross(right, forward);
    // While falling the view turns aside by itself: straight ahead there is soon only blackness.
    const aside = this.falling ? 1.25 * smoothstep(3.5, 0.5, this.observer.r) : 0;
    [forward, right] = rotate(forward, right, this.yaw + aside);
    [forward, up] = rotate(forward, up, this.pitch);
    [right, up] = rotate(right, up, this.roll);
    return [right, up, forward];
  }

  /** Fewer pixels when frames take too long, more when there is time to spare. */
  private adaptScale(elapsed: number, now: number): void {
    if (elapsed > 0 && elapsed < 500) this.frameMs += 0.1 * (elapsed - this.frameMs);
    const since = now - this.judgedAt;
    if (this.frameMs > SLOW_MS && since > 500) {
      this.ceiling = this.scale * 0.97;
      this.scale = Math.max(MIN_SCALE, this.scale * Math.max(0.6, Math.sqrt(16 / this.frameMs)));
      this.judgedAt = now;
      this.frameMs = 16;
    } else if (this.frameMs < FAST_MS && since > 1500 && this.scale < this.ceiling) {
      this.scale = Math.min(this.ceiling, this.scale * 1.12);
      this.judgedAt = now;
    }
  }

  private showFacts(): void {
    const { observer, hole } = this;
    const { r } = observer;
    const lines: [string, string][] = [];
    if (this.merging) {
      lines.push(...this.mergerScene.facts());
    } else if (this.telescope !== null) {
      lines.push(
        ['Size of the ring', '42 µas'],
        ['Same size', 'an orange on the Moon'],
        ['Sharpness', '20 µas'],
      );
    } else {
      lines.push(
        ['Distance', `${r.toFixed(r < 10 ? 2 : 1)} rₛ`],
        ['At Sagittarius A*', `${((r * SGR_A_RADIUS_KM) / 1e6).toFixed(r < 1 ? 1 : 0)} million km`],
      );
      const dilation = observer.timeDilation;
      if (this.falling) {
        const { speed } = observer;
        const place = r < hole.horizon ? 'inside the horizon' : 'dragged along';
        lines.push(['Speed', speed === null ? place : `${(100 * speed).toFixed(0)} % of light`]);
        if (r < hole.horizon) {
          const left = observer.timeUntil(Math.max(END, 1.02 * hole.innerHorizon));
          lines.push(['Time left', `${(SGR_A_SECONDS * left).toFixed(0)} s`]);
        }
      } else if (dilation !== null) {
        lines.push(['One hour here is', `${formatHours(dilation)} far away`]);
      }
    }
    this.facts.replaceChildren(
      ...lines.flatMap(([term, value]) => {
        const dt = document.createElement('dt');
        const dd = document.createElement('dd');
        dt.textContent = term;
        dd.textContent = value;
        return [dt, dd];
      }),
    );
  }

  private say(text: string): void {
    this.message.textContent = text;
    // Starts the animation over.
    this.message.classList.remove('shown');
    void this.message.offsetWidth;
    this.message.classList.toggle('shown', text !== '');
  }

  private button(id: string, label: string, onClick: () => void): HTMLButtonElement {
    const element = document.createElement('button');
    element.type = 'button';
    element.id = id;
    element.className = 'control-button';
    element.textContent = label;
    element.addEventListener('click', onClick);
    return element;
  }

  private listen(): void {
    const { canvas, root } = this;
    let pointer: { id: number; x: number; y: number } | null = null;
    canvas.addEventListener('pointerdown', (event) => {
      if (pointer || event.button !== 0) return;
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
      canvas.setPointerCapture(event.pointerId);
      this.touched = true;
    });
    canvas.addEventListener('pointermove', (event) => {
      if (pointer?.id !== event.pointerId) return;
      const dx = (event.clientX - pointer.x) / canvas.clientHeight;
      const dy = (event.clientY - pointer.y) / canvas.clientHeight;
      pointer = { id: event.pointerId, x: event.clientX, y: event.clientY };
      if (this.falling) {
        this.yaw -= 1.3 * dx;
        this.pitch = Math.min(1.4, Math.max(-1.4, this.pitch + 1.3 * dy));
      } else {
        this.longitude -= 2.6 * dx;
        this.latitude = Math.min(MAX_LATITUDE, Math.max(-MAX_LATITUDE, this.latitude + 2.6 * dy));
      }
    });
    const release = (event: PointerEvent): void => {
      if (pointer?.id === event.pointerId) pointer = null;
    };
    canvas.addEventListener('pointerup', release);
    canvas.addEventListener('pointercancel', release);
    root.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        if (this.falling) return;
        const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : 1;
        const travel = Math.min(200, Math.max(-200, event.deltaY * lines * (event.ctrlKey ? 5 : 1)));
        // In terms of the height above the horizon, so that it can be approached gently.
        const height = (this.targetRadius - 1) * Math.exp(0.0022 * travel);
        this.targetRadius = Math.min(FARTHEST, Math.max(this.merging ? 8 : NEAREST, 1 + height));
        this.touched = true;
      },
      { passive: false },
    );
    canvas.addEventListener('webglcontextlost', () => {
      this.renderer = null;
      this.close();
    });
    window.addEventListener('keydown', (event) => {
      if (this.isOpen && event.key === 'Escape') this.close();
    });
  }
}

function formatHours(hours: number): string {
  const minutes = Math.round(60 * hours);
  return minutes < 120 ? `${minutes} min` : `${hours.toFixed(1)} h`;
}

function smoothstep(from: number, to: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
}

function cross(a: Vec3, b: Vec3): Vec3 {
  return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
}

/** Turns two perpendicular unit vectors by `angle` in their plane, the first towards the second. */
function rotate(a: Vec3, b: Vec3, angle: number): [Vec3, Vec3] {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [
    [a[0] * c + b[0] * s, a[1] * c + b[1] * s, a[2] * c + b[2] * s],
    [b[0] * c - a[0] * s, b[1] * c - a[1] * s, b[2] * c - a[2] * s],
  ];
}
