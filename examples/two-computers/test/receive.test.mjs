// The receiver: frame to pose, playout, gaps.
import { test } from "node:test";
import assert from "node:assert/strict";
import { encode, decode } from "posy-protocol";
import { FINGER_BONES, GapBlend, PlayoutBuffer, fingerRotations, interpolate, multiply, poseFromFrame, slerp, thumbRestTurn } from "../src/receive.ts";

const DEG = Math.PI / 180;
const Q = { x: 0, y: 0, z: 0, w: 1 };
const rot = (ax, deg) => ({ x: 0, y: 0, z: 0, [ax]: Math.sin((deg * DEG) / 2), w: Math.cos((deg * DEG) / 2) });
const angle = (a, b) => 2 * Math.acos(Math.min(1, Math.abs(a.x * b.x + a.y * b.y + a.z * b.z + a.w * b.w))) / DEG;
const near = (a, b, tol = 0.6) => assert.ok(angle(a, b) < tol, `off by ${angle(a, b).toFixed(2)}°`);
const apply = (q, v) => { // rotate a vector
  const p = multiply(multiply(q, { x: v[0], y: v[1], z: v[2], w: 0 }), { x: -q.x, y: -q.y, z: -q.z, w: q.w });
  return [p.x, p.y, p.z];
};
const wire = (over = {}) => decode(encode({ version: 3, seq: 1, timestampMs: 1000, bones: new Map(), ...over }));

test("bones that are not sent rest: identity, and the arms hang", () => {
  const pose = poseFromFrame(wire({ bones: new Map([[5, rot("y", 30)]]) }));
  near(pose.bones.head, rot("y", 30));
  near(pose.bones.spine, Q);
  near(pose.bones.leftUpperArm, rot("z", -70));
  near(pose.bones.rightLowerArm, rot("y", 10));
  // the left arm points along +X in the T-pose; at rest it points down and a little outward
  const dir = apply(pose.bones.leftUpperArm, [1, 0, 0]);
  assert.ok(dir[1] < -0.9 && dir[0] > 0.3);
  assert.equal(Object.keys(pose.bones).length, 55);
});

test("a sent arm overrides its rest", () => {
  const pose = poseFromFrame(wire({ bones: new Map([[18, Q]]) }));
  near(pose.bones.leftUpperArm, Q);
});

test("fingers: curl bends toward the palm on both hands, by 90 / 110 / 70 degrees", () => {
  const flat = { curl: [0, 0, 0, 0, 0], splay: [0, 0, 0, 0, 0], thumbOpposition: 0 };
  for (const q of Object.values(fingerRotations("left", flat))) near(q, Q, 0.001);
  const fist = { ...flat, curl: [255, 255, 255, 255, 255] };
  for (const side of ["left", "right"]) {
    const r = fingerRotations(side, fist);
    assert.ok(Math.abs(angle(r[side + "IndexProximal"], Q) - 90) < 0.01);
    assert.ok(Math.abs(angle(r[side + "IndexIntermediate"], Q) - 110) < 0.01);
    assert.ok(Math.abs(angle(r[side + "LittleDistal"], Q) - 70) < 0.01);
    // the finger points away from the body along X; curled 90° it points down
    const tip = apply(r[side + "IndexProximal"], [side === "left" ? 1 : -1, 0, 0]);
    assert.ok(tip[1] < -0.99, side + " finger tip " + tip);
    // the thumb curls about Y, across the palm: its tip moves toward -X... for the left hand toward the fingers (+Z to +X)
    assert.ok(Math.abs(angle(r[side + "ThumbProximal"], Q) - 60) < 0.01);
    assert.ok(Math.abs(angle(r[side + "ThumbDistal"], Q) - 80) < 0.01);
    assert.ok(Math.abs(r[side + "ThumbDistal"].y) > 0.6 && Math.abs(r[side + "ThumbDistal"].z) < 1e-9);
  }
  const left = fingerRotations("left", fist), right = fingerRotations("right", fist);
  assert.ok(left.leftIndexProximal.z < 0 && right.rightIndexProximal.z > 0);
  assert.ok(left.leftThumbProximal.y > 0 && right.rightThumbProximal.y < 0);
});

