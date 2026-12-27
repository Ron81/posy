# Design decisions

Significant, hard-to-reverse protocol decisions, newest first. Each entry records the
context, the decision, the alternatives rejected, and the consequences — the reasoning
that commit messages and the spec text do not keep in one place.

---

## 0021 — What a session must guarantee

**Date:** 2026-12-27 · **Status:** Proposed · **Affects:** §1.1, §2.1, §2.3–§2.6, §5.7

### Context

The spec relied on encryption, a checked identity and limits without asking for them. An implementation
written from the text alone, and an attack on the example server, found places where two peers could
differ or an honest sender was muted: an old `since` after 24.9 days, `seq` after a reconnect, frames of a
withdrawn type, a grant without the type it requires, a declaration dropped without an answer.

### Decision

Encryption outside one's own machine or a test network; the `uid` from the login; any limit a server
wants, or none, with room for ordinary use; at most one sentence for each of the other places, without a
new byte or message. A service on plain `ws://` in the open no longer conforms.

### Alternatives rejected

- *Fixed limits.* A chat, a robot and an analysis need different ones, and 1.x cannot take a number back.
- *Identifiers that tie a `session` to its `caps`, or a frame to its declaration.* No fault in use.
- *Muting for frames of a type that was not granted.* A withdrawal would mute an honest sender.

---

## 0020 — The direction of `z` in the root block

**Date:** 2026-12-25 · **Status:** Proposed · **Affects:** §5.4

### Context

§5.4 gave `z` a unit and no direction. A sender and a receiver that chose differently would show a
step forward as a step back, and no test vector could tell.

### Decision

A larger `z` is further from the viewer. The implementation known to send `z` counts this way, and
with `x` to the right and `y` down it makes the usual axes of an image with depth. No byte changes.

### Alternatives rejected

- *Positive toward the viewer*, as +Z of avatar space for an avatar that faces the viewer. It would
  turn the meaning around for the frames that exist, and the place in the room is not in avatar
  space: `x` and `y` already count in the playspace.
- *Leaving it to the application.* Both ends have to agree on it.

### Consequences

- An implementation that counted the other way shows depth mirrored and has to change the sign.

---

## 0019 — Recordings: a file format of its own

**Date:** 2026-12-24 · **Status:** Proposed · **Affects:** `spec/Posy-Recording.md`, §2.1, §5.4

### Context

A Posy frame does not describe itself: the size of the extras block comes from the declaration
(§2.6), the position from the playspace (§5.4), the hips height from the avatar type (§5.4). Frames
written to a file without these cannot be played later. An implementation wants to keep and share
motions of several minutes, recorded from a camera or converted from other formats, to start them
before the whole file has arrived and to jump inside them. Without a common format each application
would write its own.

The position has no scale either: `x` and `y` are fractions of a playspace given in units without a
size. A dance that travels cannot be converted, and a receiver that draws the room to scale cannot
place a sender.

### Decision

- A small container in a document of its own: a preamble, a JSON header, the frames unchanged with
  3 bytes each in front, an optional index at the end.
- The format has no version of its own. It goes with the major version of Posy: V1 for every 1.x
  release, V2 with `posy/2`. Within V1 it only gains things.
- A declaration in a file applies from its position, not from `since`: the writer has resolved it,
  and a reader that starts in the middle needs no timestamps to find it.
- `playspace_m` gives the width of the playspace in metres, with one name and one meaning in the
  file and in `session`. The height follows from the ratio of `playspace`.
- The document stays a draft until a live recording and a converted dance of several minutes have
  been played from it.

### Alternatives rejected

- *Naming only what a recording must contain.* Every application would then have a format of its
  own, and none could open the file of another.
- *MCAP.* An open container that can hold the frames. It adds 31 bytes per frame in place of 3 and
  a library to every reader, for functions a motion of some minutes does not need. A recording can
  be repacked into it without loss.
- *VRMA, BVH, FBX, VMD.* They hold animation curves, not frames: declared extras, the gaze or the
  face are missing depending on the format, and a stream would have to be converted.
- *A version number of its own.* Two numbers to keep in step, for a file that is nothing but a
  Posy stream.
- *A scale in the root block.* Every frame would pay for a value that does not change, and the
  layout is frozen.

### Consequences

- V1 files have to stay readable for as long as 1.x is supported.
- The precision is that of the wire (§5.3). A recording is for playing; an authored motion keeps its
  source, and lossless capture stays with other formats.
- A 1.5.0 client ignores `playspace_m` in `session` (§2.7) and shows what it showed before.

---

## 0018 — 1.5.0 freezes the format

**Date:** 2026-11-11 · **Status:** Accepted · **Affects:** Status, §2, §5.1, §9, the `version` byte

### Context

Since 1.4.0 the format was open for justified breaking changes, to be closed at 1.5.0 after a run
of real use (ROADMAP). The changes of the window are released (1.4.0 to 1.4.6), and a run with
real people, live tracking, a relay and VRM and PMX avatars in one room found no fault in the
protocol.

### Decision

- The packet format (§5) and signaling (§2) are frozen from 1.5.0. A 1.x revision makes only the
  additive changes §9 lists; everything else needs `posy/2`.
- 1.5 writes 5 in the `version` byte (0003). A value below 5 does not identify a layout, since
  the releases before 1.5 changed the layout under one value.

### Alternatives rejected

- *Keeping the byte at 4.* 0003 makes it the minor revision; a frozen layout is the first one
  the value identifies.
- *Freezing later.* Nothing breaking is open, and implementers wait for a stable wire.

### Consequences

- Sender, relay and receiver of a session before 1.5 have to be on the same release; from 1.5 on
  a later 1.x peer and an earlier one work together by §2.7 and §9.
- All frame vectors change in byte 0.

---

## 0017 — Posy defines no audio

**Date:** 2026-11-11 · **Status:** Accepted · **Affects:** §0, §1.1, §6, §8.2, §8.4

### Context

Since 1.0 the spec named voice in five places. §0 placed Posy "alongside ordinary WebRTC Opus
voice". §1.1 required that voice use WebRTC Opus tracks. §8.2 required that playout time be
derived from the audio clock of the same peer. §8.4 allowed mouth shapes made from the audio,
under two MUSTs. §6 compared the pose stream with the Opus stream.

Posy defines pose data. It has no means to carry, negotiate or check audio, so §1.1 stated a
requirement on something outside it, and §8.2 made conformance depend on it: a receiver that
does not have the sender's audio cannot derive a playout time from it. That is the normal case
for a consumer that records or analyses motion, and for an application that has no voice or
carries it by other means. Such a receiver times frames by their arrival, which §2.2 and §8.1
already describe.

### Decision

- §0: Posy defines pose data only; audio and other media are the application's.
- §1.1: the requirement on voice is removed. The section is named "Pose data".
- §8.2: the audio-clock rule is removed. A receiver times a sender's frames by their arrival
  (§2.2, §8.1).
- §8.4 is informative. Where an application transmits a peer's voice, a receiver can make the
  mouth shapes from the audio and can time that peer's playout by its audio clock. No MUST
  is left in it.
