#version 300 es
// Two black holes in front of the stars. Nobody knows an exact solution for
// two of them, and computing one takes a supercomputer. Here the bending of
// light by each hole, exact on its own (without rotation), is simply added up,
// and the holes stand still while a ray passes. Far from each other, and once
// they are one, that is right; in between it is an approximation.
// Units: r_s of the total mass = 1.
precision highp float;
precision highp samplerCube;

uniform vec2 uResolution;
uniform mat3 uCamera;     // right, up, forward
uniform float uFocal;
uniform vec3 uPosition;
uniform vec4 uHoles;      // x, y of the first and of the second one, in the plane z = 0
uniform vec2 uRadii;      // their Schwarzschild radii
uniform float uWaves;     // 1 = make the gravitational waves visible
uniform sampler2D uPast;  // orbital phase and amplitude of the wave, from now backwards
uniform vec2 uPastScale;  // entries of that table per unit of time, and their number
uniform float uFrame;
uniform samplerCube uSky;
out vec4 color;

const int MAX_STEPS = 200;
const float FAR = 70.0;
const float WAVE_END = 46.0;

vec2 past(float ago) {
  float u = clamp(ago * uPastScale.x, 0.0, uPastScale.y - 1.001);
  int i = int(u);
  return mix(texelFetch(uPast, ivec2(i, 0), 0).rg, texelFetch(uPast, ivec2(i + 1, 0), 0).rg, fract(u));
}

// The wave in the plane of the orbit. It leaves with the speed of light, so
// farther out is what the holes did longer ago: a spiral. Its strength
// decreases as 1/r; for the eye it is shown much less so, and hugely
// exaggerated: a real one would stretch things by less than a millionth of a
// millionth of a millionth at the distance of the Earth.
vec4 wave(vec2 p) {
  float rho = length(p);
  if (rho > WAVE_END) return vec4(0.0);
  vec2 source = past(rho);
  float s = cos(2.0 * (atan(p.y, p.x) - source.x));
  float strength = source.y * smoothstep(2.0, 7.0, rho) * smoothstep(WAVE_END, 30.0, rho) * pow(7.0 / max(rho, 7.0), 0.35);
  vec3 tint = s > 0.0 ? vec3(1.0, 0.42, 0.12) : vec3(0.12, 0.42, 1.0);
  float crest = pow(abs(s), 3.0);
  return vec4(tint * crest, 1.0) * strength;
}

float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

// Both holes pull a ray with the same law: see blackhole.frag for a = 0 of one.
vec3 bend(vec3 x, vec3 v, vec3 d1, vec3 d2) {
  float r1 = length(d1), r2 = length(d2);
  vec3 h1 = cross(d1, v), h2 = cross(d2, v);
  return -1.5 * (uRadii.x * dot(h1, h1) * d1 / (r1 * r1 * r1 * r1 * r1) + uRadii.y * dot(h2, h2) * d2 / (r2 * r2 * r2 * r2 * r2));
}

void main() {
  vec2 screen = (2.0 * gl_FragCoord.xy - uResolution) / uResolution.y;
  vec3 v = normalize(uCamera * vec3(screen, uFocal));
  vec3 x = uPosition;
  vec3 c1 = vec3(uHoles.xy, 0.0), c2 = vec3(uHoles.zw, 0.0);
  vec3 light = vec3(0.0);
  float clear = 1.0;
  bool lost = false, escaped = false;
  float jitter = 0.7 + 0.6 * dither(gl_FragCoord.xy + 5.588238 * uFrame);

  for (int i = 0; i < MAX_STEPS; i++) {
    vec3 d1 = x - c1, d2 = x - c2;
    float r1 = length(d1), r2 = length(d2);
    // The surface where the sum is 1 is the horizon of a single hole, and joins two that touch.
    if (uRadii.x / r1 + uRadii.y / r2 > 0.995) { lost = true; break; }
    if (dot(x, x) > FAR * FAR && dot(x, v) > 0.0) { escaped = true; break; }
    float near = min(r1 - 0.8 * uRadii.x, r2 - 0.8 * uRadii.y);
    float dl = 0.11 * near / length(v) * (i == 0 ? jitter : 1.0);
    // Midpoint rule.
    vec3 a = bend(x, v, d1, d2);
    vec3 xm = x + 0.5 * dl * v;
    vec3 vm = v + 0.5 * dl * a;
    a = bend(xm, vm, xm - c1, xm - c2);
    vec3 next = x + dl * vm;
    v += dl * a;
    if (uWaves > 0.0 && x.z * next.z < 0.0) {
      vec4 w = wave(mix(x, next, x.z / (x.z - next.z)).xy);
      light += clear * 0.55 * w.rgb;
      clear *= 1.0 - 0.3 * w.a;
    }
    x = next;
  }
  if (escaped) light += clear * texture(uSky, normalize(v)).rgb * 1.5;
  color = vec4(light, 1.0);
}
