// Generates testvectors/recordings/ from the reference implementation. The format of the JSON
// files is documented in testvectors/README.md. Run after a build:
//   node scripts/generate-recording-vectors.mjs
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RecordingWriter, encode } from '../dist/index.js';

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../testvectors/recordings');
mkdirSync(OUT, { recursive: true });

const identity = { x: 0, y: 0, z: 0, w: 1 };
const frame = (seq, timestampMs, more = {}, version = 5) => encode({ version, seq, timestampMs, bones: new Map([[0, identity]]), ...more });
const root = (x, h) => ({ root: { x, y: 0x8000, z: 0, h } });
const extra = (value) => ({ extra: { bones: [identity], values: Uint8Array.of(value) } });

const concat = (...parts) => Uint8Array.from(parts.flatMap((p) => [...p]));
const u32 = (n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, n >>> 24];
const ascii = (s) => [...new TextEncoder().encode(s)];
const record = (type, payload) => [payload.length & 255, payload.length >> 8, type, ...payload];
const file = (header, body, { magic = 'PSYR', major = 1, reserved = [0, 0, 0], length } = {}) => {
  const json = ascii(typeof header === 'string' ? header : JSON.stringify(header));
  return concat(ascii(magic), [major], reserved, u32(length ?? json.length), json, body);
};

function write(name, description, bytes, expected) {
  writeFileSync(join(OUT, `${name}.posy`), bytes);
  writeFileSync(join(OUT, `${name}.json`), JSON.stringify({ name, description, size: bytes.length, ...expected }, null, 2) + '\n');
}

// --- r01: everything a V1 file has ------------------------------------------

const HEADER = {
  avatar_type: 'vrm1',
  sends: ['bones', 'root'],
  playspace: { w: 1920, h: 1080 },
  playspace_m: { w: 6.5 },
  duration_ms: 2600,
  loop: true,
  title: 'Prüfung 試験',
};
const NEXT = { avatar_type: 'pmx', sends: ['bones', 'extra'], extra: { bones: ['尾１'], values: ['照れ'] } };
const START = 0xfffffe00; // 512 ms before the u32 wraps
const STREAM = [
  { ms: 0, more: root(0x4000, 0x8000) },
  { ms: 500, more: root(0x6000, 0x7000) },
  { ms: 1000 }, // after the wrap, without a root block: the one before stays in force
  { ms: 1500, declare: NEXT, more: extra(10) },
  { ms: 2000, more: extra(20) },
  { ms: 2500 }, // a frame may omit the declared block
];

const pieces = [];
const at = () => pieces.reduce((n, p) => n + p.length, 0);
const writer = new RecordingWriter(HEADER, (b) => pieces.push(b));
const headerEnd = at();
let declaration = 0;
const frames = STREAM.map(({ ms, declare, more }, i) => {
  if (declare) {
    declaration = at();
    writer.declare(declare);
  }
  const offset = at();
  writer.frame(frame(65534 + i & 0xffff, (START + ms) >>> 0, more));
  return { time_ms: ms, offset, declaration };
});
writer.finish();
const full = concat(...pieces);
const lastRoot = { x: 0x6000, y: 0x8000, z: 0, h: 0x7000 };
const expected = {
  expect: 'accept',
  header: { protocol: 'posy/1', ...HEADER },
  declarations: { [declaration]: NEXT },
  frames,
  complete: true,
  index: [
    { time_ms: 0, frame: frames[0].offset, declaration: 0, root: { x: 0x4000, y: 0x8000, z: 0, h: 0x8000 } },
    { time_ms: 1000, frame: frames[2].offset, declaration: 0, root: lastRoot },
    { time_ms: 2000, frame: frames[4].offset, declaration, root: lastRoot },
  ],
};
write('r01-complete', 'Every part of the format: a new declaration with extras after the third frame, timestamps that wrap after the second, frames without a root block, an index with its trailer.', full, expected);

// --- r02: broken off --------------------------------------------------------

write('r02-broken-off', 'The bytes of r01 up to the middle of the last frame. The five whole frames are playable; there is no type 0 record and no index.', full.slice(0, frames[5].offset + 9), {
  ...expected, frames: frames.slice(0, 5), complete: false, index: null,
});

// --- r03: additions of a later release --------------------------------------

