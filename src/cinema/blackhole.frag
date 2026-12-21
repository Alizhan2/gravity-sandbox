#version 300 es
// Ray tracing in the curved spacetime of a rotating black hole. For every pixel
// the light is followed backwards from the camera along an exact null geodesic
// of the Kerr metric, in Kerr–Schild coordinates and units of r_s: the
// equations are those of kerr.ts, with P = −p and the parameter running back in
// time:
//
//   x′ = P + f Q l,   P′ = ½ Q² ∇f − f Q ∇(l·P),   Q = E − l·P
precision highp float;
precision highp samplerCube;

uniform vec2 uResolution;
uniform float uFocal;       // focal length in half heights of the picture
uniform vec3 uPosition;
// Frame of the observer with lower indices, see observer.ts: time and space
// components of the four-velocity and of the directions right, up, forward.
uniform vec4 uVelocity;
uniform vec3 uFrameTime;
uniform mat3 uFrameSpace;
uniform float uSpin;        // a, as a length
uniform float uHorizon;
uniform float uInner;       // the disc ends at the innermost stable orbit
uniform float uLife;        // see gas()
uniform float uRadio;       // 1 = seen by a radio telescope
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
const int MAX_STEPS = 220;
const float FAR = 60.0;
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
  return uPeak / 0.488 * pow(uInner / r, 0.75) * pow(max(0.0, 1.0 - sqrt(uInner / r)), 0.25);
}

float omega(float r) { return 0.70710678 / (r * sqrt(r) + 0.70710678 * uSpin); }

