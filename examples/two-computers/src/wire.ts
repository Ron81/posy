/**
 * The control messages of the Posy Protocol (section 2), and the structural frame check a relay
 * performs (section 1.2). Pure, without dependencies: the same check runs in a relay, in a
 * client and in tests.
 *
 * How pose travels here:
 *  - lane: WebSocket;
 *  - control messages are JSON objects with a `t` field;
 *  - a pose frame from a sender is one binary message holding exactly the frame;
 *  - a pose frame to a receiver is one binary message with a routing header in front of the
 *    unmodified frame, as the specification requires of a WebSocket that carries more than one
 *    sender (1.3): one byte length L (1-255), L bytes of the sender's `uid` as UTF-8, then the
 *    frame. The relay takes the `uid` from its own connection, never from anything a client sends.
 */

export const POSE_PROTOCOL = "posy/1";

/** What a sender may declare and the server may grant (specification 2.1). The type "tongue" of 1.1–1.4.1 is gone since 1.4.3. */
export const POSE_TYPES = [
  "bones", "legs", "toes", "root", "fingers", "finger_bones", "expressions", "perfect_sync", "extra",
] as const;
export type PoseType = (typeof POSE_TYPES)[number];

/** The type each of these needs beside it (2.1). */
const REQUIRES: Partial<Record<PoseType, PoseType>> = { legs: "bones", toes: "legs", finger_bones: "bones", perfect_sync: "expressions" };

export type PoseTier = "FULL" | "NORMAL" | "MINIMAL" | "OFF";
export const POSE_TIERS: readonly PoseTier[] = ["FULL", "NORMAL", "MINIMAL", "OFF"];

/** Bone-mask bits per type (low 32 bits of the 64-bit mask). */
export const BONE_MASK = { bones: 0x01fe01ff, legs: 0x0000ee00, toes: 0x00011000 } as const;
/** The 30 finger bones of the type `finger_bones`, bits 25–54: bits 25–31 of the low word and 0–22 of the high word. */
export const FINGER_MASK = { low: 0xfe000000, high: 0x007fffff } as const;
/** Bits 55–63 belong to no type. */
const RESERVED_HIGH = 0xff800000;

export const FLAG = {
  PERFECT_SYNC: 1 << 0,
  HAS_ROOT: 1 << 1,
  HAS_FINGERS: 1 << 2,
  HAS_EXPRESSIONS: 1 << 3,
  IDLE: 1 << 4,
  HAS_EXTRA: 1 << 5,
} as const;
/** The flag bits that need a grant: 0–3 and 5. */
const GRANTED_FLAGS = FLAG.PERFECT_SYNC | FLAG.HAS_ROOT | FLAG.HAS_FINGERS | FLAG.HAS_EXPRESSIONS | FLAG.HAS_EXTRA;

export const FRAME_HEADER_BYTES = 16;
export const FRAME_MAX_BYTES = 1100;
/** Longest `uid` the routing header can carry, in UTF-8 bytes. */
export const UID_MAX_BYTES = 255;
/** How many bytes a string takes as UTF-8. */
export function utf8Length(s: string): number {
  let bytes = 0;
  for (const ch of s) { const c = ch.codePointAt(0)!; bytes += c < 0x80 ? 1 : c < 0x800 ? 2 : c < 0x10000 ? 3 : 4; }
  return bytes;
}

/**
 * Take a forwarded message apart: the sender's `uid` as UTF-8 bytes and the frame behind it.
 * Both are views on `message`. Null when the message is too short to hold a header and a frame.
 */
export function splitRoutedFrame(message: Uint8Array): { uid: Uint8Array; frame: Uint8Array } | null {
  const length = message[0];
  if (length === undefined || length === 0 || message.length <= 1 + length) return null;
  return { uid: message.subarray(1, 1 + length), frame: message.subarray(1 + length) };
}

export interface ExtraDeclaration {
  bones: string[];
  values: string[];
  since?: number;
}

// ---- client -> server -------------------------------------------------------------------

export interface PoseHello {
  t: "hello";
  protocol: string;
  transport?: string;
  caps: { sends: PoseType[]; max_rate_hz?: number; extra?: ExtraDeclaration };
}
export interface PoseCaps { t: "caps"; sends: PoseType[]; extra?: ExtraDeclaration }
export interface PoseSubscribe { t: "subscribe"; peer_uid: string; tier: PoseTier }
export interface PosePing { t: "ping"; t1: number }
/**
 * Why a sender that is still connected sends no frames (2.8, since 1.4.6). Its next frame ends
 * it. A recipient treats a reason it does not know as "other".
 */
