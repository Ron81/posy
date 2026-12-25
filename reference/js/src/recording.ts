// Recordings: a sender's stream as a file (spec/Posy-Recording.md).
//
// The writer appends through a callback, the reader takes the file in pieces of any size, so
// neither needs the whole file in memory. Frames go through as bytes; decode() reads them.
import { decode, timestampOf } from './decode.js';
import type { ExtraCounts } from './index.js';
import { FLAG_HAS_ROOT } from './index.js';

export class PosyRecordingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PosyRecordingError';
  }
}

/** What describes the frames: part of the header, and the payload of a declaration record. */
export interface RecordingDeclaration {
  /** `vrm1`, `vrm0`, `pmx`, or another name. */
  avatar_type: string;
  sends: string[];
  /** The lists of §2.6; needed when `sends` has `extra`. */
  extra?: { bones: string[]; values: string[] };
  /** Needed when `sends` has `root`. */
  playspace?: { w: number; h: number };
  /** Width of the playspace in metres (§2.1). */
  playspace_m?: { w: number };
}

export interface RecordingHeader extends RecordingDeclaration {
  protocol: 'posy/1';
  duration_ms?: number;
  loop?: boolean;
  title?: string;
  author?: string;
  licence?: string;
}

export interface RecordedFrame {
  /** Playback time: 0 at the first frame of the file. */
  timeMs: number;
  /** The frame as it was sent. */
  bytes: Uint8Array;
  /** The declaration the frame follows. */
  declaration: RecordingDeclaration;
}

export interface RecordingIndexEntry {
  timeMs: number;
  /** Offset of the frame's record. */
  frame: number;
  /** Offset of the declaration record in force, 0 = the header. */
  declaration: number;
  /** The root block (§5.4) in force at the frame. */
  root?: { x: number; y: number; z: number; h: number };
}

const MAGIC = 0x52595350; // "PSYR", little-endian
const TRAILER_MAGIC = 0x58595350; // "PSYX"
const MAJOR = 1;
const PREAMBLE = 12;
const MAX_HEADER = 1 << 20;
const RECORD_HEAD = 3;
const ENTRY = 24;
/** Size of the trailer: read this many bytes from the end of a file to find its index. */
export const RECORDING_TRAILER_SIZE = 12;
/** The lowest `version` byte that identifies a layout (§9). */
const FIRST_VERSION = 5;

const END = 0;
const FRAME = 1;
const DECLARATION = 2;

const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNames = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 255 && v.every((n) => typeof n === 'string');
const isSize = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Why `v` is no declaration, or null if it is one. Fields it does not know are no fault. */
function fault(v: unknown): string | null {
  if (!isObject(v)) return 'not a JSON object';
  if (typeof v.avatar_type !== 'string' || v.avatar_type === '') return 'avatar_type is missing';
  if (!Array.isArray(v.sends) || !v.sends.every((t) => typeof t === 'string')) return 'sends is missing';
  if (v.sends.includes('extra') && !(isObject(v.extra) && isNames(v.extra.bones) && isNames(v.extra.values))) return 'extra needs its two lists of at most 255 names';
  if (v.sends.includes('root') && v.playspace === undefined) return 'root needs a playspace';
  if (v.playspace !== undefined && !(isObject(v.playspace) && isSize(v.playspace.w) && isSize(v.playspace.h))) return 'playspace is not valid';
  if (v.playspace_m !== undefined && !(isObject(v.playspace_m) && isSize(v.playspace_m.w))) return 'playspace_m is not valid';
  return null;
}

function counts(d: RecordingDeclaration): ExtraCounts | undefined {
  return d.sends.includes('extra') && d.extra ? { bones: d.extra.bones.length, values: d.extra.values.length } : undefined;
}

function parseJson(bytes: Uint8Array): unknown {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
  } catch {
    return undefined;
  }
}

/** Throws unless the frame may stand in a recording under this declaration. */
function checkFrame(bytes: Uint8Array, d: RecordingDeclaration): void {
  const { version } = decode(bytes, counts(d));
  if (version < FIRST_VERSION) throw new PosyRecordingError(`version byte ${version} does not identify a layout`);
}

