// Receive side of the pose protocol: from a decoded frame to a complete avatar pose, and the
// buffer that plays poses out smoothly. Pure code with no library behind it, so it runs in
// tests without a browser. Section numbers refer to the Posy Protocol specification 1.5.
//
// Everything here is in the protocol's avatar space: right-handed, Y up, the avatar faces +Z,
// +X is the avatar's left, and every bone is at identity in the T-pose (3.1).
//
// Not done: playout timed by the peer's audio clock (8.4), which needs a voice.

import { BODY_BONES, FINGERS, FINGER_BONES, jointsOf } from "./bones.ts";
import { type Frame, BLENDSHAPE_NAMES } from "posy-protocol";
import { conjugate, fromUnitVectors, rotationY, toEulerYZX, v3 } from "./math.ts";

export { BODY_BONES, FINGERS, FINGER_BONES };
export interface Q { x: number; y: number; z: number; w: number }
const ID: Q = { x: 0, y: 0, z: 0, w: 1 };
const DEG = Math.PI / 180;

/** The bit of the first finger bone. */
export const FINGER_BIT = 25;

/** The slot names of the compact expression tier (5.6): "VRM-Sync", the 13 VRM presets. A tongue travels as a declared extras value (2.6). */
export const STANDARD_EXPRESSIONS = [
  "blinkLeft", "blinkRight", "aa", "ih", "ou", "ee", "oh", "happy", "angry", "sad", "relaxed", "surprised", "neutral",
] as const;

/** Rest rotation of a bone that is not sent (3.3): identity, except the arms, which hang. */
export const REST: Record<string, Q> = {
  leftUpperArm: { x: 0, y: 0, z: -0.573576, w: 0.819152 },
  rightUpperArm: { x: 0, y: 0, z: 0.573576, w: 0.819152 },
  leftLowerArm: { x: 0, y: -0.087156, z: 0, w: 0.996195 },
  rightLowerArm: { x: 0, y: 0.087156, z: 0, w: 0.996195 },
};
/**
 * A resting upper arm that hangs down whatever the body above it does: the rest of 3.3, but against the shoulder's turn about the vertical alone, so
 * that a body leaning forward does not lift its hanging arms toward the camera. `shoulder` is
 * the shoulder bone's rotation in avatar space, the whole chain from the hips multiplied in.
 */
export function hangingArm(side: "left" | "right", shoulder: Q): Q {
  return multiply(conjugate(shoulder), multiply(rotationY(toEulerYZX(shoulder).y), REST[side + "UpperArm"]!));
}

/** Rest hand when a frame has no finger block (5.5). */
const REST_HAND = { curl: [40, 50, 60, 70, 80], splay: [0, 0, 0, 0, 0], thumbOpposition: 40 };

export interface Pose {
  timestampMs: number;
  /** Local rotation of every humanoid bone, fingers included; absent bones at their rest. */
  bones: Record<string, Q>;
  /** Expression weights 0–1 by name, or null when the frame has no expression block. */
  expressions: Record<string, number> | null;
  perfectSync: boolean;
  /** Eye direction in radians: yaw positive toward the avatar's left, pitch positive up. */
  gaze: { yaw: number; pitch: number } | null;
  /** Room position 0–1, depth in metres, hips height as a share of the standing height. */
  root: { x: number; y: number; z: number; h: number } | null;
  /**
   * Declared extras values 0–1 by the name they have in the sender's avatar file (2.6, 5.8):
   * every declared value, at 0 in a frame without the extras block. Names beginning with
   * `app:` are left out; they mean nothing to an avatar.
   */
  values?: Record<string, number>;
  /**
   * Declared extra bones by the name they have in the sender's avatar file (2.6, 5.8): each
   * one's local rotation from its rest in the avatar file, in avatar axes; every declared bone,
   * at identity in a frame without the extras block.
   */
  extraBones?: Record<string, Q>;
  /** The bones the frame carried, by name; absent for a pose that comes from no frame. The others are at their rest. */
  sent?: ReadonlySet<string>;
}

/** Every bone at identity: the T-pose (3.1). */
export const T_POSE: Pose = {
  timestampMs: 0, expressions: null, perfectSync: false, gaze: null, root: null,
  bones: Object.fromEntries([...BODY_BONES, ...FINGER_BONES].map((n) => [n, ID])),
};