test("fingers: splay sits on the proximal bone only, ±30°; the thumb's splay and opposition on its first bone", () => {
  const hand = { curl: [0, 0, 0, 0, 0], splay: [0, 127, 0, 0, 0], thumbOpposition: 0 };
  const r = fingerRotations("left", hand);
  near(r.leftIndexProximal, rot("y", -30), 0.01);
  near(r.leftIndexIntermediate, Q, 0.001);
  near(fingerRotations("right", hand).rightIndexProximal, rot("y", 30), 0.01);
  // splay and curl together: the finger curls in the plane it was splayed into
  const both = fingerRotations("left", { ...hand, curl: [0, 255, 0, 0, 0] }).leftIndexProximal;
  near(both, multiply(rot("y", -30), rot("z", -90)), 0.01);
  // The thumb: a full inward splay byte is 90° about Y on the metacarpal, and the proximal bone carries curl only.
  const thumb = fingerRotations("left", { ...hand, splay: [-127, 0, 0, 0, 0] });
  near(thumb.leftThumbMetacarpal, rot("y", 90), 0.01);
  near(thumb.leftThumbProximal, Q, 0.001);
  // The right hand mirrors the left: (x, y, z, w) to (x, −y, −z, w).
  const l = fingerRotations("left", { ...hand, splay: [60, 0, 0, 0, 0], thumbOpposition: 200 }).leftThumbMetacarpal;
  near(fingerRotations("right", { ...hand, splay: [60, 0, 0, 0, 0], thumbOpposition: 200 }).rightThumbMetacarpal, { x: l.x, y: -l.y, z: -l.z, w: l.w }, 1e-9);
});

test("a frame without a finger block gets the relaxed rest hand", () => {
  const pose = poseFromFrame(wire());
  assert.ok(Math.abs(angle(pose.bones.leftIndexProximal, Q) - (50 / 255) * 90) < 0.01);
  assert.ok(Math.abs(angle(pose.bones.rightLittleProximal, Q) - (80 / 255) * 90) < 0.01);
});

test("expressions, gaze and root come out in plain units", () => {
  const weights = new Uint8Array(13); weights[0] = 255; weights[2] = 128;
  const pose = poseFromFrame(wire({
    expressions: { perfectSync: false, weights, gazeYaw: 127, gazePitch: -64 },
    root: { x: 32768, y: 0, z: -1500, h: 16384 },
  }));
  assert.equal(pose.expressions.blinkLeft, 1);
  assert.ok(Math.abs(pose.expressions.aa - 128 / 255) < 1e-9);
  assert.ok(Math.abs(pose.gaze.yaw - 45 * DEG) < 1e-9 && pose.gaze.pitch < 0);
  assert.ok(Math.abs(pose.root.x - 0.5) < 1e-4 && pose.root.z === -1.5 && pose.root.h === 0.5);
  assert.equal(poseFromFrame(wire()).expressions, null);
});

test("declared extras values come out by their names; an app: name and a frame without the block as the spec has them", () => {
  const names = ["tongueOut", "app:confidence", "blush"];
  const bytes = encode({ version: 4, seq: 1, timestampMs: 1000, bones: new Map(), extra: { bones: [], values: Uint8Array.of(255, 7, 51) } });
  const pose = poseFromFrame(decode(bytes, { bones: 0, values: 3 }), { values: names });
  assert.deepEqual({ ...pose.values }, { tongueOut: 1, blush: 0.2 });
  assert.deepEqual({ ...poseFromFrame(wire(), { values: names }).values }, { tongueOut: 0, blush: 0 }, "no block: every value at 0");
  assert.equal(poseFromFrame(wire()).values, undefined, "nothing declared: no values");
  const half = interpolate(poseFromFrame(wire({ timestampMs: 0 }), { values: names }), pose, 0.5);
  assert.ok(Math.abs(half.values.tongueOut - 0.5) < 1e-9);
});

