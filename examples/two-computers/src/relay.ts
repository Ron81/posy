/**
 * Pose relay: accepts pose frames from the senders in a room and forwards them, unmodified, to
 * the other members of that room. It follows the Posy Protocol for a WebSocket relay:
 *  - a client becomes a pose member with `hello`; a client that declares nothing is a watcher
 *    and still receives frames;
 *  - the declaration is checked and granted (`session`), peers are announced (`peers`);
 *  - every frame is checked on its header against the sender's grant and never modified;
 *  - a forwarded frame is preceded by the sender's `uid`, taken from its connection;
 *  - `subscribe` sets the tier one receiver wants for one peer: OFF stops that peer's frames,
 *    a tier below the sender's granted rate thins them out for this receiver: frames in
 *    between are left out whole, none is changed. A tier at or above that rate passes all;
 *  - a frame is not queued for a receiver whose socket is backed up: a late frame is useless;
 *  - a declaration with more extras than `extra_max` allows is granted without `"extra"` (2.6);
 *  - a sender's extras are measured by the declaration that applies at the frame's timestamp:
 *    after a change the previous one counts until `since` (1.2, 2.6);
 *  - a sender is told the highest tier anyone in the room wants from it as its `rate` (2.4);
 *  - a sender whose frames nobody in the room wants (everyone else has it on OFF, or it is
 *    alone) is told `rate` 0: it pauses its upload until a new `rate` comes. The declaration
 *    and the grant stay (2.4);
 *  - a sender's `silence` (why its frames stop, 2.8) goes to the other members with its `uid`;
 *    one beyond the limit within its window is dropped;
 *  - `subscribe` is limited too: one beyond the limit within its window is dropped, and so is one
 *    for a new peer once the member holds a tier for `wantsMax` peers. Neither gets an answer:
 *    the tier a receiver has stays as it was;
 *  - `hello` and `caps` share one limit, since each is told to the whole room; a second `hello`
 *    on the same connection keeps the limits' counts and a sender's mute.
 *
 * Single instance, state in memory.
 */

import {
  type ExtraDeclaration, type ExtraLimits, type Grant, type PoseClientMessage, type PoseErrorCode, type PosePeer,
  type PoseServerMessage, type PoseTier, type PoseType,
  FRAME_HEADER_BYTES, NO_GRANT, POSE_PROTOCOL, UID_MAX_BYTES, checkFrame, grantAt, grantOf, granted, validateDeclaration, withDeclaration,
} from "./wire.ts";
import type { WebSocket } from "ws";

/** One client's connection. `uid` is given by the relay, unique within it; `roomId` is the room it is in. */
export interface Connection { readonly socket: WebSocket; readonly uid: string; readonly roomId: string | null }

export interface RateLimit { burst: number; windowMs: number }
export interface RelaySettings {
  /** The most frames per second a sender may send, whatever tier is wanted. */
  rateHz: number;
  /** Types the relay grants at all. */
  allowed: readonly string[];
  playspace: { w: number; h: number };
  /** The most extra bones and values one sender may declare (2.6). */
  extraMax: ExtraLimits;
  /** More malformed frames than this within the window mute the sender; as many with a type that was not granted are told it (2.5). */
  malformed: RateLimit;
  /** `silence` messages forwarded per sender. */
  silence: RateLimit;
  /** `subscribe` messages taken per connection. */
  subscribe: RateLimit;
  /** `hello` and `caps` messages taken per connection. */
  declare: RateLimit;
  /** Peers one member may hold a tier for. */
  wantsMax: number;
  /** A receiver with more than this waiting in its socket gets no further frame for now, bytes. */
  receiverBacklogBytes: number;
  /** A client with more than this waiting in its socket is cut off, bytes. */
  unreadMaxBytes: number;
  /** The same error is told a sender again only after this long. */
  errorRepeatMs: number;
}
export const settings: RelaySettings = {
  rateHz: 30,
  allowed: ["bones", "legs", "toes", "root", "fingers", "finger_bones", "expressions", "perfect_sync", "extra"],
  playspace: { w: 1920, h: 1080 },
  extraMax: { bones: 64, values: 64 },
  malformed: { burst: 30, windowMs: 10_000 },
  silence: { burst: 6, windowMs: 10_000 },
  subscribe: { burst: 256, windowMs: 10_000 },
  declare: { burst: 30, windowMs: 10_000 },
  wantsMax: 256,
  receiverBacklogBytes: 64 * 1024,
  unreadMaxBytes: 4 * 1024 * 1024,
  errorRepeatMs: 10_000,
};

