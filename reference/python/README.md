# Posy in Python

The Posy frame codec in one file, [`posy.py`](posy.py): standard library only, Python 3.10 or later.
There is no package to install; copy the file into your project.

```python
from posy import BONE, Expressions, Frame, VRM_SYNC_NAMES, decode, encode

weights = bytearray(13)
weights[VRM_SYNC_NAMES.index("happy")] = 255

data = encode(Frame(
    seq=1,
    timestamp_ms=0,                             # session time (spec §2.2)
    bones={BONE["head"]: (0, 0.1305, 0, 0.9914)},  # x, y, z, w: 15° to the avatar's left
    expressions=Expressions(weights, gaze_yaw=20),
))

frame = decode(data)                            # raises PosyDecodeError on a malformed frame
frame.bones[BONE["head"]]                       # a tuple x, y, z, w of unit length
```

- **Rotations** are local to the parent and measured from the T-pose, Y up, the face toward +Z (spec §3.1).
  `encode` normalises them and raises `PosyEncodeError` for one without a direction, such as NaN:
  leave out a bone your tracker cannot solve (§3.3).
- **An absent bone** is not in `frame.bones`. The receiver puts it at its rest rotation, which for the
  arms is not the identity; the values are in [`spec/tables.json`](../../spec/tables.json).
- **Declared extras** (§2.6) are not sized in the frame. Pass the number of bones and values of the
  declaration that applies at `timestamp_of(data)`:

  ```python
  frame = decode(data, extra=(4, 3))
  frame.extra.bones, frame.extra.values         # in the order of the declaration
  ```

For a server, `check_frame` is the frame check of §1.2 (header and length, no decoding), and
`grant_declaration` turns a declaration into the `allowed` list or refuses it (§2.1):

```python
allowed = grant_declaration(caps["sends"])      # None: answer with UNAUTHORIZED_TYPE
if check_frame(data, allowed) == "forward":
    ...                                         # send the bytes on, unchanged
```

The session around the frames is JSON (§2) and not part of this file, and neither is what a receiver does
with a frame. For the latter, `test_posy.py` shows forward kinematics and the finger bones from the
finger block (§5.5) in about 60 lines.

## Tests

```sh
python -m unittest      # in this folder
```

They check the tables against `spec/tables.json` and run everything in [`testvectors/`](../../testvectors/):
frames, quaternions, the server's checks and the poses.

The spec is the source of truth: if this code ever disagrees with `spec/Posy.md`, the spec wins and the
code gets fixed.
