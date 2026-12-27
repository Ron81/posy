// Wires the whole loopback together:
//
//   poseAt(t) ─crop()→ encode()→ bytes ─LossyChannel→ Receiver.decode()→ jitter buffer
//        │                                                                    │
//        └───────────→ sender avatar               receiver avatar ←──────────┘
//
// Two three.js scenes render side by side: the left one is fed the full performance
// directly; the right one is fed only what the sender declared (tracker ∩ avatar,
// spec §2.1) and what then survived the channel.
import * as THREE from 'three';
import { encode, type Frame, type RecordingDeclaration } from 'posy';
import { PLAYSPACE, poseAt, extrasAt } from './animator.ts';
import { POSES, GROUPS, bodyPoseAt } from './poses.ts';
import { TRACKERS, FEATURES, computeSends, crop, region, declAt, NO_EXTRAS, withFingerJoints, type DataType, type ExtraDecl, type Tracker } from './declare.ts';
import { LossyChannel } from './channel.ts';
import { Receiver } from './receiver.ts';
import { Player, Recorder } from './recording.ts';
import { VrmAvatar, type Avatar } from './avatar.ts';
import { Robot } from './robot.ts';
import { Stats } from './stats.ts';

// --- WebGL guard -----------------------------------------------------------

// three needs WebGL. If the browser (or a locked-down/headless environment)
// can't give us a context, say so plainly instead of throwing into a blank page.
function webglAvailable(): boolean {
  try {
    const c = document.createElement('canvas');
    return !!(c.getContext('webgl2') || c.getContext('webgl'));
  } catch {
    return false;
  }
}

if (!webglAvailable()) {
  const stage = document.querySelector('.stage');
  if (stage) {
    stage.innerHTML =
      '<p style="grid-column:1/-1;padding:40px;color:var(--warn);text-align:center">' +
      'This demo needs WebGL, which this browser isn’t providing. ' +
      'Try a normal desktop browser with hardware acceleration on.</p>';
  }
  throw new Error('WebGL unavailable');
}

// --- scene plumbing --------------------------------------------------------

interface View {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  avatar: Avatar;
  setAvatar(next: Avatar): void;
  /** Current camera distance and look-at point; eased toward the framing target. */
  dist: number;
  lookX: number;
  lookY: number;
}

// Camera framing per declared region: [distance, look-at height], in avatar heights.
// `hands` and `feet` are close-ups for the poses that exist to show those parts.
const FRAMING = {
  full: [2.1, 0.5],
  upper: [1.3, 0.74],
  face: [0.85, 0.88],
  hands: [0.95, 0.8],
  feet: [0.6, 0.07],
  head: [0.42, 0.915],
} as const;

// Where the cameras stand around the look-at point, in radians: `yaw` about the vertical
// from straight ahead, `pitch` above the horizontal. Both views share it, so the two sides
// stay comparable. Home is slightly off-axis, so a leg moving forward or back is visible
// as such.
const ORBIT_HOME = { yaw: Math.atan2(0.3, 0.95), pitch: Math.asin(0.08) };
const orbit = { ...ORBIT_HOME, turning: false, dragging: false };

function frameCamera(view: View, r: keyof typeof FRAMING, ease: number): void {
  const [dist, at] = FRAMING[r];
  const { height, headView } = view.avatar;
  const close = r === 'head' ? headView : undefined;
  view.dist += ((close?.dist ?? dist * height) - view.dist) * ease;
  view.lookY += ((close?.y ?? at * height) - view.lookY) * ease;
  view.lookX += (view.avatar.object.position.x - view.lookX) * ease; // follow an avatar that travels
  const flat = view.dist * Math.cos(orbit.pitch);
  view.camera.position.set(view.lookX + flat * Math.sin(orbit.yaw), view.lookY + view.dist * Math.sin(orbit.pitch), flat * Math.cos(orbit.yaw));
  view.camera.lookAt(view.lookX, view.lookY, 0);
}