- §6: the comparison with the Opus stream is removed.
- §2.4, §6, §7: "the active speaker" is "the peer in focus". The text meant whoever a receiver
  subscribes to at the full rate; Posy knows no speaker.

### Alternatives rejected

- *Removing §8.4.* Mouth shapes from audio improve what a voice application shows, and an
  informative section costs an implementation without audio nothing.
- *The §8.2 rule as a SHOULD "where audio exists".* Still a normative rule about a stream Posy
  does not define. The note in §8.4 says the same and leaves conformance alone.
- *Keeping the §1.1 rule.* Posy cannot check it, and an application that carries voice with
  another codec or transport changes nothing about its pose frames.

### Consequences

- No frame, message or check changes. A receiver that times playout by audio still conforms.
- A sender or receiver without audio conforms without an exception.
- It removes two requirements, so it is made before 1.5.0 closes the format.

---

## 0016 — A sender may state why its frames stop

**Date:** 2026-10-24 · **Status:** Accepted · **Affects:** §2.8 (new), §7, §8.3, schema `silence`

### Context

0015 made a receiver freeze a sender whose frames stop and show a problem cue after 1.5 s. A
receiver cannot do better on its own: at a gap it plays out its 50–100 ms jitter buffer, carries
the motion on with decay for 250 ms (§8.3 step 1) and then stops. During motion the freeze is
visible after about 0.3 s; nothing on the receiver hides it longer, since it does not know where
the motion would have gone. The 1.5 s is when the freeze is labelled, not how long it is hidden.

Only the sender knows why its frames stopped. A tracker that sees the person emits a pose every
frame (0015), but one that finds no person or face emits nothing, and a client that loads an
avatar or calibrates sends nothing for a while. Such a sender is alive and will send again. It
may fill the gap with a pose of its own (§7), and many will; but a sender or consumer that wants
the real tracking only does not, and to its viewers a lost tracker then looks the same as a dead
connection.

Posy carries what is sent, not how it was produced. An idle loop or a held pose a sender
transmits in place of tracking is that application's data and reaches receivers as ordinary
frames. The silence is the one case Posy cannot carry in frames, and the one where the
distinction "the tracker lost the person" versus "the connection died" matters to every
consumer, raw-tracking ones above all.

### Decision

- §2.8: a sender that is still connected and stops sending frames MAY send
  `{ "t": "silence", "reason": … }` with `tracking_error`, `client_delay` or `other`. The server
  adds the `uid` and forwards it to the room. A sender uses `other` for a reason not listed; a
  receiver treats an unknown reason as `other`.
- The next frame ends the stated silence; a new `silence` replaces the reason. No clear message.
- A sender states a silence that will outlast the 1.5 s bridge, not a short drop of its tracker;
  a silence known in advance is stated at once. The server MAY drop `silence` messages beyond a
  limit of its choosing; a dropped message leaves the receiver at the §8.3 default.
- §8.3: during a stated silence the receiver holds without the problem cue and MAY show a cue of
  its own for the reason.
- §7: a sender that is still running and will send again MAY state the silence; one that stops
  for longer on purpose, or whose user is away, declares nothing. This narrows the §7 line of
  0015, under which every intended pause declared nothing.

### Alternatives rejected

- *A reason while stand-in frames run.* Gives frames a second meaning; what a sender transmits
  in place of tracking is its own data (§7).
- *A SHOULD that a running sender keeps sending (hold or its own pose).* Removes the freeze for
  viewers, but forces smoothing on senders and consumers that want the real tracking.
- *The reason in the application's own channel only.* Free to shape and fine for details and
  performance data, which stay out of Posy; but other implementations, recorders and analysis
  consumers in the room would see only the freeze.
- *A fixed wait before sending.* A number no measurement supports, and wrong for a silence known
  in advance.
- *A message that clears the reason.* One more message, and if lost the receiver stays in the
  wrong state while frames already run.
- *A reason for a backgrounded client.* Ends either as a lost connection or as a performance
  matter; away stays `sends: []`.

### Consequences

- An older receiver ignores the message (§2.7) and shows the 0015 cue; that is correct for it.
  The change is additive.
- A member who joins during a stated silence gets no message (the server keeps no state) and
  shows the cue until frames resume.
- One small message per change, forwarded; no per-frame work at the server. No frame, codec,
  table or vector change.

---

## 0015 — Concealment: freeze an unexplained silence; leaving is the server's to report

**Date:** 2026-10-23 · **Status:** Accepted · **Affects:** §2.3, §7, §8.3

### Context

Removing `IDLE` (0014) left one question sharp: what should a receiver show when a sender's
frames stop? §8.3 step 3 eased the avatar to a neutral idle pose after 1 s. Judged by real use,
that is wrong for a social room.

- **A live tracker never goes quiet on its own.** A camera-based sender (e.g. MediaPipe) emits a
  pose every frame even for a motionless person — micro-corrections and noise. "Holding still"
  and "playing asleep" are therefore ordinary streams, not silences, and need no rule. Real
  silence means the stream died.
- **An unexplained silence should read as a problem.** A crash, a frozen device, a phone that
  lost its signal: other people should notice and stop talking to someone who may be gone. A
  calm idle pose hides that.
- **An intended pause is not a silence on the pose layer.** A sender whose user is away declares
  nothing (0014) and is removed from `peers` (§2.3); whether that user is still in the room is
  the application's presence. `rate` 0 (§2.4) is no case for a receiver: the server sends it
  only to the sender, and only when every receiver has that sender on `OFF`, so no receiver that
  draws the avatar meets the pause.
- **One border was too tight.** A home connection with ping spikes above a second (seen on poor
  VDSL, ~1.2 s) would trip the 1 s rule and glitch the avatar to idle on every spike.
- **Leaving was not stated.** §2.3 removed a peer whose declaration became empty, but said
  nothing about a peer whose connection ended.

### Decision

- §8.3: the hold window is **1.5 s**. Past it the receiver keeps holding the last pose — a
  freeze — and SHOULD show that the peer may have a problem (its own cue).
- §8.3: a receiver does not infer from missing frames that a peer has left. After a removal
  from `peers`, whether it drops the avatar or keeps showing it (an away user still in the
  room) follows the application's presence. Posy defines no idle or away pose.
- §2.3: when a peer's connection ends, the server removes it from `peers`. How it detects that,
  and how fast, is the server's.
- §7: a sender that pauses on purpose for longer than the hold window declares nothing, like one
  whose user is away.

### Alternatives rejected

- *Keep easing to idle after a short gap.* Hides a fault behind a calm pose.
- *A new in-frame flag for "away".* The same mistake as `IDLE`: a flag cannot ride a silence.
  Intent belongs in signaling (declaring nothing) and in the application's presence.
- *Define an "away" or "idle" pose in Posy.* That is a render choice that differs per avatar and
  per application.
- *Infer departure from a long silence.* Confuses a bad connection with a lost peer.
- *Ease to idle on `rate` 0.* No receiver that draws the sender sees a `rate` 0 pause.
- *Name the transport's liveness mechanisms (ICE `failed`, a WebSocket heartbeat) and their
  timing.* They differ per transport and per server; Posy states only that a peer whose
  connection ended is removed.

### Consequences