/** What happened, for a log; nothing is written by itself. */
export type RelayEvent = { event: "hello" | "error" | "muted"; uid: string; roomId: string | null; detail: Record<string, unknown> };
let report: (e: RelayEvent) => void = () => {};
export function onRelayEvent(listener: (e: RelayEvent) => void): void { report = listener; }

/**
 * Session epochs: frame timestamps count milliseconds from here (specification 2.2). They are
 * 32 bits wide and wrap 49.7 days after their epoch, so the epoch is not the server's start but
 * the start of the room's pose session: it begins when the first client of an empty room asks
 * (its `hello`, or a `ping` before it) and ends when the last pose member has left. The
 * timestamps then count how long the room has had people in it without a break, whatever the
 * server's uptime.
 */
const epochs = new Map<string, number>();
/** For a client that is in no room: nothing it sends is stamped. */
const NO_ROOM_EPOCH = Date.now();
function epochOf(roomId: string | null): number {
  if (!roomId) return NO_ROOM_EPOCH;
  let epoch = epochs.get(roomId);
  if (epoch === undefined) { epoch = Date.now(); epochs.set(roomId, epoch); }
  return epoch;
}

const TIERS = { FULL: 30, NORMAL: 15, MINIMAL: 5 } as const;
const DEFAULT_TIER: PoseTier = "NORMAL";
const RATE_TOLERANCE = 1.1;
const RATE_REPORT_AFTER_WINDOWS = 5; // seconds above the granted rate before the sender is told
/** A thinned-out frame goes to a receiver when this share of the tier's interval has passed since the last one: senders do not tick evenly. */
const TIER_INTERVAL_SHARE = 0.75;

/**
 * Count one more of something limited: `at` holds when the last ones came, within the window.
 * False when the limit is reached; the one refused is not counted.
 */
function within(at: number[], limit: RateLimit, now: number): boolean {
  while (at.length && now - at[0]! > limit.windowMs) at.shift();
  if (at.length >= limit.burst) return false;
  at.push(now);
  return true;
}

interface Member {
  conn: Connection;
  uid: string;
  /** What goes in front of this member's frames: one byte length, then the `uid` as UTF-8. */
  routing: Buffer;
  sends: PoseType[];
  extra?: ExtraDeclaration;
  /** The granted declarations of extras, oldest first: the previous one counts until the next one's `since`. */
  extras: ExtraDeclaration[];
  grant: Grant;
  rateHz: number;
  /** The `rate` last sent to this member: its granted rate, or 0 while nobody wants its frames. */
  sentRate: number | null;
  /** Tier this member wants per peer; absent = the default tier. */
  wants: Map<string, PoseTier>;
  /** When the last frame of each peer was forwarded to this member. */
  forwardedAt: Map<string, number>;
  invalidAt: number[];
  /** When its last frames with a type that was not granted came, within the window. */
  unauthorizedAt: number[];
  /** When its last `silence` messages came, within the window. */
  silencedAt: number[];
  /** When its last `subscribe` messages came, within the window. */
  subscribedAt: number[];
  /** When its last `hello` and `caps` messages came, within the window; kept over a second `hello`. */
  declaredAt: number[];
  muted: boolean;
  lastErrorAt: Partial<Record<PoseErrorCode, number>>;
  window: { second: number; count: number; over: number };
}

export interface PoseCounters {
  received: number; forwarded: number; malformed: number; unauthorized: number;
  overRate: number; muted: number; notMember: number; receiverBacklog: number; belowTier: number;
  /** `silence` messages forwarded, and dropped beyond the limit. */
  silences: number; silenceDropped: number;
  /** `subscribe` messages dropped: beyond the rate, and for one peer more than a member may hold a tier for. */
  subscribeDropped: number; wantsFull: number;
  /** `hello` and `caps` messages dropped beyond the limit. */
  declareDropped: number;
}
const counters: PoseCounters = { received: 0, forwarded: 0, malformed: 0, unauthorized: 0, overRate: 0, muted: 0, notMember: 0, receiverBacklog: 0, belowTier: 0, silences: 0, silenceDropped: 0, subscribeDropped: 0, wantsFull: 0, declareDropped: 0 };
/** Counters since start. */
export function poseCounters(): PoseCounters { return { ...counters }; }

