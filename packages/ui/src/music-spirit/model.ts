// Model coordinates: Y is up, Z points towards the listener. Units are shared
// by the head, the matching star details and the fleece.
export type Vec = [number, number, number];
export type Finish = 'fur' | 'lens' | 'nose' | 'peach' | 'ink' | 'mint' | 'band' | 'porcelain' | 'honey';
export type Vertex = { point: Vec; normal: Vec; shade: number; uv: Vec };
export type Surface = { finish: Finish; stride: number; vertices: Vertex[] };
type Transform = (point: Vec) => Vec;
type Profile = (angle: number, t: number) => Vec;

const { cos, sin, PI, hypot } = Math;
const move = ([x, y, z]: Vec, [dx, dy, dz]: Vec): Vec => [x + dx, y + dy, z + dz];
const diff = ([x, y, z]: Vec, [a, b, c]: Vec): Vec => [x - a, y - b, z - c];
const roll = (a: number, [x, y, z]: Vec): Vec => [x * cos(a) - y * sin(a), x * sin(a) + y * cos(a), z];
const yaw = (a: number, [x, y, z]: Vec): Vec => [x * cos(a) + z * sin(a), y, z * cos(a) - x * sin(a)];
const pitch = (a: number, [x, y, z]: Vec): Vec => [x, y * cos(a) - z * sin(a), z * cos(a) + y * sin(a)];

export const footX = 0.526;
export const footZ = 0.491;
export const pillowCenter: Vec = [-0.032, 0.633, 0.837];

function normal([x, y, z]: Vec, [a, b, c]: Vec): Vec {
  const i = y * c - z * b, j = z * a - x * c, k = x * b - y * a;
  const length = hypot(i, j, k) || 1;
  return [i / length, j / length, k / length];
}

const sphere: Profile = (a, t) => {
  const b = (t - 0.5) * PI;
  return [cos(a) * cos(b), sin(a) * cos(b), sin(b)];
};