- A gap under 1.5 s shows no state change (helps poor links).
- An unexplained stall freezes with a cue; an away user is shown as the application's presence
  says.
- This is not the receiver-chosen idle pose that 0004 rejects: that was about absent bones of a
  peer that sends; here the peer sends nothing and is no longer in `peers`.
- No frame, schema, vector or table change. Builds on 0014.

---

## 0014 — The session layer by real use: one clock sync, `rate` 0 pauses, no `IDLE`

**Date:** 2026-10-23 · **Status:** Accepted · **Affects:** §1.2, §2.2, §2.4, §5.2, §7, §9, schema `rate`, `reference/js` (`Frame.idle`, `FLAG_IDLE`)

### Context

An implementation's sender, relay and receiver were reviewed against 1.4.5 and judged by real use:
a phone that loses its signal under a bridge for 20 s, and a home PC on a steady line all
session. Four rules asked more than any use needs, or lacked a case that occurs every day.

- §2.2 demanded five clock exchanges at join, the median, a repeat every 30 s and a slew. Nothing
  compares two senders' timestamps: a receiver times each sender by arrival (§8.1), an extras
  `since` is compared with frames of the same sender, the relay never reads timestamps.
- A sender that nobody watches, or that is alone in a room, kept uploading: `rate` had to be
  above 0, so the server could stop forwarding but not stop the upload.
- §2.4 made it a MUST for a receiver under load to lower its subscriptions, which is a receiver's
  choice.
- `IDLE` marked frames of a sender "idle/AFK" while frames kept flowing. A receiver gains
  nothing from it (skipping interpolation is negligible), a sender may send fewer frames without
  it, and an absent user is better served by sending nothing: a tracker that misfires on noise
  then cannot move the avatar of someone who said they are away.

### Decision

- §2.2: one exchange at join; a sender's timestamps stay monotonic; re-sync with slew is a MAY.
- §2.4: `rate` 0 = pause. The sender sends nothing until a `rate` above 0 arrives and resumes at
  once, with its declaration and grant unchanged. The server decides it; a sender that stops on
  its own account declares nothing (§2.1).
- §2.4: lowering a subscription is a MAY.
- Flag bit 4 is reserved (MUST be 0, ignored on receive, not rejected by a relay). §7 says
  instead that a sender MAY send fewer frames than its rate, or none for a while, and that a
  sender whose user is away declares nothing.

### Alternatives rejected

- *Keeping `IDLE` and softening §7's SHOULD to a MAY.* The flag would stay in the frame after
  1.5.0 with nothing that needs it; removing it is possible only before the lock.
- *`rate` 0 setting `IDLE`.* At `rate` 0 no frame is sent, so there is nothing to carry a flag.
- *A pause requested by the sender.* A sender pauses by not sending, or stops by declaring
  nothing; only the server knows that nobody wants its frames.
- *Keeping five exchanges as a SHOULD.* No use in this revision depends on the accuracy; the
  option stays open as a MAY for applications that need it.

### Consequences

- A sender sets no flag bit 4; a 1.4.5 receiver that still reads `IDLE` sees it clear.
- A relay MAY pause senders nobody wants; a sender MUST honour `hz` 0 (it MUST honour `rate`, §7).
- No frame, vector or table changes. The demo and the site keep their `IDLE` toggle until their
  rework.

---

## 0012 — The finger block: splay ±30°, and the thumb's three bytes reworked as one piece

**Date:** 2026-10-22 · **Status:** Accepted · **Affects:** §5.5, §10 items 9 and 11, pose vectors `f03`–`f09`, `g02`, `scripts/finger-fk.mjs`

### Context

The block of 1.4.4 was checked with real tracking on PMX and VRM avatars, each shown joint by
joint (`finger_bones`) beside the same hand through the block, and the synthesis was measured on
the reference hand of the pose vectors.

- **Splay ±15° could not show a spread hand.** At the little finger the gap never opened; joint
  by joint it did. The ranking was the same on VRM, so it is the block's limit for every avatar
  type.
- **The thumb could not reach the common thumb shapes, on the reference hand itself.** Thumb
  curl and thumb splay both turned `thumbProximal` about Y in opposite senses, and the base got
  only opposition about X. Over every byte combination the thumb tip stayed 5.1 cm from the little
  fingertip and 3.7–4.1 cm from the index tip in a pinch; through the block "thumb across the
  palm" and "to the little finger" stopped short on every avatar.
- **Avatars rest their thumbs differently.** Measured from the arm's axis after the arm is in
  the T-pose: 32°–47° on PMX models against the reference hand's 45°, and below the palm's plane
  as well. With fixed axes the same bytes turn each thumb from a different start: OK, pinch and
  thumb to the little fingertip read right only on the one avatar whose thumb rests near 45°.
- **With the splay wholly on the base, thumbs-up and the "L" looked stiff** ("a triangle") on
  every avatar. Camera recordings of three hands of two people showed the knuckle taking 41–47 %
  of an outward thumb turn, steadily over the held shapes.

### Decision

- **Splay of index to little finger: ±127 = ±30°**, on the proximal bone as before.
- **The thumb's bytes drive its three bones together.** Splay ±127 = ±90° about Y on
  `thumbMetacarpal`; opposition 0–60° toward the palm side about `(1, 0, −1)/√2` plus the same
  angle of roll about the thumb's own axis, so the pad faces the fingers; curl 60° and 80° on the
  outer joints as before. An outward splay is spread `0.30 : 0.45 : 0.25` over the three bones;
  an inward one stays on the metacarpal.
- **The axes rule.** At load, the block driver turns the avatar's resting thumb direction onto
  the reference direction (`T0`), applies it on the metacarpal and conjugates the outer joints
  with it; the sender inverts it. It is normative, because the sender inverts exactly what the
  receiver applies: two drivers that measured the thumb differently would put different bytes on
  the wire for the same thumb. Nothing of it travels.
- Byte 11 stays reserved. The block stays 12 B per hand; the four fingers keep their meaning
  apart from the splay scale.

### Alternatives rejected

- **Keeping 15°, and sending a spread hand as `finger_bones`.** After 1.5.0 the light default
  could never show it, and a sender would pay 120 B instead of 24 B for both hands.
- **Byte 11 as a bend of the base across the palm.** It brought the thumb to 1.0 cm of the little
  fingertip but left the pinch 4.0 cm short: patching one byte does not fix the thumb's model.
- **An independent roll on byte 11.** It reached the same shapes, but the sender would have to
  measure the plane of the thumb's bend, which is noisy while the thumb is straight.
- **Splay moved to the base without the roll.** Pinch and fist stayed 1.5–2.7 cm short.
- **Axes fixed at 45° whatever the avatar.** Thumb tip 51–61 % of the thumb's length from its
  target on avatars whose thumb rests turned, against 17–38 % with the rule.
- **Straightening the avatar's whole resting thumb, joint by joint.** Never better than turning
  the direction alone, and worse on a bent resting thumb.
- **A byte of its own for the knuckle.** The share was steady on every hand measured; a fixed
  split rebuilds it.
- **Spreading an inward splay too.** Across the palm and to the little fingertip then stayed 1.7
  and 3.2 cm short with any bytes.

