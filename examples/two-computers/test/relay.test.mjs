// End-to-end test of the relay: the server in this process, real WebSocket clients.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import WebSocket from "ws";
import { encode, decode } from "posy-protocol";

import { start } from "../src/server.ts";
import { onPoseControl, poseCounters, settings } from "../src/relay.ts";

settings.rateHz = 15;
let relay, wsUrl;
before(async () => { relay = await start({ host: "127.0.0.1", port: 0 }); wsUrl = `ws://127.0.0.1:${relay.port}/`; });
after(() => relay.close());

const Q = { x: 0, y: 0, z: 0, w: 1 };
const frame = (seq, over = {}) => encode({ version: 3, seq, timestampMs: seq * 66, bones: new Map([[0, Q], [4, Q], [5, Q]]), ...over });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A client: connects to a room and collects what it receives. Its uid is the one the others are told. */
async function client(name) {
  const ws = new WebSocket(wsUrl + "lobby");
  const c = { ws, id: null, control: [], frames: [], waiters: [] };
  ws.on("message", (data, isBinary) => {
    // routing header: one byte length, the sender's uid as UTF-8, then the frame
    if (isBinary) c.frames.push({ uid: data.subarray(1, 1 + data[0]).toString("utf8"), bytes: new Uint8Array(data.subarray(1 + data[0])) });
    else c.control.push(JSON.parse(data.toString()));
    c.waiters = c.waiters.filter((w) => !w());
  });
  c.until = (what, pred, ms = 3000) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(name + ": timeout waiting for " + what)), ms);
    const check = () => { const v = pred(); if (v) { clearTimeout(timer); resolve(v); return true; } return false; };
    if (!check()) c.waiters.push(check);
  });
  c.say = (m) => ws.send(JSON.stringify(m));
  c.hello = async (sends, extra) => {
    const n = c.control.filter((m) => m.t === "session").length;
    c.say({ t: "hello", protocol: "posy/1", transport: "websocket", caps: { sends, max_rate_hz: 30, ...(extra ? { extra } : {}) } });
    return c.until("session", () => c.control.filter((m) => m.t === "session")[n]);
  };
  await new Promise((resolve, reject) => { ws.on("open", resolve); ws.on("error", reject); });
  c.id = relay.newest();
  return c;
}