/** The names of a declaration's extras, in the order of the block (2.6). */
export interface ExtraNames { bones?: readonly string[]; values?: readonly string[] }

// ---- small quaternion helpers -----------------------------------------------------------

const axisAngle = (ax: "x" | "y" | "z", angle: number): Q => {
  const s = Math.sin(angle / 2);
  return { x: ax === "x" ? s : 0, y: ax === "y" ? s : 0, z: ax === "z" ? s : 0, w: Math.cos(angle / 2) };
};
export function multiply(a: Q, b: Q): Q {
  return {
    x: a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
    y: a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
    z: a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
    w: a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z,
  };
}
export function slerp(a: Q, b: Q, t: number): Q {
  let dot = a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w;
  const sign = dot < 0 ? -1 : 1;
  dot *= sign;
  let wa = 1 - t, wb = t;
  if (dot < 0.9995) {
    const theta = Math.acos(dot), s = Math.sin(theta);
    wa = Math.sin((1 - t) * theta) / s; wb = Math.sin(t * theta) / s;
  }
  wb *= sign;
  const q = { x: a.x * wa + b.x * wb, y: a.y * wa + b.y * wb, z: a.z * wa + b.z * wb, w: a.w * wa + b.w * wb };
  const n = Math.hypot(q.x, q.y, q.z, q.w) || 1;
  return { x: q.x / n, y: q.y / n, z: q.z / n, w: q.w / n };
}

// ---- fingers (5.5) ----------------------------------------------------------------------

interface Hand { curl: readonly number[]; splay: readonly number[]; thumbOpposition: number }

/**
 * How the finger block is read, as Posy 1.4.5 defines it (5.5): a finger's
 * splay byte ±127 is ±30° (was ±15°); the thumb's splay byte ±127 is ±90° on its metacarpal (was
 * ±15° on the proximal), and its opposition 0–60° toward the palm comes with the same angle of
 * roll about the thumb's own axis, so that its pad turns toward the fingers.
 */
export const FINGER_SPLAY_DEG = 30, THUMB_SPLAY_DEG = 90, THUMB_OPPOSITION_DEG = 60;

/**
 * How the thumb's splay is spread over its metacarpal, proximal and distal joint (5.5),
 * measured on three hands of two people: of a sideways turn the knuckle takes
 * 41–47 %, base joint and tip joint the rest, about 30 : 45 : 25. Only an outward splay is spread:
 * on the two outer joints it acts about the same axis as the curl, which cannot bend them
 * outward. An inward splay stays wholly on the metacarpal; the curl already
 * bends the outer joints inward, so the inward shapes keep their bytes.
 */
const OUTWARD_SPLIT = [0.3, 0.45, 0.25] as const, INWARD_SPLIT = [1, 0, 0] as const;
/** The shares of a splay of `splayDeg` (outward positive) on the thumb's three joints. */
export const thumbSplit = (splayDeg: number): readonly [number, number, number] => (splayDeg > 0 ? OUTWARD_SPLIT : INWARD_SPLIT);

/** A rotation by `angle` about `axis`, which need not be of unit length. */
function about(axis: [number, number, number], angle: number): Q {
  const n = Math.hypot(...axis), s = Math.sin(angle / 2) / n;
  return { x: axis[0] * s, y: axis[1] * s, z: axis[2] * s, w: Math.cos(angle / 2) };
}

/**
 * The thumb's metacarpal from its splay and opposition, degrees: `q_splay · q_opposition · q_roll`
 * on the reference hand's axes, fixed at 45°; an avatar whose thumb rests turned takes them over
 * by the axes rule (`ThumbTurns`). The right hand is the mirror of the left: (x, y, z, w) becomes
 * (x, −y, −z, w).
 */
export function thumbMetacarpal(side: "left" | "right", splayDeg: number, oppositionDeg: number): Q {
  const s = splayDeg * DEG, o = oppositionDeg * DEG;
  const left = multiply(multiply(about([0, 1, 0], -s), about([1, 0, -1], o)), about([1, 0, 1], -o));
  return side === "left" ? left : { x: left.x, y: -left.y, z: -left.z, w: left.w };
}

