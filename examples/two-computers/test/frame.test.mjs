// Frame check of the pose relay (specification 1.2), against frames made by the reference codec.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encode } from "posy-protocol";
import { BONE_MASK, FLAG, checkFrame, expectedFrameLength, grantOf, validateDeclaration } from "../src/wire.ts";

const Q = { x: 0, y: 0, z: 0, w: 1 };
const HANDS = { curl: [0, 0, 0, 0, 0], splay: [0, 0, 0, 0, 0], thumbOpposition: 0 };
const frame = (over = {}) => encode({ version: 3, seq: 1, timestampMs: 1000, bones: new Map([[0, Q], [4, Q], [5, Q]]), ...over });
const ALL = grantOf(["bones", "legs", "toes", "root", "fingers", "expressions", "perfect_sync"]);

test("a declaration is checked for what each type requires; a type the relay does not know is left out", () => {
  assert.equal(validateDeclaration(["bones", "legs"], undefined).ok, true);
  assert.equal(validateDeclaration([], undefined).ok, true); // a watcher
  for (const bad of [["legs"], ["bones", "toes"], ["perfect_sync"], [3], "bones"]) {
    assert.equal(validateDeclaration(bad, undefined).ok, false, JSON.stringify(bad));
  }
  // "tongue" was a type until 1.4.1; "wings" is no type at all. Neither is granted, the rest is (2.7).
  assert.deepEqual(validateDeclaration(["bones", "tongue", "wings", "expressions"], undefined), { ok: true, sends: ["bones", "expressions"] });
  // Extras without proper lists are not granted, and the rest stands (2.6).
  for (const lists of [undefined, { bones: [], values: [] }, { bones: ["a", "a"], values: [] }, { bones: ["a"] }]) {
    assert.deepEqual(validateDeclaration(["bones", "extra"], lists), { ok: true, sends: ["bones"] });
  }
  const withExtra = validateDeclaration(["bones", "extra"], { bones: ["tail.001"], values: ["blush"] });
  assert.equal(withExtra.ok, true);
  assert.equal(withExtra.extra.since, 0);
});

test("the grant is the header mask and flags of the granted types", () => {
  const g = grantOf(["bones", "legs", "root", "expressions"]);
  assert.equal(g.boneMask, (BONE_MASK.bones | BONE_MASK.legs) >>> 0);
  assert.equal(g.flags, FLAG.HAS_ROOT | FLAG.HAS_EXPRESSIONS);
});

test("frames of the reference codec pass, with every block", () => {
  assert.equal(checkFrame(frame(), ALL), "ok");
  const full = frame({
    bones: new Map(Array.from({ length: 25 }, (_, i) => [i, Q])),
    root: { x: 100, y: 200, z: -5, h: 32768 },
    fingers: { left: HANDS, right: HANDS },
    expressions: { perfectSync: false, weights: new Uint8Array(13), gazeYaw: 0, gazePitch: 0 },
  });
  assert.equal(full.length, 16 + 100 + 8 + 24 + 15); // VRM-Sync: 13 presets and the gaze, since 1.4.3
  assert.equal(checkFrame(full, ALL), "ok");
  const perfect = frame({ expressions: { perfectSync: true, weights: new Uint8Array(52), gazeYaw: 0, gazePitch: 0 } });
  assert.equal(checkFrame(perfect, ALL), "ok");
});

test("wrong length, wrong major version and finger-bone bits are malformed", () => {
  const f = frame();
  assert.equal(checkFrame(f.subarray(0, f.length - 1), ALL), "malformed");
  assert.equal(checkFrame(new Uint8Array([...f, 0]), ALL), "malformed");
  assert.equal(checkFrame(f.subarray(0, 10), ALL), "malformed");
  const v2 = Uint8Array.from(f); v2[0] = 0x13;
  assert.equal(checkFrame(v2, ALL), "malformed");
  const minor = Uint8Array.from(f); minor[0] = 9; // any 1.x minor revision is accepted
  assert.equal(checkFrame(minor, ALL), "ok");
});

test("finger bones are a type of their own: granted or refused, and never beside the finger block", () => {
  const f = frame();
  // set mask bit 30 (a finger bone) and add the quaternion the length formula then expects
  const finger = new Uint8Array(f.length + 4); finger.set(f); finger[11] |= 0x40;
  const joints = grantOf(["bones", "finger_bones", "expressions"]);
  assert.equal(checkFrame(finger, joints), "ok");
  assert.equal(checkFrame(finger, ALL), "unauthorized"); // ALL grants the block, not the joints
  const high = new Uint8Array(f.length + 4); high.set(f); high[14] |= 0x40; // mask bit 54, the last finger bone
  assert.equal(checkFrame(high, joints), "ok");
  assert.equal(checkFrame(high, grantOf(["bones"])), "unauthorized");
  // the block and a finger bone in one frame: a broken frame, whatever is granted
  const both = frame({ fingers: { left: HANDS, right: HANDS } }), mixed = new Uint8Array(both.length + 4);
  mixed.set(both); mixed[11] |= 0x40;
  assert.equal(checkFrame(mixed, ALL), "malformed");
  assert.equal(validateDeclaration(["bones", "fingers", "finger_bones"]).ok, false);
  assert.equal(validateDeclaration(["finger_bones"]).ok, false);
  assert.deepEqual(validateDeclaration(["finger_bones", "bones"]), { ok: true, sends: ["bones", "finger_bones"] });
});

test("a reserved flag bit is passed; a mask bit that belongs to no type is refused", () => {
  const f = frame();
  const reservedFlag = Uint8Array.from(f); reservedFlag[1] |= 0x80;
  assert.equal(checkFrame(reservedFlag, ALL), "ok");
  for (const [byte, bit] of [[15, 0x80], [14, 0x80]]) { // mask bits 63 and 55
    const reservedBone = new Uint8Array(f.length + 4); reservedBone.set(f); reservedBone[byte] |= bit;
    assert.equal(checkFrame(reservedBone, ALL), "malformed");
    assert.equal(checkFrame(reservedBone, grantOf(["bones", "finger_bones"])), "malformed");
  }
});

test("a type outside the grant is unauthorized, not malformed", () => {
  const faceOnly = grantOf(["bones", "expressions"]);
  assert.equal(checkFrame(frame(), faceOnly), "ok");
  assert.equal(checkFrame(frame({ bones: new Map([[0, Q], [9, Q]]) }), faceOnly), "unauthorized"); // a leg bone
  assert.equal(checkFrame(frame({ root: { x: 1, y: 1, z: 0, h: 32768 } }), faceOnly), "unauthorized");
  assert.equal(checkFrame(frame({ fingers: { left: HANDS, right: HANDS } }), faceOnly), "unauthorized");
  assert.equal(checkFrame(frame(), grantOf([])), "unauthorized"); // a watcher sends nothing
});

test("declared extras set the length of the extras block", () => {
  const extra = { bones: ["ear.L", "ear.R"], values: ["blush", "tailWag", "app:x"] };
  const g = grantOf(["bones", "extra"], extra);
  const f = frame({ extra: { bones: [Q, Q], values: new Uint8Array(3) } });
  assert.equal(f.length, expectedFrameLength(f[1], 0b110001, 0, 2, 3));
  assert.equal(checkFrame(f, g), "ok");
  assert.equal(checkFrame(f, grantOf(["bones", "extra"], { bones: ["ear.L"], values: [] })), "malformed");
  assert.equal(checkFrame(f, grantOf(["bones"])), "unauthorized"); // a block that was not granted (1.2)
});
