// Generates testvectors/relay/: what a server grants, and which frames it forwards (spec §1.2,
// §2.1, §2.6). The expected results are written here by hand; the generator stops if the
// reference implementation disagrees. Run after a build:
//   node scripts/generate-relay-vectors.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkFrame, encode, grantDeclaration } from '../dist/index.js';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../testvectors/relay');
mkdirSync(OUT, { recursive: true });

const q = { x: 0, y: 0, z: 0, w: 1 };
const hand = { curl: [40, 50, 60, 70, 80], splay: [0, 0, 0, 0, 0], thumbOpposition: 40 };
const root = { x: 0x8000, y: 0x8000, z: 0, h: 0x8000 };
const face = (perfectSync) => ({ perfectSync, weights: new Uint8Array(perfectSync ? 52 : 13), gazeYaw: 0, gazePitch: 0 });
const frame = (bits, more = {}, change = () => {}) => {
  const bytes = encode({ version: 5, seq: 1, timestampMs: 0, bones: new Map(bits.map((b) => [b, q])), ...more });
  return change(bytes) ?? bytes;
};
const flag = (bit) => (b) => void (b[1] |= 1 << bit);
const version = (v) => (b) => void (b[0] = v);
const longer = (b) => Uint8Array.from([...b, 0]);
const shorter = (b) => b.slice(0, -1);

const UPPER = [0, 1, 2, 4, 5, 17, 18, 19, 20, 21, 22, 23, 24];
const LEGS = [9, 10, 11, 13, 14, 15];
const CHAT = ['bones', 'root', 'fingers', 'expressions'];
const counts = { bones: 2, values: 3 };
const extra = { bones: [q, q], values: Uint8Array.of(1, 2, 3) };

const F = 'forward', M = 'MALFORMED', U = 'UNAUTHORIZED_TYPE';
const FRAMES = [
  ['typical', 'The typical 115 B upper-body frame.', CHAT, frame(UPPER, { root, fingers: { left: hand, right: hand }, expressions: face(false) }), F],
  ['everything', 'All body bones, root, finger block, Perfect-Sync face, extras.', ['bones', 'legs', 'toes', 'root', 'fingers', 'expressions', 'perfect_sync', 'extra'],
    frame([...Array(25).keys()], { root, fingers: { left: hand, right: hand }, expressions: face(true), extra }), F, counts],
  ['finger-bones', 'All 30 finger bones.', ['bones', 'finger_bones'], frame([0, ...Array.from({ length: 30 }, (_, i) => 25 + i)]), F],
  ['granted-but-absent', 'A sender may leave out what it was granted.', CHAT, frame([5]), F],
  ['nothing-in-it', 'A header alone is a frame.', CHAT, frame([]), F],
  ['version-0', 'Every version from 0 to 15 is a 1.x frame.', CHAT, frame([0], {}, version(0)), F],
  ['version-15', 'Every version from 0 to 15 is a 1.x frame.', CHAT, frame([0], {}, version(15)), F],
  ['version-16', 'The upper four bits of the version byte are not 0.', CHAT, frame([0], {}, version(16)), M],
  ['reserved-flag-4', 'A reserved flag bit is no reason to drop a frame.', CHAT, frame([0], {}, flag(4)), F],
  ['reserved-flag-6', 'A reserved flag bit is no reason to drop a frame.', CHAT, frame([0], {}, flag(6)), F],
  ['reserved-flag-7', 'A reserved flag bit is no reason to drop a frame.', CHAT, frame([0], {}, flag(7)), F],
  ['unknown-block', 'A block behind flag bit 6. A receiver accepts this frame; the relay does not know the block and its length check stays exact.', CHAT, frame([0], {}, (b) => { b[1] |= 64; return longer(b); }), M],
  ['too-short', 'One byte is missing.', CHAT, frame(UPPER, { root }, shorter), M],
  ['too-long', 'One byte too many.', CHAT, frame(UPPER, { root }, longer), M],
  ['no-header', 'Fifteen bytes.', CHAT, frame([], {}, shorter), M],
  ['empty', 'No bytes at all.', CHAT, new Uint8Array(0), M],
  ['reserved-bone-55', 'The first bone bit that belongs to no type.', ['bones', 'legs', 'toes', 'finger_bones'], frame([0], {}, (b) => insertBone(b, 55)), M],
  ['reserved-bone-63', 'The last bone bit: the mask is checked over all 64 bits.', ['bones', 'legs', 'toes', 'finger_bones'], frame([0], {}, (b) => insertBone(b, 63)), M],
  ['both-fingers', 'The finger block and a finger bone in one frame.', ['bones', 'fingers'], frame([0], { fingers: { left: hand, right: hand } }, (b) => insertBone(b, 28)), M],
  ['bones-not-granted', 'A head rotation from a sender that declared its face only.', ['expressions'], frame([5], { expressions: face(false) }), U],
  ['legs-not-granted', 'Leg bones without legs.', CHAT, frame([0, ...LEGS]), U],
  ['toes-not-granted', 'Toe bones with legs, but without toes.', ['bones', 'legs'], frame([0, ...LEGS, 12, 16]), U],
  ['root-not-granted', 'A root block without root.', ['bones'], frame([0], { root }), U],
  ['fingers-not-granted', 'A finger block without fingers.', ['bones'], frame([0], { fingers: { left: hand, right: hand } }), U],
  ['finger-bones-not-granted', 'A finger bone from a sender that was granted the block.', ['bones', 'fingers'], frame([0, 28]), U],
  ['face-not-granted', 'An expression block without expressions.', ['bones'], frame([0], { expressions: face(false) }), U],
  ['perfect-sync-not-granted', 'The 52 weights from a sender that was granted the 13 slots.', ['bones', 'expressions'], frame([0], { expressions: face(true) }), U],
  ['extra-not-granted', 'An extras block without extra: its size is unknown.', ['bones'], frame([0], { extra }), U],
  ['extra', 'An extras block of 2 bones and 3 values.', ['bones', 'extra'], frame([0], { extra }), F, counts],
  ['extra-left-out', 'A sender may leave out the block it declared.', ['bones', 'extra'], frame([0]), F, counts],
  ['extra-other-size', 'The same block under a declaration of 3 bones and 3 values.', ['bones', 'extra'], frame([0], { extra }), M, { bones: 3, values: 3 }],
];