/**
 * The axes rule: the
 * thumb's axes taken from the avatar's own resting thumb, measured once at load in the T-pose,
 * as 3.2 measures the arm turn. Each thumb joint gets a rest turn, applied before what the bytes
 * say. With T the turns up to a joint (T0 the metacarpal's, T1 = T0 · proximal turn, T2 = T1 ·
 * distal turn), the metacarpal is `q_splay · q_opposition · q_roll · T0` and each outer joint
 * `T(before)⁻¹ · curl · T(own)`: its curl taken over into the avatar's turned frame, so that every
 * thumb segment points where the reference's does. The rule is "direction only": the thumb's
 * overall direction turned onto the reference hand's (`thumbRestTurn`; the outer turns identity),
 * for sender and receiver alike; the sender makes the block with the inverse. Joint by joint, the thumb's bones are the avatar's own and
 * take no rest turn.
 */
export interface ThumbTurns { metacarpal: Q; proximal: Q; distal: Q }
export interface ThumbRest { left: ThumbTurns; right: ThumbTurns }

/** The reference hand's resting thumb: 45° between the arm's axis and forward, in the palm's plane. */
const referenceThumb = (side: "left" | "right") => v3(side === "left" ? Math.SQRT1_2 : -Math.SQRT1_2, 0, Math.SQRT1_2);
const unit = (v: [number, number, number]) => { const n = Math.hypot(...v); return n < 1e-9 ? null : v3(v[0] / n, v[1] / n, v[2] / n); };

/** The turn of a thumb whose resting direction (metacarpal joint to distal joint, avatar space) goes onto the reference's; identity when there is none. */
export function thumbRestTurn(side: "left" | "right", resting: [number, number, number] | null): Q {
  const u = resting && unit(resting);
  return u ? fromUnitVectors(u, referenceThumb(side)) : ID;
}

/** The fifteen finger-bone rotations of one hand from curl, splay and thumb opposition; `thumbRest`: the avatar's for the axes rule (`ThumbTurns`), none for the reference hand. */
export function fingerRotations(side: "left" | "right", hand: Hand, thumbRest?: ThumbTurns): Record<string, Q> {
  const s = side === "left" ? 1 : -1;
  const out: Record<string, Q> = {};
  FINGERS.forEach((finger, i) => {
    const curl = Math.min(Math.max(hand.curl[i] ?? 0, 0), 255) / 255;
    const byte = Math.min(Math.max(hand.splay[i] ?? 0, -127), 127) / 127;
    const [first, second, third] = jointsOf(finger);
    if (finger === "Thumb") {
      // Opposition and the splay's first share on the metacarpal; curl, less the splay's other shares, about Y on the two outer joints.
      const opposition = (Math.min(Math.max(hand.thumbOpposition, 0), 255) / 255) * THUMB_OPPOSITION_DEG;
      const splay = byte * THUMB_SPLAY_DEG, [toBase, toProx, toDist] = thumbSplit(splay);
      const base = thumbMetacarpal(side, toBase * splay, opposition);
      const prox = axisAngle("y", s * (curl * 60 - toProx * splay) * DEG), dist = axisAngle("y", s * (curl * 80 - toDist * splay) * DEG);
      if (thumbRest) {
        const t0 = thumbRest.metacarpal, t1 = multiply(t0, thumbRest.proximal), t2 = multiply(t1, thumbRest.distal);
        out[side + "Thumb" + first] = multiply(base, t0);
        out[side + "Thumb" + second] = multiply(multiply(conjugate(t0), prox), t1);
        out[side + "Thumb" + third] = multiply(multiply(conjugate(t1), dist), t2);
      } else {
        out[side + "Thumb" + first] = base;
        out[side + "Thumb" + second] = prox;
        out[side + "Thumb" + third] = dist;
      }
    } else {
      // Splay about Y on the proximal bone; positive opens toward the thumb side.
      const qSplay = axisAngle("y", -s * byte * FINGER_SPLAY_DEG * DEG);
      // Curl about Z, fingertips toward the palm; the proximal bone also carries the splay.
      out[side + finger + first] = multiply(qSplay, axisAngle("z", -s * curl * 90 * DEG));
      out[side + finger + second] = axisAngle("z", -s * curl * 110 * DEG);
      out[side + finger + third] = axisAngle("z", -s * curl * 70 * DEG);
    }
  });
  return out;
}