const rooms = new Map<string, Map<string, Member>>();

function sendControl(conn: Connection, message: PoseServerMessage): void {
  // A client that asks and never reads would fill this server's memory with the answers.
  if (conn.socket.bufferedAmount > settings.unreadMaxBytes) { conn.socket.terminate(); return; }
  if (conn.socket.readyState === conn.socket.OPEN) conn.socket.send(JSON.stringify(message));
}
function sendError(member: Member | null, conn: Connection, code: PoseErrorCode, detail: string, action?: string): void {
  const now = Date.now();
  if (member) {
    const last = member.lastErrorAt[code];
    if (last !== undefined && now - last < settings.errorRepeatMs) return;
    member.lastErrorAt[code] = now;
  }
  sendControl(conn, { t: "error", code, detail, ...(action ? { action } : {}) });
  report({ event: "error", uid: conn.uid, roomId: conn.roomId, detail: { code, detail } });
}
/** Tell a sender its rate when it changed; `always` after a new `session`. */
function updateRate(room: Map<string, Member>, member: Member, always = false): void {
  if (!member.sends.length) { member.sentRate = null; return; }
  let wanted = 0; // the highest tier another member wants; 0 when nobody wants its frames
  for (const other of room.values()) {
    const tier = other.wants.get(member.uid) ?? DEFAULT_TIER;
    if (other !== member && tier !== "OFF") wanted = Math.max(wanted, TIERS[tier]);
  }
  const hz = Math.min(wanted, member.rateHz);
  if (!always && hz === member.sentRate) return;
  member.sentRate = hz;
  member.window.count = 0; // what came at the old rate does not count against the new one
  // Less than the others want, by this server's own limit: say so (2.4).
  sendControl(member.conn, { t: "rate", hz, ...(hz < wanted && hz === settings.rateHz ? { reason: "limit" } : {}) });
}
const updateRates = (room: Map<string, Member>): void => { for (const m of room.values()) updateRate(room, m); };
const peerOf = (m: Member): PosePeer => ({ uid: m.uid, consumer_id: m.uid, sends: m.sends, ...(m.extra ? { extra: m.extra } : {}) });

/** Apply a declaration to a member, answer with `session`, and tell the others. */
function declare(room: Map<string, Member>, member: Member, sends: unknown, extra: unknown, roomId: string): void {
  const limits = settings.extraMax;
  const checked = validateDeclaration(sends, extra);
  if (!checked.ok) {
    sendError(member, member.conn, "UNAUTHORIZED_TYPE", "invalid declaration: " + checked.reason);
    member.sends = []; member.extra = undefined; member.extras = [];
  } else {
    member.sends = granted(checked.sends, checked.extra, settings.allowed, limits);
    member.extra = member.sends.includes("extra") ? checked.extra : undefined;
    member.extras = member.extra ? withDeclaration(member.extras, member.extra) : []; // withdrawn: none counts any more
  }
  member.grant = member.sends.length ? grantOf(member.sends, member.extra) : NO_GRANT;
  sendControl(member.conn, {
    t: "session", session_id: roomId, epoch_unix_ms: epochOf(roomId), transport: "websocket",
    playspace: settings.playspace, allowed: member.sends, tiers: TIERS, default_tier: DEFAULT_TIER,
    multiplexed: true, // one socket carries the whole room: every forwarded frame has the routing header
    extra_max: limits,
  });
  updateRate(room, member, true);
  // A peer with an empty grant has no producer and is not listed.
  const announce: PoseServerMessage = member.sends.length
    ? { t: "peers", add: [peerOf(member)], remove: [] }
    : { t: "peers", add: [], remove: [member.uid] };
  for (const other of room.values()) if (other !== member) {
    if (!member.sends.length) other.wants.delete(member.uid); // removed: its tier ends (2.4)
    sendControl(other.conn, announce);
  }
}

