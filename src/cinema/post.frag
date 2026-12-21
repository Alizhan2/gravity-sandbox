#version 300 es
// Bloom and the way to the screen; which part is run is chosen by uStage.
precision highp float;
uniform sampler2D uImage;
uniform sampler2D uBloom;
uniform vec2 uTexel;    // size of a pixel of uImage
uniform int uStage;     // 0 = shrink, 1 = enlarge, 2 = final picture
uniform float uFirst;
uniform float uExposure;
uniform float uFade;
uniform float uFrame;
in vec2 at;
out vec4 color;

vec3 image(vec2 offset) { return texture(uImage, at + offset * uTexel).rgb; }

vec3 shrink() {
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) {
    vec3 c = image(vec2(x, y) - 0.5);
    // Single bright pixels would flicker: they count for less.
    float w = uFirst > 0.0 ? 1.0 / (1.0 + max(c.r, max(c.g, c.b))) : 1.0;
    if ((x == 0 || x == 1) && (y == 0 || y == 1)) w *= 3.0;
    sum += w * c;
    total += w;
  }
  return sum / total;
}

vec3 enlarge() {
  vec3 sum = 4.0 * image(vec2(0));
  sum += 2.0 * (image(vec2(1, 0)) + image(vec2(-1, 0)) + image(vec2(0, 1)) + image(vec2(0, -1)));
  sum += image(vec2(1, 1)) + image(vec2(-1, 1)) + image(vec2(1, -1)) + image(vec2(-1, -1));
  return sum / 16.0;
}

// Filmic tone curve: the fit of the ACES transform by S. Hill.
vec3 film(vec3 c) {
  const mat3 IN = mat3(0.59719, 0.076, 0.0284, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 OUT = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  c = IN * c;
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.432951) + 0.238081);
  return clamp(OUT * c, 0.0, 1.0);
}

void main() {
  if (uStage == 0) { color = vec4(shrink(), 1.0); return; }
  if (uStage == 1) { color = vec4(enlarge(), 1.0); return; }
  vec3 c = mix(texture(uImage, at).rgb, texture(uBloom, at).rgb, 0.13) * uExposure;
  vec2 q = at - 0.5;
  c *= 1.0 - 0.55 * dot(q, q);
  // The film curve takes away colour in bright places; this gives some of it back.
  c = max(vec3(0.0), mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, 1.22));
  c = film(c) * uFade;
  c = mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  // A little grain hides the steps of 8-bit colour in the dark sky.
  float n = fract(sin(dot(gl_FragCoord.xy + uFrame, vec2(12.9898, 78.233))) * 43758.5453);
  color = vec4(c + (n - 0.5) / 160.0, 1.0);
}