/** The 8 bytes of the root block, or null if the (valid) frame has none. It follows the bones. */
function rootBytes(frame: Uint8Array): Uint8Array | null {
  if (!(frame[1] & FLAG_HAS_ROOT)) return null;
  let bones = 0;
  for (let i = 8; i < 16; i++) for (let b = frame[i]; b; b &= b - 1) bones++;
  return frame.slice(16 + 4 * bones, 24 + 4 * bones);
}

/**
 * Writes a recording piece by piece. `write` gets the bytes in file order; what it does with
 * them (collect, stream to a disk) is the caller's.
 */
export class RecordingWriter {
  private offset = 0;
  private declaration: RecordingDeclaration;
  private declarationOffset = 0;
  private lastTimestamp: number | null = null;
  private timeMs = 0;
  private root: Uint8Array | null = null;
  private readonly index: Uint8Array[] = [];
  private lastIndexed = 0;
  private finished = false;

  constructor(
    header: Omit<RecordingHeader, 'protocol'>,
    private readonly write: (bytes: Uint8Array) => void,
    /** Time between two entries of the index. */
    private readonly indexEveryMs = 1000,
  ) {
    const why = fault(header);
    if (why) throw new PosyRecordingError(`header: ${why}`);
    this.declaration = header;
    const json = new TextEncoder().encode(JSON.stringify({ protocol: 'posy/1', ...header }));
    if (json.length > MAX_HEADER) throw new PosyRecordingError(`header of ${json.length} B exceeds ${MAX_HEADER} B`);
    const out = new Uint8Array(PREAMBLE + json.length);
    const dv = view(out);
    dv.setUint32(0, MAGIC, true);
    dv.setUint8(4, MAJOR);
    dv.setUint32(8, json.length, true);
    out.set(json, PREAMBLE);
    this.append(out);
  }

  /** A new declaration for the frames after it. It replaces the previous one as a whole. */
  declare(declaration: RecordingDeclaration): void {
    const why = fault(declaration);
    if (why) throw new PosyRecordingError(`declaration: ${why}`);
    const { avatar_type, sends, extra, playspace, playspace_m } = declaration;
    const json = new TextEncoder().encode(JSON.stringify({ avatar_type, sends, extra, playspace, playspace_m }));
    const at = this.offset;
    this.record(DECLARATION, json);
    this.declaration = declaration;
    this.declarationOffset = at;
  }

  /** One encoded frame, stored unchanged. Throws on a frame that does not belong here. */
  frame(bytes: Uint8Array): void {
    checkFrame(bytes, this.declaration);
    const timestamp = timestampOf(bytes);
    const first = this.lastTimestamp === null;
    const step = first ? 0 : (timestamp - this.lastTimestamp!) | 0;
    if (step < 0) throw new PosyRecordingError('frame lies before the previous one');
    const at = this.offset;
    this.record(FRAME, bytes);
    this.lastTimestamp = timestamp;
    this.timeMs += step;
    this.root = rootBytes(bytes) ?? this.root;

    if (first || this.timeMs - this.lastIndexed >= this.indexEveryMs) {
      this.lastIndexed = this.timeMs;
      const entry = new Uint8Array(ENTRY);
      const dv = view(entry);
      dv.setUint32(0, this.timeMs, true);
      dv.setUint32(4, at, true);
      dv.setUint32(8, this.declarationOffset, true);
      dv.setUint32(12, this.root ? 1 : 0, true);
      if (this.root) entry.set(this.root, 16);
      this.index.push(entry);
    }
  }

  /** Ends the records and appends the index. The writer takes nothing more after it. */
  finish(): void {
    this.record(END, new Uint8Array(0));
    this.finished = true;
    if (this.index.length === 0) return;
    const at = this.offset;
    for (const entry of this.index) this.append(entry);
    const trailer = new Uint8Array(RECORDING_TRAILER_SIZE);
    const dv = view(trailer);
    dv.setUint32(0, at, true);
    dv.setUint32(4, this.index.length, true);
    dv.setUint32(8, TRAILER_MAGIC, true);
    this.append(trailer);
  }

  private record(type: number, payload: Uint8Array): void {
    if (this.finished) throw new PosyRecordingError('the recording is finished');
    if (payload.length > 0xffff) throw new PosyRecordingError(`record of ${payload.length} B exceeds 65535 B`);
    if (this.offset > 0xffffffff) throw new PosyRecordingError('the file exceeds 4 GiB');
    const out = new Uint8Array(RECORD_HEAD + payload.length);
    view(out).setUint16(0, payload.length, true);
    out[2] = type;
    out.set(payload, RECORD_HEAD);
    this.append(out);
  }