// Clumps and streaks of gas. They are carried around by the rotation, faster
// inside than outside, which would wind them up without end: so two copies are
// blended, each of which is replaced while it is invisible.
float gas(float r, float phi, float time) {
  float sum = 0.0;
  for (int k = 0; k < 2; k++) {
    float phase = fract(time / uLife + 0.5 * float(k));
    float seed = floor(time / uLife + 0.5 * float(k)) * 0.37 + 0.5 * float(k);
    float a = (phi - omega(r) * (phase - 0.5) * uLife) / TAU;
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

float radius(vec3 x) {
  float a2 = uSpin * uSpin;
  float b = 0.5 * (dot(x, x) - a2);
  return sqrt(b + sqrt(b * b + a2 * x.z * x.z));
}

// Right-hand sides of the equations above.
void flow(vec3 x, vec3 P, float E, out vec3 dx, out vec3 dP) {
  float a = uSpin;
  float r = radius(x);
  float r2 = r * r;
  float d = r2 + a * a;
  float s = r2 * r2 + a * a * x.z * x.z;
  float f = r2 * r / s;
  vec3 l = vec3((r * x.x + a * x.y) / d, (r * x.y - a * x.x) / d, x.z / r);
  float q = E - dot(l, P);
  vec3 gradR = r / s * (r2 * x + vec3(0.0, 0.0, a * a * x.z));
  vec3 gradF = (3.0 / r - 4.0 * r * r2 / s) * f * gradR - vec3(0.0, 0.0, 2.0 * f * a * a * x.z / s);
  float along = x.x * P.x + x.y * P.y;
  float twist = x.y * P.x - x.x * P.y;
  float lr = along / d - 2.0 * r * (r * along + a * twist) / (d * d) - x.z * P.z / r2;
  vec3 gradL = lr * gradR + vec3((r * P.x - a * P.y) / d, (r * P.y + a * P.x) / d, P.z / r);
  dx = P + f * q * l;
  dP = 0.5 * q * q * gradF - f * q * gradL;
}

// Whether light with the energy E and the angular momentum L ends in the hole
// when it is followed backwards from x. This needs no integration: with the
// third constant of the motion (Carter 1968) its radial motion is
//
//   (Σ r′)² = R(r) = E² (r⁴ + A r² + B r) + const,
//
// and it can only turn round where R = 0. Outside of the horizon R has at most
// one valley; if R is negative at its bottom, the valley is a barrier.
bool isDoomed(vec3 x, vec3 P, float r, float E, float L, bool outward) {
  if (E <= 0.0) return true;
  float a = uSpin;
  float cosine = x.z / r;
  float sine = max(1e-6, length(x.xy) / sqrt(r * r + a * a));
  float polar = dot(x.xy, P.xy) * cosine / sine - r * sine * P.z;
  float l = L / E;
  float eta = (polar * polar / (E * E)) + cosine * cosine * (l * l / (sine * sine) - a * a);
  float A = a * a - l * l - eta;
  float B = eta + (l - a) * (l - a);
  // Largest root of R′ = 0, a cubic without a square term: the bottom of the valley.
  float third = -A / 6.0;
  if (third <= 0.0) return !outward;
  float c = -B / (8.0 * third * sqrt(third));
  if (c < -1.0) return !outward;
  float bottom = 2.0 * sqrt(third) * cos(acos(min(c, 1.0)) / 3.0);
  float R = bottom * (bottom * (bottom * bottom + A) + B) - a * a * eta;
  if (bottom < uHorizon || R > 0.0) return !outward;
  return r < bottom;
}

void main() {
  vec2 screen = (2.0 * gl_FragCoord.xy - uResolution) / uResolution.y;
  vec3 look = normalize(vec3(screen, uFocal));

  // From the direction in the frame of the observer to the geodesic.
  vec3 x = uPosition;
  vec3 P = uFrameSpace * look - uVelocity.yzw;
  float energy = dot(uFrameTime, look) - uVelocity.x;
  float spinward = -(x.x * P.y - x.y * P.x); // L about the axis of the hole
  float r = radius(x);

  vec3 light = vec3(0.0);
  float clear = 1.0; // how much of what is behind still shines through
  // Inside the horizon there are directions no light from the outside world
  // arrives from: it would have had to cross the horizon the wrong way.
  bool lost = r < uHorizon && energy - uSpin / uHorizon * spinward <= 0.0;
  bool escaped = false;
  bool doomed = false;
  bool inbound = false;
  float jitter = 0.75 + 0.5 * dither(gl_FragCoord.xy + 5.588238 * uFrame);

  for (int i = 0; i < MAX_STEPS && !lost; i++) {
    vec3 k1, h1, k2, h2, k3, h3, k4, h4;
    flow(x, P, energy, k1, h1);
    bool outward = dot(x, k1) > 0.0;
    if (i == 0) doomed = isDoomed(x, P, r, energy, spinward, outward);
    // On its way into the hole, with no more gas in between; or inside it
    // already, where nothing but light from the outside world shines. Doomed
    // light never turns outwards: if it seems to, a step went across the hole.
    if (doomed && (r < uHorizon || (outward && inbound) || (!outward && (r < uInner || uDisc == 0.0)))) { lost = true; break; }
    inbound = !outward;
    if (r > FAR && outward) { escaped = true; break; }
    if (clear < 0.01) break;

    float reach = 0.15 * r;
    // Finer where the disc is, so that its gas is sampled well.
    if (uDisc > 0.0 && r < OUTER + 3.0) reach = min(reach, max(0.1, 0.3 * abs(x.z)) + 0.03 * r);
    float dl = reach / length(k1) * (i == 0 ? jitter : 1.0);

    // Runge–Kutta, 4th order.
    flow(x + 0.5 * dl * k1, P + 0.5 * dl * h1, energy, k2, h2);
    flow(x + 0.5 * dl * k2, P + 0.5 * dl * h2, energy, k3, h3);
    flow(x + dl * k3, P + dl * h3, energy, k4, h4);
    vec3 next = x + dl / 6.0 * (k1 + 2.0 * (k2 + k3) + k4);
    P += dl / 6.0 * (h1 + 2.0 * (h2 + h3) + h4);

    if (uDisc > 0.0) {
      // Where the step crosses the plane, or else its middle.
      float cut = x.z * next.z < 0.0 ? x.z / (x.z - next.z) : 0.5;
      vec3 p = mix(x, next, cut);
      float rho = sqrt(max(0.0, dot(p.xy, p.xy) - uSpin * uSpin));
      if (rho > uInner && rho < OUTER) {
        // The gas has a Gaussian profile in height, which is integrated
        // exactly over the step: however long it is, it cannot miss the disc.
        float height = 0.018 * rho * smoothstep(uInner - 0.3, uInner + 2.5, rho) + 0.012;
        float dz = next.z - x.z;
        float column = abs(dz) > 0.02 * height
          ? 0.886 * height * abs(erf(next.z / height) - erf(x.z / height)) / abs(dz)
          : exp(-p.z * p.z / (height * height));
        if (column > 1e-4) {
          float density = gas(rho, atan(p.y, p.x), uTime);
          float edge = smoothstep(uInner, uInner + 0.35, rho) * smoothstep(OUTER, OUTER - 7.0, rho);
          float path = column * distance(x, next) / height;
          // Frequency here / frequency at the gas, which moves on a circular
          // geodesic: g = 1 / (uᵗ (E − Ω L)). Doppler effect, gravitational
          // redshift and time dilation are all in it.
          float w = omega(rho);
          float a = uSpin;
          float stretch = 1.0 - 1.0 / rho + 2.0 * a * w / rho - w * w * (rho * rho + a * a + a * a / rho);
          float g = sqrt(max(1e-5, stretch)) / max(1e-3, energy - w * spinward);
          if (uRadio > 0.0) {
            // Radio waves come from thin plasma that is transparent to them and
            // glows most near the hole. A shift changes brightness as g³.
            light += min(path, 6.0) * edge * (0.45 + 0.55 * density) * pow(uInner / rho, 2.2) * (uShift > 0.0 ? g * g * g : 1.0);
          } else {
            float tau = path * edge * (0.03 + 3.2 * density * density);
            // A black body seen shifted by g is a black body at g times its temperature.
            float kelvin = temperature(rho) * (0.8 + 0.34 * density);
            float stop = exp(-tau);
            light += clear * (1.0 - stop) * glow(uShift > 0.0 ? g * kelvin : kelvin);
            clear *= stop;
          }
        }
      }
    }
    x = next;
    r = radius(x);
  }
  if (escaped && !lost && !doomed && uRadio == 0.0) {
    vec3 direction, unused;
    flow(x, P, energy, direction, unused);
    light += clear * sky(normalize(direction), 1.0 / max(energy, 1e-3));
  }
  color = vec4(min(light, vec3(200.0)), 1.0);
}