{
  const header = { protocol: 'posy/1', avatar_type: 'vrm0', sends: ['bones', 'later_type'], later_field: { a: 1 } };
  const start = file(header, []);
  const a = start.length;
  const one = record(1, frame(1, 40));
  const unknown = record(77, [1, 2, 3, 4, 5]);
  const two = record(1, frame(2, 80));
  write('r03-later-additions', 'Reserved preamble bytes that are not 0, a header field, a data type and a record type of a later release, and bytes after the type 0 record that are no index. A reader ignores them all.',
    file(header, concat(one, unknown, two, record(0, []), [9, 9, 9]), { reserved: [1, 2, 3] }), {
      expect: 'accept', header, declarations: {},
      frames: [{ time_ms: 0, offset: a, declaration: 0 }, { time_ms: 40, offset: a + one.length + unknown.length, declaration: 0 }],
      complete: true, index: null,
    });
}

// --- r04: records a reader skips --------------------------------------------

{
  const header = { protocol: 'posy/1', avatar_type: 'vrm1', sends: ['bones'] };
  const body = [];
  const start = file(header, []).length;
  const kept = [];
  const declarations = {};
  let inForce = 0;
  const add = (type, payload, timeMs) => {
    const offset = start + body.length;
    body.push(...record(type, payload));
    if (timeMs !== undefined) kept.push({ time_ms: timeMs, offset, declaration: inForce });
    return offset;
  };
  add(1, frame(1, 1000), 0);
  add(1, frame(2, 1033).slice(0, 19)); // one byte short
  add(1, []); // no frame at all
  add(1, frame(3, 1066, {}, 4)); // version byte 4
  add(1, frame(4, 900)); // before the frame that was kept last
  add(1, frame(5, 1100), 100);
  add(2, ascii('{"sends":["bones"]}')); // avatar_type is missing
  add(1, frame(6, 1133)); // under no valid declaration
  const good = { avatar_type: 'vrm0', sends: ['bones'] };
  inForce = add(2, ascii(JSON.stringify(good)));
  declarations[inForce] = good;
  add(1, frame(7, 1200), 200);
  add(0, []);
  write('r04-skipped-records', 'Between three good frames: a frame one byte short, an empty one, one of version 4, one that lies before its predecessor, and one behind a declaration that is not valid. A reader skips these five and plays the three.',
    file(header, body), { expect: 'accept', header, declarations, frames: kept, complete: true, index: null });
}

// --- r05: an index that does not fit the file --------------------------------

{
  const bad = full.slice();
  const indexStart = full.length - 12 - 3 * 24;
  bad.set(u32(full.length + 5), indexStart + 24 + 4); // the second entry's frame lies behind the file
  write('r05-bad-index', 'r01 with an index entry that points behind the end of the file. A reader ignores the index and reads from the start.', bad, { ...expected, index: null });
}

// --- files a reader refuses --------------------------------------------------

const GOOD = { protocol: 'posy/1', avatar_type: 'vrm1', sends: ['bones'] };
const body = concat(record(1, frame(1, 0)), record(0, []));
const reject = (name, reason, bytes) => write(name, reason, bytes, { expect: 'reject', reason });
reject('r10-not-a-recording', 'The file does not begin with PSYR.', file(GOOD, body, { magic: 'PSYQ' }));
reject('r11-major-2', 'The major version is 2.', file(GOOD, body, { major: 2 }));
reject('r12-header-too-long', 'The stated header length is above 1 MiB.', file(GOOD, body, { length: (1 << 20) + 1 }));
reject('r13-header-not-json', 'The header is no JSON object.', file('{"protocol":"posy/1",', body));
reject('r14-other-protocol', 'The header names posy/2.', file({ ...GOOD, protocol: 'posy/2' }, body));
reject('r15-no-avatar-type', 'avatar_type is missing.', file({ protocol: 'posy/1', sends: ['bones'] }, body));
reject('r16-root-without-playspace', 'sends has root, but there is no playspace.', file({ ...GOOD, sends: ['bones', 'root'] }, body));
reject('r17-extra-without-lists', 'sends has extra, but there are no lists.', file({ ...GOOD, sends: ['bones', 'extra'] }, body));

console.log(`r01: ${full.length} B, header ends at ${headerEnd}`);
