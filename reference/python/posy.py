"""Posy frame codec (spec §4, §5, §9) and the frame checks of a server (§1.2, §2.1).

One file, standard library only, Python 3.10 or later. Copy it into your project.
If this code ever disagrees with spec/Posy.md, the spec wins.

A quaternion is a tuple (x, y, z, w). Weights and extra values are raw bytes, 0 to 255.

    data = encode(Frame(seq=1, timestamp_ms=0, bones={BONE["head"]: (0, 0, 0, 1)}))
    frame = decode(data)
"""
from __future__ import annotations

import math
import struct
from collections.abc import Collection, Mapping, Sequence
from dataclasses import dataclass, field
from typing import NamedTuple

VERSION = 5
"""The version byte this release writes: the minor revision of the spec (§9)."""

MAX_FRAME = 1100
"""No frame is longer than this, in bytes (§1.1)."""

# ---------------------------------------------------------------- tables
# test_posy.py compares them with spec/tables.json.

_FINGER_JOINTS = (
    "ThumbMetacarpal", "ThumbProximal", "ThumbDistal",
    "IndexProximal", "IndexIntermediate", "IndexDistal",
    "MiddleProximal", "MiddleIntermediate", "MiddleDistal",
    "RingProximal", "RingIntermediate", "RingDistal",
    "LittleProximal", "LittleIntermediate", "LittleDistal",
)

BONE_NAMES = (
    "hips", "spine", "chest", "upperChest", "neck", "head", "leftEye", "rightEye", "jaw",
    "leftUpperLeg", "leftLowerLeg", "leftFoot", "leftToes",
    "rightUpperLeg", "rightLowerLeg", "rightFoot", "rightToes",
    "leftShoulder", "leftUpperArm", "leftLowerArm", "leftHand",
    "rightShoulder", "rightUpperArm", "rightLowerArm", "rightHand",
    *("left" + joint for joint in _FINGER_JOINTS),
    *("right" + joint for joint in _FINGER_JOINTS),
)
"""Index = bit number in bone_mask (§4)."""

BONE = {name: bit for bit, name in enumerate(BONE_NAMES)}
"""Bone name to bit number."""

VRM_SYNC_NAMES = (
    "blinkLeft", "blinkRight", "aa", "ih", "ou", "ee", "oh",
    "happy", "angry", "sad", "relaxed", "surprised", "neutral",
)
"""Index = weight of a VRM-Sync face (§5.6)."""

PERFECT_SYNC_NAMES = (
    "browDownLeft", "browDownRight", "browInnerUp", "browOuterUpLeft", "browOuterUpRight",
    "cheekPuff", "cheekSquintLeft", "cheekSquintRight",
    "eyeBlinkLeft", "eyeBlinkRight", "eyeLookDownLeft", "eyeLookDownRight",
    "eyeLookInLeft", "eyeLookInRight", "eyeLookOutLeft", "eyeLookOutRight",
    "eyeLookUpLeft", "eyeLookUpRight", "eyeSquintLeft", "eyeSquintRight",
    "eyeWideLeft", "eyeWideRight",
    "jawForward", "jawLeft", "jawOpen", "jawRight",
    "mouthClose", "mouthDimpleLeft", "mouthDimpleRight", "mouthFrownLeft", "mouthFrownRight",
    "mouthFunnel", "mouthLeft", "mouthLowerDownLeft", "mouthLowerDownRight",
    "mouthPressLeft", "mouthPressRight", "mouthPucker", "mouthRight",
    "mouthRollLower", "mouthRollUpper", "mouthShrugLower", "mouthShrugUpper",
    "mouthSmileLeft", "mouthSmileRight", "mouthStretchLeft", "mouthStretchRight",
    "mouthUpperUpLeft", "mouthUpperUpRight", "noseSneerLeft", "noseSneerRight", "tongueOut",
)
"""Index = weight of a Perfect-Sync face (Appendix A)."""


class DataType(NamedTuple):
    """One type of a declaration (§2.1): how it shows in the header, and what it depends on."""
    mask: int
    flag: int
    requires: str | None = None
    excludes: str | None = None


PERFECT_SYNC, HAS_ROOT, HAS_FINGERS, HAS_EXPRESSIONS, HAS_EXTRA = 0x01, 0x02, 0x04, 0x08, 0x20
_LATER_BLOCKS = 0xC0  # flag bits 6 and 7: a later revision appends a block (§9)

