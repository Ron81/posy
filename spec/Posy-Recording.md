# POSY Recording — File Format V1

**Status:** Draft. It becomes part of Posy once a live recording and a converted dance of several
minutes have been played from it. Until then anything here may change.
**File extension:** `.posy`
**Media type:** `application/vnd.posy`

A recording is one sender's stream kept as a file: its pose frames, unchanged, and what a receiver
of the live stream learns beside them. `§` refers to `Posy.md`; sections of this document are
written "section 3".

The format goes with the major version of Posy: every 1.x release reads and writes V1. Nothing in
the streaming format depends on it.

**Not in it:** sound, camera, several people in one file, compression, checksums, encryption. It is a
format to play, not one to edit and not a lossless archive: rotations have the precision of §5.3, so
keep the source of an authored motion.

---

## 1. Layout

All multi-byte integers are little-endian. Offsets are counted from the first byte of the file.

```
preamble   12 B
header     J bytes of JSON
record     repeated; the last one has type 0
index      optional, 24 B per entry
trailer    12 B, present exactly when there is an index
```

### 1.1 Preamble

```
Offset  Size  Field
------  ----  ---------------------------------------------
  0      4    "PSYR"            50 53 59 52
  4      1    u8   major        (= 1; the major version of Posy)
  5      3    reserved          (0; ignored on read)
  8      4    u32  J            length of the header in bytes, at most 1 048 576
```

### 1.2 Record

```
Offset  Size  Field
------  ----  ---------------------------------------------
  0      2    u16  L            length of the payload
  2      1    u8   type
  3      L    payload
```

| Type | Payload |
|---|---|
| 0 | End of the records. `L` = 0 |
| 1 | One pose frame (§5), byte for byte as it was sent |
| 2 | A new declaration, JSON (section 3) |
| other | Not defined in this revision; a reader skips it |

### 1.3 Index and trailer

The index lets a player find a moment without reading what comes before it. It begins directly
after the type 0 record. One entry:

```
Offset  Size  Field
------  ----  ---------------------------------------------
  0      4    u32  time_ms      playback time of the frame (section 4)
  4      4    u32  frame        offset of its record
  8      4    u32  declaration  offset of the declaration record in force, 0 = the header
 12      4    u32  flags        bit 0: root is valid; other bits 0, ignored on read
 16      8         root         the root block (§5.4) in force at that frame, 0 if bit 0 is clear
```

"In force" is what a player would hold at that frame had it read the file from the start: the last
declaration, and the root block of that frame or, if it has none, of the last frame that had one.

The trailer is the last 12 bytes of the file:

```
Offset  Size  Field
------  ----  ---------------------------------------------
  0      4    u32  index        offset of the index
  4      4    u32  count        number of entries, at least 1
  8      4    "PSYX"            50 53 59 58
```

---

## 2. Header

A JSON object in UTF-8, without a byte order mark. It says what the frames alone do not.

```json
{ "protocol": "posy/1",
  "avatar_type": "vrm1",
  "sends": ["bones", "legs", "root", "fingers", "expressions"],
  "playspace": { "w": 1920, "h": 1080 },
  "playspace_m": { "w": 6.0 },
  "duration_ms": 240000,
  "loop": false,
  "title": "Evening dance",
  "author": "Mika",
  "licence": "CC-BY-4.0" }
```

| Field | | Meaning |
|---|---|---|
| `protocol` | required | The channel protocol string, `"posy/1"` |
| `avatar_type` | required | The type of the avatar the frames were made for: `"vrm1"`, `"vrm0"`, `"pmx"`, or another name. It decides where the hips height is measured (§5.4) |
| `sends` | required | The data types the frames carry (§2.1): the sender's granted set |
| `extra` | required if `sends` has `"extra"` | `bones` and `values`, the lists of §2.6. Without `since`: in a file the position of the declaration says from where it applies |
| `playspace` | required if `sends` has `"root"` | The playspace `x` and `y` are normalised against (§5.4) |
| `playspace_m` | optional | The width of the playspace in metres. Field and meaning are those of the live session (§2.1) |
| `duration_ms` | optional | The playback time at which the recording ends, not before its last frame. Without it the recording ends with its last frame |
| `loop` | optional | `true`: made to be repeated without a visible seam. Without it `false` |
| `title`, `author`, `licence` | optional | Text for people |

`schemas/recording.schema.json` describes the header and the declaration record as a writer of this
revision writes them. A reader MUST NOT use it to refuse a file: it ignores a field it does not know.

## 3. Declaration record