function makeView(canvas: HTMLCanvasElement, initial: Avatar): View {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x1b1d27);

  const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 100);

  scene.add(new THREE.HemisphereLight(0xffffff, 0x333344, 1.4));
  const key = new THREE.DirectionalLight(0xffffff, 1.2);
  key.position.set(2, 4, 3);
  scene.add(key);

  const grid = new THREE.GridHelper(6, 12, 0x2b2e3c, 0x2b2e3c);
  scene.add(grid);

  scene.add(initial.object);
  const view: View = {
    scene,
    camera,
    renderer,
    avatar: initial,
    dist: FRAMING.full[0] * initial.height,
    lookX: 0,
    lookY: FRAMING.full[1] * initial.height,
    setAvatar(next) {
      scene.remove(this.avatar.object);
      this.avatar.dispose();
      this.avatar = next;
      scene.add(next.object);
    },
  };

  const resize = () => {
    const w = canvas.clientWidth || 1;
    const h = canvas.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(canvas);
  resize();

  return view;
}

const senderView = makeView(document.getElementById('sender') as HTMLCanvasElement, new Robot());
const receiverView = makeView(document.getElementById('receiver') as HTMLCanvasElement, new Robot());

// Dragging on either view turns both cameras around the avatar; a double-click puts them
// back. The turntable does the same on its own, for what is behind the avatar.
const turnButton = document.getElementById('turn') as HTMLButtonElement;
const setTurning = (on: boolean) => {
  orbit.turning = on;
  turnButton.classList.toggle('active', on);
  turnButton.setAttribute('aria-pressed', String(on));
};
turnButton.addEventListener('click', () => setTurning(!orbit.turning));
for (const { renderer } of [senderView, receiverView]) {
  const canvas = renderer.domElement;
  canvas.addEventListener('pointerdown', (e) => {
    canvas.setPointerCapture(e.pointerId);
    orbit.dragging = true;
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!canvas.hasPointerCapture(e.pointerId)) return;
    orbit.yaw -= e.movementX * 0.008;
    // From a little below the floor to nearly overhead.
    orbit.pitch = Math.min(1.4, Math.max(-0.25, orbit.pitch + e.movementY * 0.006));
  });
  for (const type of ['pointerup', 'pointercancel'] as const) canvas.addEventListener(type, () => (orbit.dragging = false));
  canvas.addEventListener('dblclick', () => {
    Object.assign(orbit, ORBIT_HOME);
    setTurning(false);
  });
}

// --- channel / receiver / stats -------------------------------------------

const stats = new Stats();
const receiver = new Receiver();
const channel = new LossyChannel((packet) => receiver.receive(packet, performance.now()));

// --- UI bindings -----------------------------------------------------------

let sendRateHz = 30;

const bind = (id: string, outId: string, fmt: (v: number) => string, apply: (v: number) => void) => {
  const input = document.getElementById(id) as HTMLInputElement;
  const out = document.getElementById(outId) as HTMLOutputElement;
  const handler = () => {
    const v = Number(input.value);
    out.textContent = fmt(v);
    apply(v);
  };
  input.addEventListener('input', handler);
  handler();
  // Programmatic setter so presets can move the slider and its label together.
  return (v: number) => {
    input.value = String(v);
    handler();
  };
};

const setLoss = bind('loss', 'loss-out', (v) => `${v}%`, (v) => (channel.lossPct = v));
const setJitter = bind('jitter', 'jitter-out', (v) => `${v} ms`, (v) => (channel.jitterMs = v));
bind('rate', 'rate-out', (v) => `${v} FPS`, (v) => (sendRateHz = v));

// Connection presets. Posy frames are small, so what a link does to them is latency,
// jitter and loss, not bandwidth. `latency` is the fixed delay, `jitter` the random
// spread on top, `loss` the drop probability. `mbit` is the line's bandwidth and `quip`
// the words that lead the comparison with it.
interface Preset {
  latency: number;
  jitter: number;
  loss: number;
  mbit: number;
  quip: string;
}
const PRESETS: Record<string, Preset> = {
  excellent: { latency: 10, jitter: 5, loss: 0, mbit: 1000, quip: 'On gigabit fibre Posy uses' },
  standard: { latency: 30, jitter: 25, loss: 1, mbit: 50, quip: 'On home broadband Posy uses' },
  countryside: { latency: 80, jitter: 90, loss: 6, mbit: 25, quip: 'On a rural line Posy uses' },
  nosignal: { latency: 180, jitter: 260, loss: 35, mbit: 5, quip: 'On a poor mobile link Posy still gets by with' },
};