/**
 * Sets a bone bit above all others and puts its quaternion behind the bones, before the blocks:
 * for frames the encoder refuses to make.
 */
function insertBone(b, bit) {
  let bones = 0;
  for (let i = 8; i < 16; i++) for (let v = b[i]; v; v &= v - 1) bones++;
  const at = 16 + 4 * bones;
  const out = Uint8Array.from([...b.slice(0, at), 0, 2, 8, 0xe0, ...b.slice(at)]);
  out[8 + (bit >> 3)] |= 1 << (bit & 7);
  return out;
}

const n = (count) => Array.from({ length: count }, (_, i) => `n${i}`);
const REJECT = null;
const GRANTS = [
  ['all-known', 'A valid declaration is granted.', { sends: ['bones', 'legs', 'toes', 'root', 'fingers', 'expressions', 'perfect_sync'] }, {}, ['bones', 'legs', 'toes', 'root', 'fingers', 'expressions', 'perfect_sync']],
  ['watcher', 'An empty declaration is valid.', { sends: [] }, {}, []],
  ['face-only', 'The face needs no bones.', { sends: ['expressions'] }, {}, ['expressions']],
  ['policy', 'The server grants less than was declared.', { sends: CHAT }, { grants: ['bones', 'expressions'] }, ['bones', 'expressions']],
  ['policy-without-base', 'A type the server grants falls with the type it requires, down the chain.', { sends: ['bones', 'legs', 'toes', 'expressions', 'perfect_sync'] }, { grants: ['bones', 'toes', 'perfect_sync'] }, ['bones']],
  ['policy-more', 'A type that was not declared is not granted.', { sends: ['bones'] }, { grants: ['bones', 'root'] }, ['bones']],
  ['legs-without-bones', 'legs requires bones.', { sends: ['legs'] }, {}, REJECT],
  ['toes-without-legs', 'toes requires legs.', { sends: ['bones', 'toes'] }, {}, REJECT],
  ['finger-bones-without-bones', 'finger_bones requires bones.', { sends: ['finger_bones'] }, {}, REJECT],
  ['perfect-sync-without-face', 'perfect_sync requires expressions.', { sends: ['bones', 'perfect_sync'] }, {}, REJECT],
  ['both-finger-types', 'fingers and finger_bones exclude each other.', { sends: ['bones', 'fingers', 'finger_bones'] }, {}, REJECT],
  ['unknown-type', 'A type of a later revision is left out; the rest is granted.', { sends: ['bones', 'later_type', 'root'] }, {}, ['bones', 'root']],
  ['extra', 'Extras without a limit.', { sends: ['bones', 'extra'], extra: { bones: ['ear.L', 'ear.R'], values: ['blush'] } }, {}, ['bones', 'extra']],
  ['extra-without-lists', 'Extras without the lists: extra is not granted, the rest stands.', { sends: ['bones', 'extra'] }, {}, ['bones']],
  ['extra-empty', 'Two empty lists are the same as none.', { sends: ['bones', 'extra'], extra: { bones: [], values: [] } }, {}, ['bones']],
  ['extra-at-limit', 'As many as the server allows.', { sends: ['bones', 'extra'], extra: { bones: n(2), values: n(3) } }, { extra_max: { bones: 2, values: 3 } }, ['bones', 'extra']],
  ['extra-too-many-bones', 'One bone too many: extra is granted as a whole or not at all, the rest stands.', { sends: ['bones', 'extra'], extra: { bones: n(3), values: n(3) } }, { extra_max: { bones: 2, values: 3 } }, ['bones']],
  ['extra-too-many-values', 'One value too many.', { sends: ['bones', 'extra'], extra: { bones: n(2), values: n(4) } }, { extra_max: { bones: 2, values: 3 } }, ['bones']],
  ['extra-values-only', 'A limit of 0 bones admits a declaration of values only.', { sends: ['expressions', 'extra'], extra: { bones: [], values: ['tongueOut'] } }, { extra_max: { bones: 0, values: 8 } }, ['expressions', 'extra']],
  ['extra-bones-at-zero', 'A limit of 0 bones refuses a bone.', { sends: ['bones', 'extra'], extra: { bones: ['tail'], values: [] } }, { extra_max: { bones: 0, values: 8 } }, ['bones']],
];

