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

struct Params { tiles: u32, n: u32, eps2: f32, dt: f32, hole: f32 }

override TILE: u32;

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read_write> position: array<vec4f>; // x, y, m, hole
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

// Bodies that came within 2 r_s of the black hole (body 0) during the drift are
// swallowed: see captureBodies() in physics/blackHole.ts. A body cannot be
// removed from the buffers, so it becomes part of the hole instead: it takes
// on its position and velocity, attracts others by the same law from the same
// place, and feels the same acceleration, so that it stays there. Unlike on
// the CPU the hole does not pick up its momentum, a change of its velocity by
// the ratio of the two masses.
// Slot 0 is only read here, all others only by their own invocation.
@compute @workgroup_size(TILE)
fn capture(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i == 0u || i >= params.n) { return; }
  var d = position[i].xy - position[0].xy;
  let w = velocity[i] - velocity[0];
  // Closest approach during the drift.
  let receding = dot(d, w);
  if (receding > 0.0) { d -= w * min(receding / dot(w, w), params.dt); }
  let reach = 2.0 * params.hole;
  if (position[i].w == 0.0 && dot(d, d) >= reach * reach) { return; }
  position[i] = vec4f(position[0].xy, position[i].z, 1.0);
  velocity[i] = velocity[0];
}

@compute @workgroup_size(TILE)
fn kick(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= params.n) { return; }
  velocity[i] += field[i].xy * (0.5 * params.dt);
}
