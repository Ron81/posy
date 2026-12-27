// The performer's full performance as a Posy Frame: body, hands and face of the pose
// from poses.ts. It is a frame for the performer's own avatar, not one that is encoded. The sender cuts this down to what it declared (declare.ts) before
// encoding.
//
// Nothing moves here on its own account except what a person does without meaning to:
// the eyes blink, and they follow the head when it looks around.
import { VERSION, type Frame } from 'posy';
import { SLOT } from './bones.ts';
import type { BodyPose } from './poses.ts';
import type { ExtraDecl } from './declare.ts';

/** The performer starts in the middle of a playspace six metres wide. */
export const PLAYSPACE = { playspace: { w: 1920, h: 1080 }, playspace_m: { w: 6 } };

let seq = 0;

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const u8 = (v: number) => Math.round(clamp(v, 0, 1) * 255);
const i8 = (v: number) => Math.round(clamp(v, -1, 1) * 127);

/**
 * Build the frame at time `tSec`. `seq` increments per call; `timestampMs` is the
 * demo clock in ms (kept < 2^32).
 */
export function poseAt(tSec: number, body: BodyPose): Frame {
  const face = body.face ?? {};
  const weights = new Uint8Array(13);

  // Blink: shut for a short window roughly every 4 s, unless the pose holds the lids.
  const natural = tSec % 4 < 0.15 ? 1 : 0;
  const [blinkLeft, blinkRight] = face.blink ?? [natural, natural];
  weights[SLOT.blinkLeft] = u8(blinkLeft);
  weights[SLOT.blinkRight] = u8(blinkRight);

  for (const [name, value] of Object.entries(face.shape ?? {})) weights[SLOT[name as keyof typeof SLOT]] = u8(value);

  // Gaze: ±45° over the i8 range (§5.6). Without a pose value the eyes lead the slow
  // look-around of the head (same rhythm as `alive` in poses.ts).
  const [yaw, pitch] = face.gaze ?? [8 * Math.sin(tSec * 0.1 * 2 * Math.PI), 0];

  return {
    version: VERSION,
    seq: seq++ & 0xffff,
    timestampMs: Math.floor(tSec * 1000) >>> 0,
    bones: body.joints ? new Map([...body.bones, ...body.joints]) : body.bones,
    root: {
      x: Math.round((body.place[0] / PLAYSPACE.playspace_m.w + 0.5) * 65535),
      y: 0x8000,
      z: Math.round(body.place[1] * 1000), // millimetres, larger = further from the viewer (§5.4)
      h: body.h,
    },
    // A pose given joint by joint carries no block: a frame has one or the other (§5.5).
    fingers: body.joints ? undefined : body.fingers,
    expressions: { perfectSync: false, weights, gazeYaw: i8(yaw / 45), gazePitch: i8(pitch / 45) },
  };
}

/**
 * A sender-side animation for declared extras (spec §5.8): every extra bone swings, the
 * even ones sideways about Z and the odd ones forward about X, each a little out of step;
 * every value rises and falls. It stands for whatever drives them in a real sender: an
 * animation clip, a trigger, a mechanism. Nothing here knows what the names mean.
 */
export function extrasAt(tSec: number, decl: ExtraDecl): Frame['extra'] {
  if (decl.bones.length + decl.values.length === 0) return undefined;
  const bones = decl.bones.map((_, i) => {
    const half = (25 * Math.sin(2 * Math.PI * 0.8 * tSec + i * 0.9) * Math.PI) / 360;
    return i % 2 === 0 ? { x: 0, y: 0, z: Math.sin(half), w: Math.cos(half) } : { x: Math.sin(half), y: 0, z: 0, w: Math.cos(half) };
  });
  const values = Uint8Array.from(decl.values, (_, i) => Math.round(127.5 * (1 + Math.sin(2 * Math.PI * 0.3 * tSec + i))));
  return { bones, values };
}
