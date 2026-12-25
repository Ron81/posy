// Modelling in code: a body part is a row of cross-sections along an axis, joined smoothly.
import * as THREE from 'three';

type Vec3 = [number, number, number];

/** A cross-section at `at` along the axis: half width, extent to the front and to the back. */
export interface Ring {
  at: number;
  w: number;
  f: number;
  b: number;
  /** Centre, across and to the front. */
  cu?: number;
  cv?: number;
  /** Roundness: 2 is an ellipse, more is squarer. */
  n?: number;
}

/** Bones (by index) and their weights at a place of the T-pose. */
export type Skin = (x: number, y: number, z: number) => Array<[bone: number, weight: number]>;

export interface Surface {
  positions: number[];
  indices: number[];
  /** Worked out from the faces where not given. */
  normals?: number[];
}

export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
/** 0 at `a`, 1 at `b`; `a` may be the larger one. */
export const smoothstep = (a: number, b: number, x: number) => {
  const k = clamp01((x - a) / (b - a));
  return k * k * (3 - 2 * k);
};

const FIELDS = ['w', 'f', 'b', 'cu', 'cv', 'n'] as const;
const field = (r: Ring, k: (typeof FIELDS)[number]) => r[k] ?? (k === 'n' ? 2 : 0);

/** The cross-section at `t`: a monotone cubic through the given ones, so nothing overshoots. */
export function ringAt(rings: Ring[], t: number): Ring {
  const last = rings.length - 1;
  let i = 0;
  while (i < last - 1 && t > rings[i + 1].at) i++;
  const a = rings[i];
  const b = rings[i + 1];
  const h = b.at - a.at;
  const x = clamp01(h > 0 ? (t - a.at) / h : 0);
  const out: Ring = { at: t, w: 0, f: 0, b: 0 };
  for (const k of FIELDS) {
    const slope = (j: number) => (field(rings[j + 1], k) - field(rings[j], k)) / Math.max(1e-9, rings[j + 1].at - rings[j].at);
    const tangent = (j: number) => {
      if (j === 0 || j === last) return slope(j === 0 ? 0 : last - 1);
      const s0 = slope(j - 1);
      const s1 = slope(j);
      return s0 * s1 <= 0 ? 0 : (2 * s0 * s1) / (s0 + s1);
    };
    const x2 = x * x;
    const x3 = x2 * x;
    out[k] = (2 * x3 - 3 * x2 + 1) * field(a, k) + (x3 - 2 * x2 + x) * h * tangent(i) + (3 * x2 - 2 * x3) * field(b, k) + (x3 - x2) * h * tangent(i + 1);
  }
  return out;
}

/** Marks rings that are taken as they are, in place of the smooth curve through the others. */
interface Fixed extends Ring {
  fixed?: boolean;
}

/** Closes both ends with a rounded cap of the given height; `flat` 1 is a full dome, less a rounded edge. */
export function dome(rings: Ring[], start: number, end: number, flat = 1): Ring[] {
  const cap = (r: Ring, height: number, way: number): Fixed[] => {
    if (height === 0) return [];
    const out: Fixed[] = [];
    const inset = flat < 1 ? Math.min(1, (height * 1.2) / Math.min(r.w, (r.f + r.b) / 2)) : 1;
    for (let i = 1; i <= 7; i++) {
      const a = (i / 7) * (Math.PI / 2);
      const k = 1 - inset * (1 - Math.cos(a));
      out.push({ ...r, at: r.at + way * height * Math.sin(a), w: r.w * k, f: r.f * k, b: r.b * k, fixed: true });
    }
    if (inset < 1) out.push({ ...r, at: out[6].at, w: 0, f: 0, b: 0, fixed: true });
    return out;
  };
  return [...cap(rings[0], start, -1).reverse(), ...rings, ...cap(rings[rings.length - 1], end, 1)];
}

export interface LoftOptions {
  /** Which way the part runs. Across and front are X and Z for 'y', Z and Y for 'x', X and Y for 'z'. */
  axis: 'x' | 'y' | 'z';
  seg: number;
  /** Largest distance between two rows of points. */
  step: number;
  shift?: Vec3;
  /** Turn of an 'x' part from +X toward +Z, about its start. */
  turn?: number;
  mirror?: boolean;
  /** Moves a point after it is placed; `t` is the place along the axis. */
  shape?: (p: THREE.Vector3, t: number, angle: number) => void;
}

