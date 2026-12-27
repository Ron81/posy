"""posy.py against spec/tables.json and all of testvectors/: python -m unittest (in this folder)."""
import csv
import json
import math
import random
import unittest
from pathlib import Path

import posy
from posy import (BONE, BONE_NAMES, Expressions, Extra, Fingers, Frame, Hand, PosyDecodeError,
                  PosyEncodeError, Root, check_frame, decode, encode, grant_declaration, pack_quat,
                  timestamp_of, unpack_quat)

ROOT = Path(__file__).resolve().parents[2]
VECTORS = ROOT / "testvectors"
ID = (0.0, 0.0, 0.0, 1.0)


def load(path):
    return json.loads(path.read_text(encoding="utf-8"))


def load_all(pattern):
    """The vectors of a pattern. None at all is an error, not a pass."""
    found = [load(path) for path in sorted(VECTORS.glob(pattern))]
    if not found:
        raise FileNotFoundError(pattern)
    return found


def counts(extra):
    return (extra["bones"], extra["values"]) if extra else None


def angle(a, b):
    """Degrees between two rotations."""
    dot = abs(sum(x * y for x, y in zip(a, b))) / math.hypot(*a) / math.hypot(*b)
    return math.degrees(2 * math.acos(min(1.0, dot)))


class Tables(unittest.TestCase):
    def test_equal_to_the_spec(self):
        spec = load(ROOT / "spec" / "tables.json")
        self.assertEqual([(b["bit"], b["name"]) for b in spec["bones"]], list(enumerate(BONE_NAMES)))
        self.assertEqual(spec["vrm_sync_slots"], list(posy.VRM_SYNC_NAMES))
        self.assertEqual(spec["perfect_sync_slots"], list(posy.PERFECT_SYNC_NAMES))
        flags = {f["name"]: 1 << f["bit"] for f in spec["flags"] if f["name"] != "reserved"}
        self.assertEqual(flags, {name: getattr(posy, name) for name in flags})
        types = {t["name"]: (int(t["bone_mask"], 16), 0 if t["flag_bit"] is None else 1 << t["flag_bit"],
                             t["requires"], t["excludes"]) for t in spec["data_types"]}
        self.assertEqual(types, {name: tuple(t) for name, t in posy.DATA_TYPES.items()})
        self.assertEqual(list(types), list(posy.DATA_TYPES))


class FrameVectors(unittest.TestCase):
    # Their JSON or the decoded frame lacks bytes a receiver ignores.
    NOT_WHOLE = {"006-reserved-bits", "011-later-block", "012-extras-undeclared"}
    # Among nearly equal components another one can be the largest after decoding.
    NOT_STABLE = {"005-quat-edgecases"}

    def test_frames(self):
        for vector in load_all("frames/*.json"):
            with self.subTest(vector["name"]):
                data = (VECTORS / "frames" / (vector["name"] + ".bin")).read_bytes()
                self.assertEqual(data, bytes.fromhex(vector["bytes_hex"]))
                if vector["expect"] == "reject":
                    with self.assertRaises(PosyDecodeError):
                        decode(data, counts(vector.get("extra_counts")))
                else:
                    self.check(vector, data)

    def check(self, vector, data):
        want = vector["frame"]
        frame = decode(data, counts(want.get("extra_counts")))
        self.assertEqual((frame.version, frame.seq, frame.timestamp_ms),
                         (want["version"], want["seq"], want["timestamp_ms"]))
        self.assertEqual(timestamp_of(data), want["timestamp_ms"])
        self.assertEqual({BONE_NAMES[bit]: q for bit, q in frame.bones.items()},
                         {b["name"]: unpack_quat(int(b["u32"], 16)) for b in want["bones"]
                          if b["name"] != "reserved"})
        self.assertEqual(frame.root and frame.root._asdict(), want["root"])
        hands = frame.fingers and {side: [*(v for pair in zip(hand.curl, hand.splay) for v in pair),
                                          hand.opposition, 0]
                                   for side, hand in frame.fingers._asdict().items()}
        self.assertEqual(hands, want["fingers"])
        face = frame.expressions
        self.assertEqual(face and {"perfect_sync": face.perfect_sync, "weights": list(face.weights),
                                   "gaze_yaw": face.gaze_yaw, "gaze_pitch": face.gaze_pitch},
                         want["expressions"])
        extra = want.get("extra")
        self.assertEqual(frame.extra, extra and Extra(
            tuple(unpack_quat(int(b["u32"], 16)) for b in extra["bones"]), bytes(extra["values"])))
        if vector["name"] not in self.NOT_WHOLE | self.NOT_STABLE:
            self.assertEqual(encode(frame), data)


