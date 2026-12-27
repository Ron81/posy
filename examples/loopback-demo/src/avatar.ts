// Avatars that a decoded Posy Frame can drive. Two implementations share one
// interface so the rest of the app never cares which is on screen:
//   - Robot (robot.ts): modelled in code, always available, zero assets. It has a part for
//     every data type on the wire, so each one can be seen without loading a model.
//   - VrmAvatar: wraps a user-loaded .vrm via @pixiv/three-vrm.
//
// Each avatar reports which data types it can show (`caps`). The sender declares only
// those (spec §2.1), so a part the avatar lacks is never transmitted.
//
// Both smooth incoming rotations by slerping the *rendered* bone toward the
// decoded target every tick, so a low send rate or a jittery channel still looks
// continuous rather than steppy.
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils, type VRM, type VRMSpringBoneJoint, VRMHumanBoneName } from '@pixiv/three-vrm';
import { BLENDSHAPE_NAMES, type Frame } from 'posy';
import { BIT, SLOT } from './bones.ts';
import type { DataType, ExtraDecl } from './declare.ts';
import { handJoints, measureThumbs, type ThumbRest } from './hands.ts';

export interface Avatar {
  readonly object: THREE.Object3D;
  /** What a recording calls this kind of avatar (spec/Posy-Recording.md, section 2). */
  readonly type: string;
  /** Data types this avatar can show. */
  readonly caps: ReadonlySet<DataType>;
  /** Top of the head above the floor in metres, for camera framing. */
  readonly height: number;
  /** Where a close-up of the head looks, and from how far, in metres; from the height where not given. */
  readonly headView?: { y: number; dist: number };
  /**
   * What a sender with this avatar can declare as extras (spec §2.6): the file's own names.
   * `bones` lists a bone before the bones below it, and `boneLevels` gives for each how
   * many of the listed bones it hangs under, so a picker can show and take a whole chain.
   */
  readonly extras: { bones: string[]; boneLevels: number[]; values: string[] };
  /** How this avatar's thumbs rest against the reference hand (§5.5, the axes rule). */
  readonly thumbRest: ThumbRest;
  /**
   * Move rendered bones a fraction toward the decoded pose. `extra` is the declaration the
   * frame's extras block follows.
   */
  applyPose(frame: Frame, smoothing: number, extra?: ExtraDecl): void;
  update(deltaSec: number): void;
  dispose(): void;
}

const _q = new THREE.Quaternion();
const _w = new THREE.Quaternion();
const _v = new THREE.Vector3();

/** Hips height as a fraction of standing (§5.4). No root block → standing. */
export const hipsRatio = (frame: Frame): number => (frame.root?.h ?? 0x8000) / 0x8000;

// §3.3: an absent bone holds its rest rotation. That is the identity except for the arms,
// which hang at the side. The literals are the spec's.
const REST_ROTATION = new Map<number, [number, number, number, number]>([
  [BIT.leftUpperArm, [0, 0, -0.573576, 0.819152]],
  [BIT.rightUpperArm, [0, 0, 0.573576, 0.819152]],
  [BIT.leftLowerArm, [0, -0.087156, 0, 0.996195]],
  [BIT.rightLowerArm, [0, 0.087156, 0, 0.996195]],
]);

/** The bone's rotation from the frame, or its non-identity rest rotation. False = identity. */
export function frameQuat(frame: Frame, bit: number, out: THREE.Quaternion): boolean {
  const q = frame.bones.get(bit);
  if (q) {
    out.set(q.x, q.y, q.z, q.w);
    return true;
  }
  const rest = REST_ROTATION.get(bit);
  if (!rest) return false;
  out.set(...rest);
  return true;
}

