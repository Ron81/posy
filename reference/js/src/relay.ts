// What a server checks (spec §1.2, §2.1, §2.6): a declaration once, and each frame by its
// header and its length. No quaternion is decoded.
import { FINGER_BONES_MASK, FLAG_HAS_EXPRESSIONS, FLAG_HAS_EXTRA, FLAG_HAS_FINGERS, FLAG_HAS_ROOT, FLAG_PERFECT_SYNC } from './index.js';
import type { ExtraCounts } from './index.js';
import { DATA_TYPES } from './tables.generated.js';

/** `forward`, or what the dropped frame counts as (§1.2, §2.5). */
export type FrameVerdict = 'forward' | 'MALFORMED' | 'UNAUTHORIZED_TYPE';

const ALL_BONES = DATA_TYPES.reduce((mask, t) => mask | t.mask, 0n);

/**
 * The three checks of §1.2 on one frame. `allowed` is the sender's granted set, `extra` the
 * list lengths of its declaration if `"extra"` was granted.
 */
export function checkFrame(bytes: Uint8Array, allowed: readonly string[], extra?: ExtraCounts): FrameVerdict {
  if (bytes.length < 16 || bytes[0] >> 4 !== 0) return 'MALFORMED';
  const flags = bytes[1];
  const mask = new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getBigUint64(8, true);

  if (mask & ~ALL_BONES) return 'MALFORMED'; // a bit of no type
  if (flags & FLAG_HAS_FINGERS && mask & FINGER_BONES_MASK) return 'MALFORMED'; // both finger carriages
  for (const t of DATA_TYPES) {
    const used = (mask & t.mask) !== 0n || (t.flag !== null && (flags >> t.flag) & 1);
    if (used && !allowed.includes(t.name)) return 'UNAUTHORIZED_TYPE';
  }

  let need = 16;
  for (let m = mask; m; m &= m - 1n) need += 4;
  if (flags & FLAG_HAS_ROOT) need += 8;
  if (flags & FLAG_HAS_FINGERS) need += 24;
  if (flags & FLAG_HAS_EXPRESSIONS) need += flags & FLAG_PERFECT_SYNC ? 54 : 15;
  if (flags & FLAG_HAS_EXTRA) need += 4 * (extra?.bones ?? 0) + (extra?.values ?? 0);
  // Exact, also with flag bit 6 or 7 set: a relay forwards only blocks it knows (§9).
  return bytes.length === need ? 'forward' : 'MALFORMED';
}

export interface ServerLimits {
  /** Types the server grants; without it all it knows. */
  grants?: readonly string[];
  /** `extra_max` of `session` (§2.6); without it 255 and 255. */
  extraMax?: ExtraCounts;
}

/**
 * The server's answer to a declaration: the `allowed` list, or null if the declaration breaks
 * a rule of §2.1 and is rejected with UNAUTHORIZED_TYPE. Left out are a type the server does not
 * know (§2.7) and one whose required type its policy does not grant. `extra` holds the lengths of the two lists.
 */
export function grantDeclaration(sends: readonly string[], extra?: ExtraCounts, limits: ServerLimits = {}): string[] | null {
  for (const t of DATA_TYPES) {
    if (!sends.includes(t.name)) continue;
    if (t.requires && !sends.includes(t.requires)) return null;
    if (t.excludes && sends.includes(t.excludes)) return null;
  }
  const max = limits.extraMax ?? { bones: 255, values: 255 };
  const allowed: string[] = [];
  for (const { name, requires } of DATA_TYPES) { // a required type stands before the one that needs it
    if (sends.includes(name) && (!limits.grants || limits.grants.includes(name)) && (!requires || allowed.includes(requires))
      && (name !== 'extra' || (extra && extra.bones + extra.values > 0 && extra.bones <= max.bones && extra.values <= max.values))) allowed.push(name);
  }
  return allowed;
}
