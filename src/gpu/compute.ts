import { TILE, type GpuBodies } from './bodies';
import forcesCode from './forces.wgsl?raw';
import kickCode from './kick.wgsl?raw';

type BindingKind = GPUBufferBindingType;

interface Kernel {
  pipeline: GPUComputePipeline;
  layout: GPUBindGroupLayout;
}

/** The compute pipelines of the simulation; see forces.wgsl and kick.wgsl. */
export class Kernels {
  /** Bind groups of the bodies they were last used with. */
  private bound: { position: GPUBuffer; forces: GPUBindGroup; kick: GPUBindGroup } | null = null;

  private constructor(
    private readonly device: GPUDevice,
    private readonly forces: Kernel,
    private readonly kickDrift: Kernel,
    private readonly kick: Kernel,
  ) {}

  /** Compiles the shaders; rejects if they do not. */
  static async create(device: GPUDevice): Promise<Kernels> {
    const kernels = async (code: string, entryPoints: string[], bindings: BindingKind[]): Promise<Kernel[]> => {
      const module = device.createShaderModule({ code });
      const layout = device.createBindGroupLayout({
        entries: bindings.map((type, binding) => ({ binding, visibility: GPUShaderStage.COMPUTE, buffer: { type } })),
      });
      const pipelineLayout = device.createPipelineLayout({ bindGroupLayouts: [layout] });
      return Promise.all(
        entryPoints.map(async (entryPoint) => ({
          layout,
          pipeline: await device.createComputePipelineAsync({
            label: entryPoint,
            layout: pipelineLayout,
            compute: { module, entryPoint, constants: { TILE } },
          }),
        })),
      );
    };
    const [[forces], [kickDrift, kick]] = await Promise.all([
      kernels(forcesCode, ['forces'], ['uniform', 'read-only-storage', 'storage']),
      kernels(kickCode, ['kickDrift', 'kick'], ['uniform', 'storage', 'read-only-storage', 'storage']),
    ]);
    return new Kernels(device, forces, kickDrift, kick);
  }

  /** Accelerations and potentials of the current positions, masses and ε. */
  encodeForces(pass: GPUComputePassEncoder, bodies: GpuBodies): void {
    if (bodies.n === 0) return;
    pass.setPipeline(this.forces.pipeline);
    pass.setBindGroup(0, this.groups(bodies).forces);
    pass.dispatchWorkgroups(bodies.tiles);
  }

  /**
   * One leapfrog step. Requires the field of the current positions, leaves that
   * of the new ones, and velocities synchronised with them. Each dispatch sees
   * all writes of the one before it: WebGPU orders dispatches of a pass.
   */
  encodeStep(pass: GPUComputePassEncoder, bodies: GpuBodies): void {
    const { kick } = this.groups(bodies);
    pass.setPipeline(this.kickDrift.pipeline);
    pass.setBindGroup(0, kick);
    pass.dispatchWorkgroups(bodies.tiles);
    this.encodeForces(pass, bodies);
    pass.setPipeline(this.kick.pipeline);
    pass.setBindGroup(0, kick);
    pass.dispatchWorkgroups(bodies.tiles);
  }

  private groups({ params, position, velocity, field }: GpuBodies): { forces: GPUBindGroup; kick: GPUBindGroup } {
    if (this.bound?.position === position) return this.bound;
    const group = ({ layout }: Kernel, buffers: GPUBuffer[]): GPUBindGroup =>
      this.device.createBindGroup({
        layout,
        entries: buffers.map((buffer, binding) => ({ binding, resource: { buffer } })),
      });
    this.bound = {
      position,
      forces: group(this.forces, [params, position, field]),
      kick: group(this.kick, [params, position, field, velocity]),
    };
    return this.bound;
  }
}