// Bone bit → three-vrm humanoid bone name. The animator leaves the hips and the upper chest
// at rest; a recording from elsewhere may turn them.
const VRM_BONE: Array<[number, VRMHumanBoneName]> = [
  [BIT.hips, VRMHumanBoneName.Hips],
  [BIT.spine, VRMHumanBoneName.Spine],
  [BIT.chest, VRMHumanBoneName.Chest],
  [BIT.upperChest, VRMHumanBoneName.UpperChest],
  [BIT.neck, VRMHumanBoneName.Neck],
  [BIT.head, VRMHumanBoneName.Head],
  [BIT.leftShoulder, VRMHumanBoneName.LeftShoulder],
  [BIT.leftUpperArm, VRMHumanBoneName.LeftUpperArm],
  [BIT.leftLowerArm, VRMHumanBoneName.LeftLowerArm],
  [BIT.leftHand, VRMHumanBoneName.LeftHand],
  [BIT.rightShoulder, VRMHumanBoneName.RightShoulder],
  [BIT.rightUpperArm, VRMHumanBoneName.RightUpperArm],
  [BIT.rightLowerArm, VRMHumanBoneName.RightLowerArm],
  [BIT.rightHand, VRMHumanBoneName.RightHand],
  [BIT.leftUpperLeg, VRMHumanBoneName.LeftUpperLeg],
  [BIT.leftLowerLeg, VRMHumanBoneName.LeftLowerLeg],
  [BIT.leftFoot, VRMHumanBoneName.LeftFoot],
  [BIT.leftToes, VRMHumanBoneName.LeftToes],
  [BIT.rightUpperLeg, VRMHumanBoneName.RightUpperLeg],
  [BIT.rightLowerLeg, VRMHumanBoneName.RightLowerLeg],
  [BIT.rightFoot, VRMHumanBoneName.RightFoot],
  [BIT.rightToes, VRMHumanBoneName.RightToes],
];

// ---------------------------------------------------------------------------
// What a receiver works out from the blocks, for either avatar
// ---------------------------------------------------------------------------

// A recording may hold Perfect-Sync frames (§5.6), which the demo's own sender never makes.
// On an avatar without those 52 shapes the lids, the jaw and the smile stand in for them.
const STAND_IN = new Map<number, number>(
  ([['blinkLeft', 'eyeBlinkLeft'], ['blinkRight', 'eyeBlinkRight'], ['aa', 'jawOpen'], ['ou', 'mouthPucker'], ['happy', 'mouthSmileLeft']] as const).map(
    ([to, from]) => [SLOT[to], (BLENDSHAPE_NAMES as readonly string[]).indexOf(from)],
  ),
);

/** A VRM-Sync slot as 0 … 1 (§5.6). No expression block → 0. */
export function slot(frame: Frame, index: number): number {
  const face = frame.expressions;
  return ((face?.perfectSync ? face.weights[STAND_IN.get(index) ?? -1] : face?.weights[index]) ?? 0) / 255;
}

// The tongue is no VRM preset and has no slot (§5.6): an avatar that has one offers it as
// an extra value under its own name, here and on a loaded model alike (§2.6).
export const TONGUE = 'tongueOut';

/** Gaze in degrees, [left, up] (§5.6: ±127 is ±45°). */
export const gaze = (frame: Frame): [number, number] => [
  ((frame.expressions?.gazeYaw ?? 0) / 127) * 45,
  ((frame.expressions?.gazePitch ?? 0) / 127) * 45,
];

// ---------------------------------------------------------------------------
// VRM
// ---------------------------------------------------------------------------

// VRM-Sync slots that are VRM 1.0 expression presets of the same name.
const VRM_EXPRESSIONS = ['aa', 'ih', 'ou', 'ee', 'oh', 'happy', 'angry', 'sad', 'relaxed', 'surprised', 'neutral'] as const;

// Expressions §5.6 already carries; every other expression of a model is an extra value.
const CORE_EXPRESSIONS = new Set(
  [...VRM_EXPRESSIONS, 'blink', 'blinkLeft', 'blinkRight', 'lookUp', 'lookDown', 'lookLeft', 'lookRight'].map((n) => n.toLowerCase()),
);

/** The name a node has in the avatar file. GLTFLoader keeps it here when it had to change it. */
const fileName = (o: THREE.Object3D): string => (o.userData.name as string | undefined) ?? o.name;

