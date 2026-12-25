// The demo's own avatar: a small robot modelled in code, so the demo needs no asset. It has a part
// for every data type on the wire. Light armour plates sit on a dark frame that bends with the
// joints; the face is drawn in light on a screen (screen-face.ts). The lines of light are teal on
// the left and pink on the right, so a mirrored pose shows.
import * as THREE from 'three';
import { FINGERS, Figure, HEAD_JOINT, SHOULDER_Y, WRIST, type Coat, type Side, type Vec3 } from './figure.ts';
import { dome, extrude, loft, moved, Part, plate, smoothstep, type Hex, type Ring, type Skin, type Surface } from './loft.ts';
import { frame, glass, helmetSurface, ScreenFace, type Helmet, type Lights, type Screen } from './screen-face.ts';

const LIGHT = { left: 0x35e6d2, right: 0xff4fa3 };
const FRAME = 0x2b2e40;
const JOINT = 0x4a4f69;
const SHELL = 0xfaf6f2;
const ACCENT = 0xff8fb8;
const HEART = 0xff4fa3;
const GLASS = 0x10121f;

/** Size of the head about its joint: across, up and to the front. */
const HEAD_SCALE: Vec3 = [1.66, 1.62, 1.6];
const HELMET: Helmet = { a: 0.128, up: 0.106, down: 0.106, c: 0.112, n: 2.9, y: 1.584, z: 0, taper: 0.06 };
const SCREEN: Screen = { y: 1.579, w: 0.098, h: 0.069 };
const LIGHTS: Lights = {
  eye: [0xc8fff4, 0x35dcc6], pupil: 0x0c4a55, mouth: 0xb8fff2, cheek: 0xb0436f,
  eyeX: 0.046, eyeY: 1.588, eyeW: 0.0205, eyeH: 0.0235, mouthY: 1.5475,
};
/** How much stouter than a slim figure: upper arms and thighs, forearms and shins, boots. */
const LIMB = 1.17;
const END = 1.42;
const BOOT = 1.42;

// The frame inside the armour. Along Y for torso, neck and leg; along +X for the arm, where `w` is
// the extent along Z, `f` up and `b` down.
const TORSO: Ring[] = [
  { at: 0.8, w: 0.0296, f: 0.0351, b: 0.042 },
  { at: 0.83, w: 0.0851, f: 0.0546, b: 0.0714 },
  { at: 0.87, w: 0.1169, f: 0.0655, b: 0.0907 },
  { at: 0.92, w: 0.1199, f: 0.0686, b: 0.0924 },
  { at: 0.98, w: 0.1051, f: 0.0663, b: 0.0773 },
  { at: 1.05, w: 0.0866, f: 0.0616, b: 0.0622 },
  { at: 1.11, w: 0.0866, f: 0.064, b: 0.0622 },
  { at: 1.18, w: 0.0984, f: 0.0749, b: 0.0706 },
  { at: 1.25, w: 0.1103, f: 0.085, b: 0.0798 },
  { at: 1.31, w: 0.0961, f: 0.0842, b: 0.084 },
  { at: 1.36, w: 0.0949, f: 0.0702, b: 0.0806 },
  { at: 1.392, w: 0.0831, f: 0.053, b: 0.0697 },
  { at: 1.412, w: 0.057, f: 0.0429, b: 0.058 },
  { at: 1.428, w: 0.0391, f: 0.0374, b: 0.0504 },
  { at: 1.45, w: 0.0304, f: 0.0343, b: 0.047 },
];
const NECK: Ring[] = [
  { at: 1.4, w: 0.056, f: 0.044, b: 0.06 },
  { at: 1.44, w: 0.043, f: 0.04, b: 0.053 },
  { at: 1.48, w: 0.0395, f: 0.038, b: 0.05 },
  { at: 1.55, w: 0.042, f: 0.037, b: 0.054 },
];
const ARM: Ring[] = [
  { at: 0.178, w: 0.035, f: 0.0281, b: 0.035 },
  { at: 0.215, w: 0.0365, f: 0.0327, b: 0.0342 },
  { at: 0.26, w: 0.0342, f: 0.0327, b: 0.0327 },
  { at: 0.34, w: 0.0319, f: 0.0312, b: 0.0312 },
  { at: 0.41, w: 0.0274, f: 0.0274, b: 0.0274 },
  { at: 0.44, w: 0.0274, f: 0.0266, b: 0.0274 },
  { at: 0.5, w: 0.0312, f: 0.0274, b: 0.0274 },
  { at: 0.58, w: 0.0266, f: 0.0236, b: 0.0236 },
  { at: 0.66, w: 0.0205, f: 0.0175, b: 0.0175 },
  { at: 0.71, w: 0.0205, f: 0.0152, b: 0.0152 },
];
const LEG: Ring[] = [
  { at: 0.08, w: 0.0252, f: 0.0252, b: 0.0266 },
  { at: 0.13, w: 0.0252, f: 0.0244, b: 0.0281 },
  { at: 0.2, w: 0.0303, f: 0.0281, b: 0.037 },
  { at: 0.29, w: 0.04, f: 0.0326, b: 0.0511 },
  { at: 0.36, w: 0.0422, f: 0.0348, b: 0.0525 },
  { at: 0.43, w: 0.0385, f: 0.0377, b: 0.0422 },
  { at: 0.48, w: 0.0385, f: 0.0414, b: 0.037 },
  { at: 0.54, w: 0.0429, f: 0.0451, b: 0.0407 },
  { at: 0.64, w: 0.0518, f: 0.054, b: 0.0488 },
  { at: 0.75, w: 0.0599, f: 0.0614, b: 0.0592 },
  { at: 0.84, w: 0.0622, f: 0.0614, b: 0.0666 },
  { at: 0.9, w: 0.0562, f: 0.0548, b: 0.0651 },
];

