// The page: this computer's robot in the small picture, everyone else's on the stage.
import * as THREE from "three";
import type { Avatar } from "../../loopback-demo/src/avatar.ts";
import { TONGUE } from "../../loopback-demo/src/avatar.ts";
import { GROUPS, POSES } from "../../loopback-demo/src/poses.ts";
import { Robot } from "../../loopback-demo/src/robot.ts";
import { type Peer, PoseClient } from "./client.ts";
import { frameOf } from "./figure-frame.ts";
import { DECLARATION, type Direction, perform } from "./performer.ts";
import { DEFAULT_PLAYOUT } from "./receive.ts";
import type { PoseTier } from "./wire.ts";

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

/** Metres between two robots on the stage, and how wide the playspace is taken to be. */
const APART = 1.7, PLAYSPACE_WIDTH = 6;
const EXTRAS = { bones: [], values: [TONGUE], since: 0 };
const RECONNECT_MS = 1500;

// ---- the pictures ----

const renderer = new THREE.WebGLRenderer({ canvas: $<HTMLCanvasElement>("stage"), antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setScissorTest(true);

function makeScene(background: number): THREE.Scene {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(background);
  const key = new THREE.DirectionalLight(0xffffff, 1.2);
  key.position.set(2, 4, 3);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x333344, 1.4), key, new THREE.GridHelper(12, 24, 0x2b2e3c, 0x2b2e3c));
  return scene;
}
const room = makeScene(0x1b1d27), mirror = makeScene(0x262936);
const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);

const own: Avatar = new Robot();
mirror.add(own.object);
const robots = new Map<string, Avatar>();

/** One robot per peer that sends; one that is gone takes its robot with it. */
function matchRobots(): void {
  for (const [uid, robot] of robots) {
    if (client.peers.has(uid)) continue;
    room.remove(robot.object); robot.dispose(); robots.delete(uid);
  }
  for (const uid of client.peers.keys()) {
    if (robots.has(uid)) continue;
    const robot = new Robot();
    robots.set(uid, robot); room.add(robot.object);
  }
}

/** Draw `scene` into a part of the canvas, wide enough for `width` metres of robots. */
function draw(scene: THREE.Scene, left: number, bottom: number, w: number, h: number, width: number): void {
  const half = Math.tan((camera.fov * Math.PI) / 360);
  const distance = Math.max(1.25 / half, width / 2 / (half * (w / h)));
  camera.aspect = w / h;
  camera.position.set(0, 1.25, distance);
  camera.lookAt(0, 1.02, 0);
  camera.updateProjectionMatrix();
  renderer.setViewport(left, bottom, w, h);
  renderer.setScissor(left, bottom, w, h);
  renderer.render(scene, camera);
}

// ---- the controls ----

const poseSelect = $<HTMLSelectElement>("pose"), follow = $<HTMLInputElement>("follow"), tongue = $<HTMLInputElement>("tongue");
for (const group of GROUPS) {
  const list = document.createElement("optgroup");
  list.label = group;
  list.append(new Option(`${group}, in turn`, `group:${group}`), ...POSES.filter((p) => p.group === group).map((p) => new Option(p.label, p.id)));
  poseSelect.append(list);
}
poseSelect.value = "idle";

let mouse = { x: 0, y: 0 };
addEventListener("pointermove", (e) => { mouse = { x: (e.clientX / innerWidth) * 2 - 1, y: (e.clientY / innerHeight) * 2 - 1 }; });
const direction = (): Direction => ({ pose: poseSelect.value, mouse: follow.checked ? mouse : null, tongue: tongue.checked });

let tier: PoseTier = "FULL";
for (const button of document.querySelectorAll<HTMLButtonElement>("[data-tier]")) {
  button.onclick = () => {
    tier = button.dataset.tier as PoseTier;
    for (const b of document.querySelectorAll<HTMLButtonElement>("[data-tier]")) b.setAttribute("aria-pressed", String(b === button));
    for (const uid of client.peers.keys()) client.subscribe(uid, tier);
  };
}

// ---- the session ----

const asked = new URLSearchParams(location.search).get("room") ?? "";
const roomName = /^[A-Za-z0-9_-]{1,64}$/.test(asked) ? asked : "lobby";
$("room").textContent = roomName;
if (["localhost", "127.0.0.1"].includes(location.hostname)) {
  $("invite").textContent = "For a second computer, start the server with npm run start:network.";
  const second = $("second");
  second.hidden = Boolean(opener);
  // Beside this window, not over all of it: a page that is covered is not drawn.
  second.onclick = () => { open(location.href, "_blank", `popup,width=${screen.availWidth >> 1},height=${screen.availHeight >> 1},left=${screen.availWidth >> 1},top=0`); };
} else $("invite").textContent = `On the other computer open ${location.href}`;

