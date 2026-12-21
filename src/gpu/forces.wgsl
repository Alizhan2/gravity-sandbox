// Direct O(N²) softened gravity, tiled through workgroup shared memory
// (Nyland, Harris & Prins, GPU Gems 3, ch. 31). For every body i:
//
//   a_i = Σ_j m_j d / (|d|² + ε²)^(3/2),   φ_i = −Σ_{j≠i} m_j / (|d|² + ε²)^(1/2),   d = r_j − r_i
//
// A workgroup computes TILE bodies at once. It copies the sources in tiles of
// TILE into shared memory, one element per invocation, and all invocations
// then read the tile from there: every body is fetched from the storage
// buffer once per workgroup instead of once per invocation.
//
// The body count is padded to a multiple of TILE with zero-mass slots, so the
// loops need no bounds check. (All pairs are computed twice, once from each
// side: using Newton's third law as the CPU does would need writes to other
// invocations' bodies.)

struct Params { tiles: u32, n: u32, eps2: f32, dt: f32, hole: f32 }

override TILE: u32;
// Body 0 is a black hole of Schwarzschild radius params.hole. Its pairs, and
// those of the bodies it has swallowed, follow the law of physics/blackHole.ts:
//   a = m / (r − r_s)²,  φ = −m / (r − r_s)
override HOLE: bool;

// Pairs closer than 1e-12 with ε = 0 count as coincident and are skipped, as
// r = 0 is on the CPU: their inverse cube does not fit a float32. Far below the
// spacing of float32 positions, except next to the origin.
const COINCIDENT = 1e-24;

@group(0) @binding(0) var<uniform> params: Params;
@group(0) @binding(1) var<storage, read> position: array<vec4f>; // x, y, m, hole
@group(0) @binding(2) var<storage, read_write> field: array<vec4f>; // ax, ay, φ, –

var<workgroup> tile: array<vec4f, TILE>;

@compute @workgroup_size(TILE)
fn forces(@builtin(global_invocation_id) id: vec3u, @builtin(local_invocation_index) local: u32) {
  let i = id.x;
  let here = position[i].xy;
  let isHole = position[i].w;
  var acc = vec2f(0.0);
  var phi = 0.0;
  // The bound comes from a uniform, so control flow is uniform at the barriers.
  for (var t = 0u; t < params.tiles; t++) {
    tile[local] = position[t * TILE + local];
    workgroupBarrier();
    // Summed per tile first: adding tens of thousands of small float32 terms
    // to one growing sum would round each of them against the total.
    var tileAcc = vec2f(0.0);
    var tilePhi = 0.0;
    for (var k = 0u; k < TILE; k++) {
      let source = tile[k];
      let d = source.xy - here;
      let r2 = dot(d, d) + params.eps2;
      // The body itself exerts no force (d = 0), but must not enter its own potential.
      let skip = r2 < COINCIDENT || t * TILE + k == i || (HOLE && source.w * isHole > 0.0);
      let inv = select(inverseSqrt(select(r2, 1.0, skip)), 0.0, skip);
      let mInv = source.z * inv;
      var pull = mInv * inv * inv;
      var depth = mInv;
      if (HOLE && source.w != isHole) {
        let r = length(d);
        let gap = max(r - params.hole, params.hole);
        depth = source.z / gap;
        pull = depth / (gap * max(r, params.hole));
      }
      tileAcc += d * pull;
      tilePhi -= depth;
    }
    acc += tileAcc;
    phi += tilePhi;
    workgroupBarrier();
  }
  field[i] = vec4f(acc, phi, 0.0);
}