When the avatar, the granted set or the playspace changes during a recording, a type 2 record states
the new declaration. Its payload is a JSON object with the header fields that describe frames:
`avatar_type`, `sends`, `extra`, `playspace` and `playspace_m`, with the same rules.

It replaces all five for the frames after it, up to the next one. A field it leaves out is absent
from there on; nothing is taken over from the declaration before it.

## 4. Time

The first frame of a file has the playback time 0. The playback time of every other frame is that of
the frame before it plus the difference of their `timestamp_ms`, taken as `int32_t` (§5.7), so the
wrap of the `u32` is no jump. The timestamps themselves stay as they were sent.

---

## 5. Writing

1. A writer stores each frame unchanged. It MUST NOT store a frame that §5 refuses or whose `version`
   byte is below 5: a lower value does not identify a layout (§9).
2. Frames stand in the order of playback: a writer sorts received frames by `seq`, drops duplicates,
   and MUST NOT write a frame whose timestamp lies before that of the frame before it.
3. A declaration record stands before the first frame that follows it. For extras that is the first
   frame at or after `since` (§2.6).
4. All frames of a file are of one sender and one session clock. A sender that joins a new session
   starts a new file.
5. A writer only appends, so a file that breaks off stays usable up to its last whole record. When
   the recording is complete it MUST write the type 0 record, and SHOULD write the index with about
   one entry per second.
6. The first entry of the index is the first frame, and the entries are in the order of the file. A
   recording without frames has no index.

**A motion that was not streamed**, such as a converted dance, is written as a sender would send it:
sampled at an even rate, 30 frames per second for example, with `timestamp_ms` from 0 and `seq`
counting up. It is made for one avatar, whose type the header names. If the motion travels through
the room, `playspace_m` belongs in the header; without it the size of a step is unknown and the feet
slide.

## 6. Reading and playing

1. A reader MUST refuse a file that does not begin with `PSYR`, whose `major` is not 1, whose `J` is
   above the limit, or whose header is not a JSON object with the required fields and
   `"protocol": "posy/1"`.
2. A reader ignores header fields, record types and flag bits it does not know. It stops at the type
   0 record; bytes after it that are not an index with its trailer have no meaning in this revision.
3. A file that ends without a type 0 record broke off or is still being written. It is played up to
   its last whole record.
4. A reader skips a frame that §5 refuses, whose `version` byte is below 5, or whose timestamp lies
   before that of the last frame it kept, and goes on with the next record. After a declaration
   record that is not valid it skips the frames up to the next declaration.
5. `seq` has no part in playing a file: nothing was lost or reordered since it was written. A player
   that passes the frames to a live receiver resets that receiver (§5.7, §8.1) at the start, at every
   jump and at every repetition.
6. **A long gap** is part of a recording: the sender was paused (§2.4) or silent (§2.8). Between two
   frames more than 1.5 s apart a player MUST NOT stretch the motion from one to the other. It
   holds the earlier pose and SHOULD blend into the next one over the last 200 ms. It shows no
   sign of a problem (§8.3), since nothing is late. It MAY shorten the wait; `time_ms` and
   `duration_ms` keep counting the time of the recording.
7. A player interpolates as in §8.2. It may start at any frame once it knows the declaration and the
   root block in force there.
8. **Jumping with the index.** Take the last entry whose `time_ms` is not after the wanted moment,
   read the declaration it names, set its root block, and read on from its frame. A reader MUST check
   the index first: it lies behind the header and ends exactly where the trailer begins, every offset
   lies before it, and a frame offset leads to a type 1 record, a declaration offset to a type 2
   record. If anything does not fit, it ignores the index and reads from the start.

**On another avatar.** The frames are made for one avatar (§0). Playing them on another is the
application's matter. An extra then applies only where the other avatar has the same name of the same
kind; any other is ignored.

## 7. Files from strangers

A file may come from anywhere, so every size in it is a claim until it is checked.

- The header is at most 1 MiB, a record at most 65 538 bytes. A reader checks `J` before it reserves
  memory.
- `extra` holds at most 255 names per list (§2.6).
- Names, title, author and licence are text by a stranger: show them as text, never as markup, and
  never use one as a path or as code.
- Timestamps can jump far ahead. A player must not wait or allocate by them without a limit of its
  own.

## 8. Versions

Within V1 a later 1.x release only adds: a header field, a record type, a meaning for a reserved byte
or a flag bit. A reader of an earlier release plays the file without the addition. Everything else is
V2 and comes with `posy/2`.

## 9. Conformance

`testvectors/recordings/` holds files with what a reader has to find in them, and files it has to
refuse; see `testvectors/README.md`.
