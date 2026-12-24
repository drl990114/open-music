import { createSpiritModel, footX, footZ, pillowCenter, type Finish, type Surface, type Vec, type Vertex } from './model';

const { min, max, cos, sin, sqrt, exp, floor, ceil, PI } = Math;
const cameraHeight = 1.51;
const tilt = 0.073;
const up = cos(tilt), down = sin(tilt);
const smooth = (t: number) => {
  const x = min(1, max(0, t));
  return x * x * (3 - 2 * x);
};

// Keep the pupil and iris on the eyeball. The softbox and the two catchlights
// slide across the clear dome as the head turns.
function lens(u: number, v: number, turn: number): Vec {
  const radius = sqrt(u * u + v * v);
  const pupil = sqrt(u * u + (v - 0.133) ** 2);
  const angle = Math.atan2(v - 0.133, u);
  const amber = smooth((pupil - 0.704) / 0.19) * smooth((0.95 - radius) / 0.15)
    * max(0, 0.135 - v) * (0.95 + 0.06 * cos(37 * angle) + 0.04 * sin(83 * angle));
  const x = u + 0.33 * turn;
  const sky = smooth((v - 0.38 + 0.32 * x * x) / 0.38) * smooth((0.97 - radius) / 0.15);
  const spot = (x + 0.293) ** 2 + (v - 0.342) ** 2;
  const glint = (Math.abs(x - 0.329) + 0.022) * (Math.abs(v + 0.31) + 0.018);
  const rim = smooth((radius - 0.91) / 0.09);
  const flash = 237 * smooth((0.046 - spot) / 0.006) + 215 * smooth((0.006 - glint) / 0.003);
  const base = 18 + 7 * radius + flash + 26 * exp(-9 * spot) + 13 * rim;
  return [base + 11 + 93 * amber + 24 * sky, base + 5 + 58 * amber + 29 * sky, base + 4 + 29 * amber + 37 * sky];
}

function lighting(vertex: Vertex, finish: Finish, x: number, y: number, z: number): Vec {
  if (finish === 'lens') return vertex.uv;
  const key = -0.534 * x + 0.721 * y + 0.439 * z;
  const rim = (1 - Math.abs(z)) ** 3;
  const specular = max(0, -0.31 * x + 0.48 * y + 0.82 * z);
  if (finish === 'ink') return [64 + 18 * key, 40 + 16 * key, 33 + 14 * key];
  if (finish === 'nose') {
    const shine = 21 * key + 64 * specular ** 21 + 17 * rim;
    return [64 + shine, 41 + shine, 33 + shine];
  }
  if (finish === 'peach') {
    const light = 39 * key + 18 * specular ** 10 - 22 * rim;
    return [225 + light, 163 + light, 133 + light];
  }
  if (finish === 'fur') {
    const light = (210 + 46 * key + 9 * y + 26 * rim) * vertex.shade;
    const warmth = vertex.uv[0];
    const bounce = 13 * (1 - key) + 8 * rim;
    const [px, py, pz] = vertex.point;
    const [cx, cy, cz] = pillowCenter;
    const gold = 39 * exp(-(((px - cx) ** 2 + (py - cy) ** 2) / 0.312 + ((pz - cz) / 0.33) ** 2));
    const shade = 34 * exp(-((py - 0.96) ** 2 / 0.047 + px * px + pz * pz));
    return [light + 9 + 20 * warmth + gold - shade, light + 5 - 37 * warmth - shade, light - 6 + bounce - 57 * warmth - gold - 0.68 * shade];
  }
  const light = 42 * key + 19 * rim + 26 * specular ** 11;
  const shadow = 1 - vertex.shade;
  if (finish === 'honey') return [254 + 0.48 * light - 114 * shadow, 181 + light + 21 * key - 160 * shadow, 70 + 1.31 * light - 108 * shadow];
  if (finish === 'porcelain') return [222 + light, 218 + light, 201 + light];
  return [134 + light - 109 * shadow, 184 + light - 157 * shadow, 170 + light - 131 * shadow];
}

interface Projected {
  x: number; y: number; z: number;
  nx: number; ny: number; nz: number;
  color: Vec;
}

interface Band {
  pixels: Uint8ClampedArray;
  depth: Float32Array;
  size: number;
  top: number;
  bottom: number;
  detailed: boolean;
}