// ---- frame -> pose ----------------------------------------------------------------------

/**
 * A decoded frame as a complete pose: absent bones at rest, fingers synthesised from the finger
 * block, or taken joint by joint where the sender sends finger bones (4, 5.5). A finger bone
 * that is not in a frame rests like an untracked hand, not flat. `extra` names the declared
 * extras that apply to the frame. `thumbRest`: the avatar's resting thumbs for the axes rule
 * (`ThumbTurns`); without it the thumbs keep the reference hand's axes.
 */
export function poseFromFrame(frame: Frame, extra: ExtraNames = {}, thumbRest?: ThumbRest): Pose {
  const values = extra.values ?? [], extraBones = extra.bones ?? [];
  const bones: Record<string, Q> = {};
  BODY_BONES.forEach((name, bit) => { bones[name] = frame.bones.get(bit) ?? REST[name] ?? ID; });
  // An arm not sent hangs down, not along a body that leans.
  const trunk = multiply(multiply(multiply(bones.hips!, bones.spine!), bones.chest!), bones.upperChest!);
  for (const side of ["left", "right"] as const) {
    if (!frame.bones.has(BODY_BONES.indexOf(`${side}UpperArm`))) bones[side + "UpperArm"] = hangingArm(side, multiply(trunk, bones[side + "Shoulder"]!));
  }
  Object.assign(bones, fingerRotations("left", frame.fingers?.left ?? REST_HAND, thumbRest?.left), fingerRotations("right", frame.fingers?.right ?? REST_HAND, thumbRest?.right));
  FINGER_BONES.forEach((name, i) => { const q = frame.bones.get(FINGER_BIT + i); if (q) bones[name] = q; });

  let expressions: Pose["expressions"] = null, gaze: Pose["gaze"] = null, perfectSync = false;
  if (frame.expressions) {
    const e = frame.expressions;
    perfectSync = e.perfectSync;
    expressions = {};
    if (!perfectSync) {
      STANDARD_EXPRESSIONS.forEach((name, i) => { expressions![name] = (e.weights[i] ?? 0) / 255; });
    } else {
      // The larger tier: the 52 shapes by their names.
      e.weights.forEach((v, i) => { const name = BLENDSHAPE_NAMES[i]; if (name) expressions![name] = v / 255; });
    }
    const angle = (v: number): number => (Math.max(v, -127) / 127) * 45 * DEG;
    gaze = { yaw: angle(e.gazeYaw), pitch: angle(e.gazePitch) };
  }
  const root = frame.root ? { x: frame.root.x / 65535, y: frame.root.y / 65535, z: frame.root.z / 1000, h: frame.root.h / 32768 } : null;
  const sent = new Set<string>();
  for (const bit of frame.bones.keys()) sent.add(bit < FINGER_BIT ? BODY_BONES[bit]! : FINGER_BONES[bit - FINGER_BIT]!);
  const pose: Pose = { timestampMs: frame.timestampMs, bones, expressions, perfectSync, gaze, root, sent };
  if (values.length) {
    pose.values = Object.create(null) as Record<string, number>; // names from a peer: "__proto__" is a name like any other
    values.forEach((name, i) => { if (!name.startsWith("app:")) pose.values![name] = (frame.extra?.values[i] ?? 0) / 255; });
  }
  if (extraBones.length) {
    pose.extraBones = Object.create(null) as Record<string, Q>;
    extraBones.forEach((name, i) => { pose.extraBones![name] = frame.extra?.bones[i] ?? ID; });
  }
  return pose;
}