interface Parts {
  frame: Part;
  armour: Part;
  light: Part;
}

const fat = (cuts: Hex[], k: number): Hex[] =>
  cuts.map((h) => ({ ...h, w: h.w * k, f: h.f * k, b: h.b * k, m: (h.m ?? 0) * k, wf: h.wf && h.wf * k, wb: h.wb && h.wb * k }));

/** Extent to the front at `t`. */
function reach(cuts: Hex[], t: number): number {
  let i = 0;
  while (i < cuts.length - 2 && t > cuts[i + 1].at) i++;
  const [a, b] = [cuts[i], cuts[i + 1]];
  const k = (t - a.at) / (b.at - a.at);
  return (a.cv ?? 0) + a.f + ((b.cv ?? 0) + b.f - (a.cv ?? 0) - a.f) * k;
}

/** A line of light that lies on the front of a plate. */
const line = (cuts: Hex[], from: number, to: number, w = 0.0035): Hex[] =>
  [from, ...cuts.map((h) => h.at).filter((t) => t > from + 0.004 && t < to - 0.004), to].map((at) => ({ at, w, wf: w, wb: w, f: 0.0022, b: 0.004, cv: reach(cuts, at), c: 0.0008 }));

const turned = (at: Vec3, x = 0, y = 0, z = 0) =>
  new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'YXZ')), new THREE.Vector3(1, 1, 1));
const _s = new THREE.Vector3();
const MIRROR = new THREE.Matrix4().makeScale(-1, 1, 1);

const cylinder = (axis: 'x' | 'y' | 'z', from: number, to: number, r: number, shift: Vec3, mirror: boolean, edge = 0.003): Surface =>
  loft(dome([{ at: from, w: r, f: r, b: r }, { at: to, w: r, f: r, b: r }], edge, edge, 0.9), { axis, seg: 28, step: 0.02, shift, mirror });

const circle = (r: number, n: number): Array<[number, number]> =>
  Array.from({ length: n }, (_, i) => [r * Math.cos((i / n) * 2 * Math.PI), r * Math.sin((i / n) * 2 * Math.PI)]);
const heart = (r: number): Array<[number, number]> =>
  Array.from({ length: 36 }, (_, i) => {
    const t = (i / 36) * 2 * Math.PI;
    return [(r / 16) * 16 * Math.sin(t) ** 3, (r / 16) * (13 * Math.cos(t) - 5 * Math.cos(2 * t) - 2 * Math.cos(3 * t) - Math.cos(4 * t)) + r * 0.1];
  });

export class Robot extends Figure {
  /** Modelled once; every robot shows the same geometry. */
  private static model: Coat[] | undefined;
  readonly type = 'posy-robot';
  readonly height = 2.02;
  readonly headView = { y: 1.686, dist: 1.1 };