DATA_TYPES = {
    "bones": DataType(0x01FE01FF, 0),
    "legs": DataType(0xEE00, 0, requires="bones"),
    "toes": DataType(0x11000, 0, requires="legs"),
    "root": DataType(0, HAS_ROOT),
    "fingers": DataType(0, HAS_FINGERS, excludes="finger_bones"),
    "finger_bones": DataType(0x7FFFFFFE000000, 0, requires="bones", excludes="fingers"),
    "expressions": DataType(0, HAS_EXPRESSIONS),
    "perfect_sync": DataType(0, PERFECT_SYNC, requires="expressions"),
    "extra": DataType(0, HAS_EXTRA),
}

_ALL_BONES = (1 << len(BONE_NAMES)) - 1
_FINGER_BONES = DATA_TYPES["finger_bones"].mask

# ---------------------------------------------------------------- frame

Quat = tuple[float, float, float, float]
"""x, y, z, w."""


class Root(NamedTuple):
    """Place in the playspace and height of the hips (§5.4)."""
    x: int  # 0 = left edge, 65535 = right edge
    y: int  # 0 = top edge, 65535 = bottom edge
    z: int = 0  # millimetres, larger = further from the viewer
    h: int = 32768  # hips height, 32768 = standing


class Hand(NamedTuple):
    """One hand of the finger block (§5.5); thumb, index, middle, ring, little."""
    curl: Sequence[int]  # 0 to 255 each
    splay: Sequence[int] = (0, 0, 0, 0, 0)  # -127 to 127 each
    opposition: int = 0  # of the thumb, 0 to 255


class Fingers(NamedTuple):
    left: Hand
    right: Hand


class Expressions(NamedTuple):
    """The face (§5.6): 13 weights (VRM_SYNC_NAMES) or 52 (PERFECT_SYNC_NAMES), 0 to 255 each."""
    weights: bytes
    gaze_yaw: int = 0  # 127 = 45° to the avatar's own left
    gaze_pitch: int = 0  # 127 = 45° up

    @property
    def perfect_sync(self) -> bool:
        return len(self.weights) == 52


class Extra(NamedTuple):
    """Declared extras (§5.8), both in the order of the declaration."""
    bones: Sequence[Quat] = ()
    values: bytes = b""


@dataclass
class Frame:
    seq: int
    timestamp_ms: int
    bones: Mapping[int, Quat] = field(default_factory=dict)  # bit number (BONE) to rotation
    root: Root | None = None
    fingers: Fingers | None = None
    expressions: Expressions | None = None
    extra: Extra | None = None
    version: int = VERSION


class PosyEncodeError(ValueError):
    """The frame cannot be sent as it is."""


class PosyDecodeError(ValueError):
    """The bytes are no valid frame."""


# ---------------------------------------------------------------- quaternions (§5.3)

_HALF, _RANGE = 0.70710678, 1.41421356  # literal, as the spec gives them


def pack_quat(q: Sequence[float]) -> int:
    """A rotation as u32, smallest-three. It need not have unit length.

    Raises PosyEncodeError if it has no direction (length 0, infinite, NaN). A sender leaves out
    the bone it cannot solve (§3.3).
    """
    x, y, z, w = map(float, q)
    length = math.sqrt(x * x + y * y + z * z + w * w)
    if not 0 < length < math.inf:
        raise PosyEncodeError(f"not a rotation: {(x, y, z, w)}")
    x, y, z, w = x / length, y / length, z / length, w / length
    ax, ay, az, aw = abs(x), abs(y), abs(z), abs(w)
    # The largest component is dropped; among equal ones the lowest index.
    if ax >= ay and ax >= az and ax >= aw:
        index, dropped, a, b, c = 0, x, y, z, w
    elif ay >= az and ay >= aw:
        index, dropped, a, b, c = 1, y, x, z, w
    elif az >= aw:
        index, dropped, a, b, c = 2, z, x, y, w
    else:
        index, dropped, a, b, c = 3, w, x, y, z
    if dropped < 0:
        a, b, c = -a, -b, -c  # q and -q are the same rotation: the dropped one is never negative
    packed = index
    for v in (a, b, c):
        e = math.floor((v + _HALF) / _RANGE * 1023 + 0.5)
        packed = packed << 10 | (0 if e < 0 else 1023 if e > 1023 else e)
    return packed