test("interpolation: halfway between two poses", () => {
  const a = poseFromFrame(wire({ timestampMs: 0, bones: new Map([[5, Q]]), root: { x: 0, y: 0, z: 0, h: 32768 } }));
  const b = poseFromFrame(wire({ timestampMs: 100, bones: new Map([[5, rot("y", 40)]]), root: { x: 65535, y: 0, z: 0, h: 16384 } }));
  const m = interpolate(a, b, 0.5);
  near(m.bones.head, rot("y", 20));
  assert.ok(Math.abs(m.root.x - 0.5) < 1e-6 && Math.abs(m.root.h - 0.75) < 1e-6);
  near(slerp(rot("y", 170), rot("y", -170), 0.5), rot("y", 180), 0.01); // the short way round
});

test("playout: runs behind, interpolates, reorders, drops late frames and duplicates, counts losses", () => {
  const buf = new PlayoutBuffer({ delayMs: 100, holdMs: 1000, carryHalfLifeMs: 0 });
  const f = (seq, ts, deg) => wire({ seq, timestampMs: ts, bones: new Map([[5, rot("y", deg)]]) });
  assert.equal(buf.sample(0), null);
  // sender time 1000.. arrives 5000.. : offset 4000
  buf.push(f(1, 1000, 0), 5000);
  buf.push(f(3, 1132, 20), 5132); // out of order
  buf.push(f(2, 1066, 10), 5140);
  buf.push(f(2, 1066, 10), 5141); // duplicate
  buf.push(f(4, 1198, 30), 5198);
  assert.equal(buf.stats.duplicate, 1);
  // now 5199: play time = 5199 - 4000 - 100 = 1099, halfway between seq 2 (1066) and seq 3 (1132)
  near(buf.sample(5199).bones.head, rot("y", 15), 0.8);
  buf.push(f(1, 1000, 0), 5200); // older than what was released
  assert.equal(buf.stats.late, 1);
  buf.push(f(7, 1396, 60), 5396); // 5 and 6 never came
  assert.equal(buf.stats.lost, 2);
  near(buf.sample(5298).bones.head, rot("y", 30), 0.8); // play time 1198: exactly frame 4
  // after the newest frame it is held, also past the hold: a freeze (8.3), and how long it has been silent is known
  near(buf.sample(5900).bones.head, rot("y", 60), 0.8);
  near(buf.sample(5396 + 100 + 1001).bones.head, rot("y", 60), 0.8);
  assert.equal(buf.silentMs(5396 + 100 + 1001), 1001);
  assert.equal(new PlayoutBuffer().silentMs(0), null); // no stream: nothing is silent
});

test("playout: a late frame does not freeze the avatar; the last motion is carried on and fades", () => {
  const buf = new PlayoutBuffer({ delayMs: 100, holdMs: 1000, carryHalfLifeMs: 150 });
  const f = (seq, ts, deg) => wire({ seq, timestampMs: ts, bones: new Map([[5, rot("y", deg)]]) });
  buf.push(f(1, 1000, 0), 5000);
  buf.push(f(2, 1066, 10), 5066); // 10 degrees per 66 ms
  const at = (over) => angle(buf.sample(5066 + 100 + over).bones.head, Q);
  assert.ok(Math.abs(at(0) - 10) < 0.8);
  const a30 = at(30), a150 = at(150), a900 = at(900);
  assert.ok(a30 > 13 && a30 < 15, "30 ms late: still moving, a little slower: " + a30);
  assert.ok(a150 > a30 && a150 < 10 + 150 * (10 / 66) * 0.8, "150 ms late: further, clearly slowed: " + a150);
  assert.ok(a900 < 10 + (150 / Math.LN2) * (10 / 66) + 1 && a900 > a150, "it comes to rest: " + a900);
  assert.ok(Math.abs(at(1600) - a900) < 0.5, "past the hold it stays where it came to rest: " + at(1600));
  // the late frame arrives: playout continues from real data
  buf.push(f(3, 1132, 20), 5300);
  assert.ok(Math.abs(angle(buf.sample(5231).bones.head, Q) - 19.8) < 1.2);
});

