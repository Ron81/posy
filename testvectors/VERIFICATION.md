# Verification log

The reference implementation generated these vectors, so on its own it proves nothing: a bug in the encoder would silently produce a "correct" vector. To stop the code from becoming the spec, at least **3–4 vectors were re-derived by hand, byte by byte, from the spec text** — without importing the reference implementation.

| Vector | What was checked | How | Verified by | Date | Result |
|---|---|---|---|---|---|
| `001-minimal` | every byte (header, mask, one quaternion) | independent script from §5.1 + §5.3 | Ron81 | 2026-09-29 | ✅ |
| `002-fullbody-standard` | every byte: header, mask `0x01fffe3f`, 22 identity quaternions, 8 B root block, both hands, expression block, total length (154 B in 1.1–1.4.0, 152 B in 1.4.1, **151 B with the 13-slot block**, see Notes) | independent script from §5.1 + §5.3–§5.6 | RaelRotschwinge | 2026-10-03, 2026-10-12 | ✅ (re-verified after the mask fix and the 8 B root block; re-derived for the 13-slot block, see Notes) |
| `004-malformed-length` | length formula (§5.1) says reject (001 minus its last byte) | by hand | Ron81 | 2026-09-29 | ✅ |
| `005-quat-edgecases` | 3 quaternions: negated identity, tie `(0,s,0,s)`, 90° about X | independent script from §5.3 | Ron81 | 2026-09-29 | ✅ |
| `007-fullbody-legs` | every byte: header, mask `0x01fffe37`, 21 quaternions built from the axis-angle values in the generator comment, root block with `h` = 18022, both hands, expression block with a weight in its last slot, total length (150 B in 1.1–1.4.0, 148 B in 1.4.1, **147 B with the 13-slot block**, see Notes) | independent script from §5.1 + §5.3–§5.6 | RaelRotschwinge | 2026-10-03, 2026-10-12 | ✅ (re-derived for the 13-slot block, see Notes) |
| `008-extras`, `009-extras-wrong-counts` | every byte of 008: header with `version` 4 and flags `0x28`, hips, an empty VRM-Sync block, 2 extra quaternions (30° about +X, 45° about −Z), 3 values, total length **46 B with the 13-slot block** (49 B through 1.4.0, 47 B in 1.4.1) from the §5.1 formula with B = 2, V = 3; 009 has the same bytes and a declaration that needs a different length | independent script from §5.1–§5.3, §5.6, §5.8 | RaelRotschwinge | 2026-10-06, 2026-10-12 | ✅ (re-derived for the 13-slot block, see Notes) |
| `poses/p01` … `p09` | every joint position of every pose, rebuilt from the axis and angle in the pose description with 3×3 rotation matrices (no quaternion product); the stored `quat` values converted to matrices and checked the same way; `h` against `hips_height` | independent script from §3.1 + §3.4 | RaelRotschwinge | 2026-10-03 | ✅ |
| `poses/f01` … `f07` | every joint position of every pose, rebuilt from the curl / splay / opposition bytes by the text of §5.5 and §3.1 items 5 and 6 with 3×3 rotation matrices (no quaternion product, nothing imported from `scripts/finger-fk.mjs`) | independent script from §5.5 | RaelRotschwinge | 2026-10-05 | ✅ on the reference hand; not yet applied to a real model (see Notes) |
| `010-finger-bones` | length and bytes against the §5.1 formula with the finger bits in `bone_mask` (mask `0x70000001`, 4 quaternions, 32 B, no compact block); round-trip through the codec; the §1.2 grant check and the finger/compact exclusivity by hand | §5.1, §5.3, §4, §1.2; independent script from §5.1 + §5.3 | Ron81; RaelRotschwinge | 2026-10-12 | ✅ every byte rebuilt from the spec text (see Notes) |
| `poses/g01-claw-left-index` | the left index chain positions, rebuilt by applying the parent-relative quaternions to `hand-skeleton.json` by FK; a flipped flexion axis as a negative control | §3.1, §4; independent script with 3×3 rotation matrices | Ron81; RaelRotschwinge | 2026-10-12 | ✅ on the reference hand; not yet applied to a real model (see Notes) |
| `poses/f01` … `f09`, `g02` (1.4.5) | every joint of every pose (41 each), rebuilt from the bytes by the 1.4.5 text of §5.5 (splay ±30°, the thumb's three bytes with opposition, roll and the outward split, the mirror rule; for `g02` the listed quaternions and the rest hand for every cleared bit) and §3.1 items 5 and 6, with 3×3 rotation matrices (Rodrigues; nothing imported from `scripts/finger-fk.mjs`, the vectors' `expect` read only after the positions were written); the worked example's `T0`; the informative shape table; six deliberate errors as negative controls | independent script from §5.5 | RaelRotschwinge | 2026-10-22 | ✅ worst 7e-7 m (the rounding of the files); see Notes |
| `011-later-block` | every byte: the header of `001` with flags `0x40` and `seq` 11, the hips identity quaternion, then `01 02 03 04`; 24 B, 4 more than the §5.1 formula gives; `004b` (the same without the flag bit) stays a reject | by hand from §5.1, §5.3, §9 | RaelRotschwinge | 2026-10-12 | ✅ |

