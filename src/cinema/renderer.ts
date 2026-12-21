import { FULL_SCREEN, createProgram } from '../render/webgl';
import holeCode from './blackhole.frag?raw';
import mergerCode from './merger.frag?raw';
import type { Observer, Frame } from './observer';
import { T_MAX, T_MIN, blackBodyTable } from './planck';
import postCode from './post.frag?raw';
import skyCode from './skybox.frag?raw';
import telescopeCode from './telescope.frag?raw';
import telescopeVertex from './telescope.vert?raw';

export interface CinemaView {
  observer: Observer;
  frame: Frame;
  /** Time far away from the hole, in r_s / c. */
  time: number;
  disc: boolean;
  /** Doppler effect and redshift. */
  shift: boolean;
  exposure: number;
  /** Seen by a radio telescope: null = no, otherwise how blurred, from 0 = perfectly sharp to 1. */
  telescope: number | null;
  /** 0 = black … 1. */
  fade: number;
}

/** Two black holes, see merger.frag. Lengths in r_s of the total mass. */
export interface MergerView {
  position: readonly [number, number, number];
  /** Right, up, forward. */
  axes: readonly number[];
  /** x, y of both holes. */
  holes: readonly [number, number, number, number];
  radii: readonly [number, number];
  waves: boolean;
  /** Pairs of orbital phase and amplitude, going back in time. */
  past: Float32Array<ArrayBuffer>;
  /** Entries of `past` per r_s / c. */
  pastPerRadius: number;
}

/**
 * Hottest temperature in the disc, in kelvin. Around a hole of a few million
 * suns it is tens of thousands and more, and the whole disc would be the same
 * pale blue; at this one the full range of colours can be seen.
 */
const PEAK_KELVIN = 4600; // for a hole that does not rotate
const FOCAL = 1.75;
/**
 * Width of a point in the picture of the telescope, in r_s at the distance of
 * the hole. The Event Horizon Telescope showed the ring of M87*, 42 microarcseconds
 * wide, with a sharpness of 20; the ring is about as wide as the shadow, 5.2 r_s.
 */
const BEAM_WIDTH = (5.2 * 20) / 42;
const DISH_HEIGHT = 180;
const BLOOM_LEVELS = 7;

interface Target {
  texture: WebGLTexture;
  framebuffer: WebGLFramebuffer;
  width: number;
  height: number;
}

class Program {
  private readonly locations = new Map<string, WebGLUniformLocation | null>();
  private readonly program: WebGLProgram;

  constructor(
    private readonly gl: WebGL2RenderingContext,
    code: string,
    vertex = FULL_SCREEN,
  ) {
    this.program = createProgram(gl, vertex, code);
  }

  use(): void {
    this.gl.useProgram(this.program);
  }

  at(name: string): WebGLUniformLocation | null {
    let location = this.locations.get(name);
    if (location === undefined) {
      location = this.gl.getUniformLocation(this.program, name);
      this.locations.set(name, location);
    }
    return location;
  }
}

/** Draws the black hole: ray tracing into an HDR picture, bloom, tone mapping. */
export class CinemaRenderer {
  private readonly gl: WebGL2RenderingContext;
  private readonly hole: Program;
  private readonly post: Program;
  private readonly telescope: Program;
  private readonly sky: WebGLTexture;
  private readonly noise: WebGLTexture;
  private readonly planck: WebGLTexture;
  /** Compiled when it is first needed. */
  private merger: { program: Program; past: WebGLTexture } | null = null;
  private scene: Target | null = null;
  private bloom: Target[] = [];
  /** The blurred picture of the telescope. */
  private dish: Target | null = null;
  private frame = 0;

