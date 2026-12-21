#version 300 es
// What a radio telescope makes of the picture: uStage 0 blurs it to the
// sharpness of the telescope, stage 1 shows it in false colours.
precision highp float;
uniform sampler2D uImage;
uniform sampler2D uDish;
uniform int uStage;
uniform vec2 uSpread;   // standard deviation of the blur, as a share of the picture
uniform float uBlur;    // 0 = sharp … 1 = as the telescope sees it
uniform float uFade;
in vec2 at;
flat in float peak;
out vec4 color;

void main() {
  if (uStage == 0) {
    float sum = 0.0, total = 0.0;
    for (int y = -10; y <= 10; y++) for (int x = -10; x <= 10; x++) {
      vec2 d = vec2(x, y) * 0.28;
      float w = exp(-0.5 * dot(d, d));
      vec2 p = at + d * uSpread;
      // Beyond the edge of the picture the sky is dark.
      if (all(greaterThan(p, vec2(0.0))) && all(lessThan(p, vec2(1.0)))) sum += w * texture(uImage, p).r;
      total += w;
    }
    color = vec4(sum / total, 0.0, 0.0, 1.0);
    return;
  }
  float sharp = texture(uImage, at).r / (peak * 2.2);
  float v = mix(sharp / (1.0 + 0.35 * sharp), texture(uDish, at).r / peak, uBlur);
  v = clamp(v, 0.0, 1.0);
  // Black, dark red, orange, pale yellow: brightness has no colour in radio light.
  vec3 c = clamp(vec3(2.0 * v, 2.0 * v - 0.5, 2.0 * v - 1.0), 0.0, 1.0);
  color = vec4(c * uFade, 1.0);
}
