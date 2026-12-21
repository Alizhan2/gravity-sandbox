// Stars and trail segments as instanced quads, read straight from the buffers
// of the simulation. Everything is added up in an HDR texture: colours here are
// display (sRGB) values, blended as the 2D canvas does, but free to exceed 1.

struct View {
  scale: vec2f,       // world units → clip space
  centre: vec2f,      // world point in the middle of the view
  pixel: vec2f,       // CSS pixels → clip space
  lead: f32,          // simulation time from the stored state to the moment shown
  span: f32,          // simulation time covered by this frame's trail segments
  speedStart: f32,    // speed at the slow end of the colour ramp
  speedSpan: f32,     // and the difference to the fast end
  colorBySpeed: f32,  // 1, or 0 for the neutral colour
  sizeScale: f32,     // zoom response of the star sizes
  starAlpha: f32,
  trailAlpha: f32,
  trailWidth: f32,    // CSS pixels
  devicePixel: f32,   // size of a device pixel in CSS pixels
}

// Look of the sprites; the values come from render/stars.ts.
override HALO_RATIO: f32;
override HALO_GAIN: f32;
override HALO_SCALE: f32;
override WHITE_CORE: f32;
override WHITE_PEAK: f32;
override FLARE_SCALE: f32;

const BINS = 32;

@group(0) @binding(0) var<uniform> view: View;
@group(0) @binding(1) var<uniform> ramp: array<vec4f, BINS + 1>; // speed colours, then the neutral one
@group(0) @binding(2) var<storage, read> position: array<vec4f>;
@group(0) @binding(3) var<storage, read> velocity: array<vec2f>;
@group(0) @binding(4) var<storage, read> look: array<vec2f>; // core radius in CSS pixels, flare opacity

// Two triangles that share the diagonal: vertices 0 1 2 and 2 1 3 of the square.
fn corner(vertex: u32) -> vec2f {
  let k = select(vertex, array(2u, 1u, 3u)[vertex % 3u], vertex > 2u);
  return vec2f(f32(k & 1u), f32(k >> 1u)) * 2.0 - 1.0;
}

fn toClip(world: vec2f) -> vec2f {
  return (world - view.centre) * view.scale;
}

// Between the centres of the two nearest bins, so that the ramp has no steps.
fn starColor(v: vec2f) -> vec3f {
  if (view.colorBySpeed == 0.0) { return ramp[BINS].rgb; }
  let t = clamp((length(v) - view.speedStart) / view.speedSpan, 0.0, 1.0);
  let bin = clamp(t * f32(BINS) - 0.5, 0.0, f32(BINS - 1));
  let low = u32(bin);
  return mix(ramp[low].rgb, ramp[min(low + 1u, u32(BINS - 1))].rgb, bin - f32(low));
}

struct Sprite {
  @builtin(position) position: vec4f,
  @location(0) at: vec2f,                      // −1…1 across the sprite
  @location(1) @interpolate(flat) color: vec3f,
  @location(2) @interpolate(flat) alpha: f32,
}

fn sprite(vertex: u32, body: u32, scale: f32, alpha: f32) -> Sprite {
  let at = corner(vertex);
  // A black hole and what it has swallowed give no light: a quad of size zero.
  let visible = select(1.0, 0.0, position[body].w > 0.0);
  let radius = visible * HALO_RATIO * look[body].x * view.sizeScale * scale; // CSS pixels
  let world = position[body].xy + velocity[body] * view.lead;
  var out: Sprite;
  out.position = vec4f(toClip(world) + at * radius * view.pixel, 0.0, 1.0);
  out.at = at;
  out.color = starColor(velocity[body]);
  out.alpha = alpha;
  return out;
}

@vertex
fn star(@builtin(vertex_index) vertex: u32, @builtin(instance_index) body: u32) -> Sprite {
  return sprite(vertex, body, 1.0, view.starAlpha);
}

// The wide glow of heavy stars: a quad of size zero for all others.
@vertex
fn flare(@builtin(vertex_index) vertex: u32, @builtin(instance_index) body: u32) -> Sprite {
  let alpha = look[body].y;
  return sprite(vertex, body, select(0.0, FLARE_SCALE, alpha > 0.0), alpha);
}

// The profile of glowProfile() and renderSprite() in render/stars.ts.
@fragment
fn glow(in: Sprite) -> @location(0) vec4f {
  let rho2 = dot(in.at, in.at);
  if (rho2 >= 1.0) { discard; }
  let core2 = rho2 * HALO_RATIO * HALO_RATIO; // squared distance in core radii
  let taper = (1.0 - rho2) * (1.0 - rho2);
  let intensity = min(1.0, exp(-core2) + HALO_GAIN * taper / (1.0 + core2 / (HALO_SCALE * HALO_SCALE)));
  let white = WHITE_PEAK * exp(-core2 / (WHITE_CORE * WHITE_CORE));
  return vec4f(mix(in.color, vec3f(1.0), white) * (intensity * in.alpha), 1.0);
}

struct Segment {
  @builtin(position) position: vec4f,
  @location(0) across: f32,                    // CSS pixels from the middle of the line
  @location(1) @interpolate(flat) color: vec3f,
}

// The path of the last `span` units of simulation time, from r − v·span to r.
@vertex
fn trail(@builtin(vertex_index) vertex: u32, @builtin(instance_index) body: u32) -> Segment {
  let at = corner(vertex);
  let v = velocity[body];
  let head = position[body].xy + v * view.lead;
  let path = v * view.span * view.scale / view.pixel; // CSS pixels
  let distance = length(path);
  let along = select(vec2f(0.0), path / distance, distance > 1e-6);
  let visible = select(1.0, 0.0, position[body].w > 0.0);
  let reach = visible * 0.5 * (view.trailWidth + view.devicePixel); // half the line and its soft edge
  let offset = vec2f(-along.y, along.x) * at.y * reach - path * (0.5 - 0.5 * at.x);
  var out: Segment;
  out.position = vec4f(toClip(head) + offset * view.pixel, 0.0, 1.0);
  out.across = at.y * reach;
  out.color = starColor(v);
  return out;
}

@fragment
fn line(in: Segment) -> @location(0) vec4f {
  let coverage = clamp((0.5 * view.trailWidth - abs(in.across)) / view.devicePixel + 0.5, 0.0, 1.0);
  return vec4f(in.color * (view.trailAlpha * coverage), 1.0);
}