class Quaternions(unittest.TestCase):
    def test_csv(self):
        with open(VECTORS / "quaternions.csv", encoding="utf-8", newline="") as file:
            rows = list(csv.DictReader(file))
        self.assertTrue(rows)
        for row in rows:
            with self.subTest(row["id"]):
                q = [float(row[k]) for k in "xyzw"]
                packed = pack_quat(q)
                self.assertEqual(f"{packed:08X}", row["expected_u32"][2:].upper())
                self.assertEqual(packed >> 30, int(row["largest_index"]))
                self.assertLess(angle(q, unpack_quat(packed)), 0.275)

    def test_every_u32_is_a_rotation(self):
        numbers = random.Random(1)
        edges = [index << 30 | a << 20 | b << 10 | c for index in range(4)
                 for a in (0, 512, 1023) for b in (0, 512, 1023) for c in (0, 512, 1023)]
        for packed in edges + [numbers.getrandbits(32) for _ in range(5000)]:
            self.assertAlmostEqual(math.hypot(*unpack_quat(packed)), 1, places=12)

    def test_no_rotation(self):
        for q in ((0, 0, 0, 0), (math.nan, 0, 0, 1), (math.inf, 0, 0, 1)):
            with self.assertRaises(PosyEncodeError):
                pack_quat(q)


class RelayVectors(unittest.TestCase):
    def test_frames(self):
        for vector in load(VECTORS / "relay" / "frames.json")["vectors"]:
            with self.subTest(vector["name"]):
                got = check_frame(bytes.fromhex(vector["frame"]), vector["allowed"],
                                  counts(vector["extra_counts"]))
                self.assertEqual(got, vector["counts_as"] or "forward")

    def test_grants(self):
        for vector in load(VECTORS / "relay" / "grants.json")["vectors"]:
            with self.subTest(vector["name"]):
                declaration, server = vector["declaration"], vector["server"]
                extra = declaration.get("extra")
                got = grant_declaration(
                    declaration["sends"], extra and (len(extra["bones"]), len(extra["values"])),
                    grants=server.get("grants"),
                    extra_max=counts(server.get("extra_max")) or (255, 255))
                want = vector["allowed"]
                self.assertEqual(got if got is None else set(got), want if want is None else set(want))