export const SILENCE_REASONS = ["tracking_error", "client_delay", "other"] as const;
export type SilenceReason = (typeof SILENCE_REASONS)[number];
export const silenceReasonOf = (reason: string): SilenceReason => ((SILENCE_REASONS as readonly string[]).includes(reason) ? (reason as SilenceReason) : "other");
/** A reason is a short lower-case word; one of a later revision is forwarded as it came. */
const SILENCE_REASON = /^[a-z_]{1,32}$/;
export interface PoseSilence { t: "silence"; reason: string }
export type PoseClientMessage = PoseHello | PoseCaps | PoseSubscribe | PosePing | PoseSilence;

// ---- server -> client -------------------------------------------------------------------

export interface PoseSession {
  t: "session";
  session_id: string;
  epoch_unix_ms: number;
  transport: "websocket";
  playspace: { w: number; h: number };
  allowed: PoseType[];
  tiers: { FULL: number; NORMAL: number; MINIMAL: number };
  default_tier: PoseTier;
  /**
   * Whether every forwarded pose message on this connection carries the routing header
   * (specification 1.3, since 1.3.2). This server puts a whole room on one socket, so it is
   * always true here. Absent means false.
   */
  multiplexed?: boolean;
  /**
   * The most extra bones and extras values this server grants one sender (2.6, since 1.4.2).
   * A declaration beyond either is not granted: `"extra"` is absent from `allowed`. Absent
   * means 255 and 255.
   */
  extra_max?: ExtraLimits;
}
export interface ExtraLimits { bones: number; values: number }
/** The limits without `extra_max` (2.6). */
export const EXTRA_MAX: ExtraLimits = { bones: 255, values: 255 };

/** A declaration's extras within limits: each list cut to its limit; undefined where nothing is left. */
export function extraWithin(extra: ExtraDeclaration | undefined, limits: ExtraLimits): ExtraDeclaration | undefined {
  if (!extra) return undefined;
  const bones = extra.bones.slice(0, Math.max(0, limits.bones)), values = extra.values.slice(0, Math.max(0, limits.values));
  return bones.length || values.length ? { ...extra, bones, values } : undefined;
}
export const fitsExtraMax = (extra: ExtraDeclaration, limits: ExtraLimits): boolean => extra.bones.length <= limits.bones && extra.values.length <= limits.values;
export interface PosePeer {
  uid: string;
  /** On this lane the same as `uid`: there is one shared socket and no consumer per peer. */
  consumer_id: string;
  sends: PoseType[];
  extra?: ExtraDeclaration;
}
export interface PosePeers { t: "peers"; add: PosePeer[]; remove: string[] }
/** The most frames per second a sender may send (2.4). 0: nobody wants its frames, pause until the next `rate`. */
export interface PoseRate { t: "rate"; hz: number; /** Why the server asks for less than the others want: "limit" or "load" (2.4). */ reason?: string }
export interface PosePong { t: "pong"; t1: number; ts: number }
export type PoseErrorCode = "BAD_VERSION" | "UNAUTHORIZED_TYPE" | "MALFORMED_THRESHOLD" | "RATE_EXCEEDED" | "UNSUPPORTED_TRANSPORT";
export interface PoseError { t: "error"; code: PoseErrorCode; detail?: string; action?: string }
/** A peer's `silence`, forwarded with its `uid` (2.8). */
export interface PoseSilenceForwarded { t: "silence"; uid: string; reason: string }
export type PoseServerMessage = PoseSession | PosePeers | PoseRate | PosePong | PoseError | PoseSilenceForwarded;

// ---- declaration and grant --------------------------------------------------------------

/** The longest name of an extra bone or value a declaration may carry: with a longer one the extras are not granted. */
export const EXTRA_NAME_MAX = 200;
const isNameList = (v: unknown): v is string[] =>
  Array.isArray(v) && v.length <= 255 && v.every((x) => typeof x === "string" && x.length > 0 && utf8Length(x) <= EXTRA_NAME_MAX) && new Set(v).size === v.length;

/**
 * Check a declaration (specification 2.1, 2.6): the dependencies between the types and the
 * extras lists. A type this server does not know is left out, as if it were not declared
 * (2.7). Returns the cleaned declaration or the reason it is invalid.
 */
