#version 300 es
// Covers the screen, and measures how bright the brightest spot is.
uniform sampler2D uDish;
out vec2 at;
flat out float peak;
void main() {
  at = vec2(gl_VertexID == 1 ? 2.0 : 0.0, gl_VertexID == 2 ? 2.0 : 0.0);
  gl_Position = vec4(2.0 * at - 1.0, 0.0, 1.0);
  peak = 1e-6;
  for (int y = 0; y < 24; y++) for (int x = 0; x < 40; x++) {
    peak = max(peak, textureLod(uDish, (vec2(x, y) + 0.5) / vec2(40, 24), 0.0).r);
  }
}