const presetButtons = [...document.querySelectorAll<HTMLButtonElement>('.preset[data-preset]')];
for (const btn of presetButtons) {
  btn.addEventListener('click', () => {
    const p = PRESETS[btn.dataset.preset ?? ''];
    if (!p) return;
    channel.baseLatencyMs = p.latency;
    setJitter(p.jitter);
    setLoss(p.loss);
    stats.setConnection(p.mbit, p.quip);
    presetButtons.forEach((b) => b.classList.toggle('active', b === btn));
  });
}

// Moving a slider by hand means we're no longer on a named preset.
for (const id of ['loss', 'jitter']) {
  document.getElementById(id)!.addEventListener('input', () => {
    stats.setConnection(null, null);
    presetButtons.forEach((b) => b.classList.remove('active'));
  });
}

// Declaration: the tracker the user picks, cut down to what the loaded avatar can show.
// `?tracker=<id>&pose=<id>` preselects both, so a specific check can be linked to.
const params = new URLSearchParams(location.search);
let tracker: Tracker = TRACKERS.find((t) => t.id === params.get('tracker')) ?? TRACKERS[0];
let sends: ReadonlySet<DataType> = new Set();
// Fingers go out as the compact block, or one rotation per joint (`?fingers=joints`).
const jointsBox = document.getElementById('finger-joints') as HTMLInputElement;
jointsBox.checked = params.get('fingers') === 'joints';
/** The tracker as it sends its fingers right now. */
const sending = (): Tracker => withFingerJoints(tracker, jointsBox.checked);

const trackerRow = document.getElementById('trackers')!;
const capsBody = document.getElementById('caps-body')!;
const sendsEl = document.getElementById('sends')!;
const chipsRow = document.getElementById('chips')!;
const chipsLabel = document.getElementById('chips-label')!;

function renderDeclaration(): void {
  const avatar = receiverView.avatar.caps;
  const from = sending();
  const list = computeSends(from, avatar);
  sends = new Set(list);
  capsBody.innerHTML = FEATURES.map(({ type, label }) => {
    const t = from.delivers.includes(type);
    const a = avatar.has(type);
    const s = sends.has(type);
    const trackerCell = !t ? 'no' : type === 'bones' && tracker.bonesOnly ? tracker.bonesOnly.note : 'yes';
    const sentCell = s
      ? 'yes'
      : t && !a
        ? 'no — the avatar cannot show it'
        : !t && a
          ? 'no — the tracker does not deliver it'
          : t && a
            ? 'no — it depends on a type that is not sent'
            : 'no';
    const cls = (on: boolean) => (on ? 'y' : 'n');
    return (
      `<tr class="${s ? 'on' : 'off'}"><td>${label}</td><td class="${cls(t)}">${trackerCell}</td>` +
      `<td class="${cls(a)}">${a ? 'yes' : 'no'}</td><td class="${cls(s)}">${sentCell}</td></tr>`
    );
  }).join('');
  sendsEl.textContent = JSON.stringify(list);

  // The same information as one row of chips, with the reason spelled out.
  chipsRow.querySelectorAll('.chip').forEach((c) => c.remove());
  for (const { type, short } of FEATURES) {
    const t = from.delivers.includes(type);
    const a = avatar.has(type);
    const s = sends.has(type);
    const chip = document.createElement('span');
    chip.className = s ? 'chip on' : 'chip';
    chip.textContent = s
      ? `${short} ✓${type === 'bones' && tracker.bonesOnly ? ' ' + tracker.bonesOnly.note : ''}`
      : `${short} ✗${t && !a ? ' avatar' : !t && a ? ' tracker' : ''}`;
    chip.title = s
      ? 'transmitted'
      : t && !a
        ? 'not transmitted: the avatar cannot show it'
        : !t && a
          ? 'not transmitted: the tracker does not deliver it'
          : 'not transmitted';
    chipsRow.append(chip);
  }
  chipsLabel.title = `caps.sends = ${JSON.stringify(list)}`;
  for (const b of trackerRow.querySelectorAll<HTMLButtonElement>('.preset')) {
    b.classList.toggle('active', b.dataset.tracker === tracker.id);
  }
}

for (const t of TRACKERS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'preset';
  b.dataset.tracker = t.id;
  b.textContent = t.label;
  b.addEventListener('click', () => {
    tracker = t;
    renderDeclaration();
  });
  trackerRow.append(b);
}
jointsBox.addEventListener('change', renderDeclaration);
renderDeclaration();

