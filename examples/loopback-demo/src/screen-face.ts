// A robot's head: a rounded helmet with a dark screen in front, on which eyes, brows and mouth are
// drawn in light. The shapes get a new outline for every pose, so each weight of the expression
// block (spec §5.6) shows, alone or together with others.
import * as THREE from 'three';
import type { SLOT } from './bones.ts';
import type { Face } from './figure.ts';
import { clamp01, loft, smoothstep, type Ring, type Surface } from './loft.ts';

/** A rounded box: half width `a`, extents up, down and to the front, roundness `n` (2 is an ellipsoid). */
export interface Helmet {
  a: number;
  up: number;
  down: number;
  c: number;
  n: number;
  y: number;
  z: number;
  /** How much narrower it gets toward the chin. */
  taper: number;
}
/** The screen: centre height, half width and half height. */
export interface Screen {
  y: number;
  w: number;
  h: number;
}

const width = (m: Helmet, y: number) => m.a * (1 - m.taper * smoothstep(0, -m.down, y - m.y));

export function helmetSurface(m: Helmet, grow = 0): Surface {
  const rows = 40;
  const rings: Ring[] = Array.from({ length: rows + 1 }, (_, i) => {
    const s = -Math.cos((i / rows) * Math.PI);
    const y = m.y + s * ((s > 0 ? m.up : m.down) + grow);
    const k = Math.max(0.002, (1 - Math.abs(s) ** m.n) ** (1 / m.n));
    return { at: y, w: (width(m, y) + grow) * k, f: (m.c + grow) * k, b: (m.c + grow) * k, cv: m.z, n: m.n };
  });
  return loft(rings, { axis: 'y', seg: 72, step: 1 });
}

/** The front of the helmet over (x, y). */
export const front = (m: Helmet) => (x: number, y: number): number => {
  const h = y > m.y ? m.up : m.down;
  return m.z + m.c * Math.max(0, 1 - Math.abs(x / width(m, y)) ** m.n - Math.abs((y - m.y) / h) ** m.n) ** (1 / m.n);
};

/** A sheet around the middle of the screen: rows of (share of the screen's size, distance from the helmet). */
function sheet(m: Helmet, s: Screen, rows: Array<[size: number, lift: number]>): Surface {
  const z = front(m);
  const seg = 96;
  const positions: number[] = [];
  const indices: number[] = [];
  rows.forEach(([k, lift], j) => {
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * 2 * Math.PI;
      const round = (c: number) => Math.sign(c) * Math.abs(c) ** (2 / 3.6);
      const [x, y] = [s.w * k * round(Math.cos(a)), s.y + s.h * k * round(Math.sin(a))];
      positions.push(x, y, z(x, y) + lift);
      const [p, q] = [j * seg + i, j * seg + ((i + 1) % seg)];
      if (j < rows.length - 1) indices.push(p, p + seg, q, q, p + seg, q + seg);
    }
  });
  return { positions, indices };
}
export const glass = (m: Helmet, s: Screen) => sheet(m, s, Array.from({ length: 19 }, (_, i) => [i / 18 + 0.0001, 0.002]));
export const frame = (m: Helmet, s: Screen) => sheet(m, s, [[0.975, 0.001], [0.985, 0.005], [1.0, 0.0068], [1.05, 0.0072], [1.075, 0.0055], [1.09, -0.004]]);

export interface Lights {
  /** Lower and upper part of the eyes, the pupil, the mouth, the cheeks. */
  eye: [number, number];
  pupil: number;
  mouth: number;
  cheek: number;
  eyeX: number;
  eyeY: number;
  eyeW: number;
  eyeH: number;
  mouthY: number;
}

const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/** A sheet of `nu` × `nv` cells on the face. `lift` keeps the sheets apart. */
class Patch {
  readonly mesh: THREE.Mesh;
  private readonly pos: THREE.BufferAttribute;

  constructor(private readonly nu: number, private readonly nv: number, color: number | ((u: number, v: number) => number), private readonly lift: number, private readonly z: (x: number, y: number) => number) {
    const count = (nu + 1) * (nv + 1);
    const g = new THREE.BufferGeometry();
    this.pos = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    g.setAttribute('position', this.pos);
    const index: number[] = [];
    const colors: number[] = [];
    for (let j = 0; j <= nv; j++) {
      for (let i = 0; i <= nu; i++) {
        const c = new THREE.Color(typeof color === 'number' ? color : color(i / nu, j / nv));
        colors.push(c.r, c.g, c.b);
        const a = j * (nu + 1) + i;
        if (i < nu && j < nv) index.push(a, a + 1, a + nu + 1, a + 1, a + nu + 2, a + nu + 1);
      }
    }
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setIndex(index);
    this.mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    this.mesh.frustumCulled = false;
  }

