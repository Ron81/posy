// The client's side of a session (spec section 2) on a WebSocket: handshake, clock, peers, rate,
// and the frames both ways. No page in it: it runs in a browser and in Node alike.

import { type Frame, VERSION, decode, encode, timestampOf } from "posy-protocol";
import { GapBlend, PlayoutBuffer, type Pose, poseFromFrame } from "./receive.ts";
import {
  type ExtraDeclaration, type PosePeer, type PoseServerMessage, type PoseTier, type PoseType,
  POSE_PROTOCOL, declarationAt, splitRoutedFrame, withDeclaration,
} from "./wire.ts";

/** What this client sends (2.1, 2.6). An empty `sends` is a watcher. */
export interface Declaration { sends: PoseType[]; extra?: ExtraDeclaration }

/** How often the clock is measured again, milliseconds: two computers' clocks run apart. */
const CLOCK_EVERY_MS = 10_000;
const REST: Pose = poseFromFrame({ version: VERSION, seq: 0, timestampMs: 0, bones: new Map() });

/** One other person in the room: what it declared, its frames, and how they arrive. */
export class Peer {
  readonly uid: string;
  sends: readonly PoseType[] = [];
  extras: ExtraDeclaration[] = [];
  /** Why it is silent, if it said so (2.8); its next frame ends it. */
  silence: string | null = null;
  readonly buffer = new PlayoutBuffer();
  private readonly gap = new GapBlend();
  /** When its last frames came and how old each was on arrival, milliseconds. */
  private arrivals: { at: number; age: number }[] = [];

  constructor(uid: string) { this.uid = uid; }

  /** A new announcement replaces the earlier one (2.3); the previous extras still count for older frames. */
  announce(entry: PosePeer): void {
    this.sends = entry.sends;
    this.extras = entry.extra ? withDeclaration(this.extras, entry.extra) : [];
  }

  receive(bytes: Uint8Array, now: number, sessionTime: number): void {
    const timestamp = timestampOf(bytes);
    const extra = declarationAt(this.extras, timestamp);
    // Without a declaration for its time the extras block is ignored, the rest of the frame counts (2.6).
    const frame = decode(bytes, extra && { bones: extra.bones.length, values: extra.values.length });
    this.buffer.push(frame, now, extra);
    this.silence = null;
    this.arrivals.push({ at: now, age: (sessionTime - timestamp) | 0 });
  }

  /** The pose to draw now. */
  pose(now: number): Pose { return this.gap.next(this.buffer.sample(now), REST, now, null, this.buffer.stream); }

  /** Frames in the last second, and the median of their age when they arrived. */
  arrival(now: number): { fps: number; ageMs: number | null } {
    this.arrivals = this.arrivals.filter((a) => now - a.at < 1000);
    const ages = this.arrivals.map((a) => a.age).sort((a, b) => a - b);
    return { fps: ages.length, ageMs: ages[ages.length >> 1] ?? null };
  }
}

export interface ClientEvents {
  /** The handshake is done, or what was granted has changed. */
  session?(): void;
  /** Someone came, left, or declared something else. */
  peers?(): void;
  error?(code: string, detail: string): void;
  closed?(): void;
}

export class PoseClient {
  readonly peers = new Map<string, Peer>();
  /** What the server granted; empty until `session`. */
  allowed: readonly PoseType[] = [];
  /** Frames per second the server asks for; 0: nobody wants them, send none (2.4). */
  rateHz = 0;
  private readonly socket: WebSocket;
  private readonly events: ClientEvents;
  /** This computer's clock plus this is session time (2.2). */
  private offset: number | null = null;
  private bestRtt = Infinity;
  private seq = 0;
  private lastTimestamp: number | null = null;
  private readonly clock: ReturnType<typeof setInterval>;

