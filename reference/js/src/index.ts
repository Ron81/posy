// Public API for the Posy reference codec (spec §5).
// If this code ever disagrees with the spec, the spec wins.

export type { Quat } from './quat.js';
export { packQuat, unpackQuat } from './quat.js';
export { encode, PosyEncodeError } from './encode.js';
export { decode, timestampOf, PosyDecodeError } from './decode.js';
export { checkFrame, grantDeclaration } from './relay.js';
export type { FrameVerdict, ServerLimits } from './relay.js';
export type { RecordedFrame, RecordingDeclaration, RecordingHeader, RecordingIndexEntry } from './recording.js';
export {
  RecordingReader, RecordingWriter, PosyRecordingError, RECORDING_TRAILER_SIZE,
  findRecordingEntry, readRecording, readRecordingIndex, readRecordingTrailer,
} from './recording.js';
export { BONE_NAMES, BLENDSHAPE_NAMES, STANDARD_SYNC_NAMES, FINGER_BLOCK_FIELDS, DATA_TYPES, ERROR_CODES } from './tables.generated.js';

import type { Quat } from './quat.js';

export interface HandFingers {
  /** thumb, index, middle, ring, little */
  curl: [number, number, number, number, number];
  splay: [number, number, number, number, number];
  thumbOpposition: number;
}

/** The `version` byte this release writes: the minor revision of the spec (§9). */
export const VERSION = 5;

export interface Frame {
  /** Senders write `VERSION`. Any value 0–15 decodes (§9). */
  version: number;
  seq: number;
  timestampMs: number;
  /** key = bit index; encoded in ascending bit order */
  bones: Map<number, Quat>;
  /** x, y: u16 playspace-normalised; z: i16 depth in mm; h: u16 hips height, 32768 = standing (§5.4) */
  root?: { x: number; y: number; z: number; h: number };
  fingers?: { left: HandFingers; right: HandFingers };
  expressions?: {
    perfectSync: boolean;
    /**
     * 13 slots (VRM-Sync) or 52 (Perfect-Sync), raw bytes 0..255 (§5.6). The VRM-Sync
     * block is the VRM expression presets and nothing else; a VRM-Sync sender declares a
     * tongue as extra values (§2.6, §5.8). In Perfect-Sync, `tongueOut` is weight 51.
     */
    weights: Uint8Array;
    gazeYaw: number;
    gazePitch: number;
  };
  /** Declared extras (§5.8), both in the order of the declaration. Values are raw bytes 0..255. */
  extra?: { bones: Quat[]; values: Uint8Array };
}

/** Lengths of the `bones` and `values` lists of a declaration (§2.6). */
export interface ExtraCounts {
  bones: number;
  values: number;
}

// Flag bits (§5.2).
export const FLAG_PERFECT_SYNC = 1 << 0;
export const FLAG_HAS_ROOT = 1 << 1;
export const FLAG_HAS_FINGERS = 1 << 2;
export const FLAG_HAS_EXPRESSIONS = 1 << 3;
/** Bit 4: reserved since 1.4.6 (it was `IDLE`); never set, ignored on receive. */
export const FLAG_HAS_EXTRA = 1 << 5;
/** Bits 6–7: unset in this revision. Behind one of them a later revision appends a block (§9). */
export const FLAG_LATER_BLOCK = (1 << 6) | (1 << 7);

/** Lowest / highest finger bone bit (§4). Carried per-joint by the `finger_bones` type,
 * or synthesised from the compact finger block (§5.5) — never both in one frame. */
export const FINGER_BIT_LOW = 25;
export const FINGER_BIT_HIGH = 54;
/** Mask of all 30 finger bone bits (25–54), the `finger_bones` type (§4). */
export const FINGER_BONES_MASK = ((1n << 55n) - (1n << 25n));
