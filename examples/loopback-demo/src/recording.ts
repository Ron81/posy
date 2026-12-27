// Recordings (spec/Posy-Recording.md): the sender's frames as a .posy file, and a player that
// drives an avatar from one.
import * as THREE from 'three';
import {
  RecordingWriter, decode, readRecording,
  type Frame, type HandFingers, type Quat, type RecordedFrame, type RecordingDeclaration, type RecordingHeader,
} from 'posy';
import { NO_EXTRAS, type ExtraDecl } from './declare.ts';

/** Collects what the sender puts on the wire. */
export class Recorder {
  private readonly pieces: Uint8Array[] = [];
  private readonly writer: RecordingWriter;
  private declared: string;
  private firstMs = -1;
  /** Playback time so far. */
  lengthMs = 0;
  frameCount = 0;

  constructor(declaration: RecordingDeclaration) {
    this.writer = new RecordingWriter({ ...declaration, title: 'Posy demo' }, (piece) => this.pieces.push(piece));
    this.declared = JSON.stringify(declaration);
  }

  /** One frame as it was sent, with the declaration it follows. */
  add(bytes: Uint8Array, timestampMs: number, declaration: RecordingDeclaration): void {
    const now = JSON.stringify(declaration);
    if (now !== this.declared) {
      this.writer.declare(declaration);
      this.declared = now;
    }
    this.writer.frame(bytes);
    if (this.firstMs < 0) this.firstMs = timestampMs;
    this.lengthMs = timestampMs - this.firstMs;
    this.frameCount++;
  }

  finish(): Uint8Array {
    this.writer.finish();
    const file = new Uint8Array(this.pieces.reduce((n, p) => n + p.length, 0));
    let off = 0;
    for (const p of this.pieces) {
      file.set(p, off);
      off += p.length;
    }
    return file;
  }
}

// A longer gap is a pause of the sender, not a movement (section 6): the pose holds and blends
// into the next one at the end.
const LONGEST_BRIDGE_MS = 1500;
const BLEND_MS = 200;

export interface Shown {
  frame: Frame;
  extra: ExtraDecl;
  declaration: RecordingDeclaration;
}

export class Player {
  readonly header: RecordingHeader;
  readonly durationMs: number;
  /** The file has its end record; otherwise it broke off. */
  readonly complete: boolean;
  readonly skipped: number;
  readonly frameCount: number;
  timeMs = 0;
  playing = true;
  loop: boolean;

  private readonly frames: RecordedFrame[];
  /** Per frame: the last frame up to it that has a root block, or -1. It stays in force (§5.4). */
  private readonly rootAt: Int32Array;
  private readonly extras = new Map<RecordingDeclaration, ExtraDecl>();
  private readonly decoded = new Map<number, Frame>();

  /** Throws if the file is no recording, or holds no frame. */
  constructor(file: Uint8Array) {
    const { header, frames, complete, skipped } = readRecording(file);
    if (frames.length === 0) throw new Error('the recording has no frames');
    this.header = header;
    this.frames = frames;
    this.complete = complete;
    this.skipped = skipped;
    this.frameCount = frames.length;
    this.durationMs = Math.max(frames[frames.length - 1].timeMs, Number(header.duration_ms) || 0);
    this.loop = header.loop === true;
    this.rootAt = new Int32Array(frames.length);
    frames.forEach((_, i) => (this.rootAt[i] = this.frame(i).root ? i : i > 0 ? this.rootAt[i - 1] : -1));
  }

  advance(ms: number): void {
    if (!this.playing) return;
    this.timeMs += ms;
    if (this.timeMs < this.durationMs) return;
    if (this.loop && this.durationMs > 0) this.timeMs %= this.durationMs;
    else {
      this.timeMs = this.durationMs;
      this.playing = false;
    }
  }

