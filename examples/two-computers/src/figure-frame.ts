// The robot of the loopback demo is moved by a frame; the receiver hands out a pose: every bone
// by its name, already interpolated. This puts the one into the form of the other.
import { type Frame, VERSION } from "posy-protocol";
import { BODY_BONES, FINGER_BIT, FINGER_BONES, STANDARD_EXPRESSIONS, type Pose } from "./receive.ts";

const DEGREES_45 = Math.PI / 4;

export function frameOf(pose: Pose, values: readonly string[]): Frame {
  const bones: Frame["bones"] = new Map();
  BODY_BONES.forEach((name, bit) => bones.set(bit, pose.bones[name]!));
  FINGER_BONES.forEach((name, i) => bones.set(FINGER_BIT + i, pose.bones[name]!));
  return {
    version: VERSION, seq: 0, timestampMs: 0, bones,
    root: { x: 0, y: 0, z: 0, h: Math.round((pose.root?.h ?? 1) * 32768) }, // the place is set by the page
    expressions: {
      perfectSync: false,
      weights: Uint8Array.from(STANDARD_EXPRESSIONS, (name) => Math.round((pose.expressions?.[name] ?? 0) * 255)),
      gazeYaw: Math.round(((pose.gaze?.yaw ?? 0) / DEGREES_45) * 127),
      gazePitch: Math.round(((pose.gaze?.pitch ?? 0) / DEGREES_45) * 127),
    },
    extra: { bones: [], values: Uint8Array.from(values, (name) => Math.round((pose.values?.[name] ?? 0) * 255)) },
  };
}
