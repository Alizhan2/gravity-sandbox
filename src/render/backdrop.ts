import type { Camera } from './camera';
import lensCode from './lens.frag?raw';
import skyCode from './sky.frag?raw';

/** A black hole as the backdrop sees it. */
export interface Lens {
  x: number;
  y: number;
  /** Schwarzschild radius, in world units. */
  radius: number;
}

/**
 * Distance of the sky behind the black hole, in world units. With r_s = 0.04 it
 * gives the Einstein ring a radius of 1 unit, just outside of the disc. Real
 * galaxies are farther away by many orders of magnitude, and real black holes
 * far smaller.
 */
const SKY_DISTANCE = 12.5;

/**
 * One galaxy crosses the sky right behind the hole, back and forth, and passes
 * close to its centre: that is when its image closes to a ring. The period is
 * in units of simulation time.
 */
const SOURCE_PERIOD = 60;
const SOURCE_SWING = 0.75;
const SOURCE_MISS = 0.05;

/** Width of the sky texture on the screen, in CSS pixels, at the zoom a scene opens with. */
const SKY_WIDTH_PX = 2048;
/** The sky is far away: it grows only a little when zooming in… */
const ZOOM_RESPONSE = 0.25;
/** …and hardly moves when panning. */
const PAN_RESPONSE = 0.08;

const VERTEX = `#version 300 es
void main() {
  // One triangle that covers the screen.
  gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0);
}`;

/** Everything the picture depends on: as long as it stays the same there is nothing to draw. */
type State = readonly number[];

/**
 * The sky behind the simulation, on a canvas of its own below the others,
 * which are blended onto it. It works the same under both renderers and leaves
 * them alone: WebGL draws the sky once into a texture, and after that every
 * frame is one lookup per pixel, along light rays bent by the black hole.
 */
export class Backdrop {
  private readonly gl: WebGL2RenderingContext;
  private readonly lens: WebGLProgram;
  private readonly uniforms = new Map<string, WebGLUniformLocation | null>();
  private drawn: State = [];
  private baseZoom = 1;

  /** Throws if the browser has no WebGL 2. */
  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly camera: Camera,
  ) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false });
    if (!gl) throw new Error('WebGL 2 is not available');
    this.gl = gl;
    gl.bindVertexArray(gl.createVertexArray());
    this.lens = compile(gl, lensCode);
    this.paintSky();
    canvas.addEventListener('webglcontextlost', () => (this.visible = false));
  }

  get visible(): boolean {
    return !this.canvas.hidden;
  }

  set visible(on: boolean) {
    this.canvas.hidden = !on || this.gl.isContextLost();
    // The canvases above are only blended while there is something below them.
    document.documentElement.classList.toggle('with-sky', !this.canvas.hidden);
    this.drawn = [];
  }

  /** A new scene has been framed: its zoom is the one the sky has its normal size at. */
  newScene(): void {
    this.baseZoom = this.camera.zoom;
  }

  /** `time` is the simulation time; it moves the galaxy behind the hole. */
  render(lens: Lens | null, time: number, { width, height }: { width: number; height: number }): void {
    if (!this.visible) return;
    const { gl, camera, canvas } = this;
    const { cx, cy, zoom } = camera;
    // Starts to one side, on its way in.
    const drift = lens ? -SOURCE_SWING * Math.cos((2 * Math.PI * time) / SOURCE_PERIOD) : 0;
    const state: State = [drift, cx, cy, zoom, this.baseZoom, width, height, lens?.x ?? 0, lens?.y ?? 0, lens?.radius ?? 0];
    if (state.every((value, i) => value === this.drawn[i])) return;
    this.drawn = state;

    canvas.width = width;
    canvas.height = height;
    gl.viewport(0, 0, width, height);
    gl.useProgram(this.lens);
    const pixelsPerWidth = SKY_WIDTH_PX * (zoom / this.baseZoom) ** ZOOM_RESPONSE;
    const pan = (PAN_RESPONSE * this.baseZoom) / SKY_WIDTH_PX;
    gl.uniform2f(this.at('uCentre'), cx, cy);
    gl.uniform1f(this.at('uPixel'), camera.width / width / zoom);
    gl.uniform2f(this.at('uViewport'), width, height);
    gl.uniform1f(this.at('uSkyScale'), zoom / pixelsPerWidth);
    // Reduced here, in double precision: far out a float32 would run out of digits.
    gl.uniform2f(this.at('uSkyOffset'), (0.5 + cx * pan) % 1, (0.5 + cy * pan) % 1);
    gl.uniform2f(this.at('uHole'), lens?.x ?? 0, lens?.y ?? 0);
    gl.uniform1f(this.at('uRs'), lens?.radius ?? 0);
    gl.uniform1f(this.at('uDistance'), SKY_DISTANCE);
    gl.uniform2f(this.at('uSource'), drift, SOURCE_MISS + 0.2 * drift);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private at(name: string): WebGLUniformLocation | null {
    let location = this.uniforms.get(name);
    if (location === undefined) {
      location = this.gl.getUniformLocation(this.lens, name);
      this.uniforms.set(name, location);
    }
    return location;
  }

  /** Draws the sky into a texture, which stays bound. */
  private paintSky(): void {
    const { gl } = this;
    const wanted = window.devicePixelRatio > 1 ? 4096 : 2048;
    const size = Math.min(wanted, gl.getParameter(gl.MAX_TEXTURE_SIZE) as number);
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1 + Math.log2(size), gl.RGBA8, size, size);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);

    const program = compile(gl, skyCode);
    const framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    gl.viewport(0, 0, size, size);
    gl.useProgram(program);
    gl.uniform1f(gl.getUniformLocation(program, 'uSize'), size);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(framebuffer);
    gl.deleteProgram(program);
    gl.generateMipmap(gl.TEXTURE_2D);
  }
}

function compile(gl: WebGL2RenderingContext, fragment: string): WebGLProgram {
  const program = gl.createProgram();
  for (const [type, source] of [
    [gl.VERTEX_SHADER, VERTEX],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('WebGL is out of order');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      throw new Error(`Shader: ${gl.getShaderInfoLog(shader) ?? 'unknown error'}`);
    }
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    throw new Error(`Shader: ${gl.getProgramInfoLog(program) ?? 'unknown error'}`);
  }
  return program;
}