test("playout: counts the poses that ran past the newest frame", () => {
  const buf = new PlayoutBuffer({ delayMs: 35, holdMs: 1000, carryHalfLifeMs: 150 });
  const f = (seq, ts) => wire({ seq, timestampMs: ts });
  buf.push(f(1, 1000), 1000);
  buf.sample(1020); // one frame only, play time 985: before it
  buf.sample(1040); // play time 1005: past it, held
  buf.push(f(2, 1100), 1100);
  buf.sample(1120); // play time 1085: between the two
  buf.sample(1150); // play time 1115: past the newest, carried on
  assert.deepEqual(buf.playback, { drawn: 4, beyond: 2, none: 0 });
  buf.sample(1100 + 35 + 1001); // past the hold: still held
  assert.deepEqual(buf.playback, { drawn: 5, beyond: 3, none: 0 });
  const empty = new PlayoutBuffer();
  assert.equal(empty.sample(0), null); // no frame yet: nothing to show
  assert.deepEqual(empty.playback, { drawn: 0, beyond: 0, none: 1 });
});

test("the thumb's axes rule: the avatar's resting thumb is turned onto the reference's", () => {
  // a thumb resting 34° off the arm's axis and 13° below the palm
  const resting = (s) => [s * Math.cos(13 * DEG) * Math.cos(34 * DEG), -Math.sin(13 * DEG), Math.cos(13 * DEG) * Math.sin(34 * DEG)];
  for (const [side, s] of [["left", 1], ["right", -1]]) {
    const rest = { metacarpal: thumbRestTurn(side, resting(s)), proximal: Q, distal: Q };
    const onto = apply(rest.metacarpal, resting(s));
    [s * Math.SQRT1_2, 0, Math.SQRT1_2].forEach((v, i) => assert.ok(Math.abs(onto[i] - v) < 1e-9, side + " axis " + i));
    // OK (inward), and pinch curled and thumbs-up with the outward splay spread over the joints
    for (const [curl, splay, opposition] of [[84, -39, 152], [227, 22, 135], [4, 21, 0]]) {
      const block = { curl: [curl, 160, 0, 0, 0], splay: [splay, 0, 0, 0, 0], thumbOpposition: opposition };
      const r = fingerRotations(side, block, rest);
      near(r[side + "ThumbMetacarpal"], multiply(fingerRotations(side, block)[side + "ThumbMetacarpal"], rest.metacarpal), 1e-4);
    }
  }
  near(thumbRestTurn("left", [1, 0, 1]), Q, 1e-6);
  near(thumbRestTurn("right", null), Q, 1e-6);
});

test("the axes rule, curled: each segment of the avatar's thumb points where the reference's does", () => {
  const block = { curl: [200, 0, 0, 0, 0], splay: [-27, 0, 0, 0, 0], thumbOpposition: 100 };
  const J = ["leftThumbMetacarpal", "leftThumbProximal", "leftThumbDistal"], reference = fingerRotations("left", block);
  // a straight resting thumb, 27° off the reference
  const off = [Math.cos(27 * DEG) * Math.SQRT1_2, -Math.sin(27 * DEG), Math.cos(27 * DEG) * Math.SQRT1_2];
  const straight = [0, 1, 2, 3].map((i) => off.map((v) => v * 0.03 * i));
  for (const [chain, turns] of [[straight, { metacarpal: thumbRestTurn("left", off), proximal: Q, distal: Q }]]) {
    const avatar = fingerRotations("left", block, turns);
    let R = Q, A = Q;
    J.forEach((j, i) => {
      R = multiply(R, reference[j]); A = multiply(A, avatar[j]);
      const a = chain[i], b = chain[i + 1], d = apply(A, [b[0] - a[0], b[1] - a[1], b[2] - a[2]]), n = Math.hypot(...d), r = apply(R, [Math.SQRT1_2, 0, Math.SQRT1_2]);
      d.forEach((v, k) => assert.ok(Math.abs(v / n - r[k]) < 1e-9, "segment " + i));
    });
  }
});