export function createSpiritModel(headphones: boolean): Surface[] {
  const surfaces: Surface[] = [];
  const shadows: { owner: Surface; distance: (p: Vec) => number; softness: number }[] = [];

  // Use centred differences just inside the poles to avoid a zero tangent.
  function sweep(finish: Finish, around: number, along: number, at: Profile, uv?: Profile) {
    const vertices: Vertex[] = [];
    for (let row = 0; row <= along; row++) {
      const t = row / along, v = Math.min(0.99999, Math.max(0.00001, t));
      for (let column = 0; column <= around; column++) {
        const a = column / around * 2 * PI, d = 0.00001;
        const du = diff(at(a + d, v), at(a - d, v));
        const dv = diff(at(a, v + d), at(a, v - d));
        vertices.push({ point: at(a, t), normal: normal(du, dv), shade: 1, uv: uv?.(a, t) ?? [0, 0, 0] });
      }
    }
    const surface = { finish, stride: around + 1, vertices };
    surfaces.push(surface);
    return surface;
  }

  function ellipsoid(size: Vec, pose: Transform, options: {
    segments?: number; finish?: Finish; softness?: number; sculpt?: Transform; tint?: Profile;
  } = {}) {
    const { segments = 32, finish = 'fur', softness = 0.43, sculpt, tint } = options;
    const owner = sweep(finish, segments, segments / 2, (a, t) => {
      const [x, y, z] = sphere(a, t);
      const local: Vec = [size[0] * x, size[1] * y, size[2] * z];
      const point = pose(sculpt ? sculpt(local) : local);
      point[1] = Math.max(0.01, point[1]); // Flatten contact with the floor.
      return point;
    }, finish === 'lens' ? sphere : tint);
    // Inverse axes map nearby points into this part's unit sphere for shadows.
    const origin = pose([0, 0, 0]);
    const axes = ([0, 1, 2] as const).map(index => {
      const axis: Vec = [0, 0, 0];
      axis[index] = 1 / size[index];
      return diff(pose(axis), origin);
    });
    const [u, v, w] = axes;
    const reach = Math.max(...size) * (1 + 5 * softness);
    shadows.push({
      owner, softness,
      distance(point) {
        const x = point[0] - origin[0], y = point[1] - origin[1], z = point[2] - origin[2];
        if (x * x + y * y + z * z > reach * reach) return Infinity;
        const a = x * u[0] + y * u[1] + z * u[2];
        const b = x * v[0] + y * v[1] + z * v[2];
        const c = x * w[0] + y * w[1] + z * w[2];
        return Math.sqrt(a * a + b * b + c * c) - 1;
      },
    });
  }

  // A soft square, wider at the cheeks. Derive the front depth and the
  // surface from the same superellipsoid so the face also fits in profile.
  const head: Transform = p => move([0, 1.824, 0.015], roll(-0.121, p));
  const face: Vec = [1.116, 0.917, 0.936];
  const power = 2.34;
  const magnitude = (x: number) => Math.abs(x) ** power;
  const cheek = (y: number) => 1 - 0.134 * y + 0.048 * Math.exp(-(((y + 0.356) / 0.215) ** 2));
  const muzzle = (x: number, y: number) => 1 + 0.071 * Math.exp(-((x / 0.29) ** 2 + ((y + 0.22) / 0.216) ** 2));
  const faceZ = (x: number, y: number) => face[2] * muzzle(x, y)
    * (1 - magnitude(x / (face[0] * cheek(y))) - magnitude(y / face[1])) ** (1 / power);
  ellipsoid(face, head, {
    segments: 112, softness: 0.21,
    sculpt: ([x, y, z]) => {
      const r = (magnitude(x / face[0]) + magnitude(y / face[1]) + magnitude(z / face[2])) ** (-1 / power);
      const cx = r * x * cheek(r * y);
      return [cx, r * y, z > 0 ? r * z * muzzle(cx, r * y) : r * z];
    },
    tint: (a, t) => {
      const [x, y, z] = sphere(a, t);
      const warmth = z > 0 ? Math.exp(-(((Math.abs(x) - 0.55) / 0.138) ** 2 + ((y + 0.373) / 0.112) ** 2)) : 0;
      return [warmth, 0, 0];
    },
  });

  // Two folded tufts, broad at the root and swept over the headband.
  const lock = (x: number, y: number, width: number, height: number, angle: number) => {
    ellipsoid([width, height, 0.388], p => head(move([x, y, 0.317], roll(angle, p))), {
      segments: 56, softness: 0.135,
      sculpt: ([x, y, z]) => [x * (1 - 0.5 * y) + 0.924 * y * y, y - 0.5 * x * x, z - 0.529 * y],
    });
  };
  lock(-0.171, 0.834, 0.342, 0.432, -0.327);
  lock(0.253, 0.757, 0.269, 0.318, -0.472);

  const belly = sweep('fur', 64, 36, (a, t) => {
    const [x, y, z] = sphere(a, t);
    const width = 1 - 0.145 * y;
    return [0.786 * x * width, 0.52 + 0.705 * y - 0.196 * Math.min(0, y) ** 3, 0.724 * z * width];
  });
  shadows.push({ owner: belly, distance: ([x, y, z]) => hypot(x / 0.77, (y - 0.53) / 0.677, z / 0.72) - 1, softness: 0.18 });
  ellipsoid([0.284, 0.28, 0.274], p => move([0.421, 0.32, -0.647], p));

  // A five-point cushion with rounded tips. Fade the lobes out towards the
  // centre to keep the highlights on the two faces smooth.
  const starRadius = (a: number, r: number) => r * (1 + (0.2 * sin(5 * a) - 0.023 * cos(10 * a)) * r * r);
  function star(size: number, depth: number, pose: Transform, finish: 'honey' | 'porcelain') {
    const pillow = finish === 'honey';
    return sweep(finish, pillow ? 120 : 50, pillow ? 40 : 16, (a, t) => {
      const b = (t - 0.5) * PI;
      const r = size * starRadius(a, cos(b));
      return pose([r * cos(a), r * sin(a), depth * sin(b)]);
    });
  }
  // Follow a latitude of the fabric with tiny raised stitches.
  function seam(pose: Transform, count: number, radius: (a: number) => number, depth: number, thickness: number) {
    for (let i = 0; i < count; i++) {
      sweep('porcelain', 8, 6, (a, t) => {
        const b = (t - 0.5) * PI;
        const angle = (i * 2 * PI + 1.8 * sin(b)) / count;
        const r = radius(angle) - thickness * cos(a) * cos(b);
        return pose([cos(angle) * r, sin(angle) * r, depth + 1.25 * thickness * sin(a) * cos(b)]);
      });
    }
  }
  const pillow: Transform = p => move(pillowCenter, roll(headphones ? -0.152 : 0.054, pitch(-0.13, p)));
  const cushion = star(0.429, 0.204, pillow, 'honey');
  seam(pillow, 40, a => 0.429 * starRadius(a, 0.927), 0.204 * Math.sqrt(1 - 0.927 ** 2), 0.008);
  shadows.push({
    owner: cushion, softness: 0.19,
    distance(point) {
      const [x, y, z] = diff(point, pillowCenter);
      return hypot(x / 0.429, y / 0.429, z / 0.204) - 1;
    },
  });

  for (const side of [-1, 1]) {
    const listening = side === 1 && headphones;
    const paw: Transform = listening
      ? p => move([0.813, 0.919, 0.438], roll(0.876, yaw(0.12, p)))
      : p => move([side * 0.518, 0.633, 0.719], roll(side * 0.013, yaw(side * 0.974, p)));
    ellipsoid(listening ? [0.437, 0.207, 0.207] : [0.393, 0.171, 0.189], paw, { segments: 48, softness: 0.31 });

    const foot: Transform = p => move([side * footX, 0.239, footZ], yaw(side * 0.36, pitch(-0.266, p)));
    ellipsoid([0.295, 0.29, 0.32], foot, { segments: 52 });
    ellipsoid([0.094, 0.077, 0.043], p => foot(move([0, -0.06, 0.296], pitch(0.2, p))), { finish: 'peach', softness: 0.25 });
    for (const toe of [-1, 0, 1]) {
      const center: Vec = [toe * 0.098, toe ? 0.063 : 0.103, toe ? 0.292 : 0.294];
      const pad: Transform = p => yaw(toe * 0.35, pitch(-0.31, roll(-toe * 0.38, p)));
      ellipsoid([0.035, 0.042, 0.027], p => foot(move(center, pad(p))), { segments: 24, finish: 'peach', softness: 0.25 });
    }

    const eyeX = side * 0.46, eyeY = -0.164;
    ellipsoid([0.184, 0.189, 0.068],
      p => head(move([eyeX, eyeY, faceZ(eyeX, eyeY) - 0.01], yaw(side * 0.283, pitch(0.068, p)))),
      { segments: 64, finish: 'lens', softness: 0.157 });

    // Both versions share the same ear roots, just above the cheek.
    const ear: Transform = p => head(move([side * 1.048, -0.032, 0.154],
      roll(-side * 0.078, yaw(side * 1.139, p))));
    if (!headphones) {
      ellipsoid([0.329, 0.424, 0.226], p => ear(move([0, 0.097, 0.08], pitch(-0.329, p))), {
        segments: 52, softness: 0.24,
        sculpt: ([x, y, z]) => [x * (1 - 0.5 * y), y, z - 0.38 * y - 1.045 * y * y],
        tint: (a, t) => [0.135 * (1 - sphere(a, t)[1]), 0, 0],
      });
      continue;
    }
    ellipsoid([0.472, 0.472, 0.242], p => ear(move(p, [0, 0, 0.081])), {
      segments: 64, softness: 0.17,
      sculpt: ([x, y, z]) => {
        const r = 1 + 0.048 * sin(7 * Math.atan2(y, x)) * (x * x + y * y) / 0.222;
        return [r * x, r * y, z];
      },
      tint: () => [0.139, 0, 0],
    });
    ellipsoid([0.326, 0.326, 0.109], p => ear(move(p, [0, 0, 0.267])),
      { segments: 64, finish: 'mint', softness: 0.12 });
    seam(ear, 26, () => 0.254, 0.334, 0.0052);
    star(0.125, 0.038, p => ear(move([0, 0, 0.372], roll(-side * 0.218, p))), 'porcelain');
  }

  if (headphones) {
    sweep('band', 32, 112, (a, t) => {
      const b = (t - 0.5) * 3.01;
      const x = sin(b), y = cos(b);
      const radius = (magnitude(x) + magnitude(y)) ** (-1 / power);
      return head([(1.139 * radius * cheek(0.917 * radius * y) + 0.077 * cos(a)) * x,
        (0.956 * radius + 0.077 * cos(a)) * y, 0.173 * sin(a) + 0.052]);
    });
  }
  ellipsoid([0.059, 0.039, 0.032], p => head(move([0, -0.171, faceZ(0, -0.171) + 0.013], p)), {
    finish: 'nose', softness: 0.21, sculpt: ([x, y, z]) => [x * (1 + 6 * y), y, z],
  });
  sweep('ink', 16, 56, (a, t) => {
    const u = sin(PI * (t - 0.5)), x = 0.1 * u;
    const r = 0.0118 * Math.sqrt(1 - u ** 12);
    const y = -0.216 - 0.19 * (Math.sqrt(u * u + 0.008) - u * u);
    return head([x, y + r * cos(a), faceZ(x, y) + 0.008 + r * sin(a)]);
  });
  ellipsoid([0.044, 0.045, 0.014], p => head(move([0, -0.267, faceZ(0, -0.267) + 0.002], pitch(0.319, p))),
    { finish: 'peach', softness: 0.16 });
  // Contact shading is baked into the model so it stays attached while turning.
  for (const surface of surfaces) {
    if (!['fur', 'honey', 'mint', 'band'].includes(surface.finish)) continue;
    for (const vertex of surface.vertices) {
      for (const shadow of shadows) {
        if (surface === shadow.owner) continue;
        const distance = shadow.distance(vertex.point);
        if (distance >= 5 * shadow.softness) continue;
        const contact = shadow.owner.finish === 'fur' && surface.finish === 'honey' ? 0.38 : 0.224;
        vertex.shade *= 1 - contact * Math.exp(-Math.max(0, distance) / shadow.softness);
      }
      vertex.shade *= 1 - 0.21 * Math.exp(-vertex.point[1] / 0.105);
    }
  }
  // Finish the accessories first so the fleece can overlap their edges.
  const layer: Record<Finish, number> = {
    mint: 0, band: 0, porcelain: 0, honey: 0,
    fur: 1, lens: 2, nose: 2, peach: 2, ink: 2,
  };
  return surfaces.sort((a, b) => layer[a.finish] - layer[b.finish]);
}