// Pose: first the part of the body, then one pose of that group or a cycle through all of
// them. 'All' cycles through every pose there is.
const groupSelect = document.getElementById('pose-group') as HTMLSelectElement;
const poseSelect = document.getElementById('pose') as HTMLSelectElement;
const poseNow = document.getElementById('pose-now')!;
let shownPose = '';

groupSelect.append(new Option(`All — cycle through all ${POSES.length} poses`, 'all'));
for (const group of GROUPS) groupSelect.append(new Option(group, group));

function listPoses(): void {
  const inGroup = POSES.filter((p) => p.group === groupSelect.value);
  poseSelect.replaceChildren(new Option(`Cycle through these ${inGroup.length}`, 'cycle'), ...inGroup.map((p) => new Option(p.label, p.id)));
  // Nothing to choose in 'All' or in a group of one.
  poseSelect.hidden = inGroup.length < 2;
  shownPose = '';
}
/** What `bodyPoseAt` is asked for: a pose id, a group to cycle through, or 'all'. */
const selectedPose = (): string =>
  groupSelect.value === 'all' ? 'all' : poseSelect.hidden || poseSelect.value === 'cycle' ? `group:${groupSelect.value}` : poseSelect.value;

groupSelect.addEventListener('change', listPoses);
poseSelect.addEventListener('change', () => (shownPose = ''));
{
  // A bare number selects that conformance vector (7 → p07); 0 is the idle stand. A group
  // name cycles through that group.
  const wanted = params.get('pose') ?? '';
  const id = /^\d+$/.test(wanted) ? (wanted === '0' ? 'idle' : `p${wanted.padStart(2, '0')}`) : wanted;
  const pose = POSES.find((p) => p.id === id);
  if (pose) groupSelect.value = pose.group;
  else if (GROUPS.includes(wanted)) groupSelect.value = wanted;
  listPoses();
  if (pose) poseSelect.value = pose.id;
}

// Close-up: 'auto' follows the pose (most poses ask for none), or hold one by hand.
const lookSelect = document.getElementById('look') as HTMLSelectElement;
if ([...lookSelect.options].some((o) => o.value === params.get('look'))) lookSelect.value = params.get('look')!;
let poseLook: 'hands' | 'feet' | 'head' | undefined;

// .vrm picker — swaps both avatars; failures fall back to a fresh robot.
const vrmInput = document.getElementById('vrm') as HTMLInputElement;
const vrmNote = document.getElementById('vrm-note')!;
const vrmUnload = document.getElementById('vrm-unload') as HTMLButtonElement;

const ROBOT_NOTE = vrmNote.textContent;

function backToRobot(): void {
  senderView.setAvatar(new Robot());
  receiverView.setAvatar(new Robot());
  vrmUnload.hidden = true;
  vrmInput.value = ''; // let the same file be picked again later
  vrmNote.textContent = ROBOT_NOTE;
  renderDeclaration();
  resetExtras();
}

vrmInput.addEventListener('change', async () => {
  const file = vrmInput.files?.[0];
  if (!file) return;
  vrmNote.textContent = `loading ${file.name}…`;
  try {
    const buf = await file.arrayBuffer();
    // Two independent instances — one per scene.
    const [a, b] = await Promise.all([VrmAvatar.load(buf.slice(0)), VrmAvatar.load(buf.slice(0))]);
    senderView.setAvatar(a);
    receiverView.setAvatar(b);
    vrmUnload.hidden = false;
    vrmNote.textContent = `Showing ${file.name}.`;
    renderDeclaration();
    resetExtras();
  } catch (err) {
    backToRobot();
    vrmNote.textContent = `Could not load ${file.name} (${(err as Error).message}). Showing the robot.`;
  }
});

vrmUnload.addEventListener('click', backToRobot);

// --- extras (spec §2.6) ----------------------------------------------------

// The sender declares names from the loaded avatar, picked from two lists of what that
// avatar has. `?extra=a,b&values=c` picks those names on every avatar that has them.
// Declarations are kept oldest first; the receiver shares the list, as a peer gets it from
// the server.
const extraBonesSelect = document.getElementById('extra-bones') as HTMLSelectElement;
const extraValuesSelect = document.getElementById('extra-values') as HTMLSelectElement;
const extraChain = document.getElementById('extra-chain') as HTMLInputElement;
const extraClear = document.getElementById('extra-clear') as HTMLButtonElement;
const extraChips = document.getElementById('extra-chips')!;
const extraNote = document.getElementById('extra-note')!;
const MAX_EXTRAS = 255; // per list: the block has no room for more (§5.8)