let client: PoseClient, connected = false, trouble = "";
function connect(): void {
  const known = new Set<string>();
  client = new PoseClient(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/${roomName}`, DECLARATION, {
    session: () => { connected = true; },
    peers: () => {
      for (const uid of client.peers.keys()) if (!known.has(uid)) { known.add(uid); client.subscribe(uid, tier); }
      for (const uid of known) if (!client.peers.has(uid)) known.delete(uid);
      matchRobots();
    },
    error: (code, detail) => { trouble = `${code}: ${detail}`; },
    closed: () => {
      connected = false;
      client.peers.clear(); matchRobots();
      setTimeout(connect, RECONNECT_MS); // a new connection is a new peer with a new uid
    },
  });
}
connect();

// ---- capture and send ----

let captured = { frame: perform(0, direction()), at: performance.now() };
let sentFrames = 0, sentBefore = 0;

/** Sends the newest capture as often as the server asks for, not as often as the screen is drawn. */
function sendLoop(): void {
  if (!document.hidden && client.send(captured.frame, captured.at)) sentFrames++;
  setTimeout(sendLoop, 1000 / (client.rateHz || 10));
}
sendLoop();
// A hidden page is not drawn, so nothing new is captured: say why the frames stop (2.8).
document.addEventListener("visibilitychange", () => { if (document.hidden) client.silence("other"); });

function capture(now: number): void {
  captured = { frame: perform(now / 1000, direction()), at: now };
  own.applyPose(captured.frame, 1, EXTRAS);
  own.update(0);
}

// ---- every picture ----

function tick(): void {
  const now = performance.now();
  capture(now);

  let i = 0;
  for (const [uid, robot] of robots) {
    const pose = client.peers.get(uid)!.pose(now);
    robot.applyPose(frameOf(pose, EXTRAS.values), 1, EXTRAS);
    const slot = (i++ - (robots.size - 1) / 2) * APART;
    // The session gives the playspace no scale, so each application chooses one (5.4).
    robot.object.position.set(slot + ((pose.root?.x ?? 0.5) - 0.5) * PLAYSPACE_WIDTH, 0, -(pose.root?.z ?? 0));
  }

  const canvas = renderer.domElement, w = canvas.clientWidth, h = canvas.clientHeight;
  renderer.setSize(w, h, false);
  draw(room, 0, 0, w, h, Math.max(robots.size, 1) * APART);
  const small = Math.round(Math.min(w * 0.28, h * 0.42));
  draw(mirror, w - small - 12, 12, small, small, APART);
  requestAnimationFrame(tick);
}

// ---- the figures ----

function state(peer: Peer, now: number): string {
  const { fps, ageMs } = peer.arrival(now);
  if (peer.silence !== null) return `paused (${peer.silence === "tracking_error" ? "no tracking" : peer.silence === "client_delay" ? "busy" : "not in view"})`;
  if (!peer.buffer.stats.received) return "no frame yet";
  if ((peer.buffer.silentMs(now) ?? 0) > DEFAULT_PLAYOUT.holdMs) return "no frames: connection trouble?";
  return `${fps} frames/s, ${Math.max(0, Math.round(ageMs ?? 0))} ms on the way, ${peer.buffer.stats.lost} lost`;
}
function figures(): void {
  const now = performance.now();
  $("empty").hidden = robots.size > 0;
  $("empty").textContent = connected ? "Nobody else is here yet." : "Connecting to the server …";
  $("sending").textContent = !connected ? "not connected" : client.rateHz === 0 ? "0 frames/s: nobody wants them, so none are sent" : `${sentFrames - sentBefore} of ${client.rateHz} frames/s`;
  sentBefore = sentFrames;
  $("trouble").textContent = trouble;
  $("peers").replaceChildren(...[...client.peers.values()].map((peer) => {
    const row = document.createElement("li"), name = document.createElement("code");
    name.textContent = peer.uid.slice(0, 8);
    row.append(name, " ", state(peer, now));
    return row;
  }));
}
setInterval(figures, 1000);
figures();
requestAnimationFrame(tick);
