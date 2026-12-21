#version 300 es
// The deep sky: stars, galaxies and faint nebulae, drawn once into a texture
// that repeats without a seam in both directions.
precision highp float;

uniform float uSize; // side of the texture in pixels
out vec4 color;

// One sky pixel is defined on a grid of this many units per side, whatever the resolution.
const float SIDE = 2048.0;
const float TAU = 6.2831853;

vec4 hash(vec2 cell, float layer) {
  uvec3 q = uvec3(uint(cell.x), uint(cell.y), uint(layer)) * uvec3(1597334673u, 3812015801u, 2798796415u);
  uint n = (q.x ^ q.y ^ q.z) * 1597334673u;
  uvec4 k = n * uvec4(1u, 48271u, 69621u, 16807u);
  k = (k ^ (k >> 15u)) * 2246822519u;
  return vec4(k ^ (k >> 13u)) / 4294967295.0;
}

float noise(vec2 p, float period, float layer) {
  vec2 i = floor(p);
  vec2 f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(mod(i, period), layer).x;
  float b = hash(mod(i + vec2(1, 0), period), layer).x;
  float c = hash(mod(i + vec2(0, 1), period), layer).x;
  float d = hash(mod(i + vec2(1, 1), period), layer).x;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

// From the orange of cool stars over white to the blue of hot ones.
vec3 starTint(float t) {
  return t < 0.6 ? mix(vec3(1.0, 0.68, 0.42), vec3(1.0, 0.95, 0.88), t / 0.6)
                 : mix(vec3(1.0, 0.95, 0.88), vec3(0.62, 0.76, 1.0), (t - 0.6) / 0.4);
}

vec3 stars(vec2 at, float cells, float layer, float brightness) {
  vec2 p = at / SIDE * cells;
  vec3 sum = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 cell = floor(p) + vec2(x, y);
    vec4 h = hash(mod(cell, cells), layer);
    float d = length(p - cell - h.xy) * SIDE / cells;
    // Many faint stars and few bright ones.
    float flux = brightness * pow(h.z, 9.0);
    sum += starTint(h.w) * flux * (exp(-d * d / 0.9) + 0.05 * flux * exp(-d / 3.0));
  }
  return sum;
}

vec3 galaxies(vec2 at, float cells, float layer, float size) {
  vec2 p = at / SIDE * cells;
  vec3 sum = vec3(0.0);
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec2 cell = floor(p) + vec2(x, y);
    vec4 h = hash(mod(cell, cells), layer);
    vec4 g = hash(mod(cell, cells), layer + 1.0);
    if (g.w < 0.35) continue;
    float turn = TAU * h.z;
    vec2 d = (p - cell - h.xy) * SIDE / cells;
    d = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * d;
    d.y /= mix(0.25, 1.0, h.w); // seen at an angle
    float radius = size * (0.35 + 0.65 * g.x * g.x);
    float r = length(d) / radius;
    if (r > 6.0) continue;
    float disc = exp(-2.2 * r);
    float core = exp(-14.0 * r * r);
    // Two arms along a logarithmic spiral, for some.
    float spiral = g.y > 0.4 ? 0.55 + 0.45 * cos(2.0 * atan(d.y, d.x) + 5.0 * log(r + 0.08)) : 0.8;
    vec3 old = vec3(1.0, 0.78, 0.55);
    vec3 young = mix(vec3(0.95, 0.8, 0.68), vec3(0.55, 0.7, 1.0), g.z);
    sum += (young * disc * spiral * 0.5 + old * core * 0.75) * smoothstep(6.0, 3.0, r);
  }
  return sum;
}

void main() {
  vec2 at = gl_FragCoord.xy / uSize * SIDE;
  vec2 p = at / SIDE;
  float cloud = 0.0;
  float gain = 0.5;
  for (float period = 4.0; period < 200.0; period *= 2.0) {
    cloud += gain * noise(p * period, period, period);
    gain *= 0.5;
  }
  float hue = noise(p * 3.0, 3.0, 91.0);
  vec3 nebula = mix(vec3(0.05, 0.08, 0.2), vec3(0.17, 0.06, 0.13), hue) * pow(smoothstep(0.38, 0.85, cloud), 1.5);
  vec3 light = nebula * 0.55;
  light += stars(at, 96.0, 1.0, 1.1) + stars(at, 210.0, 2.0, 0.55);
  light += galaxies(at, 7.0, 10.0, 34.0) * 0.8 + galaxies(at, 26.0, 20.0, 10.0) * 0.8;
  color = vec4(light, 1.0);
}