interface ExtraBone {
  node: THREE.Object3D;
  /** Local rotation at rest. */
  rest: THREE.Quaternion;
  /** Rotation in avatar space at rest (§5.8: W). */
  w: THREE.Quaternion;
}

export class VrmAvatar implements Avatar {
  readonly object: THREE.Object3D;
  readonly type: string;
  readonly caps: ReadonlySet<DataType>;
  readonly extras: { bones: string[]; boneLevels: number[]; values: string[] };
  private readonly extraBones = new Map<string, ExtraBone>();
  /** Spring bone joints taken out while their bone is driven by the sender (§5.8). */
  private readonly parked = new Map<string, VRMSpringBoneJoint[]>();
  private drivenDecl: ExtraDecl | undefined;
  /** The last frame drove the 52 shapes. */
  private fullFace = false;
  readonly height: number;
  readonly thumbRest: ThumbRest;
  private readonly rest = new Map<VRMHumanBoneName, THREE.Quaternion>();
  private readonly hips: THREE.Object3D | null;
  private readonly hipsRestY: number;
  /** The model has one lid expression per eye; otherwise only the common `blink`. */
  private readonly lids: boolean;
  /**
   * VRM-Sync slot name → the model's expression of that name, compared without case.
   * VRM 0.x has no `surprised` preset; models that have one carry it as a custom
   * "Surprised".
   */
  private readonly expressions = new Map<string, string>();
  /** The model's expressions for the 52 weights of Perfect-Sync, if it has them all. */
  private readonly perfectSync: string[] | null;
  // A VRM 0.x model faces −Z, and three-vrm leaves its normalized rig in that space. The
  // model is turned half a turn about Y to face +Z (§3.2); a rotation given in avatar
  // space (§3.1) then has its X and Z components negated in the rig's space.
  private readonly xz: 1 | -1;