const named = (param: string): string[] => [...new Set((params.get(param) ?? '').split(',').map((s) => s.trim()).filter((s) => s !== ''))];
const linked = { bones: named('extra'), values: named('values') };
const picked: { bones: string[]; values: string[] } = { bones: [], values: [] };
let decls: ExtraDecl[] = [NO_EXTRAS];
receiver.decls = decls;

/** A new avatar starts with nothing declared but what the link asks for. */
function resetExtras(): void {
  const has = receiverView.avatar.extras;
  // An `app:` name is not avatar data, so no avatar has to know it (§2.6).
  picked.bones = linked.bones.filter((n) => has.bones.includes(n) || n.startsWith('app:')).slice(0, MAX_EXTRAS);
  picked.values = linked.values.filter((n) => has.values.includes(n) || n.startsWith('app:')).slice(0, MAX_EXTRAS);
  declareExtras();
}

/** The select offers what the avatar has and is not declared yet; `levels` indents chains. */
function offer(select: HTMLSelectElement, add: string, none: string, names: string[], taken: string[], levels?: number[]): void {
  const open = names.map((name, i) => ({ name, level: levels?.[i] ?? 0 })).filter(({ name }) => !taken.includes(name));
  const full = taken.length >= MAX_EXTRAS;
  const first = names.length === 0 ? none : full ? `${MAX_EXTRAS} declared, the most a frame takes` : open.length === 0 ? 'all declared' : `${add} (${open.length})`;
  select.replaceChildren(new Option(first, ''), ...open.map(({ name, level }) => new Option('\u00a0\u00a0'.repeat(level) + name, name)));
  select.disabled = open.length === 0 || full;
}

function declareExtras(): void {
  const has = receiverView.avatar.extras;
  const { bones, values } = picked;
  // `since` lies half a second ahead, so the peer holds the lists before the first frame
  // that uses them; frames already under way still follow the previous declaration.
  decls = [decls[decls.length - 1], { bones: [...bones], values: [...values], since: Math.floor(performance.now()) + 500 }];
  receiver.decls = decls;

  offer(extraBonesSelect, 'Add a bone…', 'no further bones', has.bones, bones, has.boneLevels);
  offer(extraValuesSelect, 'Add an expression…', 'no expressions of its own', has.values, values);
  const chip = (list: string[], name: string, what: string) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip on';
    b.textContent = `${name} ✕`;
    b.title = `declared ${what}; click to take it out`;
    b.addEventListener('click', () => {
      list.splice(list.indexOf(name), 1);
      declareExtras();
    });
    return b;
  };
  extraChips.replaceChildren(...bones.map((n) => chip(bones, n, 'bone')), ...values.map((n) => chip(values, n, 'value')));
  extraChips.hidden = extraClear.hidden = bones.length + values.length === 0;
  extraNote.textContent =
    has.bones.length + has.values.length === 0
      ? 'This avatar has nothing beyond the humanoid body.'
      : `Beyond the humanoid body and the face block this avatar has ${has.bones.length} bones and ${has.values.length} expressions. ` +
        `Declared: ${bones.length} bones, ${values.length} values = ${4 * bones.length + values.length} B per frame. ` +
        'Declared bones are moved by a sender-side animation; the others stay with the spring bones.';
}

extraBonesSelect.addEventListener('change', () => {
  const has = receiverView.avatar.extras;
  const i = has.bones.indexOf(extraBonesSelect.value);
  if (i < 0) return;
  // A tail or an ear is a chain of bones; one bone of it moves next to nothing.
  let end = i + 1;
  if (extraChain.checked) while (end < has.bones.length && has.boneLevels[end] > has.boneLevels[i]) end++;
  picked.bones = [...new Set([...picked.bones, ...has.bones.slice(i, end)])].slice(0, MAX_EXTRAS);
  declareExtras();
});
extraValuesSelect.addEventListener('change', () => {
  if (extraValuesSelect.value === '') return;
  picked.values = [...picked.values, extraValuesSelect.value].slice(0, MAX_EXTRAS);
  declareExtras();
});
extraClear.addEventListener('click', () => {
  picked.bones = [];
  picked.values = [];
  declareExtras();
});
resetExtras();