test("handshake, peers, forwarding unmodified, subscriptions, limits", async (t) => {
  const alice = await client("Alice"), bob = await client("Bob"), carol = await client("Carol");

  await t.test("a frame before the handshake goes nowhere", async () => {
    alice.ws.send(frame(1));
    await sleep(150);
    assert.equal(bob.frames.length, 0);
  });

  await t.test("hello is answered with the grant, the lane, the rate and the peers", async () => {
    const s = await alice.hello(["bones", "legs", "root", "expressions"]);
    assert.deepEqual(s.allowed, ["bones", "legs", "root", "expressions"]);
    assert.equal(s.transport, "websocket");
    // One socket carries the whole room, also with a single sender in it (1.3).
    assert.equal(s.multiplexed, true);
    assert.equal(s.default_tier, "NORMAL");
    assert.deepEqual(s.tiers, { FULL: 30, NORMAL: 15, MINIMAL: 5 });
    assert.ok(s.epoch_unix_ms > 1.7e12 && s.playspace.w === 1920);
    // Alone in the room nobody wants her frames: she pauses until someone comes.
    assert.equal((await alice.until("rate", () => alice.control.find((m) => m.t === "rate"))).hz, 0);

    const sb = await bob.hello([]); // a watcher
    await alice.until("rate 15 once someone is there", () => alice.control.find((m) => m.t === "rate" && m.hz === 15));
    assert.deepEqual(sb.allowed, []);
    const peers = await bob.until("peers", () => bob.control.find((m) => m.t === "peers" && m.add.length));
    assert.equal(peers.add[0].uid, alice.id);
    assert.deepEqual(peers.add[0].sends, ["bones", "legs", "root", "expressions"]);
    assert.equal(peers.add[0].consumer_id, alice.id);
    assert.equal(peers.add[0].tag, undefined);
    await carol.hello(["bones"]);
    // the watcher is not announced to anyone; Carol, a sender, is announced to Alice and Bob
    await alice.until("carol announced", () => alice.control.find((m) => m.t === "peers" && m.add.some((p) => p.uid === carol.id)));
    assert.ok(!alice.control.some((m) => m.t === "peers" && m.add.some((p) => p.uid === bob.id)));
  });

  await t.test("a frame reaches the other members byte for byte, behind its sender's uid", async () => {
    const sent = frame(2, { root: { x: 1000, y: 2000, z: -40, h: 32768 } });
    alice.ws.send(sent);
    const got = await bob.until("frame", () => bob.frames[0]);
    assert.equal(got.uid, alice.id);
    assert.deepEqual(got.bytes, sent);
    assert.equal(decode(got.bytes).root.x, 1000);
    await carol.until("frame", () => carol.frames[0]);
    await sleep(100);
    assert.equal(alice.frames.length, 0, "the sender does not get its own frame back");
  });

  await t.test("tier OFF stops one peer for one receiver only", async () => {
    bob.say({ t: "subscribe", peer_uid: alice.id, tier: "OFF" });
    await sleep(100);
    const before = [bob.frames.length, carol.frames.length];
    alice.ws.send(frame(3));
    await carol.until("frame", () => carol.frames.length > before[1]);
    await sleep(100);
    assert.equal(bob.frames.length, before[0]);
    bob.say({ t: "subscribe", peer_uid: alice.id, tier: "MINIMAL" });
    await sleep(100);
    alice.ws.send(frame(4));
    await bob.until("frame again", () => bob.frames.length > before[0]);
  });

  await t.test("a type that was not granted is dropped, reported when it goes on, and the rest is forwarded", async () => {
    const before = bob.frames.length;
    const root = frame(1, { root: { x: 1, y: 1, z: 0, h: 32768 } }); // Carol was granted bones only
    for (let i = 0; i < 30; i++) carol.ws.send(root); // on their way when a type is withdrawn: no error
    await sleep(100);
    assert.equal(carol.control.some((m) => m.t === "error"), false);
    carol.ws.send(root);
    const err = await carol.until("error", () => carol.control.find((m) => m.t === "error"));
    assert.equal(err.code, "UNAUTHORIZED_TYPE");
    carol.ws.send(frame(2));
    await bob.until("carol's valid frame", () => bob.frames.length > before);
    assert.equal(bob.frames.at(-1).bytes.length, frame(2).length);
  });

  await t.test("re-declaring changes the grant and is re-announced", async () => {
    const n = alice.control.filter((m) => m.t === "peers").length;
    carol.say({ t: "caps", sends: ["bones", "root"] });
    await carol.until("new session", () => carol.control.filter((m) => m.t === "session").at(-1)?.allowed.includes("root"));
    await alice.until("re-announce", () => alice.control.filter((m) => m.t === "peers").length > n);
    const before = bob.frames.length;
    carol.ws.send(frame(3, { root: { x: 1, y: 1, z: 0, h: 32768 } }));
    await bob.until("frame with root", () => bob.frames.length > before);
  });

  await t.test("a VRM-Sync tongue as a declared extras value: announced with its name, its frames forwarded; a message the relay does not know is ignored", async () => {
    const n = alice.control.filter((m) => m.t === "peers").length;
    const extra = { bones: [], values: ["tongueOut"], since: 0 };
    carol.say({ t: "caps", sends: ["bones", "expressions", "extra"], extra });
    await carol.until("extra granted", () => carol.control.filter((m) => m.t === "session").at(-1)?.allowed.includes("extra"));
    const peers = await alice.until("re-announce", () => alice.control.filter((m) => m.t === "peers")[n]);
    assert.deepEqual(peers.add[0].extra, extra);
    const before = bob.frames.length;
    const face = { perfectSync: false, weights: new Uint8Array(13), gazeYaw: 0, gazePitch: 0 };
    carol.ws.send(frame(4, { expressions: face, extra: { bones: [], values: Uint8Array.of(200) } }));
    const got = await bob.until("frame with extras", () => bob.frames[before]);
    assert.equal(got.bytes.at(-1), 200);
    // A message of a later revision: no error, and the connection goes on (2.7).
    const errors = carol.control.filter((m) => m.t === "error").length;
    carol.say({ t: "later-message", detail: 1 });
    carol.say({ t: "ping", t1: 7 });
    await carol.until("pong", () => carol.control.find((m) => m.t === "pong" && m.t1 === 7));
    assert.equal(carol.control.filter((m) => m.t === "error").length, errors);
  });

  await t.test("a receiver on the MINIMAL tier gets about a third of a peer's frames, the others all", async () => {
    bob.say({ t: "subscribe", peer_uid: alice.id, tier: "MINIMAL" });
    await sleep(1150 - (Date.now() % 1000));
    const before = [bob.frames.length, carol.frames.length];
    for (let i = 0; i < 12; i++) { alice.ws.send(frame(50 + i)); await sleep(66); }
    await sleep(150);
    const got = bob.frames.length - before[0];
    assert.ok(got >= 4 && got <= 6, "MINIMAL got " + got);
    assert.equal(carol.frames.length - before[1], 12);
    // A frame that is forwarded is the frame as sent.
    assert.equal(bob.frames.at(-1).bytes.length, frame(50).length);
    bob.say({ t: "subscribe", peer_uid: alice.id, tier: "NORMAL" });
    await sleep(100);
  });

  await t.test("frames beyond the granted rate are dropped", async () => {
    await sleep(1100 - (Date.now() % 1000)); // start just after a full second
    const before = bob.frames.length, over = poseCounters().overRate;
    for (let i = 0; i < 40; i++) alice.ws.send(frame(100 + i));
    await sleep(300);
    const got = bob.frames.length - before;
    assert.ok(got >= 15 && got <= 17, "forwarded " + got);
    assert.equal(poseCounters().overRate - over, 40 - got);
  });

  await t.test("clock: ping is answered with the echo and the session time", async () => {
    alice.say({ t: "ping", t1: 12345 });
    const pong = await alice.until("pong", () => alice.control.find((m) => m.t === "pong"));
    assert.equal(pong.t1, 12345);
    assert.ok(pong.ts >= 0 && pong.ts < 60000);
  });

  await t.test("more than 30 malformed frames in 10 s mute the sender", async () => {
    await sleep(1100 - (Date.now() % 1000));
    for (let i = 0; i < 32; i++) carol.ws.send(frame(200 + i).subarray(0, 20));
    const err = await carol.until("threshold", () => carol.control.find((m) => m.t === "error" && m.code === "MALFORMED_THRESHOLD"));
    assert.equal(err.action, "POSE_MUTED");
    const before = bob.frames.length;
    carol.ws.send(frame(300));
    await sleep(200);
    assert.equal(bob.frames.length, before, "a muted sender is not forwarded");
  });

  await t.test("leaving is announced", async () => {
    const got = bob.until("remove", () => bob.control.find((m) => m.t === "peers" && m.remove.includes(alice.id)));
    alice.ws.close();
    await got;
  });

  for (const c of [bob, carol]) c.ws.close();
  await sleep(100);
});

