#version 300 es
// Ray tracing in the curved spacetime of a black hole. For every pixel the
// light is followed backwards from the camera along an exact null geodesic of
// the Schwarzschild metric. In units of r_s, with x the position in Cartesian
// coordinates made from the Schwarzschild r and angles, every such geodesic
// obeys
//
//   x″ = −(3/2) h² x / r⁵,    h = |x × x′| = const
//
// (differentiate r′² + h²/r² − h²/r³ = E²). It holds inside the horizon as well.
precision highp float;
precision highp samplerCube;

uniform vec2 uResolution;
uniform mat3 uCamera;       // right, up, forward
uniform float uFocal;       // focal length in half heights of the picture
uniform vec3 uPosition;
uniform float uEnergy;      // ε and w of the observer, see observer.ts
uniform float uInfall;
uniform float uTime;        // r_s / c
uniform float uDisc;        // 0 = no disc
uniform float uShift;       // 1 = Doppler effect and redshift, 0 = switched off
uniform float uPeak;        // hottest temperature in the disc, K
uniform float uFrame;
uniform samplerCube uSky;
uniform sampler2D uNoise;
uniform sampler2D uPlanck;  // see planck.ts
uniform vec2 uPlanckRange;  // log T at its two ends
out vec4 color;

const float TAU = 6.2831853;
const int MAX_STEPS = 260;
const float FAR = 60.0;
// The disc ends at the innermost stable orbit.
const float INNER = 3.0;
const float OUTER = 15.0;

// Colour and brightness of a black body.
vec3 glow(float kelvin) {
  float u = (log(kelvin) - uPlanckRange.x) / (uPlanckRange.y - uPlanckRange.x);
  if (u < 0.0) return vec3(0.0);
  vec4 entry = texture(uPlanck, vec2(clamp(u, 0.002, 0.998), 0.5));
  return entry.rgb * exp(entry.a);
}

// Temperature of a thin disc that is heated by friction (Shakura & Sunyaev):
// highest a little outside of the inner edge. 0.488 is the peak of the profile.
float temperature(float r) {
  return uPeak / 0.488 * pow(INNER / r, 0.75) * pow(max(0.0, 1.0 - sqrt(INNER / r)), 0.25);
}

float omega(float r) { return sqrt(0.5 / (r * r * r)); }

// Clumps and streaks of gas. They are carried around by the rotation, faster
// inside than outside, which would wind them up without end: so two copies are
// blended, each of which is replaced while it is invisible.
float gas(float r, float phi, float time) {
  const float LIFE = 90.0;
  float sum = 0.0;
  for (int k = 0; k < 2; k++) {
    float phase = fract(time / LIFE + 0.5 * float(k));
    float seed = floor(time / LIFE + 0.5 * float(k)) * 0.37 + 0.5 * float(k);
    float a = (phi - omega(r) * (phase - 0.5) * LIFE) / TAU;
    float broad = texture(uNoise, vec2(a * 2.0 + seed, r * 0.07 + seed)).r;
    float fine = texture(uNoise, vec2(a * 4.0 - seed, r * 0.33 + seed)).g;
    float streaks = texture(uNoise, vec2(a * 2.0 + seed, r * 1.3 - seed)).r;
    float threads = texture(uNoise, vec2(a * 3.0 - seed, r * 4.1 + seed)).g;
    float n = 0.36 * broad + 0.24 * fine + 0.24 * streaks + 0.16 * threads;
    sum += (1.0 - abs(2.0 * phase - 1.0)) * n;
  }
  return smoothstep(0.33, 0.68, sum);
}

float erf(float x) { // to 5e-4
  float a = abs(x);
  float t = 1.0 + a * (0.278393 + a * (0.230389 + a * (0.000972 + a * 0.078108)));
  t *= t;
  return sign(x) * (1.0 - 1.0 / (t * t));
}

vec3 sky(vec3 direction, float g) {
  vec3 light = texture(uSky, direction).rgb;
  if (uShift == 0.0) return light;
  // The sky has colours, not spectra: a shift to the blue is taken as a change of temperature.
  float s = clamp(g, 0.05, 6.0);
  return light * pow(vec3(s), vec3(2.2, 3.0, 3.8));
}