  /** The pose at the current time, between two frames (§8.2). */
  shown(): Shown {
    let lo = 0;
    let hi = this.frames.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.frames[mid].timeMs <= this.timeMs) lo = mid;
      else hi = mid - 1;
    }
    const { timeMs, declaration } = this.frames[lo];
    const next = this.frames[lo + 1];
    let frame = this.withRoot(lo);
    // Frames of two declarations do not mix: the extras differ, and the avatar may.
    if (next && next.declaration === declaration) {
      const gap = next.timeMs - timeMs;
      const span = gap > LONGEST_BRIDGE_MS ? BLEND_MS : Math.max(1, gap);
      const k = 1 - (next.timeMs - this.timeMs) / span;
      if (k > 0) frame = mix(frame, this.withRoot(lo + 1), Math.min(1, k));
    }
    return { frame, extra: this.extraOf(declaration), declaration };
  }

  private frame(i: number): Frame {
    const known = this.decoded.get(i);
    if (known) return known;
    const { bytes, declaration } = this.frames[i];
    const { bones, values } = this.extraOf(declaration);
    const frame = decode(bytes, bones.length + values.length > 0 ? { bones: bones.length, values: values.length } : undefined);
    if (this.decoded.size > 8) this.decoded.clear(); // a few neighbours are all a player needs
    this.decoded.set(i, frame);
    return frame;
  }

  private withRoot(i: number): Frame {
    const frame = this.frame(i);
    return frame.root || this.rootAt[i] < 0 ? frame : { ...frame, root: this.frame(this.rootAt[i]).root };
  }

  /** One object per declaration: the avatar compares it to see a change. */
  private extraOf(d: RecordingDeclaration): ExtraDecl {
    let extra = this.extras.get(d);
    if (!extra) {
      extra = d.sends.includes('extra') && d.extra ? { ...d.extra, since: 0 } : NO_EXTRAS;
      this.extras.set(d, extra);
    }
    return extra;
  }
}

// ---------------------------------------------------------------------------
// Interpolation (§8.2)
// ---------------------------------------------------------------------------

const _a = new THREE.Quaternion();
const _b = new THREE.Quaternion();

function slerp(a: Quat, b: Quat, k: number): Quat {
  _a.set(a.x, a.y, a.z, a.w).slerp(_b.set(b.x, b.y, b.z, b.w), k);
  return { x: _a.x, y: _a.y, z: _a.z, w: _a.w };
}
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
const lerpBytes = (a: Uint8Array, b: Uint8Array, k: number) => a.map((v, i) => Math.round(lerp(v, b[i], k)));

function lerpHand(a: HandFingers, b: HandFingers, k: number): HandFingers {
  return {
    curl: a.curl.map((v, i) => lerp(v, b.curl[i], k)) as HandFingers['curl'],
    splay: a.splay.map((v, i) => lerp(v, b.splay[i], k)) as HandFingers['splay'],
    thumbOpposition: lerp(a.thumbOpposition, b.thumbOpposition, k),
  };
}

/** A part that only one of the two frames has is shown as `a` has it. */
function mix(a: Frame, b: Frame, k: number): Frame {
  const out: Frame = { ...a, bones: new Map() };
  for (const [bit, q] of a.bones) {
    const to = b.bones.get(bit);
    out.bones.set(bit, to ? slerp(q, to, k) : q);
  }
  if (a.root && b.root) {
    out.root = { x: lerp(a.root.x, b.root.x, k), y: lerp(a.root.y, b.root.y, k), z: lerp(a.root.z, b.root.z, k), h: lerp(a.root.h, b.root.h, k) };
  }
  if (a.fingers && b.fingers) {
    out.fingers = { left: lerpHand(a.fingers.left, b.fingers.left, k), right: lerpHand(a.fingers.right, b.fingers.right, k) };
  }
  if (a.expressions && b.expressions && a.expressions.perfectSync === b.expressions.perfectSync) {
    out.expressions = {
      perfectSync: a.expressions.perfectSync,
      weights: lerpBytes(a.expressions.weights, b.expressions.weights, k),
      gazeYaw: lerp(a.expressions.gazeYaw, b.expressions.gazeYaw, k),
      gazePitch: lerp(a.expressions.gazePitch, b.expressions.gazePitch, k),
    };
  }
  if (a.extra && b.extra) {
    out.extra = { bones: a.extra.bones.map((q, i) => slerp(q, b.extra!.bones[i], k)), values: lerpBytes(a.extra.values, b.extra.values, k) };
  }
  return out;
}