  private constructor(private readonly vrm: VRM) {
    this.xz = vrm.meta.metaVersion === '0' ? -1 : 1;
    this.type = vrm.meta.metaVersion === '0' ? 'vrm0' : 'vrm1';
    VRMUtils.rotateVRM0(vrm); // no effect on a VRM 1.0 model
    this.object = vrm.scene;
    const node = (name: VRMHumanBoneName) => vrm.humanoid.getNormalizedBoneNode(name);

    // What this model can show. Legs are required VRM bones; toes, fingers and expressions
    // are optional and differ from model to model. Fingers can be driven either way.
    const caps = new Set<DataType>(['bones', 'legs', 'root']);
    if (node(VRMHumanBoneName.LeftToes) && node(VRMHumanBoneName.RightToes)) caps.add('toes');
    if (node(VRMHumanBoneName.LeftIndexProximal)) caps.add('fingers').add('finger_bones');
    const em = vrm.expressionManager;
    if (em) caps.add('expressions');
    this.caps = caps;
    this.lids = !!em?.getExpression('blinkLeft') && !!em.getExpression('blinkRight');
    for (const e of em?.expressions ?? []) {
      const slot = VRM_EXPRESSIONS.find((name) => name.toLowerCase() === e.expressionName.toLowerCase());
      if (slot && !this.expressions.has(slot)) this.expressions.set(slot, e.expressionName);
    }
    const shapes = BLENDSHAPE_NAMES.map((name) => em?.expressions.find((e) => e.expressionName.toLowerCase() === name.toLowerCase())?.expressionName);
    this.perfectSync = shapes.every((n) => n !== undefined) ? shapes : null;

    vrm.scene.updateMatrixWorld(true);
    this.height = (node(VRMHumanBoneName.Head)?.getWorldPosition(_v).y ?? 1.4) + 0.2;
    // The model stands on Y = 0 in its T-pose, so the rest height of the hips is its
    // standing hip height (§5.4).
    this.hips = node(VRMHumanBoneName.Hips);
    this.hipsRestY = this.hips?.position.y ?? 0;
    // The scene is not placed anywhere yet and faces +Z, so world positions are in avatar
    // space: the thumbs' resting directions are measured here for the axes rule (§5.5).
    this.thumbRest = measureThumbs((side) => {
      const from = vrm.humanoid.getRawBoneNode(`${side}ThumbMetacarpal` as VRMHumanBoneName);
      const to = vrm.humanoid.getRawBoneNode(`${side}ThumbDistal` as VRMHumanBoneName);
      if (!from || !to) return null;
      const d = to.getWorldPosition(new THREE.Vector3()).sub(from.getWorldPosition(_v));
      return [d.x, d.y, d.z];
    });
    // Record each driven bone's rest rotation once.
    for (const [, name] of VRM_BONE) {
      const node = vrm.humanoid.getNormalizedBoneNode(name);
      if (node) this.rest.set(name, node.quaternion.clone());
    }

    // Extras (§2.6): every bone of the file that is not a humanoid bone and has a name of
    // its own. The scene is not placed anywhere yet and faces +Z, so a world rotation
    // taken now is a rotation in avatar space.
    const humanoid = new Set<THREE.Object3D>();
    for (const name of Object.values(VRMHumanBoneName)) {
      const raw = vrm.humanoid.getRawBoneNode(name);
      if (raw) humanoid.add(raw);
    }
    const seen = new Map<string, number>();
    const bones: THREE.Object3D[] = [];
    vrm.scene.traverse((o) => {
      if (!(o as THREE.Bone).isBone) return;
      seen.set(fileName(o), (seen.get(fileName(o)) ?? 0) + 1);
      if (!humanoid.has(o)) bones.push(o);
    });
    const listed = new Set<THREE.Object3D>();
    const boneLevels: number[] = [];
    for (const o of bones) {
      // A name that is not unique in the file cannot be declared (§2.6).
      if (seen.get(fileName(o)) !== 1) continue;
      this.extraBones.set(fileName(o), { node: o, rest: o.quaternion.clone(), w: o.getWorldQuaternion(new THREE.Quaternion()) });
      let level = 0;
      for (let p = o.parent; p; p = p.parent) if (listed.has(p)) level++;
      listed.add(o);
      boneLevels.push(level);
    }
    this.extras = {
      bones: [...this.extraBones.keys()],
      boneLevels,
      values: (em?.expressions ?? []).map((e) => e.expressionName).filter((n) => !CORE_EXPRESSIONS.has(n.toLowerCase())),
    };
  }

  static async load(buffer: ArrayBuffer): Promise<VrmAvatar> {
    const loader = new GLTFLoader();
    loader.register((parser) => new VRMLoaderPlugin(parser));
    const gltf = await loader.parseAsync(buffer, '');
    const vrm = gltf.userData.vrm as VRM | undefined;
    if (!vrm) throw new Error('file is not a VRM');
    return new VrmAvatar(vrm);
  }

  applyPose(frame: Frame, smoothing: number, extra?: ExtraDecl): void {
    this.applyExtras(frame, smoothing, extra);
    for (const [bit, name] of VRM_BONE) {
      const node = this.vrm.humanoid.getNormalizedBoneNode(name);
      if (!node) continue;
      const rest = this.rest.get(name)!;
      if (frameQuat(frame, bit, _q)) _q.set(this.xz * _q.x, _q.y, this.xz * _q.z, _q.w).premultiply(rest);
      else _q.copy(rest);
      node.quaternion.slerp(_q, smoothing);
    }
    if (this.hips) {
      const hipsY = this.hipsRestY * hipsRatio(frame);
      this.hips.position.y += (hipsY - this.hips.position.y) * smoothing;
    }
    // §5.5. Normalized finger bones rest at identity, so the rotations are set directly,
    // converted like every other bone on a rig that faces −Z (§3.2).
    if (this.caps.has('fingers')) {
      for (const [bone, q] of handJoints(frame, this.thumbRest)) {
        const node = this.vrm.humanoid.getNormalizedBoneNode(bone as VRMHumanBoneName);
        node?.quaternion.slerp(_q.set(this.xz * q.x, q.y, this.xz * q.z, q.w), smoothing);
      }
    }
    this.applyFace(frame, smoothing);
  }

