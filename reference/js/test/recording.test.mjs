import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  PosyRecordingError, RECORDING_TRAILER_SIZE, RecordingReader, RecordingWriter,
  decode, encode, findRecordingEntry, readRecording, readRecordingIndex, readRecordingTrailer,
} from '../dist/index.js';

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../../../testvectors/recordings');
const load = (name) => new Uint8Array(readFileSync(join(DIR, `${name}.posy`)));

const indexOf = (file) => {
  const t = readRecordingTrailer(file.subarray(-RECORDING_TRAILER_SIZE), file.length);
  return t && readRecordingIndex(file.subarray(t.start, t.end), t.start);
};
/** The payload of the record at an offset. */
const payloadAt = (file, at) => file.slice(at + 3, at + 3 + file[at] + 256 * file[at + 1]);

for (const jf of readdirSync(DIR).filter((f) => f.endsWith('.json')).sort()) {
  const vec = JSON.parse(readFileSync(join(DIR, jf), 'utf8'));
  test(`recording ${vec.name} (${vec.expect})`, () => {
    const file = load(vec.name);
    assert.equal(file.length, vec.size);
    if (vec.expect === 'reject') {
      assert.throws(() => readRecording(file), PosyRecordingError);
      return;
    }
    const got = readRecording(file);
    assert.deepEqual(got.header, vec.header);
    assert.equal(got.complete, vec.complete);
    const frames = vec.frames.map((f) => ({
      timeMs: f.time_ms,
      bytes: payloadAt(file, f.offset),
      declaration: f.declaration === 0 ? vec.header : vec.declarations[f.declaration],
    }));
    assert.deepEqual(got.frames, frames);
    const index = vec.index && vec.index.map(({ time_ms, ...e }) => ({ timeMs: time_ms, ...e }));
    assert.deepEqual(indexOf(file), index);

    // Pieces of any size give the same frames.
    for (const size of [1, 7, 64]) {
      const reader = new RecordingReader();
      const out = [];
      for (let i = 0; i < file.length; i += size) out.push(...reader.push(file.subarray(i, i + size)));
      assert.deepEqual(out, frames, `in pieces of ${size}`);
      assert.equal(reader.ended, vec.complete);
    }
  });
}

const identity = { x: 0, y: 0, z: 0, w: 1 };
const frame = (seq, timestampMs, more = {}) => encode({ version: 5, seq, timestampMs, bones: new Map([[0, identity]]), ...more });
const HEADER = { avatar_type: 'vrm1', sends: ['bones', 'root'], playspace: { w: 1920, h: 1080 } };
const collect = (header = HEADER) => {
  const pieces = [];
  return { writer: new RecordingWriter(header, (b) => pieces.push(b)), file: () => new Uint8Array(Buffer.concat(pieces)) };
};

test('recording: a jump through the index finds what reading from the start finds', () => {
  const { writer, file: done } = collect();
  const other = { avatar_type: 'pmx', sends: ['bones', 'extra'], extra: { bones: ['a'], values: ['b', 'c'] } };
  for (let i = 0; i < 3000; i++) {
    if (i === 1000) writer.declare(other);
    if (i === 2000) writer.declare(HEADER);
    const more = i >= 1000 && i < 2000
      ? { extra: { bones: [identity], values: Uint8Array.of(i & 255, 7) } }
      : i % 50 === 0 ? { root: { x: i, y: 0, z: -i, h: 0x8000 } } : {};
    writer.frame(frame(i & 0xffff, i * 33, more));
  }
  writer.finish();
  const file = done();
  const all = readRecording(file);
  assert.equal(all.frames.length, 3000);
  const index = indexOf(file);
  assert.ok(Math.abs(index.length - 97) <= 3, `about one entry per second: ${index.length}`);

  for (const ms of [0, 999, 33000, 40123, 66000, 98000, 1e9]) {
    const entry = findRecordingEntry(index, ms);
    const reader = new RecordingReader();
    reader.push(file.subarray(0, 12 + new DataView(file.buffer, file.byteOffset).getUint32(8, true)));
    reader.jump(entry, entry.declaration ? file.subarray(entry.declaration) : undefined);
    const rest = reader.push(file.subarray(entry.frame));
    const from = all.frames.findIndex((f) => f.timeMs === entry.timeMs);
    assert.deepEqual(rest, all.frames.slice(from));
    let root;
    for (const f of all.frames.slice(0, from + 1)) root = decode(f.bytes, f.declaration.extra && { bones: 1, values: 2 }).root ?? root;
    assert.deepEqual(entry.root, root);
  }
});

test('recording: an index that leads to another record is found out', () => {
  const file = load('r01-complete');
  const [first] = indexOf(file);
  const reader = new RecordingReader();
  reader.push(file);
  const { declaration } = indexOf(file)[2];
  reader.jump({ ...first, frame: declaration });
  assert.throws(() => reader.push(file.subarray(declaration)), PosyRecordingError);
  assert.throws(() => reader.jump({ ...first, declaration: first.frame }, file.subarray(first.frame)), PosyRecordingError);
});

test('recording: the writer refuses what a file must not hold', () => {
  const { writer } = collect();
  writer.frame(frame(1, 1000));
  assert.throws(() => writer.frame(frame(2, 999)), PosyRecordingError);
  assert.throws(() => writer.frame(frame(2, 1033).slice(1)));
  const old = frame(2, 1033);
  old[0] = 4;
  assert.throws(() => writer.frame(old), PosyRecordingError);
  assert.throws(() => writer.declare({ avatar_type: 'vrm1', sends: ['extra'] }), PosyRecordingError);
  writer.finish();
  assert.throws(() => writer.frame(frame(3, 1066)), PosyRecordingError);
  assert.throws(() => collect({ ...HEADER, playspace: undefined }), PosyRecordingError);
});

test('recording: without frames there is no index', () => {
  const { writer, file } = collect();
  writer.finish();
  assert.equal(indexOf(file()), null);
  assert.deepEqual(readRecording(file()).frames, []);
});

test('recording: damaged bytes never do more than raise PosyRecordingError', () => {
  const good = load('r01-complete');
  let seed = 1;
  const random = (n) => (seed = (seed * 48271) % 0x7fffffff) % n;
  for (let i = 0; i < 5000; i++) {
    const bad = good.slice(0, 1 + random(good.length));
    for (let k = 0; k < 1 + random(4); k++) bad[random(bad.length)] = random(256);
    try {
      readRecording(bad);
      indexOf(bad);
    } catch (e) {
      assert.ok(e instanceof PosyRecordingError, String(e.stack));
    }
  }
});
