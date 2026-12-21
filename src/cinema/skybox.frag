#version 300 es
// One face of the sky around the black hole: stars, a band like the Milky Way
// with dust in front of it, and a few distant galaxies. Linear light.
precision highp float;
uniform mat3 uFace;
uniform float uSize;
out vec4 color;

uvec3 mixBits(uvec3 v) {
  v = v * 1664525u + 1013904223u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  v ^= v >> 16u;
  v.x += v.y * v.z; v.y += v.z * v.x; v.z += v.x * v.y;
  return v;
}
vec3 hash(vec3 cell, float layer) {
  return vec3(mixBits(uvec3(ivec3(cell) + 5000 + int(layer) * 977))) / 4294967295.0;
}
float noise(vec3 p) {
  vec3 i = floor(p), f = p - i;
  f = f * f * (3.0 - 2.0 * f);
  vec4 low, high;
  for (int k = 0; k < 4; k++) {
    vec3 o = vec3(k & 1, k >> 1, 0);
    low[k] = hash(i + o, 0.0).x;
    high[k] = hash(i + o + vec3(0, 0, 1), 0.0).x;
  }
  vec4 z = mix(low, high, f.z);
  vec2 y = mix(z.xy, z.zw, f.y);
  return mix(y.x, y.y, f.x);
}
float fbm(vec3 p, int octaves) {
  float sum = 0.0, gain = 0.5;
  for (int i = 0; i < octaves; i++) { sum += gain * noise(p); p = p * 2.03 + 17.1; gain *= 0.5; }
  return sum;
}
vec3 tint(float t) {
  return t < 0.55 ? mix(vec3(1.0, 0.5, 0.2), vec3(1.0, 0.88, 0.75), t / 0.55)
                  : mix(vec3(1.0, 0.88, 0.75), vec3(0.45, 0.63, 1.0), (t - 0.55) / 0.45);
}
vec3 stars(vec3 d, float scale, float layer, float brightness, float share) {
  vec3 p = d * scale;
  vec3 cell = floor(p);
  vec3 sum = vec3(0.0);
  for (int z = -1; z <= 1; z++) for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) {
    vec3 c = cell + vec3(x, y, z);
    vec3 at = c + hash(c, layer);
    // Only the cells the sphere passes through.
    if (abs(length(at) - scale) > 0.5) continue;
    vec3 h = hash(c, layer + 1.0);
    if (h.x > share) continue;
    float angle = length(normalize(at) - d) * uSize * 0.7; // in pixels
    float flux = brightness * pow(h.y, 14.0);
    sum += tint(h.z) * (flux * exp(-angle * angle / 0.8) + 0.004 * flux * exp(-angle / 3.5));
  }
  return sum;
}

void main() {
  vec3 d = normalize(uFace * vec3(2.0 * gl_FragCoord.xy / uSize - 1.0, 1.0));
  // The band is tilted against the disc of the black hole.
  vec3 pole = normalize(vec3(0.35, -0.55, 0.76));
  float latitude = dot(d, pole);
  vec3 along = normalize(vec3(0.76, 0.6, 0.1));
  float bulge = exp(-3.0 * (1.0 - dot(d, along)));
  float width = 0.13 + 0.12 * bulge;
  float band = exp(-latitude * latitude / (width * width));
  float cloud = fbm(d * 5.0, 6);
  float dust = smoothstep(0.42, 0.66, fbm(d * 7.0 + 40.0, 6)) * exp(-latitude * latitude / 0.012);
  vec3 haze = mix(vec3(0.30, 0.36, 0.52), vec3(1.0, 0.72, 0.46), 0.25 + 0.75 * bulge);
  vec3 light = haze * band * (0.25 + 1.6 * cloud * cloud) * (0.09 + 0.3 * bulge) * (1.0 - 0.88 * dust);
  float pink = smoothstep(0.62, 0.8, fbm(d * 13.0 + 9.0, 4)) * band;
  light += vec3(0.55, 0.12, 0.2) * pink * 0.07;
  light += stars(d, 30.0, 1.0, 7.0, 0.8) + stars(d, 80.0, 3.0, 1.3, 0.6);
  light += stars(d, 190.0, 5.0, 0.9, 0.15 + 0.85 * band) * (1.0 - 0.7 * dust) * (0.25 + band);
  color = vec4(light + 0.0006, 1.0);
}