  constructor(url: string, declaration: Declaration, events: ClientEvents = {}) {
    this.events = events;
    this.socket = new WebSocket(url);
    this.socket.binaryType = "arraybuffer";
    this.socket.onopen = () => {
      this.ping();
      this.say({ t: "hello", protocol: POSE_PROTOCOL, transport: "websocket", caps: { max_rate_hz: 30, ...declaration } });
    };
    this.socket.onmessage = ({ data }) => (typeof data === "string" ? this.control(data) : this.frame(new Uint8Array(data as ArrayBuffer)));
    this.socket.onclose = () => { clearInterval(this.clock); events.closed?.(); };
    this.clock = setInterval(() => { this.bestRtt = Infinity; this.ping(); }, CLOCK_EVERY_MS);
  }

  /** The session time now (2.2), null before the clock is measured. */
  get sessionTime(): number | null { return this.offset === null ? null : performance.now() + this.offset; }

  /** Whether a frame may be sent now: the grant, the clock and somebody who wants it are there. */
  get wanted(): boolean { return this.allowed.length > 0 && this.offset !== null && this.rateHz > 0 && this.socket.readyState === WebSocket.OPEN; }

  /** Send a pose captured at `capturedAt` (`performance.now()`). Its number and its time are set here. */
  send(pose: Omit<Frame, "seq" | "timestampMs" | "version">, capturedAt: number): boolean {
    if (!this.wanted) return false;
    let timestampMs = Math.floor(capturedAt + this.offset!) >>> 0;
    // The clock may be corrected backwards; a sender's timestamps never are (2.2).
    if (this.lastTimestamp !== null && ((timestampMs - this.lastTimestamp) | 0) < 0) timestampMs = this.lastTimestamp;
    this.lastTimestamp = timestampMs;
    this.socket.send(encode({ ...pose, version: VERSION, seq: this.seq, timestampMs }) as Uint8Array<ArrayBuffer>);
    this.seq = (this.seq + 1) & 0xffff;
    return true;
  }

  /** Why no more frames come for a while (2.8). */
  silence(reason: string): void { if (this.allowed.length) this.say({ t: "silence", reason }); }

  subscribe(uid: string, tier: PoseTier): void { this.say({ t: "subscribe", peer_uid: uid, tier }); }

  close(): void { this.socket.close(); }

  private say(message: object): void { if (this.socket.readyState === WebSocket.OPEN) this.socket.send(JSON.stringify(message)); }
  private ping(): void { this.say({ t: "ping", t1: performance.now() }); }

  private control(text: string): void {
    const message = JSON.parse(text) as PoseServerMessage;
    switch (message.t) {
      case "session":
        this.allowed = message.allowed;
        this.events.session?.();
        break;
      case "pong": {
        // The exchange with the shortest way there and back is the most exact one.
        const now = performance.now(), rtt = now - message.t1;
        if (rtt < this.bestRtt) { this.bestRtt = rtt; this.offset = message.ts + rtt / 2 - now; }
        break;
      }
      case "peers":
        for (const uid of message.remove) this.peers.delete(uid);
        for (const entry of message.add) {
          let peer = this.peers.get(entry.uid);
          if (!peer) this.peers.set(entry.uid, (peer = new Peer(entry.uid)));
          peer.announce(entry);
        }
        this.events.peers?.();
        break;
      case "rate": this.rateHz = message.hz; break;
      case "silence": { const peer = this.peers.get(message.uid); if (peer) peer.silence = message.reason; break; }
      case "error": this.events.error?.(message.code, message.detail ?? ""); break;
      // Anything else belongs to a later revision and is ignored (2.7).
    }
  }

  private frame(message: Uint8Array): void {
    const routed = splitRoutedFrame(message); // this server always says `multiplexed` (1.3)
    const peer = routed && this.peers.get(new TextDecoder().decode(routed.uid));
    if (!peer) return;
    try { peer.receive(routed.frame, performance.now(), this.sessionTime ?? 0); } catch { /* a frame that cannot be read is left out */ }
  }
}