// An orthographic depth buffer keeps the arm, headband and face correctly
// occluded at any angle, including the back. No WebGL context is required.
function triangle(band: Band, finish: Finish, turn: number, a: Projected, b: Projected, c: Projected) {
  const { pixels, depth, size, top, bottom } = band;
  const dx = b.x - a.x, dy = b.y - a.y, ex = c.x - a.x, ey = c.y - a.y;
  const area = dx * ey - dy * ex;
  if (area >= -0.00001) return;
  const x0 = max(0, ceil(min(a.x, b.x, c.x))), x1 = min(size - 1, floor(max(a.x, b.x, c.x)));
  const y0 = max(top, ceil(min(a.y, b.y, c.y))), y1 = min(bottom - 1, floor(max(a.y, b.y, c.y)));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const u = ((x - a.x) * ey - (y - a.y) * ex) / area;
      const v = ((y - a.y) * dx - (x - a.x) * dy) / area;
      const w = 1 - u - v;
      if (min(u, v, w) < -0.000001) continue;
      const z = a.z * w + b.z * u + c.z * v, index = (y - top) * size + x;
      if (z <= depth[index]) continue;
      depth[index] = z;
      let r = a.color[0] * w + b.color[0] * u + c.color[0] * v;
      let g = a.color[1] * w + b.color[1] * u + c.color[1] * v;
      let blue = a.color[2] * w + b.color[2] * u + c.color[2] * v;
      if (finish === 'lens') [r, g, blue] = lens(r, g, turn);
      pixels[4 * index] = r;
      pixels[4 * index + 1] = g;
      pixels[4 * index + 2] = blue;
      pixels[4 * index + 3] = 255;
    }
  }
}

// Sample surface area to keep roots fixed when turning. Each triangle
// repeats its seed across bands so strands crossing a boundary stay intact.
function coat(band: Band, scale: number, nap: number,
  a: Projected, b: Projected, c: Projected, seed: number, density: number) {
  const { pixels, depth, size, top, bottom } = band;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const abX = b.x - a.x, abY = b.y - a.y, abZ = (b.z - a.z) * scale;
  const acX = c.x - a.x, acY = c.y - a.y, acZ = (c.z - a.z) * scale;
  const facing = abY * acX - abX * acY;
  if (facing <= 0) return;
  const area = Math.hypot(facing, abX * acZ - abZ * acX, abY * acZ - abZ * acY);
  const count = floor(density * area + random());
  for (let i = 0; i < count; i++) {
    const radius = sqrt(random()), u = radius * random(), v = radius - u, w = 1 - radius;
    const x = a.x + abX * u + acX * v, y = a.y + abY * u + acY * v;
    const z = a.z * w + b.z * u + c.z * v;
    const nx = a.nx * w + b.nx * u + c.nx * v;
    const ny = a.ny * w + b.ny * u + c.ny * v;
    const nz = a.nz * w + b.nz * u + c.nz * v;
    const length = nap * (0.014 + 0.042 * random() ** 3);
    const wave = 0.13 * sin(31 * nx + 12 * ny) + 0.09 * cos(23 * ny - 15 * nz);
    const dx = scale * length * (0.79 * nx + wave + 0.41 * (random() - 0.5));
    const dy = scale * length * (0.83 * ny + 0.29 + 0.35 * (random() - 0.5));
    const steps = max(1, ceil(max(Math.abs(dx), Math.abs(dy))));
    const tint = (random() - 0.49) * 37;
    if (max(y, y + dy) + 0.06 * Math.abs(dx) < top - 1 ||
        min(y, y + dy) - 0.06 * Math.abs(dx) > bottom) continue;
    const red = a.color[0] * w + b.color[0] * u + c.color[0] * v;
    const green = a.color[1] * w + b.color[1] * u + c.color[1] * v;
    const blue = a.color[2] * w + b.color[2] * u + c.color[2] * v;
    for (let j = 0; j <= steps; j++) {
      const t = j / steps, bend = t * (1 - t) * wave;
      const px = Math.round(x + dx * t + dy * bend), py = Math.round(y + dy * t - dx * bend);
      if (py < top || py >= bottom) continue;
      const index = (py - top) * size + px;
      if (z + length * t * nz + 0.002 < depth[index]) continue;
      const k = 4 * index, alpha = 0.82 - 0.7 * t * t;
      const light = (tint + 29 * t - 10 + 10 * (1 - nz)) * (band.detailed ? 1 : 0.36);
      let blend = alpha;
      if (pixels[k + 3] < 255) {
        const coverage = alpha + (1 - alpha) * pixels[k + 3] / 255;
        blend /= coverage;
        pixels[k + 3] = coverage * 255;
      }
      pixels[k] += blend * (red + light - pixels[k]);
      pixels[k + 1] += blend * (green + light - pixels[k + 1]);
      pixels[k + 2] += blend * (blue + light - pixels[k + 2]);
    }
  }
}

// Soft shadows on a transparent floor. The feet turn with the model.
function floorShadow({ pixels, size, top, bottom }: Band, scale: number, s: number, c: number) {
  const center = (size - 1) / 2;
  const shadow = (x: number, z: number, width: number, spread: number, strength: number) => {
    const cx = center + scale * (x * c + z * s);
    const cy = center + scale * (cameraHeight + down * (z * c - x * s));
    const rx = scale * width, ry = scale * spread;
    for (let row = max(top, floor(cy - 3 * ry)); row < min(bottom, cy + 3 * ry); row++) {
      const opacity = strength * exp(-(((row - cy) / ry) ** 2));
      for (let col = max(0, floor(cx - 3 * rx)); col < min(size, cx + 3 * rx); col++) {
        const offset = (size * (row - top) + col) * 4;
        pixels[offset] = 27;
        pixels[offset + 1] = 34;
        pixels[offset + 2] = 53;
        pixels[offset + 3] += (255 - pixels[offset + 3]) * opacity * exp(-(((col - cx) / rx) ** 2));
      }
    }
  };
  shadow(0, 0, 1.07, 0.105, 0.24);
  shadow(0, 0, 0.65, 0.04, 0.54);
  for (const side of [-1, 1]) shadow(side * footX, footZ, 0.259, 0.029, 0.49);
}

