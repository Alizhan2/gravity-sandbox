import type { Snapshot } from '../physics/snapshot';
import { BACKGROUND } from '../render/canvas2d';
import { NEUTRAL_STAR, SPEED_COLORS } from '../render/palette';
import { SpeedScale } from '../render/speedScale';
import { FLARE_SCALE, HALO_GAIN, HALO_RATIO, HALO_SCALE, WHITE_CORE, WHITE_PEAK, crowdAlpha } from '../render/stars';
import { trailAlpha, trailWidth } from '../render/trails';
import { ViewTracker, type FrameInfo, type ViewOptions } from '../render/view';
import type { GpuBodies } from './bodies';
import type { Gpu } from './device';
import drawCode from './draw.wgsl?raw';
import presentCode from './present.wgsl?raw';

/** Half floats: brightness adds up far beyond 1 without clipping, and fades to nothing without residue. */
const HDR_FORMAT: GPUTextureFormat = 'rgba16float';
/** Number of floats in struct View of draw.wgsl. */
const VIEW_FLOATS = 16;
const VERTICES_PER_QUAD = 6;
/**
 * Time over which a trail fades to 1/e, in seconds. A little shorter than on
 * the 2D canvas (FADE_SECONDS), where a subtraction shortens the trails as well.
 */
const FADE_SECONDS = 0.7;

/**
 * Beyond the sizes the 2D canvas is made for, stars get smaller and fainter:
 * with c = N / CROWD_START, sizes go as c^(−1/4), star opacity as c^(−0.35) and
 * trail opacity as c^(−9/10). The light of the whole crowd, N · size² · opacity,
 * then grows only slowly, while each star remains visible on its own.
 */
const CROWD_START = 3000;
const CROWD_SIZE = -0.25;
const CROWD_STAR_ALPHA = -0.35;
const CROWD_TRAIL_ALPHA = -0.9;

const ADD: GPUBlendState = {
  color: { srcFactor: 'one', dstFactor: 'one' },
  alpha: { srcFactor: 'one', dstFactor: 'one' },
};
/** Multiplies the target by the blend constant. */
const SCALE: GPUBlendState = {
  color: { srcFactor: 'zero', dstFactor: 'constant' },
  alpha: { srcFactor: 'zero', dstFactor: 'constant' },
};

/** The source the renderer draws from: GpuPhysics. */
export interface GpuScene {
  readonly bodies: GpuBodies | null;
  readonly snapshot: Snapshot;
  readonly readings: number;
}

interface Pipelines {
  star: GPURenderPipeline;
  flare: GPURenderPipeline;
  trail: GPURenderPipeline;
  fade: GPURenderPipeline;
  present: GPURenderPipeline;
}

/**
 * WebGPU renderer: the same picture as Canvas2DRenderer — the same sizes,
 * colours, glow and trails — drawn from the simulation's own buffers.
 *
 * Stars and trails are added up in two HDR textures. The trail texture is kept
 * from frame to frame and fades exponentially with wall-clock time; the final
 * pass adds the two and compresses the highlights, so that a cluster core of
 * thousands of overlapping stars keeps its structure instead of clipping to white.
 */
export class GpuRenderer {
  private readonly context: GPUCanvasContext;
  private readonly view: ViewTracker;
  private readonly speedScale = new SpeedScale();
  /** Reading of the scene the speed scale was last measured from. */
  private measured = -1;

  private readonly viewData = new Float32Array(VIEW_FLOATS);
  private readonly viewBuffer: GPUBuffer;
  private readonly rampBuffer: GPUBuffer;
  private drawGroup: { position: GPUBuffer; group: GPUBindGroup } | null = null;
  /** Render targets of the size of the canvas. */
  private targets: { stars: GPUTexture; trails: GPUTexture; group: GPUBindGroup } | null = null;
  /** What the trail texture holds: nothing, or trails that are (still) of use or not. */
  private trailState: 'empty' | 'current' | 'stale' = 'empty';

