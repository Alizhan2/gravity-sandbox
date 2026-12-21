# Gravity Sandbox

Gravity in the browser, two ways: fly around a black hole, and into it, ray-traced in curved spacetime. Then open the sandbox, an interactive N-body simulation with a live graph of how honest its integrator is.

**[Live demo](https://alizhan2.github.io/gravity-sandbox/)** (on the first visit the page reloads itself once, see [Architecture](#architecture))

![A black hole with a glowing disc of gas; the light from the far side of the disc is bent over the top of the hole](docs/black-hole-3d.jpg)

*Rendered by the app. The arch above the shadow is the far side of the disc, whose light is bent around the hole. The left side is brighter because its gas moves towards the camera at a good part of the speed of light.*

![A star cluster is torn apart by a black hole while the light of a galaxy behind it is bent into a ring](docs/black-hole.gif)

*In the sandbox, a black hole tears a star cluster apart. The large ring is a galaxy behind it, seen through the gravitational lens. 2,500 bodies on the WebGPU backend, recorded frame by frame, so the playback speed is not a benchmark.*

## Features

- **A rotating black hole in 3D.** Every pixel follows a light ray of the Kerr metric, with the Doppler effect, gravitational redshift and black-body colours. Change its rotation, or let go and fall through the horizon.
- **Two black holes that merge, with sound.** The note is the frequency of the gravitational wave, computed for the first one ever measured, GW150914.
- **A telescope view** that shows the hole as blurred as the Event Horizon Telescope saw M87*.
- **Direct summation.** Every pair of bodies attracts, with no tree or mesh approximation.
- **Two backends.** Double precision in a Web Worker, or single precision in WebGPU compute shaders. If WebGPU is missing or the device is lost, the app falls back to the CPU.
- **A live energy-error graph.** It shows $|\Delta E/E_0|$ on a logarithmic axis and marks every event that changes the energy for a legitimate reason.
- **A black hole in the sandbox** with an innermost stable orbit, precessing ellipses, tidal disruption, capture, and gravitational lensing of the sky behind it.
- **Five more presets:** Plummer cluster, binary star, solar system, galaxy collision and the figure-eight orbit. There is also an empty scene for your own systems.
- **A built-in benchmark** that shows how many bodies your machine simulates at 60 frames per second.
- **Glowing stars** with additive blending, colour by speed (slow red to fast blue) and fading trails.
- **No runtime dependencies.** Plain TypeScript, Canvas 2D, WebGL and WebGPU.

![The interface: black hole scene, control panel and energy-error graph](docs/interface.jpg)

*The numbers in the corner come from a machine without a GPU, where everything is drawn in software.*

## Controls

| Input | Action |
|---|---|
| Click | Place a star at rest |
| Drag | Launch a star; the arrow shows its velocity |
| Wheel, two-finger scroll or pinch | Zoom about the cursor |
| Right-drag, or <kbd>Space</kbd> + drag | Pan |
| <kbd>Space</kbd> | Pause or resume |
| <kbd>R</kbd> | Reset the scene |
| <kbd>C</kbd> | Center the view |
| <kbd>1</kbd>–<kbd>6</kbd> | Load a preset |
| <kbd>7</kbd> | Empty space |

The panel also has single stepping, the simulation speed, the time step, the softening length, the number of bodies, the mass of new stars, merging and the display options.

## The black hole in 3D

This view is general relativity, not an N-body simulation. It opens first on machines with a GPU; [#sandbox](https://alizhan2.github.io/gravity-sandbox/#sandbox) skips it. Drag to fly around, scroll to move closer, press **Fall in** to let go.

![Three pictures from the fall: at 5, 1.6 and 0.5 Schwarzschild radii](docs/fall.jpg)

*Falling in: at 4 and 1.2 Schwarzschild radii, and inside the horizon at 0.5, looking more and more sideways.*

**Light rays.** For every pixel a fragment shader follows the light backwards from the camera through the spacetime of a rotating black hole. In Kerr–Schild coordinates its metric is flat space plus one term, and nothing is singular at the horizon:

```math
g_{\mu\nu} = \eta_{\mu\nu} + f\, l_\mu l_\nu, \qquad f = \frac{2 M r^3}{r^4 + a^2 z^2}
```

The geodesics follow from the Hamiltonian $H = \frac{1}{2} g^{\mu\nu} p_\mu p_\nu$ and are integrated with a fourth-order Runge–Kutta method. Whether a ray ends in the hole is not left to the integration: it is decided exactly from its energy, angular momentum and Carter constant, so the edge of the shadow is sharp and correct.

![The same view without rotation and with the fastest rotation](docs/rotation.jpg)

*Without rotation, and at 99.8 % of the most that is possible. The disc reaches closer to the hole, the shadow is flattened on the side that turns towards us, and the exposure is adjusted to the brighter gas.*

**The camera** is a physical observer, either hovering or in free fall from rest. The direction of every pixel is converted from its own frame, so aberration is included. The fall ends at the inner horizon of a rotating hole, because the solution behind it is not believed to describe real ones, or in front of the singularity if the hole does not rotate.

**The disc** ends at the innermost stable orbit, which is at $3 r_s$ without rotation and moves inwards with it. It has the temperature profile of a thin disc heated by friction. Its gas moves on circular geodesics. The colour comes from Planck's law and the response of the eye, shifted by

```math
g = \frac{\nu_\text{camera}}{\nu_\text{gas}} = \frac{1}{u^t \, (E - \Omega L)}
```

where $u^t$ and $\Omega$ describe the orbit of the gas. It contains the Doppler effect, gravitational redshift and time dilation at once.

**The telescope.** In 2019 the Event Horizon Telescope showed the black hole of M87 as a ring 42 microarcseconds wide, with a sharpness of about 20. The telescope view looks at the hole from a similar angle, 17 degrees off its axis, replaces the disc by thin plasma that is transparent to radio waves, and blurs the picture in the same proportion.

![The view of the telescope: perfectly sharp on the left, as blurred as the real one on the right](docs/telescope.jpg)

*Both pictures are simulated by the app, not observed.*

**What is simplified.** The clumps in the gas are procedural noise, and the time light takes to arrive is ignored when they are drawn. The disc is much cooler than a real one, because a real one would be a uniform pale blue. The sky is computer-generated, and its colours are shifted only approximately. Bloom and a film-like tone curve are applied at the end, and the fall is shown in slow motion near the hole.

In the telescope view the brightness of the plasma simply falls off with distance; it is not a simulation of plasma.

The tests compare the equations with theory: the angular size of the shadow, its two edges for a rotating hole, the innermost stable orbits, the bending of light far from the hole, and the time it takes to fall in. They run the same equations in TypeScript; the shader is checked by eye.

## The merger of two black holes

![Two black holes shortly before and at the moment of the merger, with their gravitational waves made visible](docs/merger.jpg)

[Video with sound](docs/merger.mp4) (20 s), or press **Merger** in the 3D view. By default the masses are those of GW150914, 36 and 29 suns.

**The motion** is computed in two parts:

- While the holes circle each other, their frequency rises by the post-Newtonian formula of order 3.5 (TaylorT4) for holes without rotation.
- From about the last stable orbit on, the frequency and the strength of the wave follow the "backwards one-body" formula of McWilliams (2019). Mass and rotation of the final hole come from published fits to numerical solutions of Einstein's equations.

**The sound** is this wave. The film runs 36 times slower than reality, but at every moment the note has the frequency the wave has then, two octaves higher so that small loudspeakers can play it, with a few overtones added. **True speed** plays the wave at its real speed and pitch, again with the overtones.

For GW150914 the model can be compared with what was published:

| | This model | Published |
|---|---|---|
| Mass turned into waves | 3.1 suns | 3.0 ± 0.5 |
| Rotation of the final hole | 0.68 | 0.67 (+0.05, −0.07) |
| Frequency of the final ringing | 252 Hz | 251 ± 8 Hz |

**What is simplified.** There is no simple exact solution for two black holes. The picture adds up the bending of light by each of them, which is right when they are far apart or have become one, and an approximation in between. The rotation of the final hole is not shown in its shadow, and how the two shadows close in the last moments is an interpolation. Gravitational waves cannot be seen: the coloured spiral shows where space is stretched and squeezed in the plane of the orbit, hugely exaggerated and fading more slowly with distance than in reality.

## Physics of the sandbox

Units are dimensionless with $G = 1$. Bodies move in a plane but attract each other with the three-dimensional $1/r^2$ law.

### Softened gravity

```math
\mathbf{a}_i = \sum_{j \ne i} \frac{G m_j \, (\mathbf{r}_j - \mathbf{r}_i)}{\left(r_{ij}^2 + \varepsilon^2\right)^{3/2}}
```

The softening length $\varepsilon$ removes the singularity at $r = 0$, so a close encounter cannot produce an arbitrarily large kick within one step. The price is that gravity is too weak at separations of the order of $\varepsilon$ and below. The force is the exact gradient of the potential

```math
U = -\sum_{i \lt j} \frac{G m_i m_j}{\sqrt{r_{ij}^2 + \varepsilon^2}}
```

so $E = T + U$ is the conserved energy of the softened system, and the one the graph tracks. On the CPU each pair is evaluated once and applied to both bodies (Newton's third law), which conserves momentum to rounding error.

### The black hole

In the black hole scene, the hole attracts every other body through the pseudo-Newtonian potential of Paczyński & Wiita (1980), where $r_s = 2GM/c^2$ is its Schwarzschild radius:

```math
\Phi(r) = -\frac{GM}{r - r_s}
```

This is **not general relativity**, but it reproduces what matters most for orbits around a hole that does not spin:

- The innermost stable circular orbit is at $3 r_s$ and the marginally bound orbit at $2 r_s$, both exactly as in general relativity.
- Ellipses precess. Far from the hole they do so at two thirds of Einstein's rate.
- Bodies that come within $2 r_s$ are swallowed, because no bound orbit turns around inside that radius. On the CPU the hole takes on their mass and momentum. On the GPU it takes on their mass only, which neglects a recoil of the order of the mass ratio.

The potential depends only on position, so leapfrog and the energy graph work as before. The tests check the stability limit, the precession rate and the conservation laws.

**The sky** is seen through the lens of the hole. A light ray that arrives next to it at the point $\mathbf{x}$, measured from the hole, comes from the direction

```math
\boldsymbol{\beta} = \mathbf{x} - R^2 \frac{\mathbf{x}}{|\mathbf{x}|^2}, \qquad R^2 = \frac{4GM}{c^2} D = 2 r_s D
```

with $D$ the distance of the sky behind the hole. A galaxy right behind it appears as an Einstein ring of radius $R$, and one beside it as two images. The dark disc is the shadow of the hole, with its exact radius $\tfrac{3\sqrt{3}}{2} r_s$. The lens formula holds for weak fields, so close to the shadow the picture is only approximate. The sizes and distances are chosen to fit on a screen, the sky is computer-generated, and the brightness of the thin photon ring is an artistic choice. The bodies of the simulation lie in the plane of the hole and are not lensed.

### Leapfrog integrator

Each step has the kick-drift-kick form with a fixed $\Delta t$:

```math
\begin{aligned}
\mathbf{v}_{1/2} &= \mathbf{v}_0 + \tfrac{1}{2}\mathbf{a}(\mathbf{x}_0)\,\Delta t \\
\mathbf{x}_1 &= \mathbf{x}_0 + \mathbf{v}_{1/2}\,\Delta t \\
\mathbf{v}_1 &= \mathbf{v}_{1/2} + \tfrac{1}{2}\mathbf{a}(\mathbf{x}_1)\,\Delta t
\end{aligned}
```

Leapfrog is second-order, time-reversible and symplectic, and needs one force evaluation per step. As long as the step resolves the motion, its energy error oscillates within a bound of order $\Delta t^2$ instead of drifting. An unresolved close encounter breaks this, and the graph shows it.

The number of steps per second does not depend on the display: at 1× speed it is 60 on any monitor. A machine that cannot keep up runs the simulation slower and never takes larger steps.

### What the energy graph measures

The graph shows $|E - E_0| / |E_0|$. Some events change the energy without being integrator error, so they are kept out of the curve and marked on it:

- **Adding a star or changing $\varepsilon$** moves $E_0$ by the energy jump.
- **Merging, falling into the black hole or changing $\Delta t$** starts the measurement again.

The label next to the graph shows the precision in use, `CPU f64` or `GPU f32`.

### Merging

With merging on (CPU only, off by default), bodies that come closer than the merge radius become one. Mass, momentum and the centre of mass are conserved. Kinetic energy is not: the collision is perfectly inelastic.

### Presets

Every scene starts with its centre of mass at the origin and zero total momentum.

**Plummer cluster.** Positions and velocities are sampled by the method of Aarseth, Hénon & Wielen (1974). In units of the scale radius:

- the radius inverts the cumulative mass, $r = (X^{-2/3} - 1)^{-1/2}$ with $X$ uniform in $(0, 1)$, and samples with $r \ge 10$ are rejected;
- the speed is a fraction $q$ of the escape speed $v_e = \sqrt{2} (1 + r^2)^{-1/4}$, drawn by rejection from $g(q) = q^2 (1 - q^2)^{7/2}$;
- directions are isotropic, and the result is scaled to standard N-body (Hénon) units.

The sphere is then projected onto the plane, and **a projected sphere is not an equilibrium of the planar problem**: the bodies are closer together and a third of the kinetic energy is gone. All velocities are therefore multiplied by one factor, so that the scalar virial theorem holds for the softened force actually used:

```math
2T = \sum_{i \lt j} \frac{G m_i m_j \, r_{ij}^2}{\left(r_{ij}^2 + \varepsilon^2\right)^{3/2}}
```

The cluster starts without a global collapse or expansion, but it is not a stationary solution and slowly relaxes.

**Black hole.** A star cluster on an eccentric orbit around a hole of a hundred times its mass, with a disc of light bodies. The orbit dips below the tidal radius, so the cluster is pulled out into a stream that winds around the hole.

**Binary star.** Two unequal stars on a circular orbit with $\omega^2 = G(m_1 + m_2)/d^3$.

**Solar system.** A heavy star and eight light planets on circular orbits, with distances compressed to fit one screen.

![Two disc galaxies passing each other and pulling out tidal tails](docs/galaxy-collision.gif)

**Galaxy collision.** Two rotating discs around heavy centres, launched on an off-centre, bound orbit. Both spin in the direction of the encounter, which draws out long tidal tails.

**Figure-eight.** Three equal masses chasing each other along one curve, from Simó's initial conditions with period $T \approx 6.3259$. The orbit exists only for $\varepsilon = 0$.

## Architecture

| Path | Role |
|---|---|
| `src/physics/` | Forces, integrator, energy, merging, and the worker that runs them |
| `src/cinema/` | The black holes in 3D: ray tracers, observer, merger and its sound, black-body colours, bloom (WebGL) |
| `src/gpu/` | WebGPU device, compute and render pipelines, WGSL shaders |
| `src/presets/` | Initial conditions |
| `src/render/` | Canvas 2D renderer, camera, colours, trails, and the sky with its lens (WebGL) |
| `src/ui/` | Panel, energy graph, hotkeys, mouse input |
| `src/session.ts` | The single owner of the user-facing state |

**CPU backend.** The physics runs in a Web Worker in float64. It publishes states through a lock-free triple buffer in a `SharedArrayBuffer`, so the renderer never sees a half-written one. Without shared memory it sends recycled transferable buffers instead.

`SharedArrayBuffer` needs the COOP and COEP headers, which GitHub Pages cannot set. There, [coi-serviceworker](https://github.com/gzuidhof/coi-serviceworker) adds them, which is why the first visit reloads once.

**GPU backend.** A WGSL compute shader sums all $N^2$ interactions in tiles of 64 bodies. Each workgroup copies a tile into shared memory and all of its invocations read it from there, as in *GPU Gems 3*, chapter 31. Stars are drawn straight from the simulation buffers into HDR textures. Only the energy graph, the colour scale and the framing use a copy that is read back about ten times per second.

![Plummer cluster with 30,000 bodies](docs/plummer-30k-webgpu.png)

*A Plummer cluster of 30,000 bodies on the WebGPU backend, rendered offline.*

## Measurements

Everything below was measured in a Linux container with 4 virtual CPUs and **no GPU**.

### Accuracy

- **Order of the integrator.** On the figure-eight, halving $\Delta t$ reduces the peak energy error by a factor of 4.00, as expected of a second-order scheme.
- **Reversibility.** 200 bodies integrated 200 steps forward and back return to their starting positions within $2 \times 10^{-15}$.
- **GPU accelerations** compared with a float64 sum (N = 1,000 and 1,777): median relative error $1.6 \times 10^{-7}$, maximum $1.5 \times 10^{-5}$.

- **Black hole, GPU against CPU.** After 200 steps with 1,000 bodies the positions differ by $8 \times 10^{-7}$ (median) and $1.6 \times 10^{-5}$ (maximum) length units. After 1,000 steps both had swallowed the same number of bodies, five.

Peak energy error of the two backends:

| Scene | Steps | CPU, float64 | GPU, float32 |
|---|---|---|---|
| Binary star | 51,300 | 6 × 10⁻¹³ | 1.6 × 10⁻⁵ |
| Figure-eight | 60,000 | 6.6 × 10⁻⁷ | 1.8 × 10⁻⁵ |
| Plummer, N = 1,000 | 1,000 | 6.8 × 10⁻⁵ | 9.8 × 10⁻⁵ |
| Galaxies, N = 1,000 | 1,500 | 6.2 × 10⁻⁴ | 6.2 × 10⁻⁴ |

In small, precise scenes float32 rounding dominates. In the galaxy collision the time step does, and both backends agree. The GPU energy is sampled about ten times per second, so its peaks between samples are not seen.

### CPU speed

Plummer cluster at 1× speed (target 60 steps/s), headless Chromium 158, production build, measured before the deep sky was added:

| N | Steps/s | ms/step |
|---|---|---|
| 1,000 | 59–60 | 5.1–5.4 |
| 2,000 | 57–60 | 15 |
| 3,000 | 24–27 | 35–45 |

### Design targets, not yet measured

The app is designed for 60 FPS on a MacBook Pro with an M4 Pro, with 2,000 or more bodies on the CPU and 30,000–50,000 on the GPU. **Neither target has been verified on that machine yet.**

To measure on your own machine, open the demo and press **Benchmark** in the panel. It runs the same Plummer cluster with 1,000–3,000 bodies on the CPU and 10,000–50,000 on the GPU, for five seconds each after a warm-up of two. The resulting table can be copied as Markdown.

## Getting started

Requires Node.js 22.12 or newer.

```bash
git clone https://github.com/Alizhan2/gravity-sandbox.git
cd gravity-sandbox
npm install
npm run dev
```

| Command | Purpose |
|---|---|
| `npm run dev` | Development server |
| `npm test` | Unit tests of the physics, presets and rendering logic |
| `npm run build` | Type check and production build into `dist/` |
| `npm run preview` | Serve the production build locally |

Every push to `main` runs the tests and deploys to GitHub Pages ([workflow](.github/workflows/deploy.yml)).

### Dependencies

All of them are development tools; nothing is bundled into the page.

- **vite:** development server and bundling, including the worker and shader files
- **typescript:** type checking
- **vitest:** unit tests

`public/coi-serviceworker.js` is a vendored copy of coi-serviceworker 0.1.7 (MIT).

## References

- J. M. Bardeen, W. H. Press, S. A. Teukolsky (1972). *Rotating black holes: locally nonrotating frames, energy extraction, and scalar synchrotron radiation.* Astrophysical Journal 178, 347.
- B. Carter (1968). *Global structure of the Kerr family of gravitational fields.* Physical Review 174, 1559.
- The Event Horizon Telescope Collaboration (2019). *First M87 Event Horizon Telescope results. I. The shadow of the supermassive black hole.* Astrophysical Journal Letters 875, L1.
- R. P. Kerr (1963). *Gravitational field of a spinning mass as an example of algebraically special metrics.* Physical Review Letters 11, 237.
- B. P. Abbott et al. (LIGO Scientific Collaboration and Virgo Collaboration) (2016). *Observation of gravitational waves from a binary black hole merger.* Physical Review Letters 116, 061102.
- E. Berti, V. Cardoso, C. M. Will (2006). *Gravitational-wave spectroscopy of massive black holes with the space interferometer LISA.* Physical Review D 73, 064030.
- M. Boyle et al. (2007). *High-accuracy comparison of numerical relativity simulations with post-Newtonian expansions.* Physical Review D 76, 124038.
- S. Khan et al. (2016). *Frequency-domain gravitational waves from nonprecessing black-hole binaries. II.* Physical Review D 93, 044007.
- S. T. McWilliams (2019). *Analytical black-hole binary merger waveforms.* Physical Review Letters 122, 191102.
- S. J. Aarseth, M. Hénon, R. Wielen (1974). *A comparison of numerical methods for the study of star cluster dynamics.* Astronomy & Astrophysics 37, 183.
- H. C. Plummer (1911). *On the problem of distribution in globular star clusters.* MNRAS 71, 460.
- B. Paczyński, P. J. Wiita (1980). *Thick accretion disks and supercritical luminosities.* Astronomy & Astrophysics 88, 23.
- C. Moore (1993). *Braids in classical dynamics.* Physical Review Letters 70, 3675.
- N. I. Shakura, R. A. Sunyaev (1973). *Black holes in binary systems. Observational appearance.* Astronomy & Astrophysics 24, 337.
- J. L. Synge (1966). *The escape of photons from gravitationally intense stars.* MNRAS 131, 463.
- A. Chenciner, R. Montgomery (2000). *A remarkable periodic solution of the three-body problem in the case of equal masses.* Annals of Mathematics 152, 881.
- L. Nyland, M. Harris, J. Prins (2007). *Fast N-body simulation with CUDA.* GPU Gems 3, chapter 31.

## License

[MIT](LICENSE)