test("a server's own limit on the rate is named (2.4)", async () => {
  const usual = settings.rateHz;
  settings.rateHz = 10;
  const una = await client("Una"), vic = await client("Vic");
  await una.hello(["bones"]);
  await vic.hello([]);
  const last = (hz) => () => una.control.filter((m) => m.t === "rate" && m.hz === hz).at(-1);
  assert.equal((await una.until("limited", last(10))).reason, "limit"); // Vic wants 15
  vic.say({ t: "subscribe", peer_uid: una.id, tier: "MINIMAL" });
  assert.equal((await una.until("as wanted", last(5))).reason, undefined);
  settings.rateHz = usual;
  for (const c of [una, vic]) c.ws.close();
  await sleep(100);
});

test("a sender that ignores its rate gets no more through than it was told (2.5)", async () => {
  const una = await client("Una"), vic = await client("Vic");
  await una.hello(["bones"]);
  await vic.hello([]);
  vic.say({ t: "subscribe", peer_uid: una.id, tier: "MINIMAL" });
  await una.until("5", () => una.control.some((m) => m.t === "rate" && m.hz === 5));
  await sleep(1000 - (Date.now() % 1000)); // the relay counts by the second
  for (let i = 0; i < 25; i++) { una.ws.send(frame(i)); await sleep(33); }
  assert.ok(vic.frames.length >= 4 && vic.frames.length <= 6, `${vic.frames.length} frames`);
  for (const c of [una, vic]) c.ws.close();
  await sleep(100);
});