const mix = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Between two poses (8.2): rotations by slerp, everything else linearly. */
export function interpolate(a: Pose, b: Pose, t: number, beyond = false): Pose {
  if (t <= 0) return a;
  if (t >= 1 && !beyond) return b;
  const bones: Record<string, Q> = {};
  for (const name in b.bones) bones[name] = slerp(a.bones[name] ?? b.bones[name]!, b.bones[name]!, t);
  let expressions: Pose["expressions"] = b.expressions;
  if (a.expressions && b.expressions && a.perfectSync === b.perfectSync) {
    expressions = {};
    for (const name in b.expressions) expressions[name] = mix(a.expressions[name] ?? 0, b.expressions[name]!, t);
  }
  let values = b.values;
  if (a.values && b.values) {
    values = Object.create(null) as Record<string, number>;
    for (const name in b.values) values[name] = mix(a.values[name] ?? 0, b.values[name]!, t);
  }
  let extraBones = b.extraBones;
  if (a.extraBones && b.extraBones) {
    extraBones = Object.create(null) as Record<string, Q>;
    for (const name in b.extraBones) extraBones[name] = slerp(a.extraBones[name] ?? b.extraBones[name]!, b.extraBones[name]!, t);
  }
  return {
    timestampMs: mix(a.timestampMs, b.timestampMs, t), bones, expressions, perfectSync: b.perfectSync,
    gaze: a.gaze && b.gaze ? { yaw: mix(a.gaze.yaw, b.gaze.yaw, t), pitch: mix(a.gaze.pitch, b.gaze.pitch, t) } : b.gaze,
    root: a.root && b.root ? { x: mix(a.root.x, b.root.x, t), y: mix(a.root.y, b.root.y, t), z: mix(a.root.z, b.root.z, t), h: mix(a.root.h, b.root.h, t) } : b.root,
    ...(values ? { values } : {}),
    ...(extraBones ? { extraBones } : {}),
    ...(b.sent ? { sent: b.sent } : {}),
  };
}

// ---- playout buffer (8.1, 8.2) ----------------------------------------------------------

export interface PlayoutTuning {
  /** How far behind the newest frame playout runs, milliseconds. Specification: 50–100. */
  delayMs: number;
  /**
   * A gap up to this long is bridged; past it the last pose is still held (a freeze) and the
   * person may have a problem, milliseconds. Frames again after a longer gap start a new
   * stream. Specification: 1500.
   */
  holdMs: number;
  /**
   * When the next frame is late, the last motion is carried on for at most 250 ms and fades out
   * with this half-life, milliseconds. Specification: about 150. 0 = stop dead at the last frame.
   */
  carryHalfLifeMs: number;
  /** When a person's stream ends (he is away, he left), his avatar eases to rest over this long, milliseconds. Not from the specification. */
  easeOutMs: number;
  /** When frames come back, the avatar blends into them over this long, milliseconds. Specification: 200. */
  blendInMs: number;
}
export const DEFAULT_PLAYOUT: PlayoutTuning = { delayMs: 100, holdMs: 1500, carryHalfLifeMs: 150, easeOutMs: 500, blendInMs: 200 };

export interface PlayoutStats { received: number; late: number; duplicate: number; lost: number }

const newer16 = (a: number, b: number): boolean => ((a - b) << 16) >> 16 > 0;

/** The last motion is carried on for this long, then the pose is held, milliseconds (8.3). */
const CARRY_MAX_MS = 250;

/** How long back the buffer looks for the fastest arrival when the frames keep coming late, milliseconds. */
const LATE_WINDOW_MS = 2000;
/** A frame with an old number, but this much newer than the newest one: its sender has started anew (5.7). */
const RESTART_MS = 1000;

/**
 * One peer's frames, in order, played out a little behind real time so that there are two
 * frames to interpolate between. Frame timestamps are the sender's session time; the buffer
 * learns the offset to the local clock from the fastest arrival it has seen.
 */
export class PlayoutBuffer {
  private frames: { seq: number; pose: Pose }[] = [];
  private offset: number | null = null;
  private releasedSeq: number | null = null;
  private lastSeq: number | null = null;
  /** The newest timestamp pushed: a frame far beyond it starts the stream anew. */
  private newest: number | null = null;
  /** Arrival offsets of the last two seconds, for a delay that has grown and stays. */
  private recent: { at: number; o: number }[] = [];
  readonly stats: PlayoutStats = { received: 0, late: 0, duplicate: 0, lost: 0 };
  /** Poses sampled, how many of them were past the newest frame (carried on or held), and how many found no frame at all. */
  readonly playback = { drawn: 0, beyond: 0, none: 0 };
  /** Position and hips height as last received: a frame without the root block leaves them as they are (5.4). */
  private root: Pose["root"] = null;
  /** Counts the streams: one more each time frames come again after a gap longer than the hold. */
  stream = 0;
  private tuning: PlayoutTuning;