  /** `at` gives the place on the face for u and v in 0 … 1. */
  set(at: (u: number, v: number) => [x: number, y: number]): void {
    let n = 0;
    for (let j = 0; j <= this.nv; j++) {
      for (let i = 0; i <= this.nu; i++) {
        const [x, y] = at(i / this.nu, j / this.nv);
        this.pos.setXYZ(n++, x, y, this.z(x, y) + this.lift);
      }
    }
    this.pos.needsUpdate = true;
  }
}

type Weights = (name: keyof typeof SLOT) => number;
interface Mood {
  happy: number;
  angry: number;
  sad: number;
  relaxed: number;
  surprised: number;
}

const NAMES = ['blinkLeft', 'blinkRight', 'aa', 'ih', 'ou', 'ee', 'oh', 'happy', 'angry', 'sad', 'relaxed', 'surprised'] as const;

export class ScreenFace implements Face {
  readonly object = new THREE.Group();
  private readonly now = new Map<string, number>();
  private readonly eyes: Array<{ side: 1 | -1; light: Patch; pupil: Patch; glint: Patch; spark: Patch; brow: Patch }>;
  private readonly lips: Patch;
  private readonly hollow: Patch;
  private readonly bed: Patch;
  private readonly tongue: Patch;

  constructor(helmet: Helmet, private readonly l: Lights) {
    const over = front(helmet);
    const z = (x: number, y: number) => over(x, y) + 0.002;
    const patch = (nu: number, nv: number, color: number | ((u: number, v: number) => number), lift: number) => {
      const p = new Patch(nu, nv, color, lift, z);
      this.object.add(p.mesh);
      return p;
    };
    const [below, above] = l.eye.map((c) => new THREE.Color(c));
    this.eyes = ([1, -1] as const).map((side) => ({
      side,
      light: patch(30, 8, (_u, v) => below.clone().lerp(above, v).getHex(), 0.0008),
      pupil: patch(28, 3, l.pupil, 0.0012),
      glint: patch(18, 2, 0xffffff, 0.0016),
      spark: patch(14, 2, 0xffffff, 0.0016),
      brow: patch(18, 1, l.eye[0], 0.0012),
    }));
    this.lips = patch(40, 2, l.mouth, 0.0008);
    this.hollow = patch(34, 2, 0x2a1230, 0.0012);
    this.bed = patch(24, 2, 0xff7f9c, 0.0016);
    this.tongue = patch(18, 6, (u) => (Math.abs(u - 0.5) < 0.04 ? 0xe25d80 : 0xff7f9c), 0.002);
    for (const side of [1, -1]) {
      const cheek = patch(20, 3, l.cheek, 0.0006);
      cheek.set((u, v) => [side * (l.eyeX + l.eyeW * 0.75) + 0.009 * v * Math.cos(u * 2 * Math.PI), l.eyeY - l.eyeH * 1.35 + 0.0042 * v * Math.sin(u * 2 * Math.PI)]);
    }
    this.show(() => 0, 0, 0, 0, 1);
  }

  show(weight: Weights, yaw: number, pitch: number, tongue: number, smoothing: number): void {
    const ease = (key: string, target: number) => {
      const v = mix(this.now.get(key) ?? target, target, smoothing);
      this.now.set(key, v);
      return v;
    };
    for (const name of NAMES) ease(name, weight(name));
    const s: Weights = (name) => this.now.get(name) ?? 0;
    const m: Mood = { happy: s('happy'), angry: s('angry'), sad: s('sad'), relaxed: s('relaxed'), surprised: s('surprised') };
    const rad = Math.PI / 180;
    const gx = Math.sin(ease('yaw', yaw) * rad) / Math.SQRT1_2;
    const gy = Math.sin(ease('pitch', pitch) * rad) / Math.SQRT1_2;
    this.showEyes(m, [s('blinkLeft'), s('blinkRight')], gx, gy);
    this.showMouth(s, m, ease('tongue', tongue));
  }