def unpack_quat(packed: int) -> Quat:
    """The rotation of a u32, normalised. Every u32 gives a valid one."""
    a = (packed >> 20 & 1023) / 1023 * _RANGE - _HALF
    b = (packed >> 10 & 1023) / 1023 * _RANGE - _HALF
    c = (packed & 1023) / 1023 * _RANGE - _HALF
    rest = a * a + b * b + c * c
    dropped = math.sqrt(1 - rest) if rest < 1 else 0.0
    length = math.sqrt(rest + dropped * dropped)
    a, b, c, dropped = a / length, b / length, c / length, dropped / length
    index = packed >> 30
    if index == 0:
        return dropped, a, b, c
    if index == 1:
        return a, dropped, b, c
    if index == 2:
        return a, b, dropped, c
    return a, b, c, dropped


# ---------------------------------------------------------------- encode and decode (§5)

_HEADER = struct.Struct("<BBHIQ")  # version, flags, seq, timestamp_ms, bone_mask
_ROOT = struct.Struct("<HHhH")
_HAND = struct.Struct("<" + "Bb" * 5 + "BB")
_GAZE = struct.Struct("<bb")


def _length(flags: int, mask: int, extra: tuple[int, int]) -> int:
    """The length a header asks for (§5.1)."""
    n = 16 + 4 * mask.bit_count()
    if flags & HAS_ROOT:
        n += 8
    if flags & HAS_FINGERS:
        n += 24
    if flags & HAS_EXPRESSIONS:
        n += 54 if flags & PERFECT_SYNC else 15
    if flags & HAS_EXTRA:
        n += 4 * extra[0] + extra[1]
    return n


def _pack(what: str, layout: struct.Struct, *values: int) -> bytes:
    try:
        return layout.pack(*values)
    except struct.error as error:
        raise PosyEncodeError(f"{what} {values}: {error}") from None


def _raw_bytes(what: str, values: Sequence[int]) -> bytes:
    try:
        return bytes(values)
    except (TypeError, ValueError) as error:
        raise PosyEncodeError(f"{what}: {error}") from None


def encode(frame: Frame) -> bytes:
    """The bytes of a frame. Raises PosyEncodeError if it breaks a rule of the format.

    `seq` and `timestamp_ms` may count on without limit: they wrap here, as §5.7 describes.
    """
    if not 0 <= frame.version <= 15:
        raise PosyEncodeError(f"version {frame.version} is not 0 to 15")
    flags = mask = 0
    rotations = []
    for bit in sorted(frame.bones):
        if not 0 <= bit < len(BONE_NAMES):
            raise PosyEncodeError(f"no bone has bit {bit}")
        mask |= 1 << bit
        rotations.append(pack_quat(frame.bones[bit]))
    blocks = [struct.pack(f"<{len(rotations)}I", *rotations)]

    if frame.root is not None:
        flags |= HAS_ROOT
        blocks.append(_pack("root", _ROOT, *frame.root))

    if frame.fingers is not None:
        if mask & _FINGER_BONES:
            raise PosyEncodeError("the finger block and finger bones exclude each other (§5.5)")
        flags |= HAS_FINGERS
        for curl, splay, opposition in frame.fingers:
            if len(curl) != 5 or len(splay) != 5:
                raise PosyEncodeError("a hand has 5 curl and 5 splay values")
            pairs = (v for pair in zip(curl, splay) for v in pair)
            blocks.append(_pack("hand", _HAND, *pairs, opposition, 0))

    if frame.expressions is not None:
        weights, yaw, pitch = frame.expressions
        if len(weights) not in (13, 52):
            raise PosyEncodeError(f"{len(weights)} face weights instead of 13 or 52")
        flags |= HAS_EXPRESSIONS | (PERFECT_SYNC if len(weights) == 52 else 0)
        blocks += _raw_bytes("weights", weights), _pack("gaze", _GAZE, yaw, pitch)

    if frame.extra is not None:
        bones, values = frame.extra
        if len(bones) > 255 or len(values) > 255 or len(bones) + len(values) == 0:
            raise PosyEncodeError("extras: 1 to 255 bones or values")
        flags |= HAS_EXTRA
        blocks.append(struct.pack(f"<{len(bones)}I", *map(pack_quat, bones)))
        blocks.append(_raw_bytes("extra values", values))

    header = _HEADER.pack(frame.version, flags, frame.seq & 0xFFFF,
                          frame.timestamp_ms & 0xFFFFFFFF, mask)
    data = header + b"".join(blocks)
    if len(data) > MAX_FRAME:
        raise PosyEncodeError(f"{len(data)} bytes, more than {MAX_FRAME}")
    return data


def timestamp_of(data: bytes) -> int:
    """`timestamp_ms` of a frame, to pick the declaration that applies to it (§2.6)."""
    if len(data) < 16:
        raise PosyDecodeError(f"{len(data)} bytes, less than a header")
    return _HEADER.unpack_from(data)[3]