  constructor() {
    super();
    this.dress((Robot.model ??= this.build()), new ScreenFace(HELMET, LIGHTS), HEAD_SCALE);
  }

  private build(): Coat[] {
    const p: Parts = { frame: new Part(), armour: new Part(), light: new Part() };
    this.buildTorso(p);
    for (const side of ['left', 'right'] as const) {
      this.buildArm(side, p);
      this.buildHand(side, p);
      this.buildLeg(side, p);
    }
    const face = this.buildHead(p);
    return [
      { geometry: p.frame.geometry(), roughness: 0.55, glow: 1.3 },
      { geometry: p.armour.geometry(), roughness: 0.34, glow: 1.35 },
      { geometry: p.light.geometry(), roughness: 1, glow: 1, light: true },
      ...face,
    ];
  }

  private buildTorso({ frame, armour, light }: Parts): void {
    const spine = this.chain(['hips', 'spine', 'chest', 'upperChest', 'neck'], [[1.0, 0.05], [1.13, 0.05], [1.25, 0.05], [1.425, 0.03]], (_x, y) => y);
    frame.add(loft(dome(TORSO, 0.01, 0), { axis: 'y', seg: 48, step: 0.012 }), FRAME, spine);
    const neck = this.chain(['upperChest', 'neck', 'head'], [[1.42, 0.03], [1.5, 0.025]], (_x, y) => y);
    frame.add(loft(NECK, { axis: 'y', seg: 32, step: 0.008 }), FRAME, neck);
    for (const at of [1.462, 1.478]) frame.add(cylinder('y', at, at + 0.004, 0.047, [0, 0, -0.007], false), JOINT, neck);

    const hips = this.rigid('hips');
    const up = this.rigid('upperChest');
    // Segments of the waist, bending with the spine.
    for (const [at, w] of [[1.03, 0.121], [1.068, 0.117], [1.106, 0.118]]) {
      armour.add(plate([{ at, w, f: 0.088, b: 0.082, c: 0.02 }, { at: at + 0.028, w: w + 0.001, f: 0.09, b: 0.083, c: 0.02 }], { axis: 'y', bevel: 0.004 }), JOINT, spine);
    }
    const chest: Hex[] = [
      { at: 1.142, w: 0.106, f: 0.096, b: 0.086, wf: 0.05, wb: 0.066, m: 0.008, c: 0.014 },
      { at: 1.2, w: 0.139, f: 0.128, b: 0.102, wf: 0.07, wb: 0.092, m: 0.012, c: 0.016 },
      { at: 1.275, w: 0.156, f: 0.138, b: 0.112, wf: 0.078, wb: 0.102, m: 0.01, c: 0.018 },
      { at: 1.345, w: 0.15, f: 0.112, b: 0.11, wf: 0.088, wb: 0.1, c: 0.018 },
      { at: 1.412, w: 0.1, f: 0.066, b: 0.084, wf: 0.062, wb: 0.066, c: 0.014 },
    ];
    armour.add(plate(chest, { axis: 'y', bevel: 0.008 }), SHELL, up);
    // Collar.
    armour.add(plate([
      { at: 1.396, w: 0.074, f: 0.064, b: 0.08, c: 0.015 },
      { at: 1.432, w: 0.066, f: 0.06, b: 0.076, c: 0.015 },
    ], { axis: 'y', bevel: 0.005 }), ACCENT, up);
    const at = turned([0, 1.262, 0], 0.03);
    armour.add(moved(extrude(heart(0.036), 0.125, 0.1435, 0.003), at), ACCENT, up);
    light.add(moved(extrude(heart(0.027), 0.13, 0.1475, 0.002), at), HEART, up);
    // Hips: a block, and skirts that give way to the thighs.
    armour.add(plate([
      { at: 0.845, w: 0.035, f: 0.075, b: 0.085, c: 0.01 },
      { at: 0.9, w: 0.07, f: 0.1, b: 0.115, c: 0.012 },
      { at: 0.965, w: 0.135, f: 0.108, b: 0.108, c: 0.02 },
      { at: 1.0, w: 0.132, f: 0.098, b: 0.092, c: 0.02 },
    ], { axis: 'y', bevel: 0.006 }), SHELL, hips);
    armour.add(plate([{ at: 0.99, w: 0.136, f: 0.102, b: 0.096, c: 0.02 }, { at: 1.012, w: 0.134, f: 0.1, b: 0.094, c: 0.02 }], { axis: 'y', bevel: 0.004 }), ACCENT, hips);
    for (const side of ['left', 'right'] as const) {
      const soft = this.skirt(side);
      const m = side === 'right';
      armour.add(plate([
        { at: 0.83, w: 0.034, f: 0.012, b: 0.006, cu: 0.09, cv: 0.116, c: 0.006 },
        { at: 0.9, w: 0.05, f: 0.013, b: 0.008, cu: 0.092, cv: 0.112, c: 0.006 },
        { at: 0.976, w: 0.044, f: 0.01, b: 0.008, cu: 0.08, cv: 0.1, c: 0.006 },
      ], { axis: 'y', bevel: 0.004, mirror: m }), SHELL, soft);
      armour.add(plate([
        { at: 0.835, w: 0.042, f: 0.006, b: 0.012, cu: 0.088, cv: -0.122, c: 0.006 },
        { at: 0.9, w: 0.052, f: 0.008, b: 0.013, cu: 0.088, cv: -0.118, c: 0.006 },
        { at: 0.976, w: 0.044, f: 0.008, b: 0.01, cu: 0.078, cv: -0.1, c: 0.006 },
      ], { axis: 'y', bevel: 0.004, mirror: m }), SHELL, soft);
      armour.add(plate([
        { at: 0.825, w: 0.01, f: 0.034, b: 0.034, wf: 0.007, wb: 0.007, cu: 0.196, c: 0.006 },
        { at: 0.89, w: 0.013, f: 0.05, b: 0.05, wf: 0.009, wb: 0.009, cu: 0.192, c: 0.006 },
        { at: 0.98, w: 0.013, f: 0.04, b: 0.04, wf: 0.009, wb: 0.009, cu: 0.152, c: 0.006 },
      ], { axis: 'y', bevel: 0.004, mirror: m }), ACCENT, soft);
    }
    // Backpack: a heart, two nozzles and small wings.
    armour.add(plate([
      { at: 1.17, w: 0.05, f: 0.03, b: 0.03, cv: -0.125, c: 0.012 },
      { at: 1.22, w: 0.075, f: 0.03, b: 0.05, cv: -0.125, c: 0.014 },
      { at: 1.35, w: 0.07, f: 0.03, b: 0.045, cv: -0.125, c: 0.014 },
    ], { axis: 'y', bevel: 0.008 }), ACCENT, up);
    light.add(moved(extrude(heart(0.022), 0, 0.006, 0.0015), turned([0, 1.285, -0.1705], 0, Math.PI)), HEART, up);
    for (const side of ['left', 'right'] as const) {
      const m = side === 'right';
      frame.add(cylinder('y', 1.135, 1.19, 0.021, [0.036, 0, -0.142], m), JOINT, up);
      light.add(cylinder('y', 1.131, 1.14, 0.015, [0.036, 0, -0.142], m, 0.001), LIGHT[side], up);
      const at = turned([0.05, 1.31, -0.165], 0, 0.55, 0.12);
      const wing = extrude([[0, -0.03], [0.05, -0.035], [0.17, 0.045], [0.155, 0.055], [0.06, 0.035], [0, 0.03]], -0.006, 0.006, 0.003);
      const edge = extrude([[0.05, -0.019], [0.122, 0.029], [0.115, 0.034], [0.05, -0.008]], -0.0075, 0.0075, 0.0008);
      armour.add(moved(wing, m ? at.premultiply(MIRROR) : at), SHELL, up);
      light.add(moved(edge, at), LIGHT[side], up);
    }
  }