// --- recording (spec/Posy-Recording.md) --------------------------------------

// What is recorded is what the sender puts on the wire, before the channel. While a recording
// is open the right side shows it in place of the room.
const recButton = document.getElementById('rec') as HTMLButtonElement;
const recSave = document.getElementById('rec-save') as HTMLButtonElement;
const recOpen = document.getElementById('rec-open') as HTMLInputElement;
const recPlayer = document.getElementById('rec-player')!;
const recPlay = document.getElementById('rec-play') as HTMLButtonElement;
const recPos = document.getElementById('rec-pos') as HTMLInputElement;
const recTime = document.getElementById('rec-time')!;
const recLoop = document.getElementById('rec-loop') as HTMLInputElement;
const recClose = document.getElementById('rec-close') as HTMLButtonElement;
const recNote = document.getElementById('rec-note')!;
const receiverTag = document.getElementById('receiver-tag')!;
const REC_NOTE = recNote.textContent;
const LIVE_TAG = receiverTag.textContent;

let recorder: Recorder | null = null;
let recorded: Uint8Array | null = null;
let player: Player | null = null;

const clock = (ms: number) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;

/** The declaration a frame of the sender follows right now, as a recording states it. */
function declarationFor(decl: ExtraDecl): RecordingDeclaration {
  const extra = decl.bones.length + decl.values.length > 0;
  return {
    avatar_type: senderView.avatar.type,
    sends: extra ? [...sends, 'extra'] : [...sends],
    ...(extra ? { extra: { bones: decl.bones, values: decl.values } } : {}),
    ...PLAYSPACE,
  };
}

function closePlayer(): void {
  player = null;
  recPlayer.hidden = true;
  recNote.textContent = REC_NOTE;
  receiverTag.textContent = LIVE_TAG;
  placeAvatar(receiverView.avatar, undefined, undefined, 1);
}

function openRecording(file: Uint8Array, name: string): void {
  player = new Player(file);
  const { header, frameCount, durationMs, complete, skipped } = player;
  recPlayer.hidden = false;
  recPos.max = String(durationMs);
  recLoop.checked = player.loop;
  receiverTag.textContent = 'the recording';
  const mine = receiverView.avatar.type;
  recNote.textContent = [
    `${name}: ${frameCount} frames, ${clock(durationMs)}, ${(file.length / 1000).toFixed(1)} kB.`,
    header.avatar_type === mine ? '' : `Made for an avatar of type ${header.avatar_type}; this one is ${mine}.`,
    complete ? '' : 'The file breaks off; what is there plays.',
    skipped > 0 ? `${skipped} frames were not valid and are left out.` : '',
  ].filter(Boolean).join(' ');
}

recButton.addEventListener('click', () => {
  if (!recorder) {
    closePlayer();
    recorder = new Recorder(declarationFor(declAt(decls, Math.floor(performance.now()))));
    recSave.hidden = true;
  } else {
    recorded = recorder.finish();
    const empty = recorder.frameCount === 0;
    recorder = null;
    recSave.hidden = empty;
    if (!empty) openRecording(recorded, 'Your recording');
  }
  recOpen.disabled = recorder !== null;
  recButton.classList.toggle('active', recorder !== null);
  recButton.textContent = recorder ? 'Stop' : 'Record';
});
recSave.addEventListener('click', () => {
  if (!recorded) return;
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([recorded as BlobPart], { type: 'application/vnd.posy' }));
  link.download = 'recording.posy';
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
});
recOpen.addEventListener('change', async () => {
  const file = recOpen.files?.[0];
  if (!file) return;
  try {
    openRecording(new Uint8Array(await file.arrayBuffer()), file.name);
  } catch (err) {
    closePlayer();
    recNote.textContent = `Could not open ${file.name} (${(err as Error).message}).`;
  }
  recOpen.value = ''; // let the same file be picked again later
});
recPlay.addEventListener('click', () => {
  if (!player) return;
  if (!player.playing && player.timeMs >= player.durationMs) player.timeMs = 0;
  player.playing = !player.playing;
});
recPos.addEventListener('input', () => {
  if (player) player.timeMs = Number(recPos.value);
});
recLoop.addEventListener('change', () => {
  if (player) player.loop = recLoop.checked;
});
recClose.addEventListener('click', closePlayer);