export function loft(rings: Ring[], o: LoftOptions): Surface {
  // Rows: the smooth curve through the free rings, the caps as they are.
  const free = rings.filter((r) => !(r as Fixed).fixed);
  const rows: Ring[] = [];
  let i = 0;
  while ((rings[i] as Fixed).fixed) rows.push(rings[i++]);
  for (let j = 0; j < free.length - 1; j++) {
    const n = Math.max(1, Math.ceil((free[j + 1].at - free[j].at) / o.step));
    for (let k = 0; k < n; k++) rows.push(ringAt(free, free[j].at + ((free[j + 1].at - free[j].at) * k) / n));
  }
  rows.push({ ...free[free.length - 1] });
  rows.push(...rings.slice(i + free.length));

  const positions: number[] = [];
  const indices: number[] = [];
  const p = new THREE.Vector3();
  const [sx, sy, sz] = o.shift ?? [0, 0, 0];
  const cos = Math.cos(o.turn ?? 0);
  const sin = Math.sin(o.turn ?? 0);
  for (const r of rows) {
    for (let s = 0; s < o.seg; s++) {
      const a = (s / o.seg) * 2 * Math.PI;
      const e = 2 / (r.n ?? 2);
      const c = Math.cos(a);
      const d = Math.sin(a);
      const u = (r.cu ?? 0) + r.w * Math.sign(c) * Math.abs(c) ** e;
      const v = (r.cv ?? 0) + (d > 0 ? r.f : r.b) * Math.sign(d) * Math.abs(d) ** e;
      if (o.axis === 'y') p.set(u, r.at, v);
      else if (o.axis === 'z') p.set(u, v, r.at);
      else p.set(r.at * cos - u * sin, v, r.at * sin + u * cos);
      p.x += sx;
      p.y += sy;
      p.z += sz;
      o.shape?.(p, r.at, a);
      positions.push(o.mirror ? -p.x : p.x, p.y, p.z);
    }
  }
  for (let r = 0; r < rows.length - 1; r++) {
    for (let s = 0; s < o.seg; s++) {
      const a = r * o.seg + s;
      const b = r * o.seg + ((s + 1) % o.seg);
      indices.push(a, a + o.seg, b, b, a + o.seg, b + o.seg);
    }
  }
  return outward({ positions, indices });
}

/** Turns the faces of a closed surface to the outside. */
export function outward(s: Surface): Surface {
  const { positions: p, indices } = s;
  let volume = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = [indices[i] * 3, indices[i + 1] * 3, indices[i + 2] * 3];
    volume += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  if (volume < 0) for (let i = 0; i < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
  return s;
}

/** Surfaces of one material, collected into one skinned geometry. */
export class Part {
  private readonly positions: number[] = [];
  private readonly normals: number[] = [];
  private readonly colors: number[] = [];
  private readonly skinIndex: number[] = [];
  private readonly skinWeight: number[] = [];
  private readonly indices: number[] = [];

  /** `color` is one colour, or one per place of the surface; `move` places the points afterwards. */
  add(s: Surface, color: number | ((x: number, y: number, z: number, i: number) => THREE.Color), skin: Skin, move?: (p: THREE.Vector3) => void): this {
    const base = this.positions.length / 3;
    // Each surface has its own normals: an edge between two stays an edge.
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(s.positions, 3));
    g.setIndex(s.indices);
    if (s.normals) g.setAttribute('normal', new THREE.Float32BufferAttribute(s.normals, 3));
    else g.computeVertexNormals();
    const p = new THREE.Vector3();
    const flat = typeof color === 'number' ? new THREE.Color(color) : null;
    for (let i = 0; i < s.positions.length / 3; i++) {
      const [x, y, z] = [s.positions[3 * i], s.positions[3 * i + 1], s.positions[3 * i + 2]];
      const c = flat ?? (color as (x: number, y: number, z: number, i: number) => THREE.Color)(x, y, z, i);
      p.set(x, y, z);
      move?.(p);
      this.positions.push(p.x, p.y, p.z);
      this.normals.push(...(g.attributes.normal.array.slice(3 * i, 3 * i + 3) as unknown as number[]));
      this.colors.push(c.r, c.g, c.b);
      const bones = skin(p.x, p.y, p.z);
      for (let k = 0; k < 4; k++) {
        this.skinIndex.push(bones[k]?.[0] ?? 0);
        this.skinWeight.push(bones[k]?.[1] ?? 0);
      }
    }
    for (const i of s.indices) this.indices.push(base + i);
    g.dispose();
    return this;
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.colors, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.skinIndex, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(this.skinWeight, 4));
    g.setIndex(this.indices);
    return g;
  }
}