def decode(data: bytes, extra: tuple[int, int] | None = None) -> Frame:
    """The frame in the bytes. Raises PosyDecodeError if they are malformed.

    `extra` is the number of bones and of values in the declaration that applies at the frame's
    timestamp (§2.6). Without it an extras block cannot be sized: it is ignored, the rest is used.
    Bones and blocks of a later revision are left out (§9).
    """
    if len(data) < 16:
        raise PosyDecodeError(f"{len(data)} bytes, less than a header")
    version, flags, seq, timestamp_ms, mask = _HEADER.unpack_from(data)
    if version > 15:
        raise PosyDecodeError(f"version byte {version} is not of posy/1")
    unsized = bool(flags & HAS_EXTRA) and extra is None
    need = _length(flags, mask, extra or (0, 0))
    if len(data) < need or (len(data) > need and not unsized and not flags & _LATER_BLOCKS):
        raise PosyDecodeError(f"{len(data)} bytes instead of {need}")

    count = mask.bit_count()
    rotations = struct.unpack_from(f"<{count}I", data, 16)
    bits = [bit for bit in range(mask.bit_length()) if mask >> bit & 1]
    frame = Frame(seq, timestamp_ms, version=version, bones={
        bit: unpack_quat(packed) for bit, packed in zip(bits, rotations) if bit < len(BONE_NAMES)})
    at = 16 + 4 * count

    if flags & HAS_ROOT:
        frame.root = Root(*_ROOT.unpack_from(data, at))
        at += 8
    if flags & HAS_FINGERS:
        hands = (_HAND.unpack_from(data, at), _HAND.unpack_from(data, at + 12))
        frame.fingers = Fingers(*(Hand(h[0:10:2], h[1:10:2], h[10]) for h in hands))
        at += 24
    if flags & HAS_EXPRESSIONS:
        end = at + (52 if flags & PERFECT_SYNC else 13)
        frame.expressions = Expressions(bytes(data[at:end]), *_GAZE.unpack_from(data, end))
        at = end + 2
    if flags & HAS_EXTRA and extra is not None:
        bones = struct.unpack_from(f"<{extra[0]}I", data, at)
        at += 4 * extra[0]
        frame.extra = Extra(tuple(map(unpack_quat, bones)), bytes(data[at:at + extra[1]]))
    return frame


# ---------------------------------------------------------------- what a server checks


def check_frame(data: bytes, allowed: Collection[str], extra: tuple[int, int] | None = None) -> str:
    """The checks of §1.2 on one frame, by its header and its length.

    `allowed` is the sender's grant, `extra` the number of bones and values it declared. Returns
    "forward", or what the dropped frame counts as: "MALFORMED" or "UNAUTHORIZED_TYPE".
    """
    if len(data) < 16:
        return "MALFORMED"
    version, flags, _, _, mask = _HEADER.unpack_from(data)
    if version > 15 or mask & ~_ALL_BONES or (flags & HAS_FINGERS and mask & _FINGER_BONES):
        return "MALFORMED"
    for name, kind in DATA_TYPES.items():
        if (mask & kind.mask or flags & kind.flag) and name not in allowed:
            return "UNAUTHORIZED_TYPE"
    # Exact, also with flag bit 6 or 7 set: a relay forwards only blocks it knows (§9).
    return "forward" if len(data) == _length(flags, mask, extra or (0, 0)) else "MALFORMED"


def grant_declaration(sends: Collection[str], extra: tuple[int, int] | None = None, *,
                      grants: Collection[str] | None = None,
                      extra_max: tuple[int, int] = (255, 255)) -> list[str] | None:
    """The `allowed` list for a declaration (§2.1, §2.6).

    None if the declaration breaks a rule: the answer is then the error UNAUTHORIZED_TYPE. Left out
    are a type the server does not know (§2.7) and one whose required type is not in `grants`. `extra` is the number of bones and values
    declared, `grants` the types the server grants (all, if not given), `extra_max` its limits.
    """
    for name, kind in DATA_TYPES.items():
        if name in sends and (kind.requires is not None and kind.requires not in sends
                              or kind.excludes in sends):
            return None
    allowed = []
    for name, kind in DATA_TYPES.items():  # a required type stands before the one that needs it
        if (name in sends and (grants is None or name in grants)
                and (kind.requires is None or kind.requires in allowed)
                and (name != "extra" or extra and any(extra)
                     and extra[0] <= extra_max[0] and extra[1] <= extra_max[1])):
            allowed.append(name)
    return allowed