class Rules(unittest.TestCase):
    """What no vector covers."""

    def frame(self, **more):
        return Frame(**{"seq": 1, "timestamp_ms": 0, "bones": {0: ID}, **more})

    def refused(self, **more):
        with self.assertRaises(PosyEncodeError):
            encode(self.frame(**more))

    def test_sizes_of_section_6(self):
        upper_body = {bit: ID for bit in (0, 1, 2, 4, 5, *range(17, 25))}
        hand = Hand((0, 64, 128, 192, 255), (-127, -64, 0, 64, 127), 30)
        for weights, size in ((13, 115), (52, 154)):
            frame = self.frame(bones=upper_body, root=Root(32768, 16384, -1500, 24576),
                               fingers=Fingers(hand, hand),
                               expressions=Expressions(bytes(range(weights)), 10, -10))
            data = encode(frame)
            self.assertEqual(len(data), size)
            back = decode(data)
            self.assertEqual((back.root, back.fingers, back.expressions),
                             (frame.root, frame.fingers, frame.expressions))

    def test_encoder_refuses(self):
        flat = Hand((0, 0, 0, 0, 0))
        self.refused(bones={55: ID})  # a reserved bit
        self.refused(bones={0: ID, BONE["leftIndexProximal"]: ID}, fingers=Fingers(flat, flat))
        self.refused(fingers=Fingers(flat, Hand((0, 0, 0, 0, 256))))
        self.refused(fingers=Fingers(flat, Hand((0, 0, 0, 0))))
        self.refused(expressions=Expressions(bytes(14)))  # the block of 1.4.1
        self.refused(expressions=Expressions([256] * 13))
        self.refused(expressions=Expressions(bytes(13), 128))
        self.refused(root=Root(65536, 0))
        self.refused(extra=Extra())
        self.refused(extra=Extra(values=bytes(256)))
        self.refused(extra=Extra([ID] * 255, bytes(100)))  # above 1100 bytes
        self.refused(version=16)

    def test_counters_wrap(self):
        back = decode(encode(self.frame(seq=65536 + 7, timestamp_ms=2 ** 32 + 9)))
        self.assertEqual((back.seq, back.timestamp_ms), (7, 9))

    def test_later_revision(self):
        known = encode(self.frame(root=Root(1, 2, 3), extra=Extra([ID], bytes([7, 9]))))
        for flag in (0x40, 0x80, 0xC0):
            data = bytes([known[0], known[1] | flag]) + known[2:]
            for later in (b"", b"\xaa" * 5):
                back = decode(data + later, (1, 2))
                self.assertEqual((back.root, back.extra.values), (Root(1, 2, 3), bytes([7, 9])))
                self.assertIsNone(decode(data + later).extra)
            with self.assertRaises(PosyDecodeError):
                decode(data[:-1], (1, 2))
        # Flag bit 4 has no meaning and no block.
        plain = encode(self.frame())
        self.assertEqual(decode(bytes([plain[0], 0x10]) + plain[2:]), decode(plain))

    def test_any_bytes_are_refused_or_a_frame(self):
        numbers = random.Random(2)
        whole = encode(self.frame(bones={bit: ID for bit in range(25)}, root=Root(1, 2),
                                  expressions=Expressions(bytes(13)), extra=Extra([ID], b"\x01")))
        read = 0
        for _ in range(20000):
            data = bytearray(whole[:numbers.randrange(len(whole) + 1)] if numbers.random() < 0.5 else whole)
            for _ in range(numbers.randrange(4)):
                if data:
                    data[numbers.randrange(len(data))] = numbers.randrange(256)
            for extra in (None, (1, 1)):
                try:
                    frame = decode(data, extra)
                except PosyDecodeError:
                    continue
                read += 1
                for q in frame.bones.values():
                    self.assertAlmostEqual(math.hypot(*q), 1, places=12)
        self.assertGreater(read, 1000)


# ---- poses: what a receiver does with a decoded frame (§3.1, §5.5)


def mul(a, b):
    """The rotation b, then a."""
    ax, ay, az, aw = a
    bx, by, bz, bw = b
    return (aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx,
            aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz)


def turn(axis, degrees):
    half = math.radians(degrees) / 2
    length = math.hypot(*axis)
    return (*(math.sin(half) * v / length for v in axis), math.cos(half))


def positions(joints, pose):
    """Joint positions relative to the first joint, by forward kinematics."""
    place, world = {}, {}
    for joint in joints:
        name, parent, own = joint["name"], joint["parent"], pose.get(joint["name"], ID)
        if parent is None:
            place[name], world[name] = (0.0, 0.0, 0.0), own
            continue
        q = world[parent]
        moved = mul(mul(q, (*joint["offset"], 0.0)), (-q[0], -q[1], -q[2], q[3]))
        place[name] = tuple(a + b for a, b in zip(place[parent], moved))
        world[name] = mul(q, own)
    return place