  private append(bytes: Uint8Array): void {
    this.offset += bytes.length;
    this.write(bytes);
  }
}

/**
 * Reads a recording from pieces of any size, in file order, and returns the frames each piece
 * completes. Throws PosyRecordingError on a file that has to be refused. What a reader skips
 * (section 6) is counted in `skipped`.
 */
export class RecordingReader {
  /** Known once enough of the file has arrived. */
  header: RecordingHeader | null = null;
  /** The type 0 record has been read: the recording is complete. */
  ended = false;
  /** Frames that were left out because they are not valid or lie before their predecessor. */
  skipped = 0;

  private rest: Uint8Array = new Uint8Array(0);
  /** Null after a declaration record that is not valid. */
  private declaration: RecordingDeclaration | null = null;
  private lastTimestamp: number | null = null;
  private timeMs = 0;
  /** Set by a jump: the next record has to be a frame, or the index was wrong. */
  private jumped = false;

  push(piece: Uint8Array): RecordedFrame[] {
    if (this.ended) return [];
    let buf = piece;
    if (this.rest.length > 0) {
      buf = new Uint8Array(this.rest.length + piece.length);
      buf.set(this.rest);
      buf.set(piece, this.rest.length);
    }
    const dv = view(buf);
    let off = 0;

    if (!this.header) {
      const length = this.preamble(buf);
      if (length === null || buf.length < PREAMBLE + length) {
        this.rest = buf.slice();
        return [];
      }
      this.header = this.readHeader(buf.subarray(PREAMBLE, PREAMBLE + length));
      this.declaration = this.header;
      off = PREAMBLE + length;
    }

    const frames: RecordedFrame[] = [];
    while (buf.length - off >= RECORD_HEAD) {
      const length = dv.getUint16(off, true);
      const type = dv.getUint8(off + 2);
      if (this.jumped && type !== FRAME) throw new PosyRecordingError('the index does not lead to a frame');
      this.jumped = false;
      if (type === END) {
        this.ended = true;
        this.rest = new Uint8Array(0);
        return frames;
      }
      if (buf.length - off - RECORD_HEAD < length) break;
      const payload = buf.slice(off + RECORD_HEAD, off + RECORD_HEAD + length);
      off += RECORD_HEAD + length;
      if (type === FRAME) this.readFrame(payload, frames);
      else if (type === DECLARATION) this.declaration = asDeclaration(payload);
    }
    this.rest = buf.slice(off);
    return frames;
  }

  /**
   * Goes on at an entry of the index: the next `push` starts with the byte at `entry.frame`.
   * `declarationRecord` is the record at `entry.declaration`, left out when that is 0. The header
   * must have been read. The root block in force is `entry.root`. Where the index leads to
   * another record, this or the next `push` throws: read the file from the start instead.
   */
  jump(entry: RecordingIndexEntry, declarationRecord?: Uint8Array): void {
    if (!this.header) throw new PosyRecordingError('read the header before jumping');
    let declaration: RecordingDeclaration | null = this.header;
    if (entry.declaration !== 0) {
      const r = declarationRecord;
      const whole = r !== undefined && r.length >= RECORD_HEAD && r[2] === DECLARATION && r.length >= RECORD_HEAD + view(r).getUint16(0, true);
      if (!whole) throw new PosyRecordingError('the index does not lead to a declaration');
      declaration = asDeclaration(r.subarray(RECORD_HEAD, RECORD_HEAD + view(r).getUint16(0, true)));
    }
    this.declaration = declaration;
    this.lastTimestamp = null;
    this.timeMs = entry.timeMs;
    this.rest = new Uint8Array(0);
    this.ended = false;
    this.jumped = true;
  }

  /** Checks as much of the preamble as has arrived; the header's length once it is all there. */
  private preamble(buf: Uint8Array): number | null {
    for (let i = 0; i < Math.min(4, buf.length); i++) {
      if (buf[i] !== ((MAGIC >> (8 * i)) & 0xff)) throw new PosyRecordingError('not a Posy recording');
    }
    if (buf.length > 4 && buf[4] !== MAJOR) throw new PosyRecordingError(`recording of major version ${buf[4]}`);
    if (buf.length < PREAMBLE) return null;
    const length = view(buf).getUint32(8, true);
    if (length > MAX_HEADER) throw new PosyRecordingError(`header of ${length} B exceeds ${MAX_HEADER} B`);
    return length;
  }

