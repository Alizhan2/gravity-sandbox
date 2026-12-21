// Leapfrog KDK around the force pass. Accelerations persist between steps,
// so a step is: kickDrift -> forces -> kick (one force evaluation).
struct Params { tiles: u32, n: u32, eps2: f32, dt: f32 }
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read_write> posMass: array<vec4f>;
@group(0) @binding(2) var<storage, read> accPot: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> vel: array<vec2f>;

@compute @workgroup_size(64)
fn kickDrift(@builtin(global_invocation_id) gid: vec3u) {
  let i = gid.x;
  let v = vel[i] + accPot[i].xy * (0.5 * params.dt);
  vel[i] = v;
  posMass[i] = vec4f(posMass[i].xy + v * params.dt, posMass[i].zw);
}

@compute @workgroup_size(64)
fn kick(@builtin(global_invocation_id) gid: vec3u) {
  vel[gid.x] += accPot[gid.x].xy * (0.5 * params.dt);
}