  constructor(tuning: PlayoutTuning = DEFAULT_PLAYOUT) { this.tuning = tuning; }

  /** One frame; `extra` names the declared extras that apply to it, `thumbRest` is the avatar's (`poseFromFrame`). */
  push(frame: Frame, arrivalMs: number, extra: ExtraNames = {}, thumbRest?: ThumbRest): void {
    this.stats.received++;
    // Frames again after a pause longer than the hold (not wanted for a while, paused, a lost
    // connection): a new stream. Its numbers have moved on by any amount, so nothing old is
    // compared with it.
    // The same holds for a sender that has connected again and counts from another number (5.7).
    const ahead = this.newest === null ? 0 : (frame.timestampMs - this.newest) | 0;
    if (ahead > this.tuning.holdMs || (ahead > RESTART_MS && this.lastSeq !== null && !newer16(frame.seq, this.lastSeq))) {
      this.frames = []; this.offset = null; this.releasedSeq = null; this.lastSeq = null; this.recent = [];
      this.stream++;
    }
    if (this.releasedSeq !== null && !newer16(frame.seq, this.releasedSeq)) { this.stats.late++; return; }
    if (this.frames.some((f) => f.seq === frame.seq)) { this.stats.duplicate++; return; }
    if (this.lastSeq !== null && newer16(frame.seq, this.lastSeq)) this.stats.lost += ((frame.seq - this.lastSeq) & 0xffff) - 1;
    else if (this.lastSeq !== null && this.stats.lost > 0) this.stats.lost--; // it was only out of order
    if (this.lastSeq === null || newer16(frame.seq, this.lastSeq)) this.lastSeq = frame.seq;
    if (this.newest === null || ((frame.timestampMs - this.newest) | 0) > 0) this.newest = frame.timestampMs;
    const o = arrivalMs - frame.timestampMs;
    // The smallest offset seen is the frame that travelled fastest; let it drift up slowly so
    // a clock that runs apart is followed. A delay that has grown by more than the playout delay
    // and stays (a busy network) would leave every frame late: then the fastest arrival of the
    // last two seconds is taken at once.
    this.recent.push({ at: arrivalMs, o });
    while (this.recent[0]!.at < arrivalMs - LATE_WINDOW_MS) this.recent.shift();
    const fastest = Math.min(...this.recent.map((r) => r.o));
    if (this.offset !== null && arrivalMs - this.recent[0]!.at >= LATE_WINDOW_MS * 0.9 && fastest > this.offset + this.tuning.delayMs) this.offset = fastest;
    this.offset = this.offset === null ? o : Math.min(o, this.offset + 0.02);
    const pose = poseFromFrame(frame, extra, thumbRest);
    if (!pose.root) pose.root = this.root;
    else if (this.lastSeq === frame.seq) this.root = pose.root; // the newest frame, not one that comes late
    this.frames.push({ seq: frame.seq, pose });
    this.frames.sort((x, y) => (newer16(x.seq, y.seq) ? 1 : -1));
    if (this.frames.length > 32) this.frames.splice(0, this.frames.length - 32);
  }

  /**
   * The pose to show now; null only while there is no stream yet. Past the hold the last pose
   * is held (8.3): the avatar freezes, and `silentMs` says for how long.
   */
  sample(nowMs: number): Pose | null {
    if (this.offset === null || this.frames.length === 0) { this.playback.none++; return null; }
    return this.play(nowMs - this.offset - this.tuning.delayMs);
  }

  /** How far playout is past the newest frame, milliseconds: how long this stream has been silent. Null without a stream. */
  silentMs(nowMs: number): number | null {
    if (this.offset === null || this.newest === null) return null;
    return Math.max(0, nowMs - this.offset - this.tuning.delayMs - this.newest);
  }