export function validateDeclaration(
  sends: unknown, extra: unknown,
): { ok: true; sends: PoseType[]; extra?: ExtraDeclaration } | { ok: false; reason: string } {
  if (!Array.isArray(sends)) return { ok: false, reason: "sends is not a list" };
  const set = new Set<PoseType>();
  for (const s of sends) {
    if (typeof s !== "string") return { ok: false, reason: "a type is not a string" };
    if ((POSE_TYPES as readonly string[]).includes(s)) set.add(s as PoseType);
  }
  for (const t of set) if (REQUIRES[t] && !set.has(REQUIRES[t])) return { ok: false, reason: `${t} requires ${REQUIRES[t]}` };
  if (set.has("finger_bones") && set.has("fingers")) return { ok: false, reason: "fingers and finger_bones exclude each other" };
  // Without two proper lists and a name in one of them the extras are not granted; the rest stands (2.6).
  const { bones, values, since } = (extra ?? {}) as Partial<ExtraDeclaration>;
  const names = isNameList(bones) && isNameList(values) && bones.length + values.length > 0 ? { bones, values, since: Number.isFinite(since) ? since! : 0 } : null;
  if (!names) set.delete("extra");
  return { ok: true, sends: POSE_TYPES.filter((t) => set.has(t)), ...(names && set.has("extra") ? { extra: names } : {}) };
}

/** What is granted of a checked declaration: a type falls with the one it requires (2.1), extras beyond the limit as a whole (2.6). */
export function granted(sends: readonly PoseType[], extra: ExtraDeclaration | undefined, allowed: readonly string[], max: ExtraLimits): PoseType[] {
  const out: PoseType[] = []; // in the order of POSE_TYPES: a required type stands before the one that needs it
  for (const t of sends) if (allowed.includes(t) && (!REQUIRES[t] || out.includes(REQUIRES[t])) && (t !== "extra" || fitsExtraMax(extra!, max))) out.push(t);
  return out;
}

/** What a granted declaration allows in a frame header. */
export interface Grant {
  /** The granted bone bits: 0–31, and 32–63. */
  boneMask: number;
  boneMaskHigh: number;
  flags: number;
  extraBones: number;
  extraValues: number;
}
export const NO_GRANT: Grant = { boneMask: 0, boneMaskHigh: 0, flags: 0, extraBones: 0, extraValues: 0 };

export function grantOf(sends: readonly PoseType[], extra?: ExtraDeclaration): Grant {
  const has = (t: PoseType): boolean => sends.includes(t);
  let boneMask = 0;
  if (has("bones")) boneMask |= BONE_MASK.bones;
  if (has("legs")) boneMask |= BONE_MASK.legs;
  if (has("toes")) boneMask |= BONE_MASK.toes;
  if (has("finger_bones")) boneMask |= FINGER_MASK.low;
  let flags = 0;
  if (has("root")) flags |= FLAG.HAS_ROOT;
  if (has("fingers")) flags |= FLAG.HAS_FINGERS;
  if (has("expressions")) flags |= FLAG.HAS_EXPRESSIONS;
  if (has("perfect_sync")) flags |= FLAG.PERFECT_SYNC;
  if (has("extra")) flags |= FLAG.HAS_EXTRA;
  return {
    boneMask: boneMask >>> 0, boneMaskHigh: has("finger_bones") ? FINGER_MASK.high : 0, flags,
    extraBones: has("extra") && extra ? extra.bones.length : 0,
    extraValues: has("extra") && extra ? extra.values.length : 0,
  };
}

// ---- which declaration a frame follows (2.6) ---------------------------------------------

/** How many declarations of extras are kept per sender: the one in force, those to come, one before. */
const DECLARATIONS_KEPT = 4;

/** How far `since` lies ahead of session time `at`, which wraps (5.7). Below 0 it has passed, and so has one more than 10 s ahead (2.6). */
const ahead = (since = 0, at = 0): number => { const ms = (since - at) | 0; return ms > 10_000 ? -1 : ms; };

/** The list with one more declaration, oldest first. One that was to apply later than `next` is replaced by it. */
export function withDeclaration(list: readonly ExtraDeclaration[], next: ExtraDeclaration): ExtraDeclaration[] {
  return [...list.filter((d) => ahead(d.since, next.since) < 0), next].slice(-DECLARATIONS_KEPT);
}

/**
 * The declaration a frame's extras follow: the newest whose `since` its timestamp has reached.
 * Until then the previous one counts; undefined when there is none.
 */
export function declarationAt(list: readonly ExtraDeclaration[], timestampMs: number): ExtraDeclaration | undefined {
  for (let i = list.length - 1; i >= 0; i--) if (ahead(list[i]!.since, timestampMs) <= 0) return list[i];
  return undefined;
}

/** A grant with the extras that apply at a frame's timestamp; without any, an extras block is not allowed. */
export function grantAt(grant: Grant, extras: readonly ExtraDeclaration[], timestampMs: number): Grant {
  const extra = declarationAt(extras, timestampMs);
  if (!extra) return grant.flags & FLAG.HAS_EXTRA ? { ...grant, flags: grant.flags & ~FLAG.HAS_EXTRA } : grant;
  return { ...grant, extraBones: extra.bones.length, extraValues: extra.values.length };
}