**Rules**

- "Independent script" means a throwaway script written from the spec text alone (not derived from `reference/js`), or a spreadsheet/calculator.
- If a hand-derived value disagrees with a vector: the **spec text wins**. Fix the reference implementation and regenerate — unless the spec itself is plainly wrong, in which case open an issue and fix the spec first.
- Record disagreements here, even after they're fixed. They're the most useful part of this file.

## Notes

- **The finger block of 1.4.5 (`poses/f01`–`f09`, `g02`, 2026-10-22, branch `proposal/fingers-1.4.5`).**
  The synthesis changed for the splay (±30°) and the thumb, so `f03`–`f07` were derived again; `f01`,
  `f02` and `g01` came out byte-identical; `f08`, `f09` and `g02` are new. An independent script
  rebuilt every joint from the §5.5 text alone: worst deviation 7.0e-7 m over 41 joints in all ten
  vectors. It built the right hand as `M · R · M` with `M = diag(−1, 1, 1)`, which equals the text's
  `(x, −y, −z, w)`. Its first run disagreed by 12.6 cm: a bug in that script (it dropped the index to
  little bones), not in the text. The worked example's `T0` came out as printed to six decimals on
  both hands (19.56°; the direction 31.03° in the palm's plane and 13.82° below it). The seven rows of
  the shape table agree (0.063, 0.068, 0.070, 0.140, 0.102 cm; 57.69°, 68.32°). Deliberate errors,
  worst joint moved: splay at ±15° on `f08` 1.88 cm, opposition about X on `f04` 3.79 cm, the roll left
  out on `f05` 2.19 cm, an outward thumb splay wholly on the metacarpal on `f08` 1.33 cm, an inward
  splay spread on `f09` 3.07 cm, every cleared `g02` bit at identity 6.61 cm. Of the 24 cleared bits
  of `g02`, 15 move a joint by more than 1 cm when left at identity alone; the eight distal bones and
  `rightThumbProximal` move 0.48–0.90 cm, so `g02` catches a receiver that ignores the fall-back
  everywhere, not one bone at a time below 1 cm. Found in the text and fixed before the branch: §4
  still said a cleared bit is identity (now its rest rotation, §3.3); the roll's sign was only in
  the table (now in the prose); the shape table did not say how its fist target and angles are
  measured. **Open:** the vectors have not been applied to a real model's hand; the design was judged
  on five avatars by eye.

- `001-minimal` reproduces byte-for-byte: `01 00 01 00 00 00 00 00 01 00 00 00 00 00 00 00 00 02 08 E0`. The hips identity quaternion packs to `0xE0080200` (little-endian `00 02 08 E0`), matching Appendix A.
- `005` tie case `(0, s, 0, s)` with `s = 0.70710678`: `y` and `w` are equal-magnitude, so the **lowest index** (`y`, index 1) is dropped → `0x600803FF`. This matches the Appendix A anchor table, derived independently of the reference code.
- A decoded quaternion re-encoded is **angle-stable but not always byte-stable** for exact ties: reconstructing the dropped component can tip a tie the other way. This is inherent to smallest-three and expected; conformance compares decoded quaternion floats with a `1e-5` tolerance rather than requiring a byte-identical re-encode for the edge-case vector.
- **Disagreement, fixed (1.1.0):** `002-fullbody-standard` is described as spine/head + legs + arms, but its mask was `0x00fffe3f`, which omits bit 24 (`rightHand`) while including bit 20 (`leftHand`). The generator's bit list ended at 23. The vector decoded correctly, so no test caught it; it was a wrong reference for a full-body mask. Fixed to `0x01fffe3f` (22 bones).
- `002` and `003` changed length in 1.1.0 because the root block grew from 6 B to 8 B (§5.4, hips height `h`): 148 → 154 B (including the added bone) and 152 → 154 B.
- `007` is the first vector with non-identity leg and toe quaternions; before it, a decoder that swapped or misaligned leg bones would have passed every vector, because 002 carries identity in all of them. Through 1.4.0 it also carried directional tongue in slots 14/15 (`c8 c0 20` = `tongueOut` 200, `tongueX` −64, `tongueY` 32); from 1.4.1 those slots are gone and only `tongueOut` (200, slot 13) remains, with directional tongue moved to declared extra values.
- The pose vectors (`poses/`) exist because the frame vectors cannot test meaning: until them, an implementation with a mirrored or negated leg axis passed everything. The independent check uses rotation matrices rather than quaternions, so that it does not share the product-order convention it is meant to verify.
- `007-fullbody-legs`: the generator comment described bit 9 (`leftUpperLeg`, `Y(−60°) · X(−80°)`) as "raised and turned out". By §3.4 a negative Y rotation of the raised left thigh swings it toward −X, across the body. The bytes are unchanged; only the comment was wrong. Found while writing §3.4.
- `p08-kneeling`: the Appendix D estimate gave 0.53 m, the pose is at 0.50 m. Appendix D took the ankle's clearance from the T-pose (sole down); with the instep on the floor the ankle sits lower. Fixed in Appendix D: a foot whose sole faces up gets the shin radius. The estimate now gives 0.50 m, and `test/poses.test.mjs` checks it for `p01`–`p08`. Rejected: rotating the sole point with the foot, which also gives 0.50 m for `p08` but puts `p03` 1 cm low, because a foot tilted sideways rests on its edge, not on the centre of the sole.
- **Pose vectors on a real model (2026-10-03).** All nine poses were applied to the VRM 1.0 sample model `VRM1_Constraint_Twist_Sample` through the normalized rig of three-vrm 3.5.5, and the directions of the leg segments (upper leg, lower leg, foot, both sides) read back from the raw bones were compared with the directions in `expect`. Largest difference in every pose: 3.4°, on the shin, which is exactly how far that model's shin is from vertical in its own T-pose (thigh 1.2°, foot 0.6°). So the model reproduces every pose up to its rest-pose geometry. Control: `p02` with the knee quaternion conjugated puts the shin 176.6° off. This confirms §3.4 against one model and one three-vrm version; VRM 0.x models were not tested.
- **Version byte, 1.3 (2026-10-06).** 1.3 writes 3. All vectors that existed in 1.2 were regenerated and compared byte by byte with their 1.2 state: each differs in byte 0 only (`02` → `03`); `004d` and `004e` are unchanged. A sender without extras produces the 1.2 bytes otherwise.
- **Extras (2026-10-06).** The codec generated `008`; the independent script builds the same 49 bytes from the spec text. What no vector checks: the meaning of an extra bone's rotation on an avatar (§5.8, the `W` conjugation) and the `since` rule of §2.6. The first was looked at on one VRM 0.x model in the loopback demo, not measured.
- **Version byte (2026-10-05).** From 1.2 the `version` byte writes the minor revision, 2 (§9). All accept vectors were regenerated and compared byte by byte with their 1.1.0 state: each differs in byte 0 only (`01` → `02`); the reject vectors differ in byte 0 only as well, except `004d-length-too-short` (15 zero bytes) and `004e-bad-version` (byte 0 is `10`), which are unchanged. `001-minimal` is now `02 00 01 00 00 00 00 00 01 00 00 00 00 00 00 00 00 02 08 E0`.
- **Finger pose vectors (`poses/f*`, 2026-10-05).** They pin the §5.5 synthesis the way the leg poses pin §3.4. The generator (`scripts/generate-finger-vectors.mjs`) and the test both read the synthesis from `scripts/finger-fk.mjs`, so the independent check is a separate script that shares nothing with it: 7 of 7 vectors, 41 joints each, worst deviation 6.5e-7 m (the vectors are rounded to 1e-6 m). Seven deliberate errors were applied to that script and compared with the vectors at the test tolerance of 1e-4 m: flipped finger curl sign (154 mm), flexion distribution 110/90/70 (16 mm) and 90/90/90 (10 mm), `q_curl · q_splay` on the proximal bone (12 mm), flipped thumb splay sign (21 mm), thumb splay on `thumbMetacarpal` (7 mm), curl squared instead of linear (60 mm). All are caught; before `f07` the last four were not. Five negative controls run in `test/poses.test.mjs`. **Open:** the vectors have not been applied to a real model's hand; the thumb axis was measured on real models for the §5.5 change, the vectors were not.

- **`finger_bones` vectors (`010`, `poses/g01`, 2026-10-12, branch `proposal/per-joint-fingers`).**
  These pin the per-joint finger type added in 1.4.0 (§4). `010-finger-bones` is a 32 B frame with
  finger bits 28/29/30 set as ordinary quaternions and no compact finger block; it was checked
  against the §5.1 length formula and the §5.3 packing by hand, and it round-trips through the codec
  (the bend quaternion is 60° about −Z, chosen off the 45° tie so the smallest-three re-encode is
  byte-stable). `poses/g01-claw-left-index` applies the same per-joint rotations to the reference
  hand: the index proximal stays straight while the intermediate and distal bend — a claw the one
  curl byte of §5.5 cannot make. A flipped flexion axis moves the tip > 1 cm (negative control in
  `test/poses.test.mjs`). The two relay-level rejections (a reserved bit 55–63; the compact block and
  finger bones together) are decoder-tolerant, so they are pinned by `test/frame.test.mjs`, not by a
  reject vector. **Open, as agreed:** these were derived against the spec text and the reference
  codec, not independently re-derived; Rael re-derives `g01` and adds further finger-bone poses on
  real models on this branch, as with `f01`–`f07`.

- **`010` and `g01` re-derived (2026-10-12).** An independent script, importing nothing from
  `reference/js`, built `010` from §5.1 and §5.3: header, mask `0x0000000070000001`, two identity
  quaternions and two of 60° about −Z (`0xE0080096`). The 32 bytes are identical. For `g01` it
  built the left index chain on `hand-skeleton.json` with 3×3 rotation matrices (no quaternion
  product), once from the description (60° about −Z on the intermediate and the distal) and once
  from the stored quaternions converted to matrices. Worst deviation from `expect`: 3.5e-7 m; after
  the §5.3 wire encoding 0.25 mm. Controls: +Z in place of −Z moves a joint 80 mm, the same
  rotations on the right hand 59 mm. **What `g01` does not pin:** `expect` lists 4 of the 41 joints
  of the hand, so an implementation that also moves another finger passes, and the rest-hand
  fall-back for a cleared finger bit (§5.5) is pinned by no vector. **Open:** `g01` has not been
  applied to a real model.

- **1.4.1 expression-block shrink (tongue → extras + tier rename).** Standard-Sync was renamed
  **VRM-Sync** and its block dropped the two interim directional-tongue slots (14 `tongueX`,
  15 `tongueY`), going 18 B → 16 B (14 slots + 2 gaze); `tongueOut` (slot 13) stays. Directional
  tongue is now carried as declared extra `values` (§2.6). Vectors `002`, `007`, `008` and its
  twin `009` were **re-encoded** from their JSON `frame` objects by truncating the expression
  weights to 14 and running the reference encoder; `002` 154→152 B, `007` 150→148 B, `008`/`009`
  49→47 B. The quaternion, root, finger and extras bytes are unchanged — only the expression tail
  shortened. These three were re-encoded against the reference codec, not independently
  re-derived (the earlier ✅ was for the 1.1/1.3 layout); the honest flag is in the rows above.
  The `version` byte stays 4 — 1.4.1 is still minor revision 4 (§9).

- **13-slot VRM-Sync block (2026-10-12).** Slot 13 `tongueOut` and the `"tongue"` type are
  removed; the block is the 13 preset slots and 2 gaze bytes, 15 B. `002` 152→151 B, `007`
  148→147 B, `008`/`009` 47→46 B. `007` had 200 in slot 13 and now has 200 in slot 12 (`neutral`):
  the last slot stays non-zero, so a decoder with a wrong slot count reads it as gaze. An
  independent script, importing nothing from `reference/js`, built the four vectors from the spec
  text and the values in the vector descriptions (for `007` the axis-angle values of the generator
  comment, bit 9 as the product `Y(−60°) · X(−80°)`): every byte is identical, and `009` needs 50 B
  under its declaration and has 46. This closes the flag of the 1.4.1 note above, where the three
  accept vectors had been re-encoded against the codec only. All other vectors are unchanged byte
  for byte.

- **Version byte sync (1.4.1).** `VERSION` became 4 in the codec at 1.4.0, but the accept vectors
  that predate 1.4.0 were not regenerated then and still carried byte 3 (the decoder accepts any
  0–15, §9, so no test caught the stale byte). Regenerating from `generate-testvectors.mjs` at 1.4.1
  brings `001`, `003`, `005`, `006`, `007`, `008` to byte 4; only byte 0 changed on `001`/`003`/`005`/
  `006`. `010-finger-bones` was already byte 4; `004e-bad-version` keeps its deliberate `0x10`.

- **Version byte, 1.5 (2026-11-11).** 1.5 writes 5. All frame vectors were regenerated and compared
  byte by byte with their 1.4.6 state: each differs in byte 0 only (`04` → `05`); `004d` and
  `004e` are unchanged. The pose vectors and `quaternions.csv` are unchanged.

- **Relay vectors (`relay/`, 2026-12-24).** 31 frames and 17 declarations for the checks of a server
  (§1.2, §2.1, §2.6, §2.7). The expected results are written by hand in the generator, which stops
  if the reference implementation disagrees. An independent Python script, importing nothing from
  `reference/js` and with the masks typed from the §2.1 table, worked all 48 out from the spec text:
  no difference. The same script compared `spec/tables.json` with the tables in the spec: names and
  bits of the 55 bones (§4), masks and flag bits of the 9 types (§2.1), the four rest rotations
  (§3.3): no difference. **Not covered:** the counting toward `MALFORMED_THRESHOLD` over time, and a
  frame that is both of the wrong length and outside the grant, for which §1.2 names no order.

- **An implementation from the repository alone (2026-12-24).** A codec, the server checks, the
  receiver's finger synthesis and forward kinematics, and a session without network were written in
  Python from the spec, the tables, the schema and the vectors, without opening `reference/`,
  `examples/`, `docs/assets/` or `scripts/`. All frame, quaternion, relay and pose vectors passed on
  the first run. What it found unclear in the text is in the CHANGELOG.
- **`012-extras-undeclared` (2026-12-24).** Its bytes are those of `008`; its JSON is that of `008`
  without the extras. That Python codec, which had read §2.6 the same way before the vector existed,
  decodes it as the JSON says.

- **Two codecs against each other (2026-12-27).** `reference/python` and `reference/js` were compared on
  random input: 200,000 quaternions, 20,000 frames, 20,000 damaged frames with and without a declaration,
  each also through the server's check, and 20,000 declarations. Packed values and bytes are identical,
  unpacked rotations agree within 1e-12. One disagreement, fixed in the TypeScript codec: it refused a
  frame with `HAS_EXTRA` that ends where the block would begin, at a receiver without a declaration,
  which §5.1 accepts.
- **Grants (2026-12-27).** The server checks of 2026-12-24, written from the spec before this rule, pass
  `policy-without-base`, `extra-without-lists` and `extra-empty` in `relay/grants.json` too.
- **Recording vectors (`recordings/r*`, 2026-12-24, draft).** The reference writer and a generator
  made them, so a separate Python script that shares nothing with `reference/js` checked them
  against `spec/Posy-Recording.md`: it built `r01-complete` from its description (542 bytes, all
  identical) and read all 13 files with a reader of its own, with the same header, frames, playback
  times, declarations and index as the JSON, and the same eight refusals. The headers and
  declarations of the spec text and of `r01` pass `schemas/recording.schema.json`. **Open:** no live
  recording of an application and no converted dance has been played from the format yet.