/** A control message (JSON with a `t` field) from a client. */
export function onPoseControl(conn: Connection, msg: PoseClientMessage): void {
  const roomId = conn.roomId;
  if (msg.t === "ping") {
    sendControl(conn, { t: "pong", t1: msg.t1, ts: Date.now() - epochOf(roomId) });
    return;
  }
  if (!roomId) {
    sendControl(conn, { t: "error", code: "UNAUTHORIZED_TYPE", detail: "join a room before the pose handshake" });
    return;
  }
  let room = rooms.get(roomId);
  const uid = conn.uid;

  if (msg.t === "hello") {
    if (msg.protocol !== POSE_PROTOCOL) {
      sendControl(conn, { t: "error", code: "BAD_VERSION", detail: `this server speaks ${POSE_PROTOCOL}` });
      return;
    }
    // Only the WebSocket lane exists here; `session` confirms it whatever was asked for.
    const name = Buffer.from(uid, "utf8");
    if (name.length === 0 || name.length > UID_MAX_BYTES) {
      sendControl(conn, { t: "error", code: "UNSUPPORTED_TRANSPORT", detail: `a user id of ${name.length} bytes does not fit the routing header` });
      return;
    }
    if (!room) { room = new Map(); rooms.set(roomId, room); }
    // A second hello on the same connection starts the declaration anew, not its limits: a
    // muted sender stays muted, and what it sent before still counts.
    const before = room.get(uid);
    const kept = before && before.conn === conn ? before : undefined;
    const declaredAt = kept?.declaredAt ?? [];
    if (!within(declaredAt, settings.declare, Date.now())) { counters.declareDropped++; conn.socket.close(1008, "too many declarations"); return; }
    const asked = msg.caps.max_rate_hz;
    const member: Member = {
      conn, uid, routing: Buffer.concat([Buffer.from([name.length]), name]), sends: [], extras: [], grant: NO_GRANT,
      rateHz: Math.max(1, Math.min(settings.rateHz, typeof asked === "number" && asked > 0 ? asked : settings.rateHz)), sentRate: null,
      wants: new Map(), forwardedAt: new Map(), invalidAt: kept?.invalidAt ?? [], unauthorizedAt: kept?.unauthorizedAt ?? [], silencedAt: kept?.silencedAt ?? [], subscribedAt: kept?.subscribedAt ?? [],
      declaredAt, muted: kept?.muted ?? false, lastErrorAt: {}, window: { second: 0, count: 0, over: 0 },
    };
    room.set(uid, member); // a second hello from the same user replaces the first
    declare(room, member, msg.caps.sends, msg.caps.extra, roomId);
    const others = [...room.values()].filter((m) => m !== member && m.sends.length).map(peerOf);
    sendControl(conn, { t: "peers", add: others, remove: [] });
    updateRates(room); // a newcomer wants everyone's frames until it says otherwise
    report({ event: "hello", uid, roomId, detail: { sends: member.sends, rateHz: member.rateHz } });
    return;
  }

  const member = room?.get(uid);
  if (!room || !member || member.conn !== conn) {
    sendControl(conn, { t: "error", code: "UNAUTHORIZED_TYPE", detail: "no pose handshake on this connection" });
    return;
  }
  if (msg.t === "caps") {
    // Each declaration is told to everyone in the room: limited with `hello`, in one count.
    if (!within(member.declaredAt, settings.declare, Date.now())) { counters.declareDropped++; conn.socket.close(1008, "too many declarations"); return; }
    declare(room, member, msg.sends, msg.extra, roomId);
  } else if (msg.t === "subscribe") {
    if (!within(member.subscribedAt, settings.subscribe, Date.now())) { counters.subscribeDropped++; return; }
    // A tier may be stated for a peer that has not said hello yet; what is capped is how many.
    if (!member.wants.has(msg.peer_uid) && member.wants.size >= settings.wantsMax) { counters.wantsFull++; return; }
    member.wants.set(msg.peer_uid, msg.tier);
    const sender = room.get(msg.peer_uid);
    if (sender) updateRate(room, sender);
  } else if (msg.t === "silence") {
    // Only a sender has frames that can stop; a watcher's silence means nothing.
    if (!member.sends.length || member.muted) return;
    if (!within(member.silencedAt, settings.silence, Date.now())) { counters.silenceDropped++; return; }
    const forward: PoseServerMessage = { t: "silence", uid: member.uid, reason: msg.reason };
    for (const other of room.values()) if (other !== member) sendControl(other.conn, forward);
    counters.silences++;
  }
}

