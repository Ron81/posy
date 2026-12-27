# posy-protocol (reference JS/TS)

TypeScript reference encoder/decoder for the Posy pose protocol. Zero runtime dependencies, Node ≥ 18. Published on npm as [`posy-protocol`](https://www.npmjs.com/package/posy-protocol).

```sh
npm install posy-protocol
```

```ts
import { encode, decode, VERSION } from 'posy-protocol';

const bytes = encode({
  version: VERSION, seq: 1, timestampMs: 0, // the minor revision this release writes (spec §9)
  bones: new Map([[0, { x: 0, y: 0, z: 0, w: 1 }]]), // hips, identity
});
const frame = decode(bytes); // throws on any malformed frame

// A sender with declared extras (spec §2.6): the block size is not in the frame.
// Pass the list lengths of the declaration that applies at timestampOf(bytes).
const withExtras = decode(bytes, { bones: 4, values: 3 });
```

For a server, `checkFrame` is the frame check of spec §1.2 (header and length, no decoding) and
`grantDeclaration` turns a declaration into the `allowed` list or refuses it (§2.1). Both are newer than
the 1.5.0 package on npm; until the next release, take them from this folder.

```ts
import { checkFrame, grantDeclaration } from 'posy-protocol';

const allowed = grantDeclaration(caps.sends);  // null: answer with UNAUTHORIZED_TYPE
if (checkFrame(bytes, allowed) === 'forward') { /* send the bytes on, unchanged */ }
```

Recordings (`spec/Posy-Recording.md`, a draft, not in the npm release 1.5.0):

```ts
import { RecordingWriter, readRecording } from 'posy-protocol';

const pieces: Uint8Array[] = [];
const writer = new RecordingWriter({ avatar_type: 'vrm1', sends: ['bones'] }, (piece) => pieces.push(piece));
writer.frame(bytes); // an encoded frame, stored unchanged; declare() before one that follows a new declaration
writer.finish();

const { header, frames } = readRecording(file); // a whole file; RecordingReader takes it in pieces
for (const { timeMs, bytes, declaration } of frames) { /* decode(bytes) at timeMs */ }
```

Build and test:

```sh
npm ci && npm test   # builds, then runs the unit tests + test vectors
```

The spec is the source of truth: if this code ever disagrees with `spec/Posy.md`, the spec wins and the code gets fixed.