const models = new Map<boolean, Surface[]>();
const napLengths: Partial<Record<Finish, number>> = { fur: 1, honey: 0.33, mint: 0.14 };
type RenderOptions = { detailed?: boolean; headphones?: boolean };

/** Paint the model in strips so the 2x2 subpixel and depth buffers stay bounded. */
export function* spiritBands(target: Uint8ClampedArray, width: number, angle: number,
  { detailed = true, headphones = true }: RenderOptions = {}) {
  let model = models.get(headphones);
  if (!model) {
    model = createSpiritModel(headphones);
    models.set(headphones, model);
  }
  const size = detailed ? width * 2 : width;
  const rows = detailed ? min(64, size) : size;
  const pixels = detailed ? new Uint8ClampedArray(size * rows * 4) : target;
  const depth = new Float32Array(size * rows);
  const scale = size / 3.72, center = (size - 1) / 2;
  const density = detailed ? min(0.28, 38 / scale) : 0.038;
  const turn = angle * PI / 180, s = sin(turn), c = cos(turn);
  const scene = model.map(({ vertices, finish, stride }) => {
    let low = Infinity, high = -Infinity;
    const projected = vertices.map(vertex => {
      const [x, y, z] = vertex.point, [i, j, k] = vertex.normal;
      const distance = z * c - x * s;
      const nx = i * c + k * s, ny = j * up - (k * c - i * s) * down;
      const nz = j * down + (k * c - i * s) * up;
      const row = center - scale * (y * up - distance * down - cameraHeight);
      low = min(low, row);
      high = max(high, row);
      return {
        x: center + scale * (x * c + z * s), y: row,
        z: distance * up + y * down, nx, ny: -ny, nz, color: lighting(vertex, finish, nx, ny, nz),
      };
    });
    return { projected, stride, finish, low, high };
  });
  const margin = ceil(0.1 * scale);
  for (let top = 0; top < size; top += rows) {
    const bottom = min(top + rows, size);
    const band = { pixels, depth, size, top, bottom, detailed };
    pixels.fill(0);
    depth.fill(-Infinity);
    floorShadow(band, scale, s, c);
    for (const { projected, stride, finish, low, high } of scene) {
      if (low > bottom + margin || high < top - margin) continue;
      // Finish the solid surface before adding fibres.
      const nap = napLengths[finish] ?? 0;
      const passes = nap ? 2 : 1;
      for (let pass = 0; pass < passes; pass++) {
        const bleed = pass === 0 ? 0 : margin;
        for (let i = stride + 1; i < projected.length; i++) {
          if (i % stride === 0) continue;
          const a = projected[i - stride - 1], b = projected[i - stride], c = projected[i], d = projected[i - 1];
          if (min(a.y, b.y, c.y, d.y) > bottom + bleed || max(a.y, b.y, c.y, d.y) < top - bleed) continue;
          if (pass === 0) {
            triangle(band, finish, s, a, b, c);
            triangle(band, finish, s, a, c, d);
          } else {
            coat(band, scale, nap, a, b, c, 2 * i, density);
            coat(band, scale, nap, a, c, d, 2 * i + 1, density);
          }
        }
      }
    }
    if (detailed) resolveSamples(pixels, target, width, top / 2, (bottom - top) / 2);
    if (bottom < size) yield;
  }
}

/** Paint a square RGBA target synchronously. Angle is in degrees. */
export function renderSpirit(target: Uint8ClampedArray, width: number, angle: number, options?: RenderOptions) {
  const bands = spiritBands(target, width, angle, options);
  while (!bands.next().done) { /* Drain all strips in the same turn. */ }
}

// Resolve four subpixels in premultiplied alpha, so translucent fibres retain
// their colour on both light and dark canvases.
function resolveSamples(source: Uint8ClampedArray, target: Uint8ClampedArray, width: number, top: number, rows: number) {
  for (let y = 0, k = top * width * 4; y < rows; y++) {
    for (let x = 0; x < width; x++, k += 4) {
      const a = (y * 2 * width + x) * 8, b = a + 4, c = a + width * 8, d = c + 4;
      const aa = source[a + 3], ab = source[b + 3], ac = source[c + 3], ad = source[d + 3];
      const weight = aa + ab + ac + ad;
      target[k + 3] = weight * 0.25;
      for (let channel = 0; channel < 3; channel++) {
        target[k + channel] = weight ? (source[a + channel] * aa + source[b + channel] * ab
          + source[c + channel] * ac + source[d + channel] * ad) / weight : 0;
      }
    }
  }
}