def hand_pose(side, hand):
    """Finger bones from one hand of the finger block (§5.5), on the reference hand, whose thumb
    rests where the formulas assume it. Another avatar needs the axes rule of §5.5 as well."""
    y, z = (0, 1, 0), (0, 0, 1)
    splay, bend, opposition = hand.splay[0] / 127 * 90, hand.curl[0] / 255, hand.opposition / 255 * 60
    share = (0.30 * splay, 0.45 * splay, 0.25 * splay) if splay > 0 else (splay, 0, 0)
    left = {
        "ThumbMetacarpal": mul(mul(turn(y, -share[0]), turn((1, 0, -1), opposition)),
                               turn((1, 0, 1), -opposition)),
        "ThumbProximal": turn(y, 60 * bend - share[1]),
        "ThumbDistal": turn(y, 80 * bend - share[2]),
    }
    for finger, curl, spread in zip(("Index", "Middle", "Ring", "Little"), hand.curl[1:], hand.splay[1:]):
        left[finger + "Proximal"] = mul(turn(y, -spread / 127 * 30), turn(z, -90 * curl / 255))
        left[finger + "Intermediate"] = turn(z, -110 * curl / 255)
        left[finger + "Distal"] = turn(z, -70 * curl / 255)
    if side == "left":
        return {side + joint: q for joint, q in left.items()}
    return {side + joint: (x, -y, -z, w) for joint, (x, y, z, w) in left.items()}


class PoseVectors(unittest.TestCase):
    body = load(VECTORS / "poses" / "skeleton.json")
    hands = load(VECTORS / "poses" / "hand-skeleton.json")

    def compare(self, joints, pose, vector, tolerance):
        got = positions(joints, pose)
        for name, want in vector["expect"].items():
            self.assertLessEqual(math.dist(got[name], want), tolerance, name)

    def rotations(self, vector, base):
        """The pose as given, and after encode and decode."""
        given = {b["bit"]: tuple(b["quat"]) for b in vector["bones"]}
        self.assertEqual([BONE_NAMES[b["bit"]] for b in vector["bones"]],
                         [b["name"] for b in vector["bones"]])
        sent = decode(encode(Frame(seq=0, timestamp_ms=0, bones=given))).bones
        for bones, tolerance in ((given, 1e-4), (sent, 1e-2)):
            yield {**base, **{BONE_NAMES[bit]: q for bit, q in bones.items()}}, tolerance

    def test_legs(self):
        for vector in load_all("poses/p[0-9]*.json"):
            with self.subTest(vector["name"]):
                for pose, tolerance in self.rotations(vector, {}):
                    self.compare(self.body["joints"], pose, vector, tolerance)
                share = vector["hips_height"] / self.body["standing_hip_height"]
                self.assertEqual(round(share * 32768), vector["h"])

    def test_finger_bones(self):
        rest = load(ROOT / "spec" / "tables.json")["rest_hand"]
        rest_pose = {**hand_pose("left", Hand(**rest)), **hand_pose("right", Hand(**rest))}
        for vector in load_all("poses/g[0-9]*.json"):
            with self.subTest(vector["name"]):
                for pose, tolerance in self.rotations(vector, rest_pose):
                    self.compare(self.hands["joints"], pose, vector, tolerance)

    def test_finger_block(self):
        for vector in load_all("poses/f[0-9]*.json"):
            with self.subTest(vector["name"]):
                block = Fingers(Hand(**vector["bytes"]["left"]), Hand(**vector["bytes"]["right"]))
                sent = decode(encode(Frame(seq=0, timestamp_ms=0, fingers=block))).fingers
                pose = {**hand_pose("left", sent.left), **hand_pose("right", sent.right)}
                self.compare(self.hands["joints"], pose, vector, 1e-4)


if __name__ == "__main__":
    unittest.main()