/** The timestamp in a frame's header (5.1). */
const timestampOf = (frame: Uint8Array): number => new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getUint32(4, true);

/** A binary message from a client: one pose frame. */
export function onPoseFrame(conn: Connection, frame: Uint8Array): void {
  counters.received++;
  const room = conn.roomId ? rooms.get(conn.roomId) : undefined;
  const member = room?.get(conn.uid);
  if (!room || !member || member.conn !== conn) { counters.notMember++; return; }
  if (member.muted) { counters.muted++; return; }
  const now = Date.now();

  const verdict = checkFrame(frame, member.extras.length && frame.length >= FRAME_HEADER_BYTES ? grantAt(member.grant, member.extras, timestampOf(frame)) : member.grant);
  if (verdict === "malformed") {
    counters.malformed++;
    // More than the limit within the window mutes the sender until it reconnects.
    if (!within(member.invalidAt, settings.malformed, now)) {
      member.muted = true;
      sendError(member, conn, "MALFORMED_THRESHOLD", `more than ${settings.malformed.burst} invalid frames / ${settings.malformed.windowMs / 1000}s`, "POSE_MUTED");
      report({ event: "muted", uid: conn.uid, roomId: conn.roomId, detail: {} });
    }
    return;
  }
  if (verdict === "unauthorized") {
    counters.unauthorized++;
    // A few are on their way when a type is withdrawn; a sender that goes on is told (2.5).
    if (!within(member.unauthorizedAt, settings.malformed, now)) sendError(member, conn, "UNAUTHORIZED_TYPE", "frames carry a type that was not granted");
    return;
  }

  // Rate: frames beyond the granted rate (+10 %) within a second are dropped.
  const second = Math.floor(now / 1000), hz = member.sentRate || member.rateHz; // at 0 a few frames are still on their way
  if (member.window.second !== second) {
    member.window.over = member.window.second === second - 1 && member.window.count > hz * RATE_TOLERANCE ? member.window.over + 1 : 0;
    member.window.second = second; member.window.count = 0;
  }
  member.window.count++;
  if (member.window.count > Math.ceil(hz * RATE_TOLERANCE)) {
    counters.overRate++;
    if (member.window.over >= RATE_REPORT_AFTER_WINDOWS) sendError(member, conn, "RATE_EXCEEDED", `more than ${hz} frames per second`);
    return;
  }

  // Forward: the routing header, then the frame as it arrived.
  let packet: Buffer | null = null;
  for (const other of room.values()) {
    if (other === member) continue;
    const tier = other.wants.get(member.uid) ?? DEFAULT_TIER;
    if (tier === "OFF") continue;
    const socket = other.conn.socket;
    if (socket.readyState !== socket.OPEN) continue;
    // Thinning only where the tier is below what the sender was told to send: otherwise two
    // frames that arrive close together would cost a receiver one of them for nothing.
    if (TIERS[tier] < hz && now - (other.forwardedAt.get(member.uid) ?? 0) < (1000 / TIERS[tier]) * TIER_INTERVAL_SHARE) { counters.belowTier++; continue; }
    if (socket.bufferedAmount > settings.receiverBacklogBytes) { counters.receiverBacklog++; continue; }
    other.forwardedAt.set(member.uid, now);
    packet ??= Buffer.concat([member.routing, frame]);
    socket.send(packet, { binary: true });
    counters.forwarded++;
  }
}

/** The connection left its room or closed: drop its membership and tell the others. */
export function onPoseLeave(conn: Connection, roomId: string | null = conn.roomId): void {
  if (!roomId) return;
  const room = rooms.get(roomId);
  // A room without a pose member has no session: an epoch a `ping` began there ends with it.
  if (!room) { epochs.delete(roomId); return; }
  const member = room.get(conn.uid);
  if (!member || member.conn !== conn) return;
  room.delete(member.uid);
  for (const other of room.values()) {
    other.wants.delete(member.uid); other.forwardedAt.delete(member.uid);
    if (member.sends.length) sendControl(other.conn, { t: "peers", add: [], remove: [member.uid] });
  }
  if (room.size === 0) { rooms.delete(roomId); epochs.delete(roomId); } // the session is over: the next one counts anew
  else updateRates(room); // whoever only it wanted pauses
}
