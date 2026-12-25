// The base of the built-in avatar (robot.ts): the skeleton, the skinned meshes on it, and how a
// decoded frame moves them. The form and the face are added on top.
//
// The skeleton is modelled in the T-pose in avatar space (spec §3.1: Y up, facing +Z, left = +X).
// Its legs are those of the reference skeleton of the pose vectors (testvectors/poses/skeleton.json)
// and its hands those of the reference hand (hand-skeleton.json), so what the sender works out for
// them fits exactly.
import * as THREE from 'three';
import type { Frame } from 'posy';
import { frameQuat, gaze, hipsRatio, slot, TONGUE, type Avatar } from './avatar.ts';
import { BIT, SLOT } from './bones.ts';
import type { DataType, ExtraDecl } from './declare.ts';
import { handJoints, REFERENCE_THUMBS } from './hands.ts';
import { smoothstep, type Skin } from './loft.ts';

export type Vec3 = [number, number, number];
export type Side = 'left' | 'right';

export const HIPS_Y = 0.93;
// Joint positions in the T-pose; the right side is the left one mirrored.
const CENTRE: Array<[string, string | null, Vec3]> = [
  ['hips', null, [0, HIPS_Y, 0]],
  ['spine', 'hips', [0, 1.0, 0]],
  ['chest', 'spine', [0, 1.13, 0]],
  ['upperChest', 'chest', [0, 1.25, 0]],
  ['neck', 'upperChest', [0, 1.42, -0.008]],
  ['head', 'neck', [0, 1.5, 0]],
];
export const SHOULDER_Y = 1.385;
export const HEAD_JOINT = 1.5;
export const WRIST: Vec3 = [0.7, SHOULDER_Y, 0];
const LEFT: Array<[string, string, Vec3]> = [
  ['Shoulder', 'upperChest', [0.035, SHOULDER_Y, 0]],
  ['UpperArm', 'Shoulder', [0.18, SHOULDER_Y, 0]],
  ['LowerArm', 'UpperArm', [0.44, SHOULDER_Y, 0]],
  ['Hand', 'LowerArm', WRIST],
  ['UpperLeg', 'hips', [0.1, 0.88, 0]],
  ['LowerLeg', 'UpperLeg', [0.1, 0.48, 0]],
  ['Foot', 'LowerLeg', [0.1, 0.08, 0]],
  ['Toes', 'Foot', [0.1, 0.01, 0.12]],
];

/** The reference hand: base in the wrist's frame, direction along the finger, segment lengths, radius. */
const D = Math.SQRT1_2;
export const FINGERS: Array<[name: string, joints: string[], base: Vec3, dir: Vec3, lengths: Vec3, radius: number]> = [
  ['Thumb', ['Metacarpal', 'Proximal', 'Distal'], [0.015, 0, 0.036], [D, 0, D], [0.032, 0.03, 0.025], 0.0108],
  ['Index', ['Proximal', 'Intermediate', 'Distal'], [0.085, 0, 0.03], [1, 0, 0], [0.04, 0.026, 0.02], 0.0092],
  ['Middle', ['Proximal', 'Intermediate', 'Distal'], [0.085, 0, 0.01], [1, 0, 0], [0.045, 0.03, 0.022], 0.0095],
  ['Ring', ['Proximal', 'Intermediate', 'Distal'], [0.085, 0, -0.01], [1, 0, 0], [0.04, 0.028, 0.02], 0.0091],
  ['Little', ['Proximal', 'Intermediate', 'Distal'], [0.085, 0, -0.03], [1, 0, 0], [0.032, 0.022, 0.018], 0.0081],
];

/** One mesh of the body. `glow` lifts its colours: the lights of the scene are set for loaded models. */
export interface Coat {
  geometry: THREE.BufferGeometry;
  roughness: number;
  glow: number;
  side?: THREE.Side;
  /** Shines by itself, in its own colours. */
  light?: boolean;
}

/** A face: shows weights 0 … 1, the gaze in degrees (left and up positive) and the tongue 0 … 1. */
export interface Face {
  readonly object: THREE.Object3D;
  show(weight: (name: keyof typeof SLOT) => number, yaw: number, pitch: number, tongue: number, smoothing: number): void;
}

export abstract class Figure implements Avatar {
  readonly object = new THREE.Group();
  abstract readonly type: string;
  abstract readonly height: number;
  readonly caps: ReadonlySet<DataType> = new Set<DataType>(['bones', 'legs', 'toes', 'root', 'fingers', 'finger_bones', 'expressions']);
  /** The humanoid core, and a tongue. */
  readonly extras = { bones: [], boneLevels: [], values: [TONGUE] };
  readonly thumbRest = REFERENCE_THUMBS;
  protected readonly bones = new Map<string, THREE.Bone>();
  private readonly index = new Map<string, number>();
  private readonly driven: Array<[bit: number, bone: THREE.Bone]>;
  private readonly skeleton: THREE.Skeleton;
  private face: Face | undefined;

