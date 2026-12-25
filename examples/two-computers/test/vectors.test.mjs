// The relay's checks and the receiver against the repository's test vectors.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { decode } from "posy-protocol";
import { checkFrame, fitsExtraMax, grantOf, validateDeclaration } from "../src/wire.ts";
import { multiply, poseFromFrame } from "../src/receive.ts";

const at = (path) => new URL("../../../testvectors/" + path, import.meta.url);
const load = (path) => JSON.parse(readFileSync(at(path), "utf8"));
const names = (n, p) => Array.from({ length: n }, (_, i) => p + i);

test("relay/frames.json: which frames are forwarded, and as what the others count", () => {
  const verdict = { ok: null, malformed: "MALFORMED", unauthorized: "UNAUTHORIZED_TYPE" };
  for (const v of load("relay/frames.json").vectors) {
    const bytes = Uint8Array.from(v.frame ? v.frame.split(" ") : [], (h) => parseInt(h, 16));
    const extra = v.extra_counts && { bones: names(v.extra_counts.bones, "b"), values: names(v.extra_counts.values, "v") };
    assert.equal(verdict[checkFrame(bytes, grantOf(v.allowed, extra ?? undefined))], v.counts_as, v.name);
  }
});

test("relay/grants.json: what is granted", () => {
  for (const v of load("relay/grants.json").vectors) {
    const { sends, extra } = v.declaration, checked = validateDeclaration(sends, extra);
    const max = v.server.extra_max ?? { bones: 255, values: 255 };
    const allowed = checked.ok
      ? checked.sends.filter((t) => (!v.server.grants || v.server.grants.includes(t)) && (t !== "extra" || fitsExtraMax(checked.extra, max)))
      : null;
    assert.deepEqual(allowed && [...allowed].sort(), v.allowed && [...v.allowed].sort(), v.name);
  }
});

test("poses/f01-f09: the finger block bends every finger to the right place", () => {
  const joints = new Map(load("poses/hand-skeleton.json").joints.map((j) => [j.name, j]));
  const turned = (q, [x, y, z]) => { const p = multiply(multiply(q, { x, y, z, w: 0 }), { x: -q.x, y: -q.y, z: -q.z, w: q.w }); return [p.x, p.y, p.z]; };
  const hand = ({ curl, splay, opposition }) => ({ curl, splay, thumbOpposition: opposition });
  const files = readdirSync(at("poses/")).filter((f) => /^f\d/.test(f));
  assert.equal(files.length, 9);
  for (const file of files) {
    const v = load("poses/" + file);
    const { bones } = poseFromFrame({ version: 5, seq: 0, timestampMs: 0, bones: new Map(), fingers: { left: hand(v.bytes.left), right: hand(v.bytes.right) } });
    const place = (name) => {
      const j = joints.get(name);
      if (!j.parent) return { p: j.offset, q: { x: 0, y: 0, z: 0, w: 1 } };
      const up = place(j.parent), o = turned(up.q, j.offset);
      return { p: up.p.map((c, i) => c + o[i]), q: bones[name] ? multiply(up.q, bones[name]) : up.q };
    };
    for (const [name, want] of Object.entries(v.expect)) {
      place(name).p.forEach((c, i) => assert.ok(Math.abs(c - want[i]) < 1e-4, `${file} ${name}`));
    }
  }
});

test("frames/012: an extras block without a declaration is ignored, the rest of the frame counts", () => {
  const frame = decode(new Uint8Array(readFileSync(at("frames/012-extras-undeclared.bin"))));
  assert.ok(poseFromFrame(frame).sent.size > 0);
});