### Consequences

- Byte meanings change for every sender and receiver of the block; frame bytes and the codec do
  not. Vectors `f03`–`f07` are derived again; `f08` (all fingers spread), `f09` (an inward thumb)
  and `g02` (the rest fall-back of cleared `finger_bones` bits, all 41 joints) are added.
- A block driver measures one direction per hand at load. On the reference hand `T0` is the
  identity.
- Contacts made on one hand do not meet on a hand of other proportions; making them meet is the
  implementation's.
- The reference thumb rests straight at 45°, while relaxed real thumbs measured bent at the
  knuckle. Changing that rest later re-derives the shape bytes and the vectors.
- The loopback demo and the site keep the 1.4.4 synthesis until their rework before 1.5.0.

---

## 0011 — PMX avatars: the driver rule, names, hips height, toes, the gaze bytes, moods, absent arms

**Date:** 2026-10-22 · **Status:** Accepted · **Affects:** §2.6, §3.2, §3.3, §3.4, §5.4, §5.6, §5.8, §8.5, Appendix D

### Context

The MMD row of §3.2 was marked untested and not to be built on (`q_wire = inverse(q_rest) ·
q_current`; a PMX bone has no rest rotation). PMX over Posy was then checked in an
implementation with a PMX driver, on three PMX models beside VRM ones. Each model was shown
twice, side by side: driven straight from the tracker, and through encode, relay, decode and
the driver. The pose vectors `p01`–`p09`, `f01`–`f07` and `g01` were run through the driver on
four PMX and eleven VRM models.

- **The wire fits PMX.** Every leg segment stays within the model's own rest lean; fingers are
  within 1.2°. Where something looked wrong it looked wrong on both figures, so it was the
  sender's tracking or the driver, not the wire. No change of the frame layout is needed.
- **The driver rule had two gaps.** A bone that copies another bone's rotation (the deform
  copies of the leg bones) was counted as unturned, so the toe turned with the leg twice. IK
  chains that no driven bone belongs to (skirt, eyes) were left unsolved, so a standing leg
  looked slanted and the eyes stayed still.
- **Names.** The first name field is filled and unique for every bone and morph of the models;
  the second is sparse and repeats (one model: 21 of 206 bones).
- **Hips height.** §5.4 defines `H` by the VRM hips bone; PMX needed a landmark of its own, the
  midpoint of the leg roots. A PMX and a VRM avatar side by side at the same `h` showed no
  visible difference standing or crouching, although the two landmarks differ by 4.5–9.8 % of
  `H` on eleven VRM models.
- **Gaze.** §5.6 gave a range and a sign but not what the angle is. A tracker's eye-bone angle
  put on the wire moved one model's pupils out of the eye at 35°; PMX files scale their eye
  bones differently, move the eyes by an IK chain, or by morphs only. Through VRM's look-at range
  map applied one to one, the eyes of VRoid avatars hardly move (90° in, 10° out).
- **Moods.** PMX has no moods, only morphs for parts of the face. Bound to one morph per mood, a
  mood shows on one part only; the models name their whole-face morphs differently, and one has
  none.
- **Absent arms.** The rest rotation of §3.3 is local to the shoulder, so a sender who leans
  forward without sending arms is shown with the arms rising, on PMX and VRM alike. A receiver
  that hangs such an arm by gravity broke the MUST of §3.3.

### Decision

- **§3.2: the PMX driver rule is normative,** as the PMX driver's obligation at load and per
  frame, carried by no wire, relay or server: the space conversion, one rigid turn `T` per arm
  for the T-pose, `r(b) = R(rig_parent(b))⁻¹ · A(b) · T(b)` with `R` the parent's actual
  rotation including copied rotations, leg IK off while `legs` is declared, every other IK chain
  solved, helper bones at identity.
- **§2.6: a PMX name is the first name field,** an opaque key.
- **§5.4: each avatar type keeps its own hips landmark.** For PMX, `h` and `H` are both measured
  at the midpoint of the leg roots; the offset of about 5 % against VRM is stated. VRM's `H` does
  not move. §8.5 and Appendix D refer to the landmark.
- **§5.8: an extra bone's rest on PMX is the driver's T-pose,** and the rotation conversion is
  given per rig, so a PMX driver does not take VRM 0.x's.
- **§3.4: a toe rotation is the turn from the toe's own rest.**
- **§5.6: the gaze bytes are the line of sight** from the head, in real degrees; zero is the
  sender's calibrated straight-ahead. Mapping it onto an avatar is the receiver's, with one
  clarification each for VRM and PMX.
- **§5.6: Posy names no morphs for moods.** A slot means that expression at that weight; an
  unbound slot is ignored; an exact face goes through extras. The visemes and lids keep the
  names MMD faces share.
- **§3.3: the rest rotation stays the default,** and a receiver MAY show an absent upper arm
  otherwise, for example hanging by gravity. No formula.

### Alternatives rejected

- **The second (English) name field when it is filled.** It is sparse and repeats, so names
  would no longer be unique, and the wire name would depend on whether a modeller filled it.
- **Moving VRM's `H` to the leg-root midpoint.** It would change `h` for every VRM avatar, for a
  difference that did not show.
- **The gaze bytes as the eye-bone angle of the sender's avatar.** Meaningless for eyes moved by
  IK or morphs, it bypasses VRM's look-at, ties the bytes to one file, and a tracker that
  measures the real eye direction would have to convert it for one avatar.
- **VRM's look-at range map as the mapping.** It leaves the eyes of the most common VRM avatars
  nearly still.
- **A PMX eye factor, or a morph set per mood, in the spec.** Both differ per file; they are an
  implementation's choice.
- **A gravity hang as a MUST with a formula.** The frame carries no arm data, so where the arms
  are is unknown; hanging them is a display guess.

### Consequences

- A PMX driver can be built from §3.2; the `untested` label is gone.
- No frame, vector or codec change. A receiver that maps gaze one to one through VRM's range map
  is still conformant but shows little; the clarification says why.
- PMX bone and morph names in the spec are limited to the MMD semi-standard face names and `両目`.

---

## 0010 — What "additive" means: what an older peer does with what it does not know

**Date:** 2026-10-12 · **Status:** Accepted · **Affects:** §1.2, §2.1, §2.7 (new), §5.1, §5.2, §9, §10, Appendix B, schema, codec, vector 011

### Context

After the freeze a 1.x revision may only add. The spec did not say what a peer of an earlier
revision does with an addition, so no addition was safe:

- **Signaling had no rule** for a message, field or data type the recipient does not know. The
  schema is closed (`additionalProperties: false`, enumerated types); an implementation that
  validates with it refuses the first message that carries a new field.
- **Frames had half a rule.** §9 told receivers to ignore unknown flag and mask bits, and §5.1
  told them to treat any length but the formula's as malformed. A receiver could therefore ignore
  a new flag bit only as long as it had no block: a frame with flag bit 6 and four further bytes
  was dropped by the reference decoder.
- Signaling carries the major version only, so a peer cannot ask what the other side knows.

### Decision