  /** A plate that hangs from the hips and gives way to the thigh on its side. */
  private skirt(side: Side): Skin {
    const [[hips], [leg]] = ['hips', `${side}UpperLeg`].map((n) => this.rigid(n)(0, 0, 0)[0]);
    return (_x, y) => {
      const k = 0.75 * smoothstep(0.98, 0.84, y);
      return [[hips, 1 - k], [leg, k]];
    };
  }

  private buildArm(side: Side, { frame, armour, light }: Parts): void {
    const mirror = side === 'right';
    const place = { axis: 'x', shift: [0, SHOULDER_Y, 0] as Vec3, mirror } as const;
    const arm = this.chain([`${side}UpperArm`, `${side}LowerArm`, `${side}Hand`], [[0.44, 0.03], [0.7, 0.02]], (x) => Math.abs(x));
    frame.add(loft(dome(ARM, 0.02, 0.004), { ...place, seg: 28, step: 0.009 }), FRAME, arm);
    const upper = this.rigid(`${side}UpperArm`);
    const lower = this.rigid(`${side}LowerArm`);

    // Shoulder: its upper side is the outside of the hanging arm.
    const pad: Hex[] = fat([
      { at: 0.147, w: 0.046, f: 0.052, b: 0.012, wf: 0.03, wb: 0.034, m: 0.012, c: 0.016 },
      { at: 0.175, w: 0.066, f: 0.071, b: 0.028, wf: 0.042, wb: 0.044, m: 0.014, c: 0.016 },
      { at: 0.225, w: 0.068, f: 0.074, b: 0.036, wf: 0.044, wb: 0.044, m: 0.014, c: 0.016 },
      { at: 0.272, w: 0.054, f: 0.06, b: 0.034, wf: 0.036, wb: 0.036, m: 0.01, c: 0.014 },
    ], 1.16);
    armour.add(plate(pad, { ...place, bevel: 0.008 }), SHELL, upper);
    light.add(plate(line(pad, 0.18, 0.258, 0.004), { ...place, bevel: 0.0008 }), LIGHT[side], upper);

    const upperArm: Hex[] = fat([
      { at: 0.262, w: 0.04, f: 0.04, b: 0.04, c: 0.012 },
      { at: 0.31, w: 0.045, f: 0.045, b: 0.043, c: 0.012 },
      { at: 0.4, w: 0.041, f: 0.041, b: 0.038, c: 0.012 },
    ], LIMB);
    armour.add(plate(upperArm, { ...place, bevel: 0.005 }), SHELL, upper);

    armour.add(plate(fat([{ at: 0.38, w: 0.045, f: 0.045, b: 0.042, c: 0.012 }, { at: 0.402, w: 0.0445, f: 0.0445, b: 0.0415, c: 0.012 }], LIMB), { ...place, bevel: 0.004 }), ACCENT, upper);

    // Elbow: a drum across the joint; the joint bends about Y.
    const r = 0.034 * LIMB;
    frame.add(cylinder('y', SHOULDER_Y - r * 1.05, SHOULDER_Y + r * 1.05, r, [0.44, 0, 0], mirror), JOINT, lower);
    light.add(cylinder('y', SHOULDER_Y + r * 1.05, SHOULDER_Y + r * 1.05 + 0.004, r * 0.45, [0.44, 0, 0], mirror, 0.001), LIGHT[side], lower);

    const forearm: Hex[] = fat([
      { at: 0.482, w: 0.036, f: 0.037, b: 0.036, c: 0.012 },
      { at: 0.53, w: 0.049, f: 0.047, b: 0.043, c: 0.014 },
      { at: 0.61, w: 0.052, f: 0.048, b: 0.042, c: 0.014 },
      { at: 0.678, w: 0.043, f: 0.039, b: 0.035, c: 0.012 },
    ], END);
    armour.add(plate(forearm, { ...place, bevel: 0.006 }), SHELL, lower);
    light.add(plate(line(forearm, 0.505, 0.655), { ...place, bevel: 0.0008 }), LIGHT[side], lower);
    armour.add(plate(fat([{ at: 0.652, w: 0.049, f: 0.045, b: 0.041, c: 0.012 }, { at: 0.684, w: 0.046, f: 0.042, b: 0.038, c: 0.012 }], END), { ...place, bevel: 0.004 }), ACCENT, lower);
  }