  private readHeader(bytes: Uint8Array): RecordingHeader {
    const header = parseJson(bytes);
    const why = fault(header);
    if (why) throw new PosyRecordingError(`header: ${why}`);
    if ((header as RecordingHeader).protocol !== 'posy/1') throw new PosyRecordingError('header: protocol is not posy/1');
    return header as RecordingHeader;
  }

  private readFrame(bytes: Uint8Array, out: RecordedFrame[]): void {
    let step = 0;
    try {
      if (!this.declaration) throw new PosyRecordingError('no valid declaration');
      checkFrame(bytes, this.declaration);
      if (this.lastTimestamp !== null) step = (timestampOf(bytes) - this.lastTimestamp) | 0;
      if (step < 0) throw new PosyRecordingError('frame lies before the previous one');
    } catch {
      this.skipped++;
      return;
    }
    this.lastTimestamp = timestampOf(bytes);
    this.timeMs += step;
    out.push({ timeMs: this.timeMs, bytes, declaration: this.declaration });
  }
}

function asDeclaration(payload: Uint8Array): RecordingDeclaration | null {
  const d = parseJson(payload);
  return fault(d) ? null : (d as RecordingDeclaration);
}

/**
 * Where the index of a file is, from its last `RECORDING_TRAILER_SIZE` bytes: `count` entries
 * from `start` to `end`. Null if the file has none, or one that does not fit the file.
 */
export function readRecordingTrailer(tail: Uint8Array, fileSize: number): { start: number; end: number; count: number } | null {
  if (tail.length !== RECORDING_TRAILER_SIZE) return null;
  const dv = view(tail);
  if (dv.getUint32(8, true) !== TRAILER_MAGIC) return null;
  const start = dv.getUint32(0, true);
  const count = dv.getUint32(4, true);
  const end = fileSize - RECORDING_TRAILER_SIZE;
  if (count < 1 || start < PREAMBLE || start + count * ENTRY !== end) return null;
  return { start, end, count };
}

/** The entries of an index, given its bytes and its offset in the file. Null if one is not valid. */
export function readRecordingIndex(bytes: Uint8Array, start: number): RecordingIndexEntry[] | null {
  if (bytes.length === 0 || bytes.length % ENTRY !== 0) return null;
  const dv = view(bytes);
  const entries: RecordingIndexEntry[] = [];
  for (let off = 0; off < bytes.length; off += ENTRY) {
    const entry: RecordingIndexEntry = {
      timeMs: dv.getUint32(off, true),
      frame: dv.getUint32(off + 4, true),
      declaration: dv.getUint32(off + 8, true),
    };
    if (dv.getUint32(off + 12, true) & 1) {
      entry.root = { x: dv.getUint16(off + 16, true), y: dv.getUint16(off + 18, true), z: dv.getInt16(off + 20, true), h: dv.getUint16(off + 22, true) };
    }
    const before = entries[entries.length - 1];
    if (entry.frame < PREAMBLE || entry.frame >= start) return null;
    if (entry.declaration !== 0 && (entry.declaration < PREAMBLE || entry.declaration >= entry.frame)) return null;
    if (before ? entry.frame <= before.frame || entry.timeMs < before.timeMs : entry.timeMs !== 0) return null;
    entries.push(entry);
  }
  return entries;
}

/** The entry to start from for a moment: the last one that is not after it. */
export function findRecordingEntry(entries: readonly RecordingIndexEntry[], timeMs: number): RecordingIndexEntry {
  let lo = 0;
  let hi = entries.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (entries[mid].timeMs <= timeMs) lo = mid;
    else hi = mid - 1;
  }
  return entries[lo];
}

/** A whole file at once. */
export function readRecording(file: Uint8Array): { header: RecordingHeader; frames: RecordedFrame[]; complete: boolean; skipped: number } {
  const reader = new RecordingReader();
  const frames = reader.push(file);
  if (!reader.header) throw new PosyRecordingError('the file ends inside its header');
  return { header: reader.header, frames, complete: reader.ended, skipped: reader.skipped };
}