// ---------------------------------------------------------------------------
// Armour: plates with flat faces and rounded corners.
// ---------------------------------------------------------------------------

/**
 * A six-sided cross-section: a ridge on each side at half width `w`, a flat front of half width
 * `wf` and a flat back of half width `wb`. `c` is the size of the rounded corners.
 */
export interface Hex extends Ring {
  wf?: number;
  wb?: number;
  /** Place of the side ridges, to the front. */
  m?: number;
  c?: number;
}

const CORNER = 4;

function outline(h: Hex, inset: number): Array<[number, number]> {
  const w = Math.max(1e-4, h.w - inset);
  const f = h.f - inset;
  const b = h.b - inset;
  const wf = Math.max(5e-5, (h.wf ?? 0.6 * h.w) - inset * 0.7);
  const wb = Math.max(5e-5, (h.wb ?? 0.6 * h.w) - inset * 0.7);
  const m = h.m ?? 0;
  const p: Array<[number, number]> = [[w, m], [wf, f], [-wf, f], [-w, m], [-wb, -b], [wb, -b]];
  const out: Array<[number, number]> = [];
  p.forEach(([x, y], i) => {
    const to = (q: [number, number]): [number, number] => {
      const [dx, dy] = [q[0] - x, q[1] - y];
      const d = Math.hypot(dx, dy) || 1;
      const k = Math.min(0.48, (h.c ?? 0.012) / d);
      return [x + dx * k, y + dy * k];
    };
    const [a, z] = [to(p[(i + 5) % 6]), to(p[(i + 1) % 6])];
    for (let j = 0; j < CORNER; j++) {
      const t = j / (CORNER - 1);
      const [k0, k1, k2] = [(1 - t) ** 2, 2 * t * (1 - t), t * t];
      out.push([(h.cu ?? 0) + k0 * a[0] + k1 * x + k2 * z[0], (h.cv ?? 0) + k0 * a[1] + k1 * y + k2 * z[1]]);
    }
  });
  return out;
}

export type PlateOptions = Omit<LoftOptions, 'seg' | 'step' | 'shape' | 'turn'> & {
  /** Size of the bevel at both ends. */
  bevel?: number;
  shape?: (p: THREE.Vector3, t: number) => void;
};

/** A closed plate through the given cross-sections, straight between them. */
export function plate(cuts: Hex[], o: PlateOptions): Surface {
  const bevel = o.bevel ?? 0.006;
  const first = cuts[0];
  const last = cuts[cuts.length - 1];
  const rows: Array<[at: number, points: Array<[number, number]>]> = [
    [first.at, outline(first, bevel)],
    [first.at + bevel * 0.3, outline(first, bevel * 0.3)],
    [first.at + bevel, outline(first, 0)],
    ...cuts.slice(1, -1).map((c): [number, Array<[number, number]>] => [c.at, outline(c, 0)]),
    [last.at - bevel, outline(last, 0)],
    [last.at - bevel * 0.3, outline(last, bevel * 0.3)],
    [last.at, outline(last, bevel)],
  ];
  const positions: number[] = [];
  const indices: number[] = [];
  const p = new THREE.Vector3();
  const put = (at: number, u: number, v: number) => {
    if (o.axis === 'y') p.set(u, at, v);
    else if (o.axis === 'z') p.set(u, v, at);
    else p.set(at, v, u);
    if (o.shift) p.add(_v.set(...o.shift));
    o.shape?.(p, at);
    positions.push(o.mirror ? -p.x : p.x, p.y, p.z);
  };
  const n = 6 * CORNER;
  for (const [at, points] of rows) for (const [u, v] of points) put(at, u, v);
  for (let r = 0; r < rows.length - 1; r++) {
    for (let s = 0; s < n; s++) {
      const [a, b] = [r * n + s, r * n + ((s + 1) % n)];
      indices.push(a, a + n, b, b, a + n, b + n);
    }
  }
  for (const [r, flip] of [[0, false], [rows.length - 1, true]] as const) {
    const [at, points] = rows[r];
    const centre = positions.length / 3;
    put(at, points.reduce((k, q) => k + q[0], 0) / n, points.reduce((k, q) => k + q[1], 0) / n);
    for (let s = 0; s < n; s++) {
      const [a, b] = [r * n + s, r * n + ((s + 1) % n)];
      indices.push(centre, flip ? b : a, flip ? a : b);
    }
  }
  return crisp(outward({ positions, indices }));
}