  private buildHand(side: Side, { frame, armour }: Parts): void {
    const mirror = side === 'right';
    const place = { axis: 'x', shift: [0, SHOULDER_Y, 0] as Vec3, mirror } as const;
    const hand = this.rigid(`${side}Hand`);
    frame.add(loft(dome([{ at: 0.68, w: 0.021, f: 0.019, b: 0.019 }, { at: 0.72, w: 0.023, f: 0.017, b: 0.017 }], 0.004, 0.004), { ...place, seg: 24, step: 0.008 }), FRAME, this.chain([`${side}LowerArm`, `${side}Hand`], [[0.7, 0.012]], (x) => Math.abs(x)));
    // Palm: a dark inside and a light back.
    frame.add(plate([
      { at: 0.71, w: 0.028, f: 0.006, b: 0.017, c: 0.007 },
      { at: 0.745, w: 0.041, f: 0.006, b: 0.017, c: 0.007 },
      { at: 0.786, w: 0.041, f: 0.006, b: 0.012, c: 0.007 },
    ], { ...place, bevel: 0.004 }), FRAME, hand);
    armour.add(plate([
      { at: 0.708, w: 0.026, f: 0.017 * 1.3, b: 0.002, wf: 0.016, c: 0.006 },
      { at: 0.745, w: 0.042, f: 0.019 * 1.3, b: 0.002, wf: 0.027, c: 0.006 },
      { at: 0.782, w: 0.0415, f: 0.013 * 1.3, b: 0.002, wf: 0.032, c: 0.006 },
    ], { ...place, bevel: 0.004 }), SHELL, hand);
    // Pads like a cat's paw on the inside of the hand.
    this.paw(armour, side, turned([0.752, SHOULDER_Y - 0.0135, 0], Math.PI / 2), 1, hand);
    for (const [finger, joints, base, dir, lengths, radius] of FINGERS) {
      const r = radius * 1.12;
      const turn = turned([WRIST[0] + base[0], WRIST[1] + base[1], WRIST[2] + base[2]], 0, -Math.atan2(dir[2], dir[0]));
      if (mirror) turn.premultiply(MIRROR);
      let at = 0;
      joints.forEach((joint, i) => {
        const bone = this.rigid(side + finger + joint);
        const long = lengths[i];
        const k = 1 - 0.08 * i;
        // A ball at the joint, a segment with a light back.
        frame.add(moved(loft(dome([{ at: at - 0.0005, w: r * k * 0.86, f: r * k * 0.86, b: r * k * 0.86 }, { at: at + 0.0005, w: r * k * 0.86, f: r * k * 0.86, b: r * k * 0.86 }], r * k * 0.82, r * k * 0.82), { axis: 'x', seg: 14, step: 0.01 }), turn), JOINT, bone);
        const tip = i === 2;
        const [from, to] = [at + r * 0.42, at + long - (tip ? 0 : r * 0.42)];
        armour.add(moved(plate([
          { at: from, w: r * k * 0.92, f: r * k * 0.95, b: r * k * 0.92, c: r * 0.6 },
          { at: (from + to) / 2, w: r * k, f: r * k, b: r * k * 0.95, c: r * 0.6 },
          { at: to, w: r * k * (tip ? 0.74 : 0.9), f: r * k * (tip ? 0.6 : 0.92), b: r * k * (tip ? 0.75 : 0.9), c: r * 0.6 },
        ], { axis: 'x', bevel: tip ? r * 0.4 : 0.0015 }), turn), tip ? ACCENT : SHELL, bone);
        at += long;
      });
    }
  }