  /** The pose at play time `play`, on the sender's clock. */
  private play(play: number): Pose {
    // Drop frames that are behind the pair in use, but keep the last two: when the next frame
    // is late, they give the motion to carry on.
    while (this.frames.length >= 3 && this.frames[1]!.pose.timestampMs <= play) this.releasedSeq = this.frames.shift()!.seq;
    const a = this.frames[0]!, b = this.frames[1];
    this.playback.drawn++;
    if (play > (b ?? a).pose.timestampMs) this.playback.beyond++;
    if (!b) {
      this.releasedSeq = a.seq;
      return a.pose;
    }
    const span = b.pose.timestampMs - a.pose.timestampMs;
    const over = play - b.pose.timestampMs;
    if (over <= 0 || span <= 0) return interpolate(a.pose, b.pose, span > 0 ? (play - a.pose.timestampMs) / span : 1);
    // Past the newest frame: the next one is late. The motion is carried on and slows down;
    // after 250 ms the pose it has reached is held, also past the hold (8.3).
    this.releasedSeq = b.seq;
    if (this.tuning.carryHalfLifeMs <= 0 || span > CARRY_MAX_MS) return b.pose;
    const tau = this.tuning.carryHalfLifeMs / Math.LN2;
    return interpolate(a.pose, b.pose, 1 + (tau * (1 - Math.exp(-Math.min(over, CARRY_MAX_MS) / tau))) / span, true);
  }
}

/**
 * `p` with what `like` has and `p` lacks, at its rest: a calm face, eyes ahead, the avatar on its
 * place (`place`, standing, no depth), extras at 0 and identity. Two poses filled from each other
 * blend in every part, not only in those both carry.
 */
function filledLike(p: Pose, like: Pose, place: { x: number; y: number } | null): Pose {
  const each = <T>(o: Record<string, unknown>, v: T): Record<string, T> => {
    const out = Object.create(null) as Record<string, T>; // names from a peer: "__proto__" is a name like any other
    for (const k in o) out[k] = v;
    return out;
  };
  return {
    ...p,
    expressions: p.expressions ?? (like.expressions ? each(like.expressions, 0) : null),
    perfectSync: p.expressions ? p.perfectSync : like.perfectSync,
    gaze: p.gaze ?? (like.gaze ? { yaw: 0, pitch: 0 } : null),
    root: p.root ?? (like.root && place ? { x: place.x, y: place.y, z: 0, h: 1 } : null),
    ...(like.values && !p.values ? { values: each(like.values, 0) } : {}),
    ...(like.extraBones && !p.extraBones ? { extraBones: each(like.extraBones, ID) } : {}),
  };
}

/**
 * What is drawn across the edges of a stream: when a person's stream ends (he is away, he no
 * longer sends), the avatar eases from where it was to rest; when frames come again, it blends
 * into them, also out of a freeze (8.3). Nothing snaps: not the body, the face, the eyes, the
 * place in the room or the extras.
 */
export class GapBlend {
  private shown: Pose | null = null;
  private live = false;
  private from: Pose | null = null;
  private since = 0;
  private stream = 0;
  private tuning: PlayoutTuning;

  constructor(tuning: PlayoutTuning = DEFAULT_PLAYOUT) { this.tuning = tuning; }

  /**
   * The pose to draw: `tracked` from the buffer, or null without a stream; `rest` is the
   * avatar's rest pose, `place` where it stands in the room without a root block. `stream` is
   * the buffer's count of streams: a new one after a freeze is blended into, too.
   */
  next(tracked: Pose | null, rest: Pose, nowMs: number, place: { x: number; y: number } | null = null, stream = 0): Pose {
    const live = tracked !== null;
    if ((live !== this.live || (live && stream !== this.stream)) && this.shown) { this.from = this.shown; this.since = nowMs; }
    this.live = live; this.stream = stream;
    const target = tracked ?? rest;
    let pose = target;
    if (this.from) {
      const t = (nowMs - this.since) / (live ? this.tuning.blendInMs : this.tuning.easeOutMs);
      if (t >= 1) this.from = null;
      else pose = interpolate(filledLike(this.from, target, place), filledLike(target, this.from, place), Math.max(t, 0));
    }
    return (this.shown = pose);
  }
}
