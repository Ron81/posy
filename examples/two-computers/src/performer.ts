// What this computer sends: a pose of the loopback demo, with the head and the eyes turned toward
// the mouse. A tracker would take this file's place; the rest does not care where a pose comes from.
import type { Frame } from "posy-protocol";
import { poseAt } from "../../loopback-demo/src/animator.ts";
import { TONGUE } from "../../loopback-demo/src/avatar.ts";
import { BIT } from "../../loopback-demo/src/bones.ts";
import { TRACKERS, crop, type DataType } from "../../loopback-demo/src/declare.ts";
import { REFERENCE_THUMBS } from "../../loopback-demo/src/hands.ts";
import { bodyPoseAt } from "../../loopback-demo/src/poses.ts";
import type { Declaration } from "./client.ts";
import { type Q, multiply } from "./receive.ts";

const SENDS = ["bones", "legs", "toes", "root", "fingers", "expressions"] as const satisfies readonly DataType[];

/** The robot shows all of it. Its tongue has no place in the face block and is a declared extra (2.6). */
export const DECLARATION: Declaration = { sends: [...SENDS, "extra"], extra: { bones: [], values: [TONGUE], since: 0 } };

/** How far the head turns when the mouse is at the edge, degrees; the eyes go as far again. */
const YAW = 35, PITCH = 20;
const NECK_SHARE = 0.4;

export interface Direction {
  /** The pose's id, or `group:<name>` for a group in turn. */
  pose: string;
  /** Where the mouse is, −1 … 1 to the right and down; null: the head follows the pose alone. */
  mouse: { x: number; y: number } | null;
  tongue: boolean;
}

/** A turn of the head: `yaw` to its left (the right of the screen), `pitch` down, degrees. */
function turn(yaw: number, pitch: number): Q {
  const y = (yaw * Math.PI) / 360, x = (pitch * Math.PI) / 360;
  return multiply({ x: 0, y: Math.sin(y), z: 0, w: Math.cos(y) }, { x: Math.sin(x), y: 0, z: 0, w: Math.cos(x) });
}

/** The performance at `seconds`, already cut down to what is declared. */
export function perform(seconds: number, { pose, mouse, tongue }: Direction): Frame {
  const body = bodyPoseAt(seconds, pose);
  const frame = crop(poseAt(seconds, body), TRACKERS[0]!, new Set<DataType>(SENDS), body.fingers, REFERENCE_THUMBS);
  if (mouse) {
    for (const [bit, share] of [[BIT.neck, NECK_SHARE], [BIT.head, 1 - NECK_SHARE]] as const) {
      const q = frame.bones.get(bit), t = turn(mouse.x * YAW * share, mouse.y * PITCH * share);
      frame.bones.set(bit, q ? multiply(t, q) : t);
    }
    frame.expressions!.gazeYaw = Math.round(mouse.x * (YAW / 45) * 127);
    frame.expressions!.gazePitch = Math.round(-mouse.y * (PITCH / 45) * 127);
  }
  frame.extra = { bones: [], values: Uint8Array.of(tongue ? 255 : 0) };
  return frame;
}