test("the thumb's outward splay is spread 30 : 45 : 25 over its joints, the inward one stays on the base", () => {
  const block = { curl: [0, 0, 0, 0, 0], splay: [60, 0, 0, 0, 0], thumbOpposition: 0 };
  const r = fingerRotations("left", block), S = (60 / 127) * 90;
  // outward splay: each joint turns its share about -Y (left hand), the knuckle most
  [["Metacarpal", 0.3], ["Proximal", 0.45], ["Distal", 0.25]].forEach(([j, share]) => near(r["leftThumb" + j], rot("y", -share * S), 1e-6));
  const inward = fingerRotations("left", { ...block, splay: [-60, 0, 0, 0, 0] });
  near(inward.leftThumbMetacarpal, rot("y", S), 1e-6);
  near(inward.leftThumbProximal, Q, 1e-6);
});

test("a receiver applies the axes rule to a thumb from the block, never to thumb bones sent joint by joint", () => {
  const rest = { metacarpal: rot("x", 20), proximal: Q, distal: Q }, thumbs = { left: rest, right: rest };
  const fingers = { left: { curl: [84, 0, 0, 0, 0], splay: [-39, 0, 0, 0, 0], thumbOpposition: 152 }, right: { curl: [0, 0, 0, 0, 0], splay: [0, 0, 0, 0, 0], thumbOpposition: 0 } };
  const blockPose = poseFromFrame(wire({ fingers }), {}, thumbs);
  near(blockPose.bones.leftThumbMetacarpal, multiply(fingerRotations("left", fingers.left).leftThumbMetacarpal, rest.metacarpal), 1e-4);
  const sent = rot("z", 25), bit = FINGER_BONES.indexOf("leftThumbMetacarpal") + 25;
  near(poseFromFrame(wire({ version: 4, bones: new Map([[bit, sent]]) }), {}, thumbs).bones.leftThumbMetacarpal, sent, 0.5); // the wire packs to about a tenth of a degree; with the rule it would be 20° off
  // the playout buffer reads its frames with the avatar's resting thumbs
  const buf = new PlayoutBuffer();
  buf.push(wire({ fingers }), 0, {}, thumbs);
  near(buf.sample(1000).bones.leftThumbMetacarpal, blockPose.bones.leftThumbMetacarpal, 1e-4);
});

test("finger bones in a frame are taken joint by joint; a joint that is not sent rests like an untracked hand", () => {
  // bits 28 and 54: the left index's base joint and the right little finger's last joint
  const pose = poseFromFrame(decode(encode({ version: 4, seq: 1, timestampMs: 0, bones: new Map([[28, rot("z", -33)], [54, rot("z", 21)]]) })));
  near(pose.bones.leftIndexProximal, rot("z", -33), 0.5);
  near(pose.bones.rightLittleDistal, rot("z", 21), 0.5);
  const rest = poseFromFrame(decode(encode({ version: 4, seq: 1, timestampMs: 0, bones: new Map() })));
  near(pose.bones.leftIndexIntermediate, rest.bones.leftIndexIntermediate);
  assert.ok(angle(rest.bones.leftIndexIntermediate, Q) > 10, "the rest hand is relaxed, not flat");
  assert.deepEqual([FINGER_BONES.length, FINGER_BONES[0], FINGER_BONES[3], FINGER_BONES[15], FINGER_BONES[29]], [30, "leftThumbMetacarpal", "leftIndexProximal", "rightThumbMetacarpal", "rightLittleDistal"]);
});

test("an arm not sent hangs down while the body leans and turns", () => {
  // spine bent 40° toward the camera (+Z), hips turned 30°: the arm keeps the turn, not the bend
  const pose = poseFromFrame(wire({ bones: new Map([[0, rot("y", 30)], [1, rot("x", 40)]]) }));
  const world = multiply(multiply(multiply(pose.bones.hips, pose.bones.spine), multiply(pose.bones.chest, pose.bones.upperChest)), multiply(pose.bones.leftShoulder, pose.bones.leftUpperArm));
  const expected = multiply(rot("y", 30), rot("z", -70));
  near(world, expected);
});

