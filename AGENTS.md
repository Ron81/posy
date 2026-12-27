# Posy for coding agents

Posy streams the motion of humanoid avatars in real time: bone rotations, fingers, face, position.
A frame is binary and stands on its own; the session around it is JSON. This file says what to read
for which job and how to check the result. It adds no rules.

**Order of authority:** [`spec/Posy.md`](spec/Posy.md), then [`reference/js/src/`](reference/js/src/),
then [`testvectors/`](testvectors/). If two disagree, the spec is right.

## Read this for your job

Section numbers are headings in `spec/Posy.md` (`## 5.` … `### 5.3`). Read §0 first in every case.

| Job | Read | Check with |
|---|---|---|
| Send and receive in JavaScript or TypeScript | [`reference/js/README.md`](reference/js/README.md), then the rows below for your role | |
| Send and receive in Python | [`reference/python/README.md`](reference/python/README.md), then the rows below for your role | `python -m unittest` in that folder |
| Server and clients to start from | [`examples/two-computers/README.md`](examples/two-computers/README.md): relay, client and receiver in TypeScript | `npm test` in that folder |
| Codec in another language | §1.1 (frame limit), §2.6, §4, §5, §9, Appendix B | `testvectors/frames/`, `testvectors/quaternions.csv` |
| Sender | §1.1, §2, §3, §4, §5, §7, §8.5 | `testvectors/poses/`, `schemas/signaling.schema.json` |
| Receiver that shows an avatar | §1.1, §1.3, §2, §3, §4, §5, §8, §9 | `testvectors/frames/`, `testvectors/poses/` |
| Server | §1, §2, §5.1, §5.2, §5.7, §9 | `testvectors/relay/`, `schemas/signaling.schema.json` |
| Write or play recordings (a draft) | [`spec/Posy-Recording.md`](spec/Posy-Recording.md), §2.6, §5 | `testvectors/recordings/`, `schemas/recording.schema.json` |
| Tool that analyses streams | §2.6, §3.1, §3.3, §4, §5, §9 | `testvectors/frames/` |
| Change to Posy itself | [`CONTRIBUTING.md`](CONTRIBUTING.md), [`docs/PRIORITIES.md`](docs/PRIORITIES.md), §9 | see below |

§10 lists the requirements per role, each with its section and the file that checks it.

## Files made for programs

| File | Content |
|---|---|
| [`spec/tables.json`](spec/tables.json) | every table: bones with bit, parent, type and rest rotation; data types with masks and dependencies; flags; blocks; face slots; error codes |
| [`schemas/signaling.schema.json`](schemas/signaling.schema.json) | JSON Schema of every session message, with examples |
| [`testvectors/`](testvectors/README.md) | frames, quaternions, poses and server checks with their expected results; the README gives the formats and tolerances |

Take tables from `spec/tables.json` instead of typing them.

## What goes wrong most often

- All numbers are little-endian. Quaternions are in the order x, y, z, w and stand in ascending bit order.
- Smallest-three uses the literal constants `0.70710678` and `1.41421356`; among equal components the
  lowest index is dropped; halves round up (§5.3).
- Rotations are local to the parent and measured from the T-pose, in a right-handed space with Y up
  and the face toward +Z. The avatar's left is +X (§3.1). VRM 0.x and PMX rigs need a conversion in the
  avatar driver (§3.2).
- The position is not in avatar space: `x` grows to the viewer's right, `y` down, `z` away from the
  viewer (§5.4).
- An absent bone goes to its rest rotation, which for the arms is not the identity (§3.3). An absent
  finger goes to the rest hand (§5.5).
- The size of the extras block is not in the frame. It comes from the sender's declaration (§2.6).
- Server and receiver treat the unknown differently: a server refuses reserved bone bits and any length
  it cannot account for (§1.2); a receiver ignores unknown bits, and with flag bit 6 or 7 set also the
  bytes behind the blocks it knows (§9).
- A decoder that passes `frames/` can still bend a knee the wrong way. Only `poses/` shows that.

## Working in this repository

```sh
node scripts/generate-spec-tables.mjs --check   # generated tables are current
cd reference/js && npm ci && npm test           # build, unit tests, all vectors
cd ../python && python -m unittest              # the Python codec, all vectors
```

Node 18 and Python 3.10 or later. A change to the codec is made in both. `spec/tables.json`, `spec/blendshape-order.json`, `spec/bone-index-table.md` and
`reference/js/src/tables.generated.ts` are generated: change `scripts/generate-spec-tables.mjs` and run it.
The packet format and the messages are frozen since 1.5.0; a 1.x release only adds (§9).