- **Signaling (§2.7).** A recipient ignores a message with an unknown `t`, and an unknown field. A
  server leaves a data type it does not know out of `allowed`; a client ignores one in a peer's
  `sends`. A client does not close the connection over an unknown error code.
- **Frames at a receiver (§9).** A new block sits behind flag bit 6 or 7, after every existing
  block. A receiver that finds one of these bits set accepts a longer frame and reads the part it
  knows. Shorter than the formula is still malformed; with both bits clear the length is exact.
- **Frames at a relay: unchanged.** Its length check stays exact, so it forwards only blocks it
  knows. Every new block gets a data type; a server that does not know the type does not grant
  it, so the sender does not send the block and the relay never has to size it.
- **"Additive" is defined by these rules:** a change an earlier 1.x peer survives by them.
  Anything else is `posy/2`.
- **The schema stays closed** and is declared to describe what a revision sends. A recipient must
  not refuse a message with it.

### Alternatives rejected

- **A minor version in the handshake**, with each side adapting to the other. Every implementation
  would carry the differences of all revisions; ignoring what is unknown needs no table.
- **Relays forward a frame with an unknown flag bit and trailing bytes.** The relay would pass
  bytes it cannot size or attribute to a grant, against §1.2 check 3, and a server that grants
  only known types never needs it.
- **Relays refuse flag bits 6–7 outright**, as they do mask bits 55–63. A later flag without a
  block and without a type (a hint like `IDLE`) would then mute its sender at every older relay.
  The bits stay tolerated; only the length decides.
- **Open the schema** (further fields allowed, types any string). It would no longer catch a
  misspelt field, which is most of its use. The tolerance belongs to the recipient, not to the
  description of what is sent.
- **A length prefix on every later block**, so that an older receiver could skip one and read the
  next. Not needed while later blocks come last and in the order of their flag bits.

### Consequences

- A receiver built before this rule drops frames that carry a later block. The rule therefore has
  to be in the revision that is frozen.
- New rate tiers are not additive under these rules: an older client cannot ignore a
  `default_tier` it does not know. A new transport lane is, by the negotiation §2.1 already has.
- Two flag bits are left, so two later blocks can be added this way; a third needs a block that
  is extensible in itself.
- Vector `011-later-block` (accept) pins the receiver rule; `004b-trailing-byte` (reject) pins
  that it depends on the flag bit. Appendix B now also reads the extras block, which it had
  not done since 1.3.0.

---

## 0009 — Two face tiers and nothing between them: `tongueOut` and the `"tongue"` type leave

**Date:** 2026-10-12 · **Status:** Accepted · **Affects:** §1.2, §2.1, §2.6, §5.1, §5.2, §5.6, §6, Appendix B, schema, codec, vectors 002/007/008/009

### Context

0008 moved the tongue direction into declared extras and kept two things: slot 13 `tongueOut`
in the VRM-Sync block, and the `"tongue"` type that gated it (and ARKit index 51 in
Perfect-Sync). Both stood apart from the rest of the format:

- **The type could not be checked.** Every other type is a flag bit or a set of mask bits, and a
  relay checks it in the frame header (§1.2). `"tongue"` was "not visible in the header; the
  sender sends 0 when not granted". A relay that does not read the payload could not tell a
  granted sender from an ungranted one, so `UNAUTHORIZED_TYPE` could not be raised for it, and
  a receiver had no rule for a non-zero byte from a peer whose `sends` lacks the type.
- **The slot was not a VRM preset.** The other 13 slots are the VRM expression presets, which
  every VRM avatar has. A tongue on a VRM avatar is an expression of that one file, which is what
  §2.6 defines as an extra.
- **Few senders can fill it.** The tongue was a permission of its own for one byte. A camera face
  model such as MediaPipe Face Landmarker outputs 52 scores: `_neutral` and 51 of the ARKit
  shapes, with no tongue. The senders that track the tongue use an ARKit-class tracker and
  declare Perfect-Sync, where `tongueOut` is one of the 52 weights.

### Decision

- **The face has two tiers.** VRM-Sync is the VRM presets: 13 slots and the two gaze bytes, 15 B.
  Perfect-Sync is the 52 ARKit weights, unchanged, 54 B. Everything else about a face is a
  declared extra value (§2.6).
- **Slot 13 `tongueOut` leaves the VRM-Sync block.** A VRM-Sync sender whose avatar file defines
  a tongue expression declares it as an extra value under the file's name.
- **The `"tongue"` type is removed.** In Perfect-Sync, `tongueOut` stays weight 51 and is granted
  with `"perfect_sync"` like the other 51. Every remaining type is visible in the frame header.

The version byte stays 4.

### Alternatives rejected

- **Keep slot 13 and the type (0008).** Keeps the one grant a relay cannot enforce, and a byte in
  the preset block that is not a preset. 0008 kept it so that both tiers carry protrusion in the
  block; the tiers are now told apart by what they are (VRM presets, ARKit weights), not by
  carrying the same things.
- **Keep the slot, drop the type** (the byte granted with `"expressions"`). Removes the
  unenforceable grant, but leaves a slot most VRM avatars have no expression for.
- **Take `tongueOut` out of Perfect-Sync as well.** The 52 weights are a list shared by trackers
  and avatars in its fixed order (Appendix A); a 51-weight block would be a list of Posy's own.
- **A permission per extra**, so that a server could admit a tongue and refuse other values. The
  names are the sender's and opaque to the server (§2.6); a permission on a name the sender chose
  controls nothing. What a server can judge is the count, which `extra_max` gives it, per kind.

### Consequences

- The VRM-Sync frame of §6 is 115 B (was 116); Perfect-Sync is unchanged at 154 B.
- Breaking at the block layout and the type list, inside the window. A 1.4.1 encoder writes a
  16 B block; mixed with this layout, every frame with a VRM-Sync block fails the length check.
- A VRM-Sync sender needs the `"extra"` grant to show a tongue; a Perfect-Sync sender does not.
  A server that grants no extra values (`extra_max`) therefore admits no tongue from VRM-Sync
  senders.
- Vectors `002`, `007`, `008` and `009` are one byte shorter and were re-derived independently
  (`testvectors/VERIFICATION.md`). The site and the loopback demo, frozen for their rework, still
  show the older blocks.

---

## 0008 — Directional tongue leaves the block; "VRM-Sync"; richer face sets ride as extras

**Date:** 2026-10-12 · **Status:** Accepted · **Affects:** §2.1, §2.6, §5.1, §5.6, §6, §11, schema, codec

### Context

1.1 added an **interim** directional tongue in three reserved Standard-Sync slots (13
`tongueOut`, 14 `tongueX`, 15 `tongueY`), signed `i8` on 14/15, as a no-wire-change stop-gap. It
had two problems. It spent fixed core bytes on a channel most senders never use, and because it
lived only in the Standard-Sync block it could not coexist with Perfect-Sync (the 52 ARKit slots
have no direction). Separately, the tier names overclaimed in one direction and under-claimed in
the other: a check of the VTuber ecosystem found that **"Perfect Sync" is the established name for
the 52 ARKit blendshapes mapped 1:1** (VMagicMirror, VSeeFace, Vear, Luppet), while Posy's
"Standard-Sync" names the ~16 VRM expression presets — and "standard" is exactly the word the
community attaches to the ARKit-level set, so the name collided. A third item (S10) was an
unsourced "~70× smaller than raw VMC" in §6.