  /** A paw print, 0.06 long along X at size 1, that stands 0.0065 out of a surface along Z. */
  private paw(part: Part, side: Side, at: THREE.Matrix4, size: number, skin: Skin): void {
    if (side === 'right') at.premultiply(MIRROR);
    const pad = (x: number, y: number, rx: number, ry: number) =>
      part.add(moved(extrude(circle(size, 24).map(([a, b]): [number, number] => [x * size + rx * a, y * size + ry * b * (1 - (0.25 * a) / size)]), 0, 0.0065, 0.002), at), ACCENT, skin);
    pad(-0.012, 0, 0.0165, 0.021);
    for (const y of [0.0255, 0.0085, -0.0085, -0.0255]) pad(0.0225, y, 0.0085, 0.0072);
  }

  private buildLeg(side: Side, { frame, armour, light }: Parts): void {
    const mirror = side === 'right';
    const place = { axis: 'y', shift: [0.1, 0, 0] as Vec3, mirror } as const;
    const leg = this.chain([`${side}Foot`, `${side}LowerLeg`, `${side}UpperLeg`], [[0.1, 0.02], [0.48, 0.04]], (_x, y) => y);
    frame.add(loft(dome(LEG, 0.004, 0.04), { ...place, seg: 32, step: 0.012 }), FRAME, leg);
    const upper = this.rigid(`${side}UpperLeg`);
    const lower = this.rigid(`${side}LowerLeg`);
    const foot = this.rigid(`${side}Foot`);

    const thigh: Hex[] = fat([
      { at: 0.548, w: 0.056, f: 0.062, b: 0.056, c: 0.016 },
      { at: 0.6, w: 0.068, f: 0.073, b: 0.064, c: 0.018 },
      { at: 0.72, w: 0.08, f: 0.084, b: 0.08, c: 0.02 },
      { at: 0.8, w: 0.081, f: 0.079, b: 0.084, c: 0.02 },
    ], LIMB);
    armour.add(plate(thigh, { ...place, bevel: 0.007, shape: (p, t) => { p.y += smoothstep(0.62, 0.8, t) * 0.045 * Math.max(-1, Math.min(1, (p.x - 0.1) / 0.08)); } }), SHELL, upper);
    light.add(plate(line(thigh, 0.575, 0.765, 0.004), { ...place, bevel: 0.0008 }), LIGHT[side], upper);

    // Knee: a drum across the joint and a cap on the shin.
    const r = 0.044 * LIMB;
    frame.add(cylinder('x', 0.1 - r * 1.12, 0.1 + r * 1.12, r, [0, 0.48, 0], mirror), JOINT, lower);
    armour.add(plate(fat([
      { at: 0.428, w: 0.03, f: 0.024, b: 0.02, wf: 0.014, c: 0.01 },
      { at: 0.478, w: 0.05, f: 0.036, b: 0.02, wf: 0.026, c: 0.014 },
      { at: 0.526, w: 0.038, f: 0.024, b: 0.02, wf: 0.02, c: 0.012 },
    ], LIMB), { ...place, shift: [0.1, 0, 0.044 * LIMB], bevel: 0.006 }), ACCENT, lower);

    const shin: Hex[] = fat([
      { at: 0.112, w: 0.058, f: 0.056, b: 0.062, c: 0.016 },
      { at: 0.165, w: 0.064, f: 0.06, b: 0.068, c: 0.018 },
      { at: 0.29, w: 0.063, f: 0.054, b: 0.074, c: 0.018 },
      { at: 0.37, w: 0.058, f: 0.056, b: 0.066, c: 0.016 },
      { at: 0.432, w: 0.045, f: 0.05, b: 0.05, c: 0.014 },
    ], END);
    armour.add(plate(shin, { ...place, bevel: 0.007 }), SHELL, lower);
    light.add(plate(line(shin, 0.18, 0.405, 0.004), { ...place, bevel: 0.0008 }), LIGHT[side], lower);
    armour.add(plate(fat([{ at: 0.116, w: 0.063, f: 0.061, b: 0.067, c: 0.016 }, { at: 0.156, w: 0.066, f: 0.062, b: 0.07, c: 0.016 }], END), { ...place, bevel: 0.005 }), ACCENT, lower);

    // Boot: heel to ball on the foot, the toes as one piece (bits 12 and 16).
    const b = BOOT;
    const along = { axis: 'z', shift: [0.1, 0, 0] as Vec3, mirror } as const;
    const toes = this.rigid(`${side}Toes`);
    armour.add(plate([
      { at: -0.066 * b, w: 0.036 * b, f: 0.05, b: 0.032, cv: 0.044, wf: 0.024, wb: 0.034, c: 0.014 },
      { at: -0.03, w: 0.046 * b, f: 0.062, b: 0.032, cv: 0.044, wf: 0.03, wb: 0.042, c: 0.016 },
      { at: 0.04, w: 0.05 * b, f: 0.056, b: 0.032, cv: 0.044, wf: 0.03, wb: 0.046, c: 0.016 },
      { at: 0.117, w: 0.055 * b, f: 0.026 * b, b: 0.032, cv: 0.044, wf: 0.034, wb: 0.05, c: 0.016 },
    ], { ...along, bevel: 0.008 }), SHELL, foot);
    armour.add(plate([
      { at: 0.121, w: 0.055 * b, f: 0.024 * b, b: 0.032, cv: 0.044, wf: 0.034, wb: 0.05, c: 0.016 },
      { at: 0.155, w: 0.053 * b, f: 0.016 * b, b: 0.032, cv: 0.044, wf: 0.032, wb: 0.048, c: 0.016 },
      { at: 0.196 + 0.02 * (b - 1), w: 0.038 * b, f: 0, b: 0.03, cv: 0.044, wf: 0.022, wb: 0.034, c: 0.014 },
    ], { ...along, bevel: 0.01 }), ACCENT, toes);
    const sole = (from: number, to: number, w: number, skin: Skin) =>
      frame.add(plate([{ at: from, w: w * b, f: 0.009, b: 0.009, cv: 0.0095, wf: w * b * 0.96, wb: w * b * 0.96, c: 0.004 }, { at: to, w: w * b, f: 0.009, b: 0.009, cv: 0.0095, wf: w * b * 0.96, wb: w * b * 0.96, c: 0.004 }], { ...along, bevel: 0.003 }), FRAME, skin);
    sole(-0.066 * b, 0.117, 0.05, foot);
    sole(0.121, 0.188, 0.047, toes);
    // A paw print under the boot, flush with the floor.
    this.paw(armour, side, turned([0.1, 0.0055, 0.045], Math.PI / 2, 0, Math.PI / 2), 1.6, foot);
  }

