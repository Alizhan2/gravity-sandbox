#version 300 es
// Looks at the sky through the gravitational field of the black hole.
//
// Light that passes a mass M at distance b is bent by 4 G M / (c² b). For a
// source far behind it, at the distance D from the hole, the light that reaches
// the eye at the point x next to the hole h comes from the direction
//
//   β = x − R² (x − h) / |x − h|²,    R² = 4 G M D / c² = 2 r_s D     (lens equation)
//
// Everything follows from it: a source right behind the hole appears as a ring
// of radius R, others as an arc outside of the ring and a small mirrored image
// inside it. Brightness per area is not changed by a lens, so a lookup is all
// it takes. This is the weak-field formula; next to the shadow it is only an
// approximation.
precision highp float;

uniform sampler2D uSky;
uniform vec2 uCentre;     // world point in the middle of the view
uniform float uPixel;     // world units per device pixel
uniform vec2 uViewport;   // device pixels
uniform float uSkyScale;  // sky texture widths per world unit
uniform vec2 uSkyOffset;
uniform vec2 uHole;
uniform float uRs;        // Schwarzschild radius, 0 = no hole
uniform float uDistance;  // D, in world units
uniform vec2 uSource;     // the galaxy behind the hole, in world units
out vec4 color;

// Light that comes closer than this spirals in: the radius of the shadow is
// b = (3√3 / 2) r_s, the exact value for a hole that does not spin.
const float SHADOW = 2.5980762;

// A spiral galaxy, seen nearly face-on, whose light passes the hole.
vec3 source(vec2 beta) {
  vec2 d = mat2(0.8, -0.6, 0.6, 0.8) * (beta - uSource);
  d.y *= 1.5;
  float r = length(d) / 0.16;
  if (r > 5.0) return vec3(0.0);
  float arms = 0.6 + 0.4 * cos(2.0 * atan(d.y, d.x) + 4.5 * log(r + 0.1));
  return vec3(0.42, 0.56, 1.0) * 0.6 * arms * exp(-1.5 * r) + vec3(1.0, 0.8, 0.55) * 0.75 * exp(-9.0 * r * r);
}

void main() {
  vec2 x = uCentre + (gl_FragCoord.xy - 0.5 * uViewport) * uPixel;
  vec2 beta = x;
  float light = 1.0;
  vec3 ring = vec3(0.0);
  if (uRs > 0.0) {
    vec2 d = x - uHole;
    float b = max(length(d), 1e-9);
    beta = x - 2.0 * uRs * uDistance * d / (b * b);
    float edge = SHADOW * uRs;
    light = smoothstep(edge - uPixel, edge + uPixel, b);
    // Photon ring: light that went round the hole before it left. Where it is
    // follows from theory, how bright it is here does not.
    float out1 = max(0.0, b - edge) / edge;
    ring = light * (vec3(1.0, 0.86, 0.68) * 0.9 * exp(-out1 * 28.0) + vec3(1.0, 0.55, 0.25) * 0.22 * exp(-out1 * 4.0));
  }
  vec3 sky = uRs > 0.0 ? source(beta) : vec3(0.0);
  sky += texture(uSky, (beta - uCentre) * uSkyScale + uSkyOffset).rgb;
  color = vec4(sky * light + ring, 1.0);
}