/**
 * Moves an avatar to where the root block puts it. `x` needs the scale of the playspace (§2.1) and
 * stays in the middle without one; `z` is in millimetres and grows away from the viewer, who looks
 * along -Z here (§5.4).
 */
function placeAvatar(avatar: Avatar, root: Frame['root'], metres: number | undefined, smoothing: number): void {
  const p = avatar.object.position;
  p.x += ((root && metres ? (root.x / 65535 - 0.5) * metres : 0) - p.x) * smoothing;
  p.z += ((root ? -root.z / 1000 : 0) - p.z) * smoothing;
}

/** Shows the recording on the right avatar; returns the camera framing for it. */
function showRecording(p: Player, delta: number): 'full' | 'upper' {
  p.advance(delta * 1000);
  const { frame, extra, declaration } = p.shown();
  receiverView.avatar.applyPose(frame, 1, extra);
  placeAvatar(receiverView.avatar, frame.root, declaration.playspace_m?.w, 1);
  recPos.value = String(p.timeMs);
  recTime.textContent = `${clock(p.timeMs)} / ${clock(p.durationMs)}`;
  recPlay.textContent = p.playing ? 'Pause' : 'Play';
  return declaration.sends.includes('legs') ? 'full' : 'upper';
}

// --- loops -----------------------------------------------------------------

// Send loop: fixed cadence independent of render rate.
let lastSend = 0;
function maybeSend(nowMs: number): void {
  const interval = 1000 / sendRateHz;
  if (nowMs - lastSend < interval) return;
  lastSend = nowMs;

  const selected = selectedPose();
  const body = bodyPoseAt(nowMs / 1000, selected);
  poseLook = body.look;
  // In a cycle, say which pose is on; a held pose is already named by the dropdown. Either
  // way, show the step the pose is at, if it has steps.
  const label = selected === body.id ? '' : `now: ${POSES.find((p) => p.id === body.id)?.label ?? ''}`;
  const now = [label, body.note].filter(Boolean).join(' — ');
  if (now !== shownPose) poseNow.textContent = shownPose = now;

  const performance = poseAt(nowMs / 1000, body);
  // Extras follow the declaration that applies at this frame's timestamp (§2.6).
  const decl = declAt(decls, performance.timestampMs);
  performance.extra = extrasAt(nowMs / 1000, decl);
  // Only the declared parts go out.
  const bytes = encode({ ...crop(performance, sending(), sends, body.fingers, senderView.avatar.thumbRest), extra: performance.extra });
  stats.frame(bytes.length);
  senderView.avatar.applyPose(performance, 0.5, decl); // left: everything the performer does
  placeAvatar(senderView.avatar, performance.root, PLAYSPACE.playspace_m.w, 0.5);
  channel.send(bytes);
  if (recorder) {
    recorder.add(bytes, performance.timestampMs, declarationFor(decl));
    recNote.textContent = `Recording what is sent: ${clock(recorder.lengthMs)}`;
  }
}

// Render loop.
let last = performance.now();
function tick(nowMs: number): void {
  const delta = Math.min(0.1, (nowMs - last) / 1000);
  last = nowMs;

  maybeSend(nowMs);
  if (orbit.turning && !orbit.dragging) orbit.yaw += delta * 0.5; // one turn in about 13 s

  const target: Frame | null = receiver.target(nowMs);
  let framing: keyof typeof FRAMING = region(tracker, sends);
  if (player) framing = showRecording(player, delta);
  else if (target) {
    receiverView.avatar.applyPose(target, 0.2, receiver.currentDecl); // smooth over jitter
    placeAvatar(receiverView.avatar, target.root, PLAYSPACE.playspace_m.w, 0.2);
  }

  // Left always shows the whole performer; right frames the declared region. A close-up
  // applies to both, so the two sides can be compared.
  const look = lookSelect.value === 'auto' ? poseLook : (lookSelect.value as keyof typeof FRAMING);
  frameCamera(senderView, look ?? 'full', 0.08);
  frameCamera(receiverView, (player ? undefined : look) ?? framing, 0.08);

  senderView.avatar.update(delta);
  receiverView.avatar.update(delta);

  senderView.renderer.render(senderView.scene, senderView.camera);
  receiverView.renderer.render(receiverView.scene, receiverView.camera);

  stats.render(sendRateHz, channel.stats.delivered, channel.stats.dropped);
  requestAnimationFrame(tick);
}

requestAnimationFrame(tick);