test("a tier ends when its peer is removed (2.4)", async () => {
  const una = await client("Una"), vic = await client("Vic");
  await una.hello(["bones"]);
  await vic.hello([]);
  const rate = () => una.control.filter((m) => m.t === "rate").at(-1)?.hz;
  await una.until("wanted", () => rate() === 15);
  vic.say({ t: "subscribe", peer_uid: una.id, tier: "OFF" });
  await una.until("paused", () => rate() === 0);
  una.say({ t: "caps", sends: [] }); // the camera is off: the peer is removed
  await vic.until("removed", () => vic.control.some((m) => m.t === "peers" && m.remove.includes(una.id)));
  una.say({ t: "caps", sends: ["bones"] });
  await una.until("wanted again", () => rate() === 15);
  for (const c of [una, vic]) c.ws.close();
  await sleep(100);
});

test("a client that never reads is cut off, and one with too many declarations is told by the close", async () => {
  let cut = 0;
  const socket = { bufferedAmount: settings.unreadMaxBytes + 1, OPEN: 1, readyState: 1, terminate: () => cut++, send: () => assert.fail("more to read") };
  onPoseControl({ socket, uid: "u", roomId: "lobby" }, { t: "ping", t1: 0 });
  assert.equal(cut, 1);

  const una = await client("Una");
  const code = new Promise((resolve) => una.ws.on("close", resolve));
  await una.hello(["bones"]);
  for (let i = 0; i < settings.declare.burst; i++) una.say({ t: "caps", sends: ["bones"] });
  assert.equal(await code, 1008); // dropped in silence, it would take the next `session` for the answer
});

test("extra_max", async (t) => {
  const dave = await client("Dave"), erin = await client("Erin");
  const tail = (n) => ({ bones: Array.from({ length: n }, (_, i) => "tail" + i), values: [], since: 0 });

  await t.test("session states extra_max; a declaration beyond it is granted without extra", async () => {
    const s = await dave.hello(["bones", "extra"], tail(64));
    assert.deepEqual(s.extra_max, { bones: 64, values: 64 });
    assert.deepEqual(s.allowed, ["bones", "extra"]);
    dave.say({ t: "caps", sends: ["bones", "extra"], extra: tail(65) });
    const s2 = await dave.until("session without extra", () => dave.control.filter((m) => m.t === "session")[1]);
    assert.deepEqual(s2.allowed, ["bones"]);
    await erin.hello([]);
  });

  for (const c of [dave, erin]) c.ws.close();
  await sleep(100);
});

test("silence: a sender's reason goes to the others with its uid, within a limit (2.8)", async (t) => {
  const fay = await client("Fay"), gus = await client("Gus");
  await fay.hello(["bones"]);
  await gus.hello([]);
  const heard = (reason) => gus.control.filter((m) => m.t === "silence" && m.uid === fay.id && (!reason || m.reason === reason));

  await t.test("forwarded with the sender's uid, not back to the sender", async () => {
    fay.say({ t: "silence", reason: "tracking_error" });
    const got = await gus.until("silence", () => heard("tracking_error")[0]);
    assert.deepEqual(got, { t: "silence", uid: fay.id, reason: "tracking_error" });
    await sleep(100);
    assert.equal(fay.control.filter((m) => m.t === "silence").length, 0);
  });

  await t.test("a reason of a later revision is forwarded as it came; one that is no reason is ignored", async () => {
    fay.say({ t: "silence", reason: "a_later_reason" });
    await gus.until("later reason", () => heard("a_later_reason")[0]);
    fay.say({ t: "silence", reason: "Not a reason!" });
    fay.say({ t: "silence" });
    await sleep(150);
    assert.equal(heard().length, 2);
  });

  await t.test("a watcher has no frames to stop: its silence goes nowhere", async () => {
    gus.say({ t: "silence", reason: "other" });
    await sleep(150);
    assert.equal(fay.control.filter((m) => m.t === "silence").length, 0);
  });

  await t.test("beyond the limit within ten seconds the rest is dropped", async () => {
    const dropped = poseCounters().silenceDropped;
    for (let i = 0; i < 8; i++) fay.say({ t: "silence", reason: i % 2 ? "client_delay" : "other" });
    await sleep(200);
    assert.equal(heard().length, 6);
    assert.equal(poseCounters().silenceDropped - dropped, 4);
  });

  for (const c of [fay, gus]) c.ws.close();
  await sleep(100);
});