The declared-extras mechanism (ADR 0005) already carries any named scalar an avatar file defines,
plus `app:` names, with no format change. That is the natural home for anything richer than the
core face.

### Decision

- **Directional tongue becomes a declared extra `value`.** Remove slots 14/15; the expression
  block goes 18 B → 16 B. Keep `tongueOut` (slot 13), which matches ARKit index 51 in Perfect-Sync.
  Left/right, up/down, roll and curl are declared `values` (§2.6) by the sender's own names and
  compose with `tongueOut`. This needs no format change to grow and works alongside Perfect-Sync.
- **Rename the compact tier `Standard-Sync` → `VRM-Sync`.** Keep `Perfect-Sync`, the `PERFECT_SYNC`
  flag and the `perfect_sync` grant exactly as they are — they are the recognised community names.
  Only the colliding name changes. The `"tongue"` grant now gates just `tongueOut`.
- **Do not define a Posy face-shape vocabulary.** A one-sentence, non-normative note in §2.6 points
  at the community sets (ARKit extras, VRCFaceTracking Unified Expressions, MMD morphs) as examples
  carried by their own names; no list is blessed as canonical. The mechanism is the standard.
- **Restate the VMC figure (S10)** with arithmetic: ~25–35× (≈28× for the 116 B body+fingers
  example, ≈36× for a ~55-bone humanoid), replacing the bare 70×.

The version byte stays 4: 1.4.1 is still minor revision 4 (§9).

### Alternatives rejected

- **The 2.0-candidates 3-tier rename** (Standard→Basic, Perfect→Standard, add Extended). It shifts
  the referents of existing names — "Standard" would mean 16 VRM in old docs and 52 ARKit in new
  ones — which is the worst outcome for an interop spec, and it discards the recognised "Perfect
  Sync" name. Rejected in favour of renaming only the colliding tier.
- **Keep directional tongue as core slots.** Spends fixed bytes on an uncommon channel and cannot
  coexist with Perfect-Sync; the extras mechanism already covers it for free.
- **Bless Unified Expressions (or any list) as the Posy extra-shape vocabulary.** Nobody has
  requested it; naming a list implies the unnamed ones are second-class and creates a maintenance
  burden against an evolving external standard. The by-name mechanism stays agnostic.
- **Move all of the tongue (incl. protrusion) to extras.** Would split protrusion from where ARKit
  and Perfect-Sync carry it; keeping `tongueOut` inline keeps the two tiers consistent.

### Consequences

- The VRM-Sync frame is 116 B (was 118); Perfect-Sync is unchanged at 154 B. Senders that used the
  interim directional slots re-declare that tongue as extras.
- Richer face tracking — Unified-Expressions-grade tongue, cheek, jaw, lip detail — needs no future
  format change; it is a declaration, which is the whole point of the extras keystone (ADR 0005).
- Breaking at the block layout and the tier vocabulary, hence the window. Test vectors `002`/`007`/
  `008`/`009` were re-encoded (quaternion/root/finger/extras bytes unchanged). The interactive site,
  frozen for its 1.5.0 rework, still shows the old 16-slot block; its drift tests are skipped with a
  note until then.

---

## 0007 — Per-joint finger bones, and one grant check over the whole mask

**Date:** 2026-10-12 · **Status:** Accepted · **Affects:** §1.2, §2.1, §4, §5.5, §6, §9, schema

### Context

Fingers ship as a compact block (§5.5): one curl byte per finger drives all three of its joints
on a fixed distribution, plus splay and thumb opposition. A same-rig test (sender driving its own
avatar, no cross-rig retarget) found one shape the model cannot reach: a claw, where the base
joints stay straight and only the outer joints bend. One curl byte cannot hold "straight, then
bent." Widening the block (a second curl byte, per-joint bytes) would grow the light default for a
case most senders never hit.

Separately, bits 25–54 of `bone_mask` were reserved for finger bones but banned in v1 (check 3),
and a known defect (S6) let reserved bits 55–63 escape the grant check — the fix had been parked
behind a planned shrink of the mask to `u32`.

### Decision

Add a declared `finger_bones` type: the 30 finger bones carried as ordinary quaternions in bits
25–54, parent-relative in the sender's own rest frame, exactly like every other bone. No new flag
and no new block — they ride in `quaternions[N]`, so the frame-length formula does not change. It
is the declared option for a hand the compact block cannot express; the compact block stays the
light default. The two are **mutually exclusive**: a declaration carries one or the other, and a
frame MUST NOT set `HAS_FINGERS` and any of bits 25–54 at once. A finger bit left clear relaxes to
the §5.5 rest hand for that joint, so an untracked hand behaves as it does under the compact block.

Because finger bones now occupy bits 25–54, the mask stays `u64` and the planned `u32` shrink is
dropped. The S6 fix therefore lands here, as a simplification: §1.2's three mask-related rules
become one check over all 64 bits, `bone_mask & ~granted_mask == 0`. Reserved bits 55–63 belong to
no granted type and so are rejected — as `MALFORMED`, since they can never be legitimate. This is a
**relay** check; a **receiver** still ignores unknown mask bits (§9), so the extension mechanism and
vector `006-reserved-bits` are unchanged.

### Alternatives rejected

- **Widen the compact block** (a second curl byte, or per-joint curl bytes). Grows the default
  frame for every finger sender to serve the uncommon case; the claw still is not a curl.
- **Carry finger bones as declared extras (§5.8).** Rejected: §2.6 bans finger bones from extras,
  and the bits already exist in `bone_mask` with names — a spare-bits home is cleaner than a named
  payload for a fixed, standard set of bones.
- **Keep the `u32` shrink and relocate finger bones.** The shrink saved 4 B per frame and cost the
  30 finger bits their natural home; keeping `u64` and rejecting 55–63 at the relay is the smaller,
  clearer rule. (The two cannot both hold — fingers want bits 25–54, the shrink removes them.)
- **A "full fingers" flag + fixed 120 B block.** Spends one of the two remaining flag bits, cannot
  omit an unsolved joint (§3.3), and saves nothing over per-bit quaternions.

### Consequences

- A claw and other base-straight/outer-bent shapes are expressible, per-joint, at 4 B per sent
  joint; a sender sends only the joints it solves and clears the rest to the rest hand.
- §1.2 is shorter: one grant check instead of three rules. Reserved bits 55–63 are now rejected by
  a relay (previously passed) — the one breaking change, hence the window.
- The largest defined-block frame grows to 298 B (still far under the 1100 B / single-datagram
  ceiling). The compact-block path is unchanged at 202 B.
- The decoder does not change: it already consumes a quaternion for every set bit and stores it by
  bit number, finger and reserved bits included.

---

## 0006 — The multi-sender `uid` prefix is declared at the handshake, not inferred per message

**Date:** 2026-10-12 · **Status:** Accepted · **Affects:** §1.3, §2.1 (`session.multiplexed`), schema

### Context

