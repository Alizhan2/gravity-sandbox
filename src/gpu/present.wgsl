// Full-screen passes: fading the trails, and bringing the HDR picture onto the canvas.

override BACKGROUND_R: f32;
override BACKGROUND_G: f32;
override BACKGROUND_B: f32;

@group(0) @binding(0) var stars: texture_2d<f32>;
@group(0) @binding(1) var trails: texture_2d<f32>;

// One triangle that covers the screen.
@vertex
fn screen(@builtin(vertex_index) vertex: u32) -> @builtin(position) vec4f {
  return vec4f(f32(vertex & 1u) * 4.0 - 1.0, f32(vertex >> 1u) * 4.0 - 1.0, 0.0, 1.0);
}

// Adds nothing: the blend state multiplies what is there by the decay factor.
@fragment
fn fade() -> @location(0) vec4f {
  return vec4f(0.0);
}

// Up to KNEE brightness is shown as it is, so a few stars on a dark sky look
// just like on the 2D canvas. Above it the curve bends over and only approaches 1.
const KNEE = 0.75;
// How far the brightest places turn white, and the excess brightness it takes.
const MAX_WHITE = 0.65;
const WHITE_SCALE = 2.5;

fn shoulder(x: f32) -> f32 {
  let over = max(0.0, x - KNEE) / (1.0 - KNEE);
  return min(x, KNEE) + (1.0 - KNEE) * (1.0 - exp(-over));
}

@fragment
fn present(@builtin(position) at: vec4f) -> @location(0) vec4f {
  let pixel = vec2i(at.xy);
  let light = textureLoad(stars, pixel, 0).rgb + textureLoad(trails, pixel, 0).rgb;
  let color = vec3f(BACKGROUND_R, BACKGROUND_G, BACKGROUND_B) + light;
  // Compressing the brightest channel and scaling the others with it keeps the
  // hue where thousands of stars overlap; per channel they would all end up
  // white. Only part of the way to white, as in an overexposed photograph.
  let peak = max(color.r, max(color.g, color.b));
  let white = MAX_WHITE * (1.0 - exp(-max(0.0, peak - 1.0) / WHITE_SCALE));
  return vec4f(mix(color / peak, vec3f(1.0), white) * shoulder(peak), 1.0);
}
