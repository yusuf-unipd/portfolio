/* RULA: Rapid Upper Limb Assessment (McAtamney and Corlett, 1993).
   1. Angles of the body from 3D points, measured by a camera or calculated by the workplace simulator.
   2. Scores and tables of the RULA worksheet (Cornell University). */
"use strict";

const POSTURE = (() => {
  // Upper arm 1-6, lower arm 1-3, then wrist 1-4 with twist 1-2
  const TABLE_A = [
    [[1, 2, 2, 2, 2, 3, 3, 3], [2, 2, 2, 2, 3, 3, 3, 3], [2, 3, 3, 3, 3, 3, 4, 4]],
    [[2, 3, 3, 3, 3, 4, 4, 4], [3, 3, 3, 3, 3, 4, 4, 4], [3, 4, 4, 4, 4, 4, 5, 5]],
    [[3, 3, 4, 4, 4, 4, 5, 5], [3, 4, 4, 4, 4, 4, 5, 5], [4, 4, 4, 4, 4, 5, 5, 5]],
    [[4, 4, 4, 4, 4, 5, 5, 5], [4, 4, 4, 4, 4, 5, 5, 5], [4, 4, 4, 5, 5, 5, 6, 6]],
    [[5, 5, 5, 5, 5, 6, 6, 7], [5, 6, 6, 6, 6, 7, 7, 7], [6, 6, 6, 7, 7, 7, 7, 8]],
    [[7, 7, 7, 7, 7, 8, 8, 9], [8, 8, 8, 8, 8, 9, 9, 9], [9, 9, 9, 9, 9, 9, 9, 9]],
  ];
  // Neck 1-6, then trunk 1-6 with legs 1-2
  const TABLE_B = [
    [1, 3, 2, 3, 3, 4, 5, 5, 6, 6, 7, 7],
    [2, 3, 2, 3, 4, 5, 5, 5, 6, 7, 7, 7],
    [3, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 7],
    [5, 5, 5, 6, 6, 7, 7, 7, 7, 7, 8, 8],
    [7, 7, 7, 7, 7, 8, 8, 8, 8, 8, 8, 8],
    [8, 8, 8, 8, 8, 8, 8, 9, 9, 9, 9, 9],
  ];
  // Arm score 1-8+, neck, trunk and leg score 1-7+
  const TABLE_C = [
    [1, 2, 3, 3, 4, 5, 5],
    [2, 2, 3, 4, 4, 5, 5],
    [3, 3, 3, 4, 4, 5, 6],
    [3, 3, 3, 4, 5, 6, 6],
    [4, 4, 4, 5, 6, 7, 7],
    [4, 4, 5, 6, 6, 7, 7],
    [5, 5, 6, 6, 7, 7, 7],
    [5, 5, 6, 7, 7, 7, 7],
  ];
  const LEVELS = [
    { up: 2, name: "acceptable" },
    { up: 4, name: "look closer, a change may be needed" },
    { up: 6, name: "change soon" },
    { up: 7, name: "change now" },
  ];
  const UPRIGHT = 10;          // degrees, smaller angles count as straight

  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
  const DEGREE = 180 / Math.PI;

  // ------------------------------------------------------------------ scores of the body parts, angles in degrees
  function upperArmScore(angle, abducted = false, supported = false) {
    let score = 1;
    if (angle > 90) score = 4;
    else if (angle > 45) score = 3;
    else if (angle > 20 || angle < -20) score = 2;
    return clamp(score + (abducted ? 1 : 0) - (supported ? 1 : 0), 1, 6);
  }
  const lowerArmScore = (angle) => (angle >= 60 && angle <= 100 ? 1 : 2);
  function neckScore(angle, turned = false) {
    let score = 1;
    if (angle < -UPRIGHT) score = 4;
    else if (angle > 20) score = 3;
    else if (angle > 10) score = 2;
    return score + (turned ? 1 : 0);
  }
  function trunkScore(angle, turned = false) {
    let score = 1;
    if (angle > 60) score = 4;
    else if (angle > 20) score = 3;
    else if (Math.abs(angle) > UPRIGHT) score = 2;
    return score + (turned ? 1 : 0);
  }
  function forceScore(kilograms, repeated) {
    if (kilograms > 10) return 3;
    if (kilograms < 2) return 0;
    return repeated ? 2 : 1;
  }

  /* Total score. Input: scores of the parts. Output also contains the sums, so that everybody can follow it. */
  function rula(parts) {
    const { upperArm, lowerArm, wrist = 2, twist = 1, neck, trunk, legs = 1, repeated = false, force = 0 } = parts;
    const muscle = repeated ? 1 : 0;
    const armPosture = TABLE_A[upperArm - 1][lowerArm - 1][2 * (wrist - 1) + twist - 1];
    const bodyPosture = TABLE_B[neck - 1][2 * (trunk - 1) + legs - 1];
    const arm = armPosture + muscle + force;
    const body = bodyPosture + muscle + force;
    const total = TABLE_C[clamp(arm, 1, 8) - 1][clamp(body, 1, 7) - 1];
    return { total, arm, body, armPosture, bodyPosture, level: LEVELS.findIndex((level) => total <= level.up) };
  }

  // ------------------------------------------------------------------ angles from 3D points
  const minus = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const middle = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => { const size = Math.hypot(...a) || 1; return [a[0] / size, a[1] / size, a[2] / size]; };
  const without = (a, axis) => { const part = dot(a, axis); return [a[0] - part * axis[0], a[1] - part * axis[1], a[2] - part * axis[2]]; };
  const angleBetween = (a, b) => Math.acos(clamp(dot(unit(a), unit(b)), -1, 1)) * DEGREE;

  /* points: hipL, hipR, shoulderL, shoulderR, elbowL, elbowR, wristL, wristR and (for the neck) head.
     up: direction against gravity. The coordinate system must be right-handed. */
  function bodyAngles(points, up) {
    const hips = middle(points.hipL, points.hipR);
    const shoulders = middle(points.shoulderL, points.shoulderR);
    const spine = minus(shoulders, hips);
    const hipAxis = unit(without(minus(points.hipR, points.hipL), up));      // points to the right of the person
    const forward = cross(up, hipAxis);
    const along = unit(spine);
    const shoulderAxis = unit(without(minus(points.shoulderR, points.shoulderL), along));
    const chest = cross(along, shoulderAxis);                                // points out of the chest

    const trunk = Math.atan2(dot(spine, forward), dot(spine, up)) * DEGREE;
    const sideBend = Math.atan2(dot(spine, hipAxis), dot(spine, up)) * DEGREE;
    const hipInPlane = unit(without(hipAxis, along));
    const twist = Math.atan2(dot(cross(hipInPlane, shoulderAxis), along), dot(hipInPlane, shoulderAxis)) * DEGREE;

    const arm = (shoulder, elbow, wrist, outward) => {
      const upper = minus(elbow, shoulder);
      const down = [-along[0], -along[1], -along[2]];
      const raised = angleBetween(upper, down);
      const front = dot(upper, chest);
      const side = dot(upper, shoulderAxis) * outward;
      const behind = front < 0 && Math.abs(front) > Math.abs(side);
      return {
        raised: behind ? -raised : raised,
        abduction: Math.atan2(side, dot(upper, down)) * DEGREE,
        elbow: angleBetween(upper, minus(wrist, elbow)),
      };
    };
    const angles = {
      trunk, sideBend, twist,
      right: arm(points.shoulderR, points.elbowR, points.wristR, 1),
      left: arm(points.shoulderL, points.elbowL, points.wristL, -1),
    };
    if (points.head) {
      const neck = minus(points.head, shoulders);
      const sagittal = cross(along, unit(without(hipAxis, along)));
      angles.neck = Math.atan2(dot(neck, sagittal), dot(neck, along)) * DEGREE;
    }
    return angles;
  }

  const TURNED = 20;           // degrees, more side bending or twist than this counts as turned
  const ABDUCTED = 30;         // degrees, arm away from the body

  /* RULA of a posture that is described by its angles. The worse arm counts. */
  function assess(angles, work = {}) {
    const neck = neckScore(angles.neck);
    const turned = Math.abs(angles.sideBend || 0) > TURNED || Math.abs(angles.twist || 0) > TURNED;
    const trunk = trunkScore(angles.trunk, turned);
    const sides = ["right", "left"].filter((side) => angles[side]).map((side) => {
      const arm = angles[side];
      const parts = {
        upperArm: upperArmScore(arm.raised, (arm.abduction || 0) > ABDUCTED),
        lowerArm: lowerArmScore(arm.elbow),
        neck, trunk,
        wrist: work.wrist || 2,
        repeated: Boolean(work.repeated),
        force: forceScore(work.weight || 0, Boolean(work.repeated)),
      };
      return { side, parts, ...rula(parts) };
    });
    return sides.reduce((worst, side) => (side.total > worst.total || (side.total === worst.total && side.arm > worst.arm) ? side : worst));
  }

  /* Points of MediaPipe Pose: metres, x to the right, y down, z away from the camera.
     The joints of the AI do not lie exactly where the real joints are. The corrections below come from a comparison
     with motion capture (COMFI dataset): learned from six people, tested on six others. */
  const CAMERA_UP = [0, -1, 0];
  const CORRECTION = { trunk: 3.7, raised: -14.7, elbow: 21.9 };                 // degrees
  const NECK = { start: -6.6, ears: 0.81, nose: 0.41 };
  function fromCamera(world) {
    const at = (index) => [world[index].x, world[index].y, world[index].z];
    const ears = middle(at(7), at(8));
    const hipL = at(23);
    const hipR = at(24);
    const shoulders = middle(at(11), at(12));
    const angles = bodyAngles({
      head: ears,
      shoulderL: at(11), shoulderR: at(12), elbowL: at(13), elbowR: at(14), wristL: at(15), wristR: at(16), hipL, hipR,
    }, CAMERA_UP);

    // The neck is measured with the ears and with the direction of the face.
    const along = unit(minus(shoulders, middle(hipL, hipR)));
    const across = unit(without(unit(without(minus(hipR, hipL), CAMERA_UP)), along));
    const front = cross(along, across);
    const face = minus(at(0), ears);
    const nose = Math.atan2(-dot(face, along), dot(face, front)) * DEGREE;
    angles.neck = NECK.start + NECK.ears * angles.neck + NECK.nose * nose;

    angles.trunk += CORRECTION.trunk;
    for (const side of [angles.right, angles.left]) {
      side.raised += CORRECTION.raised;
      side.elbow = clamp(side.elbow + CORRECTION.elbow, 0, 160);
    }
    return angles;
  }

  return {
    LEVELS, CAMERA_UP, rula, assess, bodyAngles, fromCamera,
    upperArmScore, lowerArmScore, neckScore, trunkScore, forceScore,
  };
})();