const hex = (b) => [...b].map((v) => v.toString(16).padStart(2, '0')).join(' ');
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const file = (name, $comment, rows) =>
  writeFileSync(join(OUT, name), `{\n  "$comment": ${JSON.stringify($comment)},\n  "vectors": [\n${rows.map((r) => `    ${JSON.stringify(r)}`).join(',\n')}\n  ]\n}\n`);

file('frames.json', 'Which frames a relay forwards (spec §1.2). GENERATED by reference/js/scripts/generate-relay-vectors.mjs; format in testvectors/README.md.', FRAMES.map(([name, description, allowed, bytes, expect, extraCounts]) => {
  const got = checkFrame(bytes, allowed, extraCounts);
  if (got !== expect) throw new Error(`${name}: ${got}, expected ${expect}`);
  return { name, description, allowed, extra_counts: extraCounts ?? null, frame: hex(bytes), expect: expect === F ? F : 'drop', counts_as: expect === F ? null : expect };
}));
file('grants.json', 'What a server grants (spec §2.1, §2.6, §2.7). GENERATED by reference/js/scripts/generate-relay-vectors.mjs; format in testvectors/README.md.', GRANTS.map(([name, description, declaration, server, allowed]) => {
  const e = declaration.extra;
  const got = grantDeclaration(declaration.sends, e && { bones: e.bones.length, values: e.values.length }, { grants: server.grants, extraMax: server.extra_max });
  if (!same(got, allowed)) throw new Error(`${name}: ${got}, expected ${allowed}`);
  return { name, description, declaration, server, expect: allowed ? 'grant' : 'reject', allowed, error: allowed ? null : U };
}));
console.log(`${FRAMES.length} frames, ${GRANTS.length} declarations`);