1.3.1 made a server that multiplexes several senders onto one WebSocket prefix each
forwarded binary pose message with a routing header: a 1-byte length `L` (1–255), `L` bytes
of the sender's `uid`, then the unmodified frame (§1.3). The clarification was sound but
underspecified the receiver side: it said the prefix "appears only on a shared multi-sender
socket" without giving the receiver any way to know whether a given connection is one. A
receiver cannot tell a prefixed message from a bare frame by inspection — byte 0 of a frame
is `version` (0–15, §5.1) and byte 0 of a prefix is `L` (1–255), so a `uid` of 15 bytes or
fewer makes the two indistinguishable (the spec's own example `u_8f31` gives `L = 6`). A
server that began prefixing only once a second sender joined would also change the stream
format mid-session. Two independent implementations would interoperate only by out-of-band
agreement — a real gap in released text.

### Decision

The server declares it once, at the handshake, in the `session` message (§2.1): an optional
boolean `multiplexed` (absent ⇒ `false`). When `true`, **every** forwarded binary pose
message on that connection carries the `uid` prefix — including while only one sender is in
the room — so the stream format is fixed for the life of the connection and the receiver
parses the prefix unconditionally. When `false` or absent, no message is prefixed and byte 0
is always `version`. A server that may ever multiplex MUST set it `true` from the first
`session`. It is a connection property alongside `transport`, independent of `allowed`. No
change to the pose frame, the codec, or any test vector.

### Alternatives rejected

- **Self-describing first byte** (e.g. a length byte with the high bit set to mark a prefix).
  Needs no handshake field, but it is a decode trick a reader has to be told about, and
  stating connection properties up front at the handshake is how `transport` and the rest of
  the protocol already work.
- **Infer from room state** (prefix only while >1 sender present). Changes the stream format
  mid-session and still leaves a lone-sender message ambiguous. Rejected.
- **A new per-frame sender tag.** Rejected in 1.3.1 already; the `uid` prefix reuses an
  existing identifier and this ADR only fixes how the receiver learns to expect it.

### Consequences

- A receiver knows from `session` whether to strip a prefix; the byte-0 ambiguity never
  arises.
- One optional boolean on `session`; direct, one-sender-per-socket and single-client-loop
  deployments leave it `false` and are unaffected.
- Editorial, additive to the signaling layer — no wire or codec change, so 1.3.0/1.3.1
  frames and the published package behave identically.

---

## 0005 — Declared extras for everything beyond the humanoid core

**Date:** 2026-10-06 · **Status:** Accepted · **Affects:** §2.1, §2.3, §2.6, §5.1, §5.2, §5.8, §1.2, §9 (flag bit 5, signaling)

### Context

Avatars with a tail, animal ears, wings, four arms or single toes are a requirement, and
so are MMD/PMX avatars. No humanoid standard with wide use defines any of these parts;
production rigs that have them each use their own names. In avatar files they are bones:
passive motion comes from secondary motion on the receiver (VRM spring bones, MMD rigid
bodies), deliberate motion from an animation or mechanism on the sender, or from a
control the file defines (an expression, an MMD bone morph).

### Decision

The humanoid core stays fixed. Everything else is declared by the sender, by the names
in its own avatar file, as two lists: bones (a rotation each) and values (a byte each).
One block at the end of the frame carries them in declaration order, behind flag bit 5.

- Both lanes are required from the first release. A values-only first step has no path
  for a sender-driven tail or ear.
- The block carries neither counts nor an identifier. The declaration has both, and it
  states the session time from which it applies; the frame's timestamp selects it.
- One grant, `"extra"`, all or nothing, with server-stated limits for the two lists. The
  server reads two numbers at the handshake and no names.
- A name must be unique in the avatar file. No index fallback.
- A declared extra bone is driven by the sender and leaves receiver physics.
- The `app:` prefix is reserved for values that are not avatar data.

### Alternatives rejected

- **Fixed blocks per body part** (five toes, a tail chain, ears). Any list is wrong for
  the next avatar, and there is no standard to copy.
- **Values first, bones later.** It was argued that no tracker delivers extra bones.
  Animations and sender-side mechanisms do, and they are the common case for ears and
  tails.
- **Counts and an identifier in every frame** (3 bytes). Self-describing frames, but the
  bytes repeat the declaration, and the relay already keeps state per sender.
- **An identifier only** (1 byte). Removes the avatar-switch ambiguity; `since` does the
  same with no bytes per frame.
- **A fixed limit in the spec instead of a grant.** Realistic extras add 6 to 20 kbit/s
  per sender, which does not need a limit; a room should still be able to state one.
- **Two grants**, one per lane. A limit of 0 does the same.

### Consequences

- A frame with extras cannot be sized from its header alone. A relay needs the declared
  counts, a recording needs the declaration.
- Flag bit 5 is spent. Flag-bit extensions are not transparent to relays; §9 says so now.
- "Play animation X" can later be a value, once a way exists for both ends to hold X.
- Tongue direction and further expressions can move into values in the release that
  closes the soft lock.

---

## 0004 — Rest rotation of absent arm bones and the rest hand

**Date:** 2026-10-05 · **Status:** Accepted · **Affects:** §3.3, §5.5, §2.3, §7 (receiver behaviour; nothing on the wire)

### Context

§3.3 had one rule: an absent bone holds the identity quaternion, the T-pose. For spine,
head and legs that is upright standing. For the arms it is arms held out sideways, and a
missing finger block gave flat hands. Senders without arm tracking are a large group:
face tracking with head rotation declares `"bones"` and sends only neck and head. The
loopback demo showed them as scarecrows.

### Decision

An absent bone holds its rest rotation. That is the identity for every bone except
`upperArm` (70° down) and `lowerArm` (10° forward) on both sides, given as literal
quaternions in §3.3. A frame without a finger block is rendered with a fixed relaxed hand
(§5.5). The rule is per bone and independent of the declaration. Idle poses and idle
animations are transmitted by the sender as ordinary bones (§7).

### Alternatives rejected

- **The sender always transmits hanging arms.** No spec change, but 32 bytes per frame
  for a constant, and every sending application has to know to do it.
- **A rest pose only for a type the peer did not declare.** It misses the main case:
  a face tracker with head rotation declares `"bones"`.
- **A receiver-chosen idle pose.** Two receivers would show the same sender differently.
- **An idle pose or a "play animation X" command in signaling.** Animations are not part
  of VRM or PMX avatar files, so it needs file distribution, a format per avatar type,
  timing and blending rules. Recorded as a possible later use of declared extras.

### Consequences

- A sender that wants the T-pose or flat hands has to send it; absence no longer means it.
- A tracker that loses an arm sees it sink to the side after the concealment window
  (§8.3) instead of snapping outward.
- The angles are a choice, not derived. They were set on the loopback demo; other avatar
  types may want different ones.

---

## 0003 — The version byte is the minor revision

**Date:** 2026-10-05 · **Status:** Accepted · **Affects:** §5.1, §9, §1.2 (byte 0 of every frame)

### Context

The spec described byte 0 three ways: §5.1 `version (= 1)`, §9 "carries the minor
revision", and §1.2 / Appendix B `version >> 4 == 0` commented as "major v1". 1.0 and 1.1
both wrote 1, so the byte matched the minor revision in 1.1 only by coincidence, and no
single reading satisfied all three sentences.

### Decision

The byte is the minor revision of the spec release the sender implements. 1.2 writes 2,
1.3 writes 3. The value is 0–15 for every 1.x release; `version >> 4 == 0` tests exactly
that and says nothing about the major version, which stays in the `protocol` string. If a
minor revision above 15 were needed, releases continue as patch releases of 1.15.

### Alternatives rejected

- **A layout counter** that rises only when the frame layout changes. Frame vectors would
  not change with every release, but the number would no longer say which spec text a
  sender follows, and a reader would need a table to map it to a release.
- **Two nibbles, `(major << 4) | minor`, with major stored as 0 for v1.** It explains the
  existing check, but "v1 is stored as 0" is a trap, and the major version already has a
  place.

### Consequences

- Byte 0 of every frame vector changes with each minor release, and only there.
- Decoders do not change: any value 0–15 was and is accepted.
- A receiver can tell which revision's layout a frame follows, which matters while the
  soft lock allows layout changes.

---

## 0002 — Thumb flexion axis, and stated signs for splay and opposition

**Date:** 2026-10-04 · **Status:** Accepted · **Affects:** §5.5 (finger block)

### Context

§5.5 gave one flexion axis for all five fingers: Z, fingertips toward −Y. For splay and
thumb opposition it gave an axis and a description ("toward the thumb side", "across the
palm") but no sign per hand, and it did not say in which order curl and splay combine on
the proximal joint.

The first receiver written from that text (loopback demo, on VRM 1.0 and VRM 0.x models
through three-vrm 3.5.5) showed two things:

- The four fingers curl into the palm as described.
- The thumb does not. In the T-pose the thumb lies in the plane of the palm and points
  forward and outward. A rotation about Z bends it down and, at full curl, back toward
  the wrist. Measured on one model: the thumb tip moves from 7.2 cm to 9.4 cm from the
  base of the index finger. A closing hand showed the thumb sticking out.

### Decision

- Thumb flexion (`thumbProximal`, `thumbDistal`) is about Y: positive on the left hand,
  negative on the right. Same model, same curl: the thumb tip ends 2.6 cm from the base
  of the index finger, and a full curl with half opposition gives a closed fist.
- Splay sign: negative Y on the left hand, positive on the right.
- Opposition sign: positive X on both hands.
- Proximal joint: `q = q_splay · q_curl`.

No byte changes. The meaning of `thumb_curl` changes.

### Alternatives rejected

- **Leave the thumb on Z.** One rule for five fingers is simpler to state, but no hand
  closes that way, and every sender would have to distort its thumb values to
  compensate.
- **Leave the signs as prose.** Two receivers can read "toward the thumb side"
  differently and both conform; the frame vectors compare bytes and cannot tell.
- **A per-avatar thumb axis taken from the model's rest pose.** More faithful on models
  whose thumb is not in the palm plane, but the receiver would have to derive an axis per
  model, and sender and receiver would have to derive the same one.

### Consequences

- A fist, a pinch and a thumbs-up can be expressed with curl and opposition alone.
- Thumb splay and thumb curl share an axis on `thumbProximal`, in opposite senses. They
  stay distinguishable: curl also drives `thumbDistal`, splay does not.
- On a model whose T-pose thumb is rotated out of the palm plane (seen on one VRM 0.x
  model) the thumb closes less cleanly. Accepted.
- Not yet pinned by a test vector. A finger pose vector in the manner of
  `testvectors/poses/` is the open follow-up.

---

## 0001 — Hips height on the wire (full-body grounding)

**Date:** 2026-10-03 · **Status:** Accepted · **Affects:** §5.4 (root block), §8.5
(grounding), §11 (deferred)

### Context

Leg and foot bone rotations do not determine where the hips sit in space. A full-body
avatar that crouches, kneels, or lifts both feet onto a seat needs a vertical hip
placement that the leg rotations alone cannot give. The 1.1.0 draft tried to recover this
on the receiver by forward kinematics from the lowest heel (draft §8.5), with lower and
upper clamps.

That procedure could not work as written:

- The lower clamp ("MUST NOT lower the hips below the T-pose baseline") forbids the crouch
  the procedure exists for — the T-pose hip height is the maximum, so clamping to it rules
  out lowering the hips at all.
- Lowest-contact FK is only correct while some part of a leg touches the floor. It fails
  for both feet up on a seat (a common seated streaming pose), where the avatar drops to
  the floor the instant the second foot lifts, and for a jump.
- "One rig-height unit" (upper clamp) was undefined, and an airborne state cannot be
  detected from hips-relative FK.

Repairing the clamps does not rescue the approach; the failure is in using lowest-contact
FK at all.

### Decision

Carry hips height explicitly on the wire. The root block grows from 6 to 8 bytes with a
`u16 h`: hips height in units of 1/32768 of the avatar's standing hip height (32768 =
standing, 0 = on the floor, up to ~2.0 for a jump). It is a **ratio**, not millimetres, so
it is independent of avatar size and still usable when a receiver shows a placeholder
avatar. `h` is present whenever `HAS_ROOT` is set — not tied to the `legs` grant — so the
frame length stays computable from the header alone; senders without legs send 32768.

The **sender owns the value**. A Posy stream drives the sender's own avatar, rendered by
every receiver, so the sender already sees the grounded result and can transmit it.
Receivers apply and interpolate `h` with no FK, no clamps, and no pose-specific rules.
`z` keeps its depth-in-millimetres meaning; `x`/`y` keep the 2D playspace position.

Length impact: typical frame 116 → 118 B, Perfect-Sync 152 → 154 B, largest v1 frame
200 → 202 B.

### Alternatives rejected

- **A — reinterpret `z` as height.** The target room is 2D: moving away from the camera
  shrinks the avatar (`z` = depth, drives scale); it does not change layer. Depth is not
  height without camera elevation and pitch, which the protocol never carries. Reusing `z`
  would be a semantic break for zero gain.
- **B — receiver-side FK only (the 1.1.0 draft), zero bytes.** Unworkable for the reasons
  in Context: forbids its own crouch, and breaks for feet-up and airborne poses.
- **C — contact flags plus receiver-side leg IK.** Most accurate, but puts an IK solver in
  every receiver. Rejected as too heavy for a protocol whose model is "render the sender's
  avatar as the sender grounded it."
- **D — profile-conditional `z` (z means height only in the full-body profile).** The only
  in-1.x path that reused a field, but ambiguous: the same bytes would mean depth or height
  depending on session state. Rejected. The 1.1.0 draft listed it in §11 as a future
  option; it was removed from §11 together with `root_height_mm` when `h` was adopted.

### Consequences

- Full-body crouch, kneel, cross-legged, and feet-off-floor poses render correctly without
  a receiver IK solver.
- One more field for every sender that sets `HAS_ROOT`; senders without legs send a
  constant 32768.
- The grounding burden sits with the sender, which is where the ground-truth already is.
- Open, deferred past 1.1.0: a sender with no floor reference (both feet up, no seat
  height known) — Appendix D gives an informative lowest-contact estimate with its known
  failure case, but no normative way to learn the seat height.