test("extras named like the object's own keys stay plain names", () => {
  const frame = decode(encode({ version: 4, seq: 1, timestampMs: 1000, bones: new Map(), extra: { bones: [rot("y", 20)], values: Uint8Array.of(255) } }), { bones: 1, values: 1 });
  const pose = poseFromFrame(frame, { bones: ["__proto__"], values: ["constructor"] });
  assert.deepEqual(Object.keys(pose.extraBones), ["__proto__"]);
  near(pose.extraBones["__proto__"], rot("y", 20));
  assert.equal(pose.values.constructor, 1);
  assert.equal(Object.keys(interpolate(pose, pose, 0.5, true).extraBones).length, 1);
});

test("when a stream ends the avatar eases to rest, and blends in when frames come again, without a step either way", () => {
  const rest = poseFromFrame(wire()), turned = poseFromFrame(wire({ bones: new Map([[5, rot("y", 90)]]) }));
  const gap = new GapBlend(), head = (p) => angle(p.bones.head, Q);
  let last = head(gap.next(turned, rest, 0)), t = 0;
  const step = (tracked, until) => {
    for (; t <= until; t += 10) {
      const now = head(gap.next(tracked, rest, t));
      assert.ok(Math.abs(now - last) < 12, `a step of ${(now - last).toFixed(1)}° at ${t} ms`);
      last = now;
    }
  };
  step(turned, 990);
  assert.ok(Math.abs(last - 90) < 0.1);
  step(null, 1240); // the stream ended (away): half way to rest after 250 of 500 ms
  assert.ok(last > 30 && last < 60, `${last.toFixed(1)}° half way`);
  step(null, 3000);
  assert.ok(last < 0.1, "at rest");
  step(turned, 3100); // frames are back: half way in after 100 of 200 ms
  assert.ok(last > 30 && last < 60, `${last.toFixed(1)}° half way back`);
  step(turned, 3500);
  assert.ok(Math.abs(last - 90) < 0.1, "following the frames again");
});

test("easing to rest calms the face instead of dropping it", () => {
  const rest = poseFromFrame(wire());
  const smiling = poseFromFrame(wire({ expressions: { perfectSync: false, weights: new Uint8Array(13).fill(255), gazeYaw: 0, gazePitch: 0 } }));
  const gap = new GapBlend();
  gap.next(smiling, rest, 0);
  gap.next(null, rest, 1000);
  const half = gap.next(null, rest, 1250), done = gap.next(null, rest, 1600);
  const any = Object.keys(smiling.expressions)[0];
  assert.ok(half.expressions[any] > 0.3 && half.expressions[any] < 0.7);
  assert.equal(done.expressions?.[any] ?? 0, 0);
});

test("across a gap the place in the room, the depth, the eyes and the extras ease too", () => {
  const place = { x: 0.3, y: 0.5 };
  const moving = { ...poseFromFrame(wire({ root: { x: Math.round(0.9 * 65535), y: 32768, z: 1500, h: 32768 }, expressions: { perfectSync: false, weights: new Uint8Array(13), gazeYaw: 127, gazePitch: 0 } }), { values: ["tailWag"] }) };
  moving.values = Object.assign(Object.create(null), { tailWag: 1 });
  const rest = poseFromFrame(wire()), gap = new GapBlend();
  gap.next(moving, rest, 0, place);
  gap.next(null, rest, 1000, place);
  const half = gap.next(null, rest, 1250, place);
  assert.ok(half.root && half.root.x > 0.4 && half.root.x < 0.8, `root x ${half.root?.x}`);
  assert.ok(half.root.z > 0.4 && half.root.z < 1.1, `depth ${half.root.z}`);
  assert.ok(half.gaze && half.gaze.yaw > 0.1 && half.gaze.yaw < 0.7, `gaze ${half.gaze?.yaw}`);
  assert.ok(half.values.tailWag > 0.3 && half.values.tailWag < 0.7);
  gap.next(null, rest, 2000, place);
  gap.next(moving, rest, 3000, place);
  const back = gap.next(moving, rest, 3100, place);
  assert.ok(back.root.x > 0.4 && back.root.x < 0.8, `blending back: root x ${back.root.x}`);
});

