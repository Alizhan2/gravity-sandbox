// Direct O(N^2) softened gravity, tiled through workgroup shared memory.
// posMass.xy = position, .z = mass. Slots n..paddedN are zero-mass padding.
struct Params { tiles: u32, n: u32, eps2: f32, dt: f32 }
const TILE = 64u;
@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> posMass: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> accPot: array<vec4f>; // ax, ay, phi, _
var<workgroup> tile: array<vec4f, TILE>;

@compute @workgroup_size(TILE)
fn main(@builtin(global_invocation_id) gid: vec3u, @builtin(local_invocation_index) lid: u32) {
  let i = gid.x;
  let pi = posMass[i].xy;
  var acc = vec2f(0.0);
  var phi = 0.0;
  // The bound comes from a uniform, so control flow is uniform at the barriers.
  for (var t = 0u; t < params.tiles; t++) {
    tile[lid] = posMass[t * TILE + lid];
    workgroupBarrier();
    for (var k = 0u; k < TILE; k++) {
      let b = tile[k];
      let d = b.xy - pi;
      let r2 = dot(d, d) + params.eps2;
      // Self term: no force (d = 0), and it must not enter the potential.
      // r2 = 0 (coincident, eps = 0): skipped, as on the CPU.
      let skip = r2 == 0.0 || t * TILE + k == i;
      let inv = select(inverseSqrt(select(r2, 1.0, skip)), 0.0, skip);
      let mInv = b.z * inv;
      acc += d * (mInv * inv * inv);
      phi -= mInv;
    }
    workgroupBarrier();
  }
  accPot[i] = vec4f(acc, phi, 0.0);
}