/** A flat shape in X and Y, given thickness along Z from `z0` to `z1`, with bevelled edges. */
export function extrude(points: Array<[number, number]>, z0: number, z1: number, bevel = 0.002): Surface {
  const n = points.length;
  let area = 0;
  points.forEach(([x, y], i) => { const [a, b] = points[(i + 1) % n]; area += x * b - a * y; });
  const ring = area < 0 ? [...points].reverse() : points;
  const inner = ring.map(([x, y], i): [number, number] => {
    const [px, py] = ring[(i + n - 1) % n];
    const [qx, qy] = ring[(i + 1) % n];
    const [a, b] = [_v.set(y - py, px - x, 0).normalize().clone(), _w.set(qy - y, x - qx, 0).normalize()];
    const k = bevel / Math.max(0.45, (1 + a.dot(b)) / 2) / 2;
    return [x - (a.x + b.x) * k, y - (a.y + b.y) * k];
  });
  const positions: number[] = [];
  const indices: number[] = [];
  for (const [z, r] of [[z0, inner], [z0 + bevel, ring], [z1 - bevel, ring], [z1, inner]] as const) for (const [x, y] of r) positions.push(x, y, z);
  for (let r = 0; r < 3; r++) for (let i = 0; i < n; i++) {
    const [a, b] = [r * n + i, r * n + ((i + 1) % n)];
    indices.push(a, b, a + n, b, b + n, a + n);
  }
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(inner.map(([x, y]) => new THREE.Vector2(x, y)), [])) indices.push(a, c, b, a + 3 * n, b + 3 * n, c + 3 * n);
  return crisp(outward({ positions, indices }));
}

/** Moves a surface; a mirroring matrix is fine for a closed one. */
export function moved(s: Surface, m: THREE.Matrix4, angle?: number): Surface {
  const positions: number[] = [];
  for (let i = 0; i < s.positions.length; i += 3) {
    _v.set(s.positions[i], s.positions[i + 1], s.positions[i + 2]).applyMatrix4(m);
    positions.push(_v.x, _v.y, _v.z);
  }
  return crisp(outward({ positions, indices: [...s.indices] }), angle);
}

/** Normals that are smooth over a rounding and break at an edge sharper than `angle` degrees. */
export function crisp(s: Surface, angle = 32): Surface {
  const limit = Math.cos((angle * Math.PI) / 180);
  const at = new Map<string, number[]>();
  const faces: THREE.Vector3[] = [];
  const key = (i: number) => [0, 1, 2].map((k) => Math.round(s.positions[3 * i + k] * 1e6)).join();
  const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
  for (let i = 0; i < s.indices.length; i += 3) {
    [a, b, c].forEach((v, k) => v.fromArray(s.positions, 3 * s.indices[i + k]));
    const face = b.sub(a).cross(c.sub(a)).clone(); // its length weighs a face by its size
    for (let k = 0; k < 3; k++) {
      const id = key(s.indices[i + k]);
      if (!at.has(id)) at.set(id, []);
      at.get(id)!.push(faces.length);
    }
    faces.push(face);
  }
  const unit = faces.map((f) => f.clone().normalize());
  const positions: number[] = [];
  const normals: number[] = [];
  const indices: number[] = [];
  s.indices.forEach((v, i) => {
    const own = unit[Math.floor(i / 3)];
    const n = new THREE.Vector3();
    for (const f of at.get(key(v))!) if (unit[f].dot(own) >= limit) n.add(faces[f]);
    n.normalize();
    indices.push(positions.length / 3);
    positions.push(s.positions[3 * v], s.positions[3 * v + 1], s.positions[3 * v + 2]);
    normals.push(n.x, n.y, n.z);
  });
  return { positions, normals, indices };
}

const _v = new THREE.Vector3();
const _w = new THREE.Vector3();