float dither(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }

void main() {
  vec2 screen = (2.0 * gl_FragCoord.xy - uResolution) / uResolution.y;
  vec3 look = normalize(uCamera * vec3(screen, uFocal));

  // From the direction in the frame of the observer to the geodesic.
  vec3 x = uPosition;
  float r = length(x);
  vec3 up = x / r;
  float radial = dot(look, up);
  vec3 v = look - radial * up + (uInfall + uEnergy * radial) * up;
  float energy = uEnergy + uInfall * radial;
  vec3 h = cross(x, v);
  float h2 = dot(h, h);

  vec3 light = vec3(0.0);
  float clear = 1.0; // how much of what is behind still shines through
  // Inside the horizon there are directions with E ≤ 0. No light from the
  // world outside arrives from there.
  bool lost = energy <= 0.0;
  bool escaped = false;
  vec3 a = -1.5 * h2 * x / (r * r * r * r * r);
  float jitter = 0.75 + 0.5 * dither(gl_FragCoord.xy + 5.588238 * uFrame);

  for (int i = 0; i < MAX_STEPS && !lost; i++) {
    float outward = dot(x, v);
    // Into the horizon; or, seen from inside, out of the past, where no light comes from.
    if (r < 1.0 && outward < 0.0) { lost = true; break; }
    if (r > FAR && outward > 0.0) { escaped = true; break; }
    if (clear < 0.01) break;

    float reach = 0.09 * r;
    // Finer where the disc is, so that its gas is sampled well.
    if (uDisc > 0.0 && r < OUTER + 2.0 && r > INNER - 1.0) reach = min(reach, max(0.09, 0.22 * abs(x.z)) + 0.02 * r);
    float dl = reach / length(v) * (i == 0 ? jitter : 1.0);

    // Velocity Verlet, the leapfrog of the sandbox.
    vec3 half_ = v + 0.5 * dl * a;
    vec3 next = x + dl * half_;
    float rn = length(next);
    vec3 an = -1.5 * h2 * next / (rn * rn * rn * rn * rn);

    if (uDisc > 0.0) {
      // Where the step crosses the plane, or else its middle.
      float cut = x.z * next.z < 0.0 ? x.z / (x.z - next.z) : 0.5;
      vec3 p = mix(x, next, cut);
      float rho = length(p.xy);
      if (rho > INNER && rho < OUTER) {
        // The gas has a Gaussian profile in height, which is integrated
        // exactly over the step: however long it is, it cannot miss the disc.
        float height = 0.018 * rho * smoothstep(INNER - 0.3, INNER + 2.5, rho) + 0.012;
        float dz = next.z - x.z;
        float column = abs(dz) > 0.02 * height
          ? 0.886 * height * abs(erf(next.z / height) - erf(x.z / height)) / abs(dz)
          : exp(-p.z * p.z / (height * height));
        if (column > 1e-4) {
          float density = gas(rho, atan(p.y, p.x), uTime);
          float edge = smoothstep(INNER, INNER + 0.35, rho) * smoothstep(OUTER, OUTER - 7.0, rho);
          float tau = column * distance(x, next) / height * edge * (0.03 + 3.2 * density * density);
          // Frequency here / frequency at the gas, which moves on a circular
          // geodesic: g = 1 / (uᵗ (E − Ω L)). Doppler effect, gravitational
          // redshift and time dilation are all in it.
          float g = sqrt(1.0 - 1.5 / rho) / max(1e-3, energy + omega(rho) * h.z);
          // A black body seen shifted by g is a black body at g times its temperature.
          float kelvin = temperature(rho) * (0.8 + 0.34 * density);
          float stop = exp(-tau);
          light += clear * (1.0 - stop) * glow(uShift > 0.0 ? g * kelvin : kelvin);
          clear *= stop;
        }
      }
    }

    v = half_ + 0.5 * dl * an;
    x = next;
    r = rn;
    a = an;
  }
  if (escaped && !lost) light += clear * sky(normalize(v), 1.0 / max(energy, 1e-3));
  color = vec4(min(light, vec3(200.0)), 1.0);
}