  /** Modelled at life size around the head joint, then scaled. Returns the screen and its frame. */
  private buildHead(p: Parts): Coat[] {
    const head = this.rigid('head');
    const scale = (q: THREE.Vector3) => {
      q.y -= HEAD_JOINT;
      q.multiply(_s.set(...HEAD_SCALE));
      q.y += HEAD_JOINT;
    };
    p.armour.add(helmetSurface(HELMET), SHELL, head, scale);
    // Ear pieces: a drum with a light in the colour of its side.
    for (const side of ['left', 'right'] as const) {
      const drum = (from: number, to: number, r: number, edge: number) => cylinder('x', from, to, r, [0, 1.578, 0], side === 'right', edge);
      p.armour.add(drum(0.107, 0.143, 0.034, 0.004), ACCENT, head, scale);
      p.armour.add(drum(0.127, 0.149, 0.0265, 0.003), SHELL, head, scale);
      p.light.add(drum(0.127, 0.1525, 0.0156, 0.002), LIGHT[side], head, scale);
    }
    const ear: Array<[number, number]> = [[-0.036, -0.02], [0.036, -0.02], [0.034, 0.012], [0.008, 0.058], [0, 0.063], [-0.008, 0.058], [-0.034, 0.012]];
    const at = turned([0.074, 1.676, 0.002], -0.08, 0.2, -0.34);
    both(p.armour, extrude(ear, -0.016, 0.014, 0.006), at, SHELL, head, scale);
    both(p.light, extrude(ear.map(([x, y]): [number, number] => [x * 0.56, y * 0.6 + 0.008]), 0.01, 0.0165, 0.0015), at, LIGHT, head, scale);
    // A stripe over the head.
    const stripe = (w: number, lift: number): Surface => {
      const arc = (r: number): Array<[number, number]> => Array.from({ length: 25 }, (_, i) => {
        const a = 0.86 + (i / 24) * 1.9;
        const [c, d] = [Math.cos(a), Math.sin(a)];
        const k = (Math.abs(c) ** HELMET.n + Math.abs(d) ** HELMET.n) ** (-1 / HELMET.n);
        return [c * k * (HELMET.c + r), d * k * (HELMET.up + r)];
      });
      return moved(extrude([...arc(lift), ...arc(-0.006).reverse()], -w, w, 0.0015), new THREE.Matrix4().makeTranslation(0, HELMET.y, HELMET.z).multiply(new THREE.Matrix4().makeRotationY(-Math.PI / 2)));
    };
    p.armour.add(stripe(0.014, 0.004), ACCENT, head, scale);
    return [
      { geometry: new Part().add(glass(HELMET, SCREEN), GLASS, head, scale).geometry(), roughness: 0.16, glow: 1 },
      { geometry: new Part().add(frame(HELMET, SCREEN), ACCENT, head, scale).geometry(), roughness: 0.4, glow: 1.3, side: THREE.DoubleSide },
    ];
  }
}

/** Both sides of a shape that is modelled on the left. */
function both(part: Part, s: Surface, at: THREE.Matrix4, color: number | Record<Side, number>, skin: Skin, scale: (q: THREE.Vector3) => void): void {
  const of = (side: Side) => (typeof color === 'number' ? color : color[side]);
  part.add(moved(s, at), of('left'), skin, scale);
  part.add(moved(s, new THREE.Matrix4().multiplyMatrices(MIRROR, at)), of('right'), skin, scale);
}