  // §5.8. A declared extra bone is set from the frame and taken away from the spring
  // bones; a bone that is no longer declared goes back to them.
  private applyExtras(frame: Frame, smoothing: number, decl?: ExtraDecl): void {
    if (decl !== this.drivenDecl) {
      this.drivenDecl = decl;
      const declared = new Set(decl?.bones);
      const springs = this.vrm.springBoneManager;
      for (const [name, joints] of this.parked) {
        if (declared.has(name)) continue;
        for (const j of joints) springs?.addJoint(j);
        this.parked.delete(name);
      }
      for (const joint of [...(springs?.joints ?? [])]) {
        const name = fileName(joint.bone);
        if (!declared.has(name)) continue;
        springs!.deleteJoint(joint);
        this.parked.set(name, [...(this.parked.get(name) ?? []), joint]);
      }
    }
    if (!decl) return;
    decl.bones.forEach((name, i) => {
      const bone = this.extraBones.get(name);
      if (!bone) return;
      const q = frame.extra?.bones[i];
      // q_node = q_rest · W⁻¹ · q · W; no block in the frame → the rest rotation.
      _q.copy(bone.rest);
      if (q) _q.multiply(_w.copy(bone.w).invert()).multiply(_w.set(q.x, q.y, q.z, q.w)).multiply(bone.w);
      bone.node.quaternion.slerp(_q, smoothing);
    });
    const em = this.vrm.expressionManager;
    decl.values.forEach((name, i) => {
      // An `app:` value is not avatar data (§2.6).
      if (!em || name.startsWith('app:') || !em.getExpression(name)) return;
      const now = em.getValue(name) ?? 0;
      em.setValue(name, now + ((frame.extra?.values[i] ?? 0) / 255 - now) * smoothing);
    });
  }

  // §5.6. A model's tongue expression is not set here: it is an extra value (applyExtras).
  private applyFace(frame: Frame, smoothing: number): void {
    const em = this.vrm.expressionManager;
    if (!em) return;
    const ease = (name: string, target: number) => {
      const now = em.getValue(name) ?? 0;
      em.setValue(name, now + (target - now) * smoothing);
    };
    // With all 52 shapes on the model, a Perfect-Sync face needs no preset.
    const full = this.perfectSync !== null && frame.expressions?.perfectSync === true;
    if (full) this.perfectSync!.forEach((name, i) => ease(name, frame.expressions!.weights[i] / 255));
    else if (this.fullFace) for (const name of this.perfectSync!) em.setValue(name, 0);
    this.fullFace = full;
    const preset = (index: number) => (full ? 0 : slot(frame, index));
    const left = preset(SLOT.blinkLeft);
    const right = preset(SLOT.blinkRight);
    if (this.lids) {
      ease('blinkLeft', left);
      ease('blinkRight', right);
    } else {
      ease('blink', Math.max(left, right));
    }
    for (const [name, own] of this.expressions) ease(own, preset(SLOT[name as (typeof VRM_EXPRESSIONS)[number]]));

    // three-vrm takes gaze in degrees: yaw positive to the avatar's left as in §5.6, but
    // pitch positive downward, the opposite of §5.6.
    const lookAt = this.vrm.lookAt;
    if (lookAt) {
      const [yaw, pitch] = gaze(frame);
      lookAt.yaw += (yaw - lookAt.yaw) * smoothing;
      lookAt.pitch += (-pitch - lookAt.pitch) * smoothing;
    }
  }

  update(deltaSec: number): void {
    this.vrm.update(deltaSec);
  }

  dispose(): void {
    this.object.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose?.();
      const m = mesh.material;
      if (Array.isArray(m)) m.forEach((x) => x.dispose());
      else m?.dispose?.();
    });
  }
}
