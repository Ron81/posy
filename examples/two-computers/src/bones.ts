// The bones by their bits in a frame's mask (section 4).

/** The bones that travel in the protocol's bone mask, by bit (4). */
export const BODY_BONES = [
  "hips", "spine", "chest", "upperChest", "neck", "head", "leftEye", "rightEye", "jaw",
  "leftUpperLeg", "leftLowerLeg", "leftFoot", "leftToes", "rightUpperLeg", "rightLowerLeg", "rightFoot", "rightToes",
  "leftShoulder", "leftUpperArm", "leftLowerArm", "leftHand", "rightShoulder", "rightUpperArm", "rightLowerArm", "rightHand",
] as const;
export const FINGERS = ["Thumb", "Index", "Middle", "Ring", "Little"] as const;
/** A finger's joints from its base, as VRM names them. */
export const jointsOf = (finger: string): readonly [string, string, string] => (finger === "Thumb" ? ["Metacarpal", "Proximal", "Distal"] : ["Proximal", "Intermediate", "Distal"]);
/** The 30 finger bones in the order of their bits, 25–54 (4): left hand first, thumb to little finger, base joint first. */
export const FINGER_BONES: readonly string[] = ["left", "right"].flatMap((side) =>
  FINGERS.flatMap((f) => jointsOf(f).map((j) => side + f + j)));
