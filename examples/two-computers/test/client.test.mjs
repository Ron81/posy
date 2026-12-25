// Two clients and the server in this process: what one performs is what the other shows.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import WebSocket from "ws";
import { encode } from "posy-protocol";
import { PoseClient } from "../src/client.ts";
import { PlayoutBuffer } from "../src/receive.ts";
import { poseCounters } from "../src/relay.ts";
import { start } from "../src/server.ts";
import { declarationAt, withDeclaration } from "../src/wire.ts";

let server, url;
before(async () => { server = await start({ host: "127.0.0.1", port: 0 }); url = `ws://127.0.0.1:${server.port}/`; });
after(() => server.close());

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, pred) {
  for (let i = 0; i < 150; i++) { const v = pred(); if (v) return v; await sleep(20); }
  throw new Error("timeout waiting for " + what);
}
const turned = (deg) => ({ x: 0, y: Math.sin((deg * Math.PI) / 360), z: 0, w: Math.cos((deg * Math.PI) / 360) });
const HEAD = 5;

test("a head turned here is turned there; the rate follows what is wanted; leaving removes the peer", async () => {
  const extra = { bones: [], values: ["tongueOut"], since: 0 };
  const ann = new PoseClient(url + "pair", { sends: ["bones", "root", "extra"], extra });
  await until("ann's session", () => ann.allowed.length);
  assert.equal(ann.wanted, false, "alone in the room: nothing is sent");
  const ben = new PoseClient(url + "pair", { sends: [] });
  const peer = await until("ann at ben's", () => [...ben.peers.values()][0]);
  await until("the default tier", () => ann.rateHz === 15);
  ben.subscribe(peer.uid, "FULL");
  await until("the highest tier", () => ann.rateHz === 30 && ann.wanted);

  for (let i = 0; i <= 20; i++) {
    const root = i < 5 ? { x: 16384, y: 32768, z: 500, h: 32768 } : undefined;
    ann.send({ bones: new Map([[HEAD, turned(i)]]), root, extra: { bones: [], values: Uint8Array.of(255) } }, performance.now());
    await sleep(33);
  }
  const { fps, ageMs } = peer.arrival(performance.now());
  assert.ok(fps >= 15 && ageMs >= -2 && ageMs < 60, `${fps} frames, ${ageMs} ms`);
  await sleep(120);
  const pose = peer.pose(performance.now());
  const deg = (2 * Math.asin(pose.bones.head.y) * 180) / Math.PI;
  assert.ok(deg > 18 && deg < 24, "head at " + deg);
  assert.equal(pose.values.tongueOut, 1);
  assert.ok(Math.abs(pose.root.x - 0.25) < 0.001 && pose.root.z === 0.5, "frames without the root block leave the place as it was");

  ann.silence("client_delay");
  await until("the reason", () => peer.silence === "client_delay");
  ben.subscribe(peer.uid, "OFF");
  await until("the pause", () => ann.rateHz === 0);
  assert.equal(ann.send({ bones: new Map() }, performance.now()), false);
  ann.close();
  await until("the peer to go", () => ben.peers.size === 0);
  ben.close();
});

test("changed extras: until `since` the previous declaration counts, at the relay too (1.2, 2.6)", async () => {
  const cat = new WebSocket(url + "extras"), dog = new PoseClient(url + "extras", { sends: [] });
  let sessions = 0, epoch = 0;
  cat.on("message", (data) => { const m = JSON.parse(data); if (m.t === "session") sessions++; if (m.t === "pong") epoch = Date.now() - m.ts; });
  await new Promise((r) => cat.on("open", r));
  const say = (m) => cat.send(JSON.stringify(m));
  const list = (n, since) => ({ bones: [], values: Array.from({ length: n }, (_, i) => "v" + i), since });
  let seq = 0;
  const send = (n, timestampMs) => cat.send(encode({ version: 5, seq: seq++, timestampMs, bones: new Map([[HEAD, turned(0)]]), extra: { bones: [], values: new Uint8Array(n) } }));
  await until("dog's session", () => dog.sessionTime !== null);
  say({ t: "ping", t1: 0 });
  say({ t: "hello", protocol: "posy/1", caps: { sends: ["bones", "extra"], extra: list(2, 0) } });
  await until("the clock", () => epoch && sessions === 1);
  const peer = await until("cat at dog's", () => [...dog.peers.values()][0]);
  const since = Date.now() - epoch + 60_000;
  say({ t: "caps", sends: ["bones", "extra"], extra: list(5, since) });
  await until("the second grant", () => sessions === 2);

  const before = { ...poseCounters() };
  send(2, since - 100); // before `since`: the block of the previous declaration
  send(5, since - 60);  // too early for the new one
  send(5, since);
  send(2, since + 40);  // too late for the previous one
  await until("four frames", () => poseCounters().received - before.received === 4);
  await until("two of them", () => peer.buffer.stats.received === 2);
  assert.equal(poseCounters().malformed - before.malformed, 2);
  say({ t: "caps", sends: ["bones"] });
  await until("the third grant", () => sessions === 3);
  send(5, since + 80); // withdrawn: no block at all
  await until("its verdict", () => poseCounters().unauthorized - before.unauthorized === 1);
  cat.close(); dog.close();
});

test("the declarations kept: in order, replaced by an earlier one, across the wrap of the clock, never more than four", () => {
  const d = (since) => ({ bones: [], values: [], since });
  assert.deepEqual(withDeclaration([d(0), d(900)], d(500)).map((x) => x.since), [0, 500]);
  assert.equal(declarationAt([d(500)], 499), undefined);
  assert.equal(declarationAt([d(0xfffffff0), d(16)], 3).since, 0xfffffff0);
  assert.equal(declarationAt([d(0xfffffff0), d(16)], 16).since, 16);
  let list = [];
  for (let i = 0; i < 20; i++) list = withDeclaration(list, d(i * 1000));
  assert.equal(list.length, 4);
});

test("a late frame: the motion is carried on for 250 ms, then the pose is held (8.3)", () => {
  const buffer = new PlayoutBuffer();
  for (const [i, deg] of [[0, 0], [1, 10]]) buffer.push({ version: 5, seq: i, timestampMs: i * 66, bones: new Map([[HEAD, turned(deg)]]) }, i * 66);
  const y = (over) => buffer.sample(66 + 100 + over).bones.head.y;
  assert.ok(y(100) > y(0) && y(240) > y(100));
  assert.equal(y(251), y(250));
  assert.equal(y(1400), y(250));
});

test("a page of another site cannot connect; a program can", async () => {
  const outcome = (origin) => new Promise((resolve) => {
    const socket = new WebSocket(url + "pair", origin ? { origin } : {});
    socket.on("open", () => { socket.close(); resolve("open"); });
    socket.on("error", () => resolve("refused"));
  });
  assert.equal(await outcome("http://example.com"), "refused");
  assert.equal(await outcome(`http://127.0.0.1:${server.port}`), "open");
  assert.equal(await outcome(), "open");
});