  private constructor(
    private readonly gpu: Gpu,
    private readonly canvas: HTMLCanvasElement,
    private readonly options: ViewOptions,
    private readonly pipelines: Pipelines,
    private readonly layouts: { draw: GPUBindGroupLayout; present: GPUBindGroupLayout },
  ) {
    const { device } = gpu;
    const context = canvas.getContext('webgpu');
    if (!context) throw new Error('the canvas offers no WebGPU context');
    context.configure({ device, format: navigator.gpu.getPreferredCanvasFormat(), alphaMode: 'opaque' });
    this.context = context;
    this.view = new ViewTracker(options.camera);

    const usage = GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST;
    this.viewBuffer = device.createBuffer({ label: 'view', size: this.viewData.byteLength, usage });
    const colors = [...SPEED_COLORS, NEUTRAL_STAR].flatMap(([r, g, b]) => [r / 255, g / 255, b / 255, 1]);
    this.rampBuffer = device.createBuffer({ label: 'ramp', size: 4 * colors.length, usage });
    device.queue.writeBuffer(this.rampBuffer, 0, new Float32Array(colors));
  }

  /** Compiles the shaders; rejects if they do not, or if the canvas has no WebGPU context. */
  static async create(gpu: Gpu, canvas: HTMLCanvasElement, options: ViewOptions): Promise<GpuRenderer> {
    const { device } = gpu;
    const { VERTEX, FRAGMENT } = GPUShaderStage;
    const draw = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: VERTEX | FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: VERTEX, buffer: { type: 'uniform' } },
        ...[2, 3, 4].map((binding) => ({ binding, visibility: VERTEX, buffer: { type: 'read-only-storage' as const } })),
      ],
    });
    const present = device.createBindGroupLayout({
      entries: [0, 1].map((binding) => ({
        binding,
        visibility: FRAGMENT,
        texture: { sampleType: 'unfilterable-float' as const },
      })),
    });
    const drawModule = device.createShaderModule({ code: drawCode });
    const presentModule = device.createShaderModule({ code: presentCode });
    const quads = (vertex: string, fragment: string, constants: Record<string, number>): Promise<GPURenderPipeline> =>
      device.createRenderPipelineAsync({
        label: vertex,
        layout: device.createPipelineLayout({ bindGroupLayouts: [draw] }),
        vertex: { module: drawModule, entryPoint: vertex, constants: { HALO_RATIO, FLARE_SCALE } },
        fragment: { module: drawModule, entryPoint: fragment, constants, targets: [{ format: HDR_FORMAT, blend: ADD }] },
      });
    const fullScreen = (
      entryPoint: string,
      bindGroupLayouts: GPUBindGroupLayout[],
      target: GPUColorTargetState,
      constants: Record<string, number> = {},
    ): Promise<GPURenderPipeline> =>
      device.createRenderPipelineAsync({
        label: entryPoint,
        layout: device.createPipelineLayout({ bindGroupLayouts }),
        vertex: { module: presentModule, entryPoint: 'screen' },
        fragment: { module: presentModule, entryPoint, constants, targets: [target] },
      });

    const profile = { HALO_RATIO, HALO_GAIN, HALO_SCALE, WHITE_CORE, WHITE_PEAK };
    const [red, green, blue] = BACKGROUND;
    const [star, flare, trail, fade, presentation] = await Promise.all([
      quads('star', 'glow', profile),
      quads('flare', 'glow', profile),
      quads('trail', 'line', {}),
      fullScreen('fade', [], { format: HDR_FORMAT, blend: SCALE }),
      fullScreen(
        'present',
        [present],
        { format: navigator.gpu.getPreferredCanvasFormat() },
        { BACKGROUND_R: red / 255, BACKGROUND_G: green / 255, BACKGROUND_B: blue / 255 },
      ),
    ]);
    const pipelines = { star, flare, trail, fade, present: presentation };
    return new GpuRenderer(gpu, canvas, options, pipelines, { draw, present });
  }

  /** A new scene replaces the old one, see Canvas2DRenderer.reset(). */
  reset(): void {
    this.discardTrails();
    this.speedScale.reset();
    this.measured = -1;
    this.view.newScene();
  }

  /**
   * Draws one frame of `width` × `height` device pixels. Returns false if the
   * GPU is still busy with earlier frames: then the canvas keeps the last one.
   */
  render(scene: GpuScene, frame: FrameInfo, { width, height }: { width: number; height: number }): boolean {
    const { gpu, options, pipelines } = this;
    const { bodies } = scene;
    if (!bodies || gpu.failure !== null || gpu.saturated) return false;
    const { stars, trails, group } = this.fitTargets(width, height);
    const { wall, span, moved } = this.view.begin(frame);

    if (scene.readings !== this.measured) {
      this.measured = scene.readings;
      this.speedScale.measure(scene.snapshot);
    }
    this.speedScale.follow(wall);
    this.writeView(bodies.n, frame.lead, span, width);
    const drawGroup = this.groupFor(bodies);

    const encoder = gpu.device.createCommandEncoder({ label: 'frame' });
    if (!options.trails || moved) this.discardTrails();
    const drawTrails = options.trails && !moved;
    if (drawTrails || this.trailState === 'stale') {
      const pass = encoder.beginRenderPass({
        colorAttachments: [
          {
            view: trails.createView(),
            loadOp: this.trailState === 'stale' ? 'clear' : 'load',
            storeOp: 'store',
            clearValue: [0, 0, 0, 0],
          },
        ],
      });
      if (drawTrails) {
        // Trails keep fading while time stands still: a paused scene is left with its stars only.
        const keep = Math.exp(-wall / FADE_SECONDS);
        pass.setPipeline(pipelines.fade);
        pass.setBlendConstant([keep, keep, keep, keep]);
        pass.draw(3);
        if (span > 0 && bodies.n > 0) {
          pass.setPipeline(pipelines.trail);
          pass.setBindGroup(0, drawGroup);
          pass.draw(VERTICES_PER_QUAD, bodies.n);
        }
      }
      pass.end();
      this.trailState = drawTrails ? 'current' : 'empty';
    }

    const starPass = encoder.beginRenderPass({
      colorAttachments: [{ view: stars.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
    });
    starPass.setBindGroup(0, drawGroup);
    if (bodies.hasFlares) {
      starPass.setPipeline(pipelines.flare);
      starPass.draw(VERTICES_PER_QUAD, bodies.n);
    }
    if (bodies.n > 0) {
      starPass.setPipeline(pipelines.star);
      starPass.draw(VERTICES_PER_QUAD, bodies.n);
    }
    starPass.end();

    const presentPass = encoder.beginRenderPass({
      colorAttachments: [
        { view: this.context.getCurrentTexture().createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 1] },
      ],
    });
    presentPass.setPipeline(pipelines.present);
    presentPass.setBindGroup(0, group);
    presentPass.draw(3);
    presentPass.end();

    gpu.device.queue.submit([encoder.finish()]);
    gpu.frameSubmitted();
    return true;
  }

  private discardTrails(): void {
    if (this.trailState === 'current') this.trailState = 'stale';
  }

  /** Fills struct View of draw.wgsl; all members are f32 or vec2f, so it has no padding. */
  private writeView(n: number, lead: number, span: number, pixelWidth: number): void {
    const { camera, colorBySpeed } = this.options;
    const { width, height, zoom, cx, cy } = camera;
    const crowd = Math.max(1, n / CROWD_START);
    this.viewData.set([
      (2 * zoom) / width,
      (2 * zoom) / height,
      cx,
      cy,
      2 / width,
      2 / height,
      lead,
      span,
      this.speedScale.start,
      this.speedScale.span,
      colorBySpeed ? 1 : 0,
      this.view.sizeScale * crowd ** CROWD_SIZE,
      crowdAlpha(n) * crowd ** CROWD_STAR_ALPHA,
      trailAlpha(n) * crowd ** CROWD_TRAIL_ALPHA,
      trailWidth(n),
      width / pixelWidth,
    ]);
    this.gpu.device.queue.writeBuffer(this.viewBuffer, 0, this.viewData);
  }

  private groupFor({ position, velocity, look }: GpuBodies): GPUBindGroup {
    if (this.drawGroup?.position !== position) {
      const buffers = [this.viewBuffer, this.rampBuffer, position, velocity, look];
      const group = this.gpu.device.createBindGroup({
        layout: this.layouts.draw,
        entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
      });
      this.drawGroup = { position, group };
    }
    return this.drawGroup.group;
  }

  /** Canvas and HDR textures of the given size; new textures start out black. */
  private fitTargets(width: number, height: number): NonNullable<GpuRenderer['targets']> {
    const { canvas, targets, gpu } = this;
    if (targets && targets.stars.width === width && targets.stars.height === height) return targets;
    targets?.stars.destroy();
    targets?.trails.destroy();
    canvas.width = width;
    canvas.height = height;
    const create = (label: string): GPUTexture =>
      gpu.device.createTexture({
        label,
        size: [width, height],
        format: HDR_FORMAT,
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
      });
    const stars = create('stars');
    const trails = create('trails');
    const group = this.gpu.device.createBindGroup({
      layout: this.layouts.present,
      entries: [stars, trails].map((texture, binding) => ({ binding, resource: texture.createView() })),
    });
    this.trailState = 'empty';
    this.targets = { stars, trails, group };
    return this.targets;
  }
}