// ---- the relay's frame check ------------------------------------------------------------

export type FrameVerdict = "ok" | "malformed" | "unauthorized";

function popcount32(v: number): number {
  v = v - ((v >>> 1) & 0x55555555);
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
}

/** The length a frame with this header must have (specification 5.1). */
export function expectedFrameLength(flags: number, maskLow: number, maskHigh: number, extraBones: number, extraValues: number): number {
  return (
    FRAME_HEADER_BYTES + 4 * (popcount32(maskLow) + popcount32(maskHigh)) +
    (flags & FLAG.HAS_ROOT ? 8 : 0) + (flags & FLAG.HAS_FINGERS ? 24 : 0) +
    (flags & FLAG.HAS_EXPRESSIONS ? (flags & FLAG.PERFECT_SYNC ? 54 : 15) : 0) +
    (flags & FLAG.HAS_EXTRA ? 4 * extraBones + extraValues : 0)
  );
}

/**
 * The checks of specification 1.2 (as of 1.4), on the header only; the payload is not decoded.
 *  1. version: a 1.x frame;
 *  2. nothing outside the sender's grant, over the whole 64-bit mask and the flags;
 *  3. length exactly as the header says. It comes last: an extras block without a grant has no
 *     size to compare with, and counts as unauthorized.
 * A broken structure is "malformed": version, length, a mask bit 55–63 (they belong to no type),
 * or the finger block together with finger bones. A bit of a type that was not granted is
 * "unauthorized". Reserved flag bits 6–7 are not a reason to reject.
 */
export function checkFrame(frame: Uint8Array, grant: Grant): FrameVerdict {
  if (frame.length < FRAME_HEADER_BYTES || frame.length > FRAME_MAX_BYTES) return "malformed";
  if (frame[0]! >> 4 !== 0) return "malformed";
  const flags = frame[1]!;
  const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
  const low = view.getUint32(8, true);
  const high = view.getUint32(12, true);
  if ((high & RESERVED_HIGH) !== 0) return "malformed";
  // The two ways to carry fingers exclude each other within a frame.
  if ((flags & FLAG.HAS_FINGERS) !== 0 && ((low & FINGER_MASK.low) !== 0 || (high & FINGER_MASK.high) !== 0)) return "malformed";
  if ((flags & GRANTED_FLAGS & ~grant.flags) !== 0) return "unauthorized";
  if ((low & ~grant.boneMask) !== 0 || (high & ~grant.boneMaskHigh) !== 0) return "unauthorized";
  return frame.length === expectedFrameLength(flags, low, high, grant.extraBones, grant.extraValues) ? "ok" : "malformed";
}

// ---- parsing control messages -----------------------------------------------------------

/**
 * Parse and shape-check a control message from a client. Returns null if it is not one this
 * server knows; such a message is ignored (2.7). A field it does not know is left out.
 */
export function parsePoseClientMessage(raw: string): PoseClientMessage | null {
  let m: unknown;
  try { m = JSON.parse(raw); } catch { return null; }
  if (typeof m !== "object" || m === null) return null;
  const o = m as Record<string, unknown>;
  switch (o.t) {
    case "hello": {
      const caps = o.caps as Record<string, unknown> | undefined;
      if (typeof o.protocol !== "string" || typeof caps !== "object" || caps === null) return null;
      return {
        t: "hello", protocol: o.protocol,
        transport: typeof o.transport === "string" ? o.transport : undefined,
        caps: {
          sends: caps.sends as PoseType[],
          max_rate_hz: typeof caps.max_rate_hz === "number" ? caps.max_rate_hz : undefined,
          extra: caps.extra as ExtraDeclaration | undefined,
        },
      };
    }
    case "caps":
      return { t: "caps", sends: o.sends as PoseType[], extra: o.extra as ExtraDeclaration | undefined };
    case "subscribe":
      // No longer than a `uid` can be (the routing header's limit): it is kept per member.
      if (typeof o.peer_uid !== "string" || o.peer_uid.length === 0 || o.peer_uid.length > UID_MAX_BYTES || utf8Length(o.peer_uid) > UID_MAX_BYTES) return null;
      if (!(POSE_TIERS as readonly unknown[]).includes(o.tier)) return null;
      return { t: "subscribe", peer_uid: o.peer_uid, tier: o.tier as PoseTier };
    case "ping":
      if (typeof o.t1 !== "number" || !Number.isFinite(o.t1)) return null;
      return { t: "ping", t1: o.t1 };
    case "silence":
      if (typeof o.reason !== "string" || !SILENCE_REASON.test(o.reason)) return null;
      return { t: "silence", reason: o.reason };
    default:
      return null;
  }
}
