/** Range of the table, in kelvin. */
export const T_MIN = 800;
export const T_MAX = 40_000;

/** Planck's law per wavelength (nm), up to a constant factor. */
function planck(nm: number, kelvin: number): number {
  return 1e15 / (nm ** 5 * Math.expm1(1.438777e7 / (nm * kelvin)));
}

/** A Gaussian with different widths on its two sides. */
function lobe(x: number, mean: number, left: number, right: number): number {
  return Math.exp(-0.5 * ((x - mean) * (x < mean ? left : right)) ** 2);
}

/** CIE 1931 colour matching functions, in the fit of Wyman, Sloan & Shirley (2013). */
function observer(nm: number): [number, number, number] {
  return [
    0.362 * lobe(nm, 442, 0.0624, 0.0374) + 1.056 * lobe(nm, 599.8, 0.0264, 0.0323) - 0.065 * lobe(nm, 501.1, 0.049, 0.0382),
    0.821 * lobe(nm, 568.8, 0.0213, 0.0247) + 0.286 * lobe(nm, 530.9, 0.0613, 0.0322),
    1.217 * lobe(nm, 437, 0.0845, 0.0278) + 0.681 * lobe(nm, 459, 0.0385, 0.0725),
  ];
}

/** Linear sRGB of a black body, on an absolute scale shared by all temperatures; blue can be negative for cool ones. */
export function blackBody(kelvin: number): [number, number, number] {
  let [x, y, z] = [0, 0, 0];
  for (let nm = 380; nm <= 780; nm += 5) {
    const power = planck(nm, kelvin);
    const [cx, cy, cz] = observer(nm);
    x += power * cx;
    y += power * cy;
    z += power * cz;
  }
  return [
    3.2406 * x - 1.5372 * y - 0.4986 * z,
    -0.9689 * x + 1.8758 * y + 0.0415 * z,
    0.0557 * x - 0.204 * y + 1.057 * z,
  ];
}

/**
 * Table over log T from T_MIN to T_MAX for the shader: rgb is the colour with
 * its brightest channel at 1, a the logarithm of its brightness relative to
 * `reference` kelvin. Both are smooth, unlike the brightness itself, which
 * spans many powers of ten.
 */
export function blackBodyTable(size: number, reference: number): Float32Array {
  const table = new Float32Array(4 * size);
  const unit = Math.max(...blackBody(reference));
  for (let i = 0; i < size; i++) {
    const kelvin = T_MIN * (T_MAX / T_MIN) ** (i / (size - 1));
    const color = blackBody(kelvin).map((channel) => Math.max(0, channel));
    const peak = Math.max(...color);
    table.set([color[0] / peak, color[1] / peak, color[2] / peak, Math.log(peak / unit)], 4 * i);
  }
  return table;
}