  private showEyes(m: Mood, blinks: [number, number], gx: number, gy: number): void {
    const { eyeX, eyeY, eyeW, eyeH } = this.l;
    const arch = (u: number, k: number) => Math.max(0, 1 - Math.abs(u) ** k) ** (1 / k);
    this.eyes.forEach(({ side, light, pupil, glint, spark, brow }, i) => {
      const blink = blinks[i];
      const open = 1 - blink;
      const [cx, cy] = [side * eyeX + 0.0075 * gx, eyeY + 0.0065 * gy];
      const half = eyeW * (1 + 0.1 * m.surprised + 0.12 * blink);
      const size = 1 + 0.12 * m.surprised;
      // `u` runs from the inner corner (-1) to the outer one (1).
      const shut = (u: number) => mix(-0.002 - 0.005 * (1 - u * u), -0.005 + 0.012 * (1 - u * u), m.happy);
      const line = (u: number) => 0.0021 * arch(u, 4);
      const top = (u: number) => {
        const lid = eyeH * size * (1 - 0.42 * m.relaxed) * arch(u, 2.6);
        const slant = arch(u, 6) * eyeH * (0.72 * m.angry * (1 - u) * 0.5 + 0.55 * m.sad * (1 + u) * 0.5);
        return mix(shut(u) + line(u), lid - slant, open);
      };
      const bottom = (u: number) => mix(shut(u) - line(u), -eyeH * size * arch(u, 2.6) + arch(u, 4) * eyeH * 0.42 * m.happy, open);
      const inside = (x: number, y: number): [number, number] => {
        const u = Math.min(0.97, Math.max(-0.97, (x * side) / half));
        return [cx + side * u * half, cy + Math.min(top(u) - 0.0006, Math.max(bottom(u) + 0.0006, y))];
      };
      light.set((u, v) => {
        const w = u * 2 - 1;
        return [cx + side * w * half, cy + mix(bottom(w), top(w), v)];
      });
      // Shut, what lies inside the eye goes away with it.
      const k = smoothstep(0.15, 0.6, open);
      const disc = (p: Patch, x: number, y: number, rx: number, ry: number) =>
        p.set((u, v) => inside(x + k * rx * v * Math.cos(u * 2 * Math.PI), y * k + k * ry * v * Math.sin(u * 2 * Math.PI)));
      const [px, py] = [0.0035 * gx, 0.003 * gy];
      const small = 1 - 0.3 * m.surprised;
      disc(pupil, px, py, eyeW * 0.52 * small, eyeH * 0.6 * small);
      disc(glint, px - eyeW * 0.24, py + eyeH * 0.36, eyeW * 0.24, eyeH * 0.2);
      disc(spark, px + eyeW * 0.26, py - eyeH * 0.34, eyeW * 0.12, eyeH * 0.1);
      const lift = 0.006 * m.surprised + 0.003 * m.happy - 0.005 * m.angry;
      brow.set((u, v) => {
        const w = u * 2 - 1;
        const y = eyeH * 1.32 + lift + 0.003 * (1 - w * w) + (1 - u) * (0.007 * m.sad - 0.006 * m.angry) - u * (0.003 * m.sad - 0.003 * m.angry);
        return [side * (eyeX + w * eyeW * 0.8), eyeY + y + (v - 0.5) * 0.0028 * arch(w, 3)];
      });
    });
  }

  private showMouth(s: Weights, m: Mood, out: number): void {
    const { mouthY } = this.l;
    const open = clamp01(Math.max(s('aa'), 0.82 * s('oh'), 0.5 * s('ou'), 0.4 * s('ih'), 0.3 * s('ee'), 0.66 * m.surprised, 0.35 * out));
    const half = 0.0155 * Math.max(0.4, 1 + 0.3 * m.happy + 0.45 * s('ee') + 0.26 * s('ih') - 0.62 * s('ou') - 0.34 * s('oh') - 0.35 * m.surprised);
    const bend = 0.0035 + 0.0075 * m.happy + 0.002 * m.relaxed - 0.0115 * m.sad - 0.0085 * m.angry;
    const bulge = (u: number) => Math.max(0, 1 - Math.abs(u) ** 2.3) ** 0.5;
    // At rest a cat's mouth is two small arcs; it goes straight as the mouth opens or the mood changes.
    const paws = (1 - clamp01(2.5 * open)) * (1 - clamp01(m.sad + m.angry));
    const line = (u: number) => mix(bend * (u * u - 0.45), 0.0022 - 0.0058 * Math.abs(Math.sin(u * Math.PI)), paws);
    const thick = 0.0014;
    const cap = (u: number) => Math.max(0, 1 - u ** 8) ** 0.5;
    const top = (u: number) => line(u) + 0.004 * open * bulge(u) * (1 - 0.8 * m.happy);
    const bottom = (u: number) => line(u) - 0.021 * open * bulge(u);
    const at = (u: number, y: number): [number, number] => [u * half, mouthY + y];
    const w = (u: number, k = 1) => (u * 2 - 1) * k;
    this.lips.set((u, v) => at(w(u, 1.08), mix(bottom(w(u)) - thick * cap(w(u)), top(w(u)) + thick * cap(w(u)), v)));
    const gone = smoothstep(0.03, 0.14, open);
    this.hollow.set((u, v) => at(w(u, 0.96 * gone), mix(bottom(w(u)) + 0.0002, top(w(u)) - 0.0002, 0.5 + (v - 0.5) * gone)));
    this.bed.set((u, v) => {
      const k = w(u, 0.66 * gone);
      return at(k, mix(bottom(k) + 0.0002, mix(bottom(k), top(k), 0.42 * Math.max(0, 1 - (k / 0.66) ** 2)), v * gone));
    });
    const from = bottom(0) * 0.6;
    this.tongue.mesh.visible = out > 0.03;
    this.tongue.set((u, v) => {
      const y = v * 0.021 * out;
      return [w(u) * 0.0068 * Math.sqrt(Math.max(0, 1 - Math.max(0, (v - 0.6) / 0.4) ** 2)), mouthY + from - y];
    });
  }
}
