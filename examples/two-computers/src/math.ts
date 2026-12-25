// The little vector and quaternion maths the receiver needs. No dependencies.
// Conventions: multiply(a, b) = a·b, a rotation q applied to v is q·v·q⁻¹, and Euler orders are
// intrinsic, named in the order the axes are applied.

export interface Vec3 { x: number; y: number; z: number }
export interface Quat { x: number; y: number; z: number; w: number }

export const v3 = (x: number, y: number, z: number): Vec3 => ({ x, y, z });
const dot = (a: Vec3, b: Vec3): number => a.x * b.x + a.y * b.y + a.z * b.z;
const cross = (a: Vec3, b: Vec3): Vec3 =>
  v3(a.y * b.z - a.z * b.y, a.z * b.x - a.x * b.z, a.x * b.y - a.y * b.x);
const clamp = (v: number, lo: number, hi: number): number => Math.min(Math.max(v, lo), hi);
export const conjugate = (q: Quat): Quat => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });

/** The turn by `angle` about the Y axis. */
export const rotationY = (angle: number): Quat => ({ x: 0, y: Math.sin(angle / 2), z: 0, w: Math.cos(angle / 2) });

/** Shortest rotation that turns unit vector `from` into unit vector `to`. */
export function fromUnitVectors(from: Vec3, to: Vec3): Quat {
  let r = dot(from, to) + 1;
  let q: Quat;
  if (r < 1e-6) {
    // Opposite directions: any axis perpendicular to `from` will do.
    r = 0;
    q = Math.abs(from.x) > Math.abs(from.z)
      ? { x: -from.y, y: from.x, z: 0, w: r }
      : { x: 0, y: -from.z, z: from.y, w: r };
  } else {
    const c = cross(from, to);
    q = { x: c.x, y: c.y, z: c.z, w: r };
  }
  const l = Math.hypot(q.x, q.y, q.z, q.w);
  return { x: q.x / l, y: q.y / l, z: q.z / l, w: q.w / l };
}

/** Quaternion to Euler angles for order YZX. */
export function toEulerYZX(q: Quat): Vec3 {
  const { x, y, z, w } = q;
  const m11 = 1 - 2 * (y * y + z * z), m21 = 2 * (x * y + z * w), m31 = 2 * (x * z - y * w);
  const m22 = 1 - 2 * (x * x + z * z), m23 = 2 * (y * z - x * w);
  return v3(Math.atan2(-m23, m22), Math.atan2(-m31, m11), Math.asin(clamp(m21, -1, 1)));
}
