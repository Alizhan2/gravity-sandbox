// The O(N) halves of the leapfrog step around the force pass, the same KDK
// scheme as integrator.ts:
//
//   kickDrift:  v += a dt/2,  x += v dt
//   forces:     a = F(x)
//   kick:       v += a dt/2
//
// The accelerations persist between steps, so a step costs one force pass.
//
// The padding slots stay where they are. Their zero mass exerts no force, but
// if they were moved they would fall freely among the bodies, and one flung
// out to infinity would spread NaN: 0 · ∞.

struct Params { tiles: u32, n: u32, eps2: f32, dt: f32 }

override TILE: u32;

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read_write> position: array<vec4f>; // x, y, m, –
@group(0) @binding(2) var<storage, read> field: array<vec4f>; // ax, ay, φ, –
@group(0) @binding(3) var<storage, read_write> velocity: array<vec2f>;

@compute @workgroup_size(TILE)
fn kickDrift(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.n) { return; }
  let v = velocity[i] + field[i].xy * (0.5 * params.dt);
  velocity[i] = v;
  position[i] = vec4f(position[i].xy + v * params.dt, position[i].zw);
}

@compute @workgroup_size(TILE)
fn kick(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.n) { return; }
  velocity[i] += field[i].xy * (0.5 * params.dt);
}