  /** Throws if the browser cannot do it. */
  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('this browser has no WebGL 2');
    if (!gl.getExtension('EXT_color_buffer_float') && !gl.getExtension('EXT_color_buffer_half_float')) {
      throw new Error('this GPU cannot draw HDR pictures');
    }
    this.gl = gl;
    gl.bindVertexArray(gl.createVertexArray());
    this.hole = new Program(gl, holeCode);
    this.post = new Program(gl, postCode);
    this.telescope = new Program(gl, telescopeCode, telescopeVertex);
    this.planck = this.createPlanck();
    this.noise = this.createNoise();
    this.sky = this.createSky(window.devicePixelRatio > 1 ? 2048 : 1024);
  }

  /** Draws at `scale` times the resolution of the canvas. */
  render(view: CinemaView, width: number, height: number, scale: number): void {
    const { gl, canvas, hole } = this;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    this.frame = (this.frame + 1) % 64;
    const scene = this.fit(Math.max(8, Math.round(width * scale)), Math.max(8, Math.round(height * scale)));

    hole.use();
    const { observer, frame } = view;
    const { hole: kerr } = observer;
    gl.uniform2f(hole.at('uResolution'), scene.width, scene.height);
    gl.uniform1f(hole.at('uFocal'), FOCAL);
    gl.uniform3f(hole.at('uPosition'), ...observer.position);
    const directions = [frame.right, frame.up, frame.forward];
    gl.uniform4f(hole.at('uVelocity'), ...frame.velocity);
    gl.uniform3f(hole.at('uFrameTime'), directions[0][0], directions[1][0], directions[2][0]);
    gl.uniformMatrix3fv(hole.at('uFrameSpace'), false, directions.flatMap((d) => d.slice(1)));
    gl.uniform1f(hole.at('uSpin'), kerr.a);
    gl.uniform1f(hole.at('uHorizon'), kerr.horizon);
    gl.uniform1f(hole.at('uInner'), kerr.isco);
    // Two turns at the inner edge: long enough for streaks, too short to wind up.
    gl.uniform1f(hole.at('uLife'), (4 * Math.PI) / kerr.orbitalFrequency(kerr.isco));
    gl.uniform1f(hole.at('uRadio'), view.telescope === null ? 0 : 1);
    gl.uniform1f(hole.at('uTime'), view.time);
    gl.uniform1f(hole.at('uDisc'), view.disc ? 1 : 0);
    gl.uniform1f(hole.at('uShift'), view.shift ? 1 : 0);
    // The closer to the hole the disc reaches, the hotter it gets.
    gl.uniform1f(hole.at('uPeak'), PEAK_KELVIN * (3 / kerr.isco) ** 0.42);
    gl.uniform1f(hole.at('uFrame'), this.frame);
    gl.uniform2f(hole.at('uPlanckRange'), Math.log(T_MIN), Math.log(T_MAX));
    this.bind(0, gl.TEXTURE_CUBE_MAP, this.sky, hole.at('uSky'));
    this.bind(1, gl.TEXTURE_2D, this.noise, hole.at('uNoise'));
    this.bind(2, gl.TEXTURE_2D, this.planck, hole.at('uPlanck'));
    this.draw(scene);

    if (view.telescope !== null) {
      this.showTelescope(scene, view, view.telescope);
      return;
    }
    this.develop(scene, view.exposure * (view.disc ? (kerr.isco / 3) ** 0.6 : 1), view.fade);
  }

  /** Draws two black holes instead. */
  renderMerger(view: MergerView, exposure: number, fade: number, width: number, height: number, scale: number): void {
    const { gl, canvas } = this;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    this.frame = (this.frame + 1) % 64;
    const scene = this.fit(Math.max(8, Math.round(width * scale)), Math.max(8, Math.round(height * scale)));
    this.merger ??= { program: new Program(gl, mergerCode), past: gl.createTexture() };
    const { program, past } = this.merger;
    program.use();
    gl.uniform2f(program.at('uResolution'), scene.width, scene.height);
    gl.uniformMatrix3fv(program.at('uCamera'), false, view.axes);
    gl.uniform1f(program.at('uFocal'), FOCAL);
    gl.uniform3f(program.at('uPosition'), ...view.position);
    gl.uniform4f(program.at('uHoles'), ...view.holes);
    gl.uniform2f(program.at('uRadii'), ...view.radii);
    gl.uniform1f(program.at('uWaves'), view.waves ? 1 : 0);
    gl.uniform1f(program.at('uFrame'), this.frame);
    const entries = view.past.length / 2;
    gl.uniform2f(program.at('uPastScale'), view.pastPerRadius, entries);
    this.bind(0, gl.TEXTURE_CUBE_MAP, this.sky, program.at('uSky'));
    this.bind(1, gl.TEXTURE_2D, past, program.at('uPast'));
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, entries, 1, 0, gl.RG, gl.FLOAT, view.past);
    for (const filter of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, filter, gl.NEAREST);
    this.draw(scene);
    this.develop(scene, exposure, fade);
  }

  /** From the HDR picture to the screen: bloom and tone curve. */
  private develop(scene: Target, exposure: number, fade: number): void {
    const { gl, post } = this;
    post.use();
    gl.uniform1i(post.at('uBloom'), 1);
    let source = scene;
    this.bloom.forEach((target, level) => {
      gl.uniform1i(post.at('uStage'), 0);
      gl.uniform1f(post.at('uFirst'), level === 0 ? 1 : 0);
      this.pass(source, target);
      source = target;
    });
    // Back up again, every level added to the next larger one.
    gl.enable(gl.BLEND);
    gl.blendColor(0.62, 0.62, 0.62, 1);
    gl.blendFunc(gl.CONSTANT_COLOR, gl.ONE_MINUS_CONSTANT_COLOR);
    gl.uniform1i(post.at('uStage'), 1);
    for (let level = this.bloom.length - 1; level > 0; level--) this.pass(this.bloom[level], this.bloom[level - 1]);
    gl.disable(gl.BLEND);

    gl.uniform1i(post.at('uStage'), 2);
    gl.uniform1f(post.at('uExposure'), exposure);
    gl.uniform1f(post.at('uFade'), fade);
    gl.uniform1f(post.at('uFrame'), this.frame);
    this.bind(1, gl.TEXTURE_2D, this.bloom[0].texture, post.at('uBloom'));
    this.pass(scene, null);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  /** The picture as a radio telescope of limited sharpness records it, in false colours. */
  private showTelescope(scene: Target, view: CinemaView, blur: number): void {
    const { gl, telescope } = this;
    const width = Math.round((DISH_HEIGHT * scene.width) / scene.height);
    if (this.dish?.width !== width) {
      if (this.dish) this.release(this.dish);
      this.dish = this.createTarget(width, DISH_HEIGHT);
    }
    // The blur skips pixels of the full picture: it starts from a smaller one.
    this.post.use();
    gl.uniform1i(this.post.at('uStage'), 0);
    gl.uniform1f(this.post.at('uFirst'), 0);
    let small = scene;
    for (const target of this.bloom.slice(0, 3)) {
      this.pass(small, target);
      small = target;
    }
    // Full width at half maximum = 2.355 standard deviations; as a share of the height of the picture.
    const distance = Math.hypot(...view.observer.position);
    const spread = ((BEAM_WIDTH / 2.355) * FOCAL) / distance / 2;
    telescope.use();
    gl.uniform1i(telescope.at('uStage'), 0);
    gl.uniform2f(telescope.at('uSpread'), (spread * scene.height) / scene.width, spread);
    this.bind(0, gl.TEXTURE_2D, small.texture, telescope.at('uImage'));
    this.bind(1, gl.TEXTURE_2D, this.noise, telescope.at('uDish'));
    this.draw(this.dish);
    gl.uniform1i(telescope.at('uStage'), 1);
    gl.uniform1f(telescope.at('uBlur'), blur);
    gl.uniform1f(telescope.at('uFade'), view.fade);
    this.bind(0, gl.TEXTURE_2D, scene.texture, telescope.at('uImage'));
    this.bind(1, gl.TEXTURE_2D, this.dish.texture, telescope.at('uDish'));
    this.draw(null);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  private release({ texture, framebuffer }: Target): void {
    this.gl.deleteTexture(texture);
    this.gl.deleteFramebuffer(framebuffer);
  }

  private pass(source: Target, target: Target | null): void {
    const { gl, post } = this;
    gl.uniform2f(post.at('uTexel'), 1 / source.width, 1 / source.height);
    this.bind(0, gl.TEXTURE_2D, source.texture, post.at('uImage'));
    this.draw(target);
  }

  private draw(target: Target | null): void {
    const { gl, canvas } = this;
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null);
    gl.viewport(0, 0, target?.width ?? canvas.width, target?.height ?? canvas.height);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private bind(unit: number, kind: number, texture: WebGLTexture, location: WebGLUniformLocation | null): void {
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(kind, texture);
    gl.uniform1i(location, unit);
  }

  /** The HDR picture and its smaller versions for the bloom, in the given size. */
  private fit(width: number, height: number): Target {
    if (this.scene?.width === width && this.scene.height === height) return this.scene;
    for (const target of this.scene ? [this.scene, ...this.bloom] : []) this.release(target);
    this.scene = this.createTarget(width, height);
    this.bloom = [];
    for (let level = 1; level <= BLOOM_LEVELS; level++) {
      const size = (length: number): number => Math.max(2, Math.round(length / 2 ** level));
      this.bloom.push(this.createTarget(size(width), size(height)));
    }
    return this.scene;
  }

  private createTarget(width: number, height: number): Target {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA16F, width, height);
    for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    return { texture, framebuffer, width, height };
  }

  private createPlanck(): WebGLTexture {
    const { gl } = this;
    const size = 512;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, size, 1, 0, gl.RGBA, gl.FLOAT, blackBodyTable(size, PEAK_KELVIN));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    for (const axis of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, axis, gl.CLAMP_TO_EDGE);
    return texture;
  }

  /** Two independent fields of fractal noise that repeat without a seam, in red and green. */
  private createNoise(): WebGLTexture {
    const { gl } = this;
    const size = 512;
    const data = new Uint8Array(4 * size * size);
    for (let channel = 0; channel < 2; channel++) {
      const sum = new Float32Array(size * size);
      let gain = 0.5;
      for (let cells = 4; cells <= 128; cells *= 2, gain *= 0.55) {
        const lattice = Float32Array.from({ length: cells * cells }, (_, i) => {
          const s = Math.sin((i + 1) * 12.9898 + cells * 78.233 + channel * 37.7) * 43758.5453;
          return s - Math.floor(s);
        });
        for (let y = 0; y < size; y++) {
          const v = (y * cells) / size;
          const y0 = Math.floor(v);
          const fy = smooth(v - y0);
          for (let x = 0; x < size; x++) {
            const u = (x * cells) / size;
            const x0 = Math.floor(u);
            const fx = smooth(u - x0);
            const at = (i: number, j: number): number => lattice[(j % cells) * cells + (i % cells)];
            const top = at(x0, y0) * (1 - fx) + at(x0 + 1, y0) * fx;
            const bottom = at(x0, y0 + 1) * (1 - fx) + at(x0 + 1, y0 + 1) * fx;
            sum[y * size + x] += gain * (top * (1 - fy) + bottom * fy);
          }
        }
      }
      let low = Number.POSITIVE_INFINITY;
      let high = 0;
      for (const value of sum) {
        low = Math.min(low, value);
        high = Math.max(high, value);
      }
      for (let i = 0; i < sum.length; i++) data[4 * i + channel] = (255 * (sum[i] - low)) / (high - low);
    }
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    // No mipmaps: the angle jumps by a full turn at one line, and there they would show it.
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    return texture;
  }

  private createSky(size: number): WebGLTexture {
    const { gl } = this;
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture);
    gl.texStorage2D(gl.TEXTURE_CUBE_MAP, 1 + Math.log2(size), gl.RGBA16F, size, size);
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    const program = new Program(gl, skyCode);
    program.use();
    gl.uniform1f(program.at('uSize'), size);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.viewport(0, 0, size, size);
    // Direction of (s, t, 1) on every face, in the order and orientation of the OpenGL specification.
    const faces = [
      [0, 0, -1, 0, -1, 0, 1, 0, 0],
      [0, 0, 1, 0, -1, 0, -1, 0, 0],
      [1, 0, 0, 0, 0, 1, 0, 1, 0],
      [1, 0, 0, 0, 0, -1, 0, -1, 0],
      [1, 0, 0, 0, -1, 0, 0, 0, 1],
      [-1, 0, 0, 0, -1, 0, 0, 0, -1],
    ];
    faces.forEach((face, i) => {
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_CUBE_MAP_POSITIVE_X + i, texture, 0);
      gl.uniformMatrix3fv(program.at('uFace'), false, face);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
    gl.deleteFramebuffer(framebuffer);
    gl.generateMipmap(gl.TEXTURE_CUBE_MAP);
    return texture;
  }
}

function smooth(t: number): number {
  return t * t * (3 - 2 * t);
}