test("frames after a long pause start anew, whatever their numbers did meanwhile", () => {
  const buffer = new PlayoutBuffer();
  for (let i = 0; i < 10; i++) buffer.push(wire({ seq: i, timestampMs: 1000 + i * 67 }), 2000 + i * 67);
  // 25 minutes not wanted: the sender's numbers moved on by more than half the range.
  const later = 1000 + 25 * 60_000;
  for (let i = 0; i < 5; i++) buffer.push(wire({ seq: (40_000 + i) & 0xffff, timestampMs: later + i * 67 }), 2000 + 25 * 60_000 + i * 67);
  assert.equal(buffer.stats.late, 0);
  assert.ok(buffer.sample(2000 + 25 * 60_000 + 4 * 67 + 100) !== null);
  assert.equal(buffer.stream, 1); // a new stream
});

test("a sender that connects again and counts from 0 is followed at once (5.7)", () => {
  const buffer = new PlayoutBuffer();
  for (let i = 0; i < 10; i++) buffer.push(wire({ seq: 5000 + i, timestampMs: 1000 + i * 67 }), 2000 + i * 67);
  buffer.push(wire({ seq: 0, timestampMs: 1700 }), 2700); // an old number and hardly newer: not enough
  assert.equal(buffer.stream, 0);
  for (let i = 0; i < 3; i++) buffer.push(wire({ seq: i, timestampMs: 2700 + i * 67 }), 3700 + i * 67);
  assert.equal(buffer.stream, 1);
});

test("out of a freeze the avatar blends into the new stream instead of jumping (8.3 step 4)", () => {
  const buffer = new PlayoutBuffer({ delayMs: 100, holdMs: 1500, carryHalfLifeMs: 0, easeOutMs: 500, blendInMs: 200 });
  const rest = poseFromFrame(wire()), gap = new GapBlend(), head = (p) => angle(p.bones.head, Q);
  const at = (deg, seq, ts) => buffer.push(wire({ seq, timestampMs: ts, bones: new Map([[5, rot("y", deg)]]) }), ts + 4000);
  const draw = (now) => head(gap.next(buffer.sample(now), rest, now, null, buffer.stream));
  at(0, 1, 1000); at(0, 2, 1066);
  assert.ok(draw(5166) < 0.5);
  assert.ok(draw(5166 + 3000) < 0.5, "frozen in the last pose, not at rest and not gone");
  assert.ok(buffer.silentMs(5166 + 3000) > 1500);
  at(90, 3, 1066 + 3200); at(90, 4, 1066 + 3266); // frames again: a new stream
  const first = draw(4266 + 4000 + 100), later = draw(4266 + 4000 + 400);
  assert.ok(first < 45, `blends in, no jump: ${first.toFixed(1)}°`);
  assert.ok(Math.abs(later - 90) < 1, `then follows the frames: ${later.toFixed(1)}°`);
});

test("a delay that grows and stays is taken over within seconds, not minutes", () => {
  const buffer = new PlayoutBuffer();
  let shown = 0, t = 0;
  for (let i = 0; i < 15 * 20; i++) { // 20 s at 15 per second; from 5 s on everything arrives 1.5 s later
    t = 1000 + i * 67;
    buffer.push(wire({ seq: i & 0xffff, timestampMs: t }), t + 30 + (i >= 75 ? 1500 : 0));
    if (i >= 75 + 15 * 4 && buffer.sample(t + 30 + 1500) !== null) shown++;
  }
  assert.ok(shown > 150, `${shown} poses shown after the delay grew`);
});