  constructor() {
    this.buildBones();
    this.driven = Object.entries(BIT).map(([name, bit]) => [bit, this.bones.get(name)!]);
    this.object.add(this.bones.get('hips')!);
    this.object.updateMatrixWorld(true);
    this.skeleton = new THREE.Skeleton([...this.bones.values()]);
  }

  /** Puts the meshes on the skeleton, and the face, modelled in avatar space, on the head. */
  protected dress(coats: Coat[], face: Face, headScale: Vec3): void {
    for (const { geometry, roughness, glow, side = THREE.FrontSide, light } of coats) {
      const material = light ? new THREE.MeshBasicMaterial({ vertexColors: true, side }) : new THREE.MeshStandardMaterial({ vertexColors: true, roughness, side });
      material.color.setScalar(glow);
      const mesh = new THREE.SkinnedMesh(geometry, material);
      mesh.frustumCulled = false; // its bounds are those of the T-pose
      this.object.add(mesh);
      mesh.bind(this.skeleton, new THREE.Matrix4());
    }
    this.face = face;
    face.object.scale.set(...headScale);
    face.object.position.set(0, -HEAD_JOINT * headScale[1], 0);
    this.bones.get('head')!.add(face.object);
  }

  private bone(name: string, parent: string | null, at: Vec3, from: Vec3 = [0, 0, 0]): void {
    const bone = new THREE.Bone();
    bone.name = name;
    bone.position.set(at[0] - from[0], at[1] - from[1], at[2] - from[2]);
    this.index.set(name, this.bones.size);
    this.bones.set(name, bone);
    if (parent) this.bones.get(parent)!.add(bone);
  }

  private buildBones(): void {
    const at = new Map<string, Vec3>();
    for (const [name, parent, p] of CENTRE) {
      at.set(name, p);
      this.bone(name, parent, p, parent ? at.get(parent) : undefined);
    }
    for (const [side, s] of [['left', 1], ['right', -1]] as const) {
      const put = (name: string, parent: string, p: Vec3) => {
        at.set(name, p);
        this.bone(name, parent, p, at.get(parent));
      };
      for (const [name, parent, [x, y, z]] of LEFT) put(side + name, at.has(parent) ? parent : side + parent, [s * x, y, z]);
      for (const [finger, joints, base, dir, lengths] of FINGERS) {
        let parent = `${side}Hand`;
        let p: Vec3 = [WRIST[0] + base[0], WRIST[1] + base[1], WRIST[2] + base[2]];
        joints.forEach((joint, i) => {
          const name = side + finger + joint;
          put(name, parent, [s * p[0], p[1], p[2]]);
          parent = name;
          p = [p[0] + dir[0] * lengths[i], p[1] + dir[1] * lengths[i], p[2] + dir[2] * lengths[i]];
        });
      }
    }
  }

  protected rigid(name: string): Skin {
    const i = this.index.get(name)!;
    return () => [[i, 1]];
  }

  /** Follows a chain of bones: `joints` are the places where one hands over to the next. */
  protected chain(names: string[], joints: Array<[at: number, soft: number]>, along: (x: number, y: number, z: number) => number): Skin {
    const ids = names.map((n) => this.index.get(n)!);
    return (x, y, z) => {
      const t = along(x, y, z);
      const out: Array<[number, number]> = [];
      let left = 1;
      joints.forEach(([at, soft], i) => {
        const next = smoothstep(at - soft, at + soft, t);
        if (left * (1 - next) > 0) out.push([ids[i], left * (1 - next)]);
        left *= next;
      });
      if (left > 0) out.push([ids[ids.length - 1], left]);
      return out;
    };
  }

  applyPose(frame: Frame, smoothing: number, extra?: ExtraDecl): void {
    for (const [bit, bone] of this.driven) {
      if (!frameQuat(frame, bit, _q)) _q.identity();
      bone.quaternion.slerp(_q, smoothing);
    }
    // Hips height: `h` scales the figure's own standing hip height (§8.5).
    const hips = this.bones.get('hips')!;
    hips.position.y += (HIPS_Y * hipsRatio(frame) - hips.position.y) * smoothing;
    for (const [name, q] of handJoints(frame, this.thumbRest)) this.bones.get(name)?.quaternion.slerp(_q.set(q.x, q.y, q.z, q.w), smoothing);

    const [yaw, pitch] = gaze(frame);
    const tongue = extra?.values.indexOf(TONGUE) ?? -1;
    this.face?.show((name) => slot(frame, SLOT[name]), yaw, pitch, tongue < 0 ? 0 : (frame.extra?.values[tongue] ?? 0) / 255, smoothing);
  }

  update(): void {
    /* nothing time-based to advance */
  }

  dispose(): void {
    this.object.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose(); // what the figures share is uploaded again when it is next shown
      (mesh.material as THREE.Material | undefined)?.dispose();
    });
    this.skeleton.dispose();
  }
}

const _q = new THREE.Quaternion();
