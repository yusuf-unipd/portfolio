/* Standing workplace: how will a person stand, bend and reach to work at a given point?
   The posture is the one with the least effort for trunk and arms. The weights come from motion capture data of
   real people at work (COMFI dataset, CC BY 4.0). The score comes from posture-model.js. */
"use strict";

const WORKPLACE = (() => {
  // Joint positions as part of the body height
  const BODY = { hip: 0.504, trunk: 0.296, upperArm: 0.186, forearm: 0.200, neck: 0.13, head: 0.062 };
  const SHOES = 0.025;                     // m
  const TO_TABLE = 0.17;                   // m, from the ankle to the edge of the table
  const EFFORT = { arm: 2.215, elbow: 0.831, elbowRest: 90, hipFront: -0.02, hipBack: 0.002 };
  const NECK = [3.20, 0.249, -0.414];     // neck angle from the direction of the eyes and the trunk
  const RAD = Math.PI / 180;
  const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

  /* Joints of the arm for a given trunk angle. The elbow hangs below the line from the shoulder to the hand. */
  function reach(shoulder, hand, trunk, height) {
    const upper = BODY.upperArm * height;
    const lower = BODY.forearm * height;
    const dx = hand.x - shoulder.x;
    const dy = hand.y - shoulder.y;
    const distance = Math.hypot(dx, dy);
    const longest = (upper + lower) * 0.995;
    const shortest = Math.abs(upper - lower) + 0.02;
    const missing = Math.max(distance - longest, 0) + Math.max(shortest - distance, 0);
    const d = clamp(distance, shortest, longest);
    const elbow = Math.PI - Math.acos(clamp((upper ** 2 + lower ** 2 - d ** 2) / (2 * upper * lower), -1, 1));
    const inside = Math.acos(clamp((upper ** 2 + d ** 2 - lower ** 2) / (2 * upper * d), -1, 1));
    const absolute = Math.atan2(dx, -dy) - inside;                          // 0 is straight down
    return { raised: absolute + trunk, absolute, elbow, missing };
  }

  /* Posture of a person at the workplace. hand: height of the hands above the floor and distance from the table edge. */
  const known = new Map();                 // postures that were already calculated
  function posture(person, work) {
    const key = `${person.toFixed(4)} ${work.hands.toFixed(4)} ${work.reach.toFixed(4)}`;
    let found = known.get(key);
    if (!found) {
      if (known.size > 20000) known.clear();
      found = findPosture(person, work);
      known.set(key, found);
    }
    return found;
  }

  function findPosture(person, work) {
    const height = person;
    const hand = { x: TO_TABLE + work.reach, y: work.hands - SHOES };
    let best = null;
    for (let degrees = -10; degrees <= 100; degrees++) {
      const trunk = degrees * RAD;
      const hip = { x: (EFFORT.hipFront - EFFORT.hipBack * Math.sin(trunk)) * height, y: BODY.hip * height };
      const shoulder = {
        x: hip.x + BODY.trunk * height * Math.sin(trunk),
        y: hip.y + BODY.trunk * height * Math.cos(trunk),
      };
      const arm = reach(shoulder, hand, trunk, height);
      const effort = trunk ** 2 + EFFORT.arm * arm.raised ** 2
        + EFFORT.elbow * (arm.elbow - EFFORT.elbowRest * RAD) ** 2 + 400 * arm.missing;
      if (!best || effort < best.effort) best = { effort, trunk, hip, shoulder, arm };
    }
    const { trunk, hip, shoulder, arm } = best;
    const eye = {
      x: shoulder.x + 0.12 * height * Math.sin(trunk),
      y: shoulder.y + 0.12 * height * Math.cos(trunk),
    };
    const gaze = Math.atan2(eye.y - hand.y, hand.x - eye.x) / RAD;
    const neck = clamp(NECK[0] + NECK[1] * gaze + (NECK[2] * trunk) / RAD, -45, 60);
    const elbow = {
      x: shoulder.x + BODY.upperArm * height * Math.sin(arm.absolute),
      y: shoulder.y - BODY.upperArm * height * Math.cos(arm.absolute),
    };
    const lean = trunk + neck * RAD;
    const head = {
      x: shoulder.x + BODY.neck * height * Math.sin(lean),
      y: shoulder.y + BODY.neck * height * Math.cos(lean),
    };
    return {
      height, hand, hip, shoulder, elbow, head,
      angles: { trunk: trunk / RAD, neck, right: { raised: arm.raised / RAD, abduction: 0, elbow: arm.elbow / RAD } },
      tooFar: arm.missing > 0.01,
    };
  }

  /* Force on the lowest disc of the spine in newtons, a simple lever: the back muscles pull only 6 cm behind the disc.
     Shares of the body mass from Winter (Biomechanics and Motor Control of Human Movement), body mass index 24. */
  function backForce(pose, weight) {
    const mass = 24 * pose.height ** 2;
    const trunk = pose.angles.trunk * RAD;
    const disc = { x: pose.hip.x + 0.055 * pose.height * Math.sin(trunk) };
    const upperBody = 0.436 * mass * 9.81;
    const arms = 0.1 * mass * 9.81;
    const load = weight * 9.81;
    const turning = upperBody * 0.145 * pose.height * Math.sin(trunk)
      + arms * ((pose.shoulder.x + pose.hand.x) / 2 - disc.x)
      + load * (pose.hand.x - disc.x);
    return Math.max(turning, 0) / 0.06 + (upperBody + arms + load) * Math.cos(trunk);
  }
  const BACK_LIMIT = 3400;                 // N, limit of NIOSH for lifting

  /* RULA score of the posture. */
  function score(person, work) {
    const pose = posture(person, work);
    const result = POSTURE.assess(pose.angles, work);
    return { ...result, pose, total: pose.tooFar ? 7 : result.total, back: backForce(pose, work.weight || 0) };
  }

  /* Heights of Italian women and men (18 years old, born 1996, NCD-RisC). The spread is a typical European value. */
  const PEOPLE = { women: { mean: 1.646, spread: 0.065 }, men: { mean: 1.778, spread: 0.07 } };

  // Share of all workers for every body height from 1.40 m to 2.05 m
  function crowd(women) {
    const heights = [];
    for (let h = 1.4; h <= 2.05; h += 0.01) heights.push(Math.round(h * 100) / 100);
    const bell = (h, { mean, spread }) => Math.exp(-0.5 * ((h - mean) / spread) ** 2) / spread;
    const shares = heights.map((h) => women * bell(h, PEOPLE.women) + (1 - women) * bell(h, PEOPLE.men));
    const sum = shares.reduce((a, b) => a + b, 0);
    return heights.map((height, i) => ({ height, share: shares[i] / sum }));
  }

  const bestScore = (work) => (work.repeated ? 3 : 2);        // best score that is possible for this kind of work

  // Share of the workers with the best score
  function suits(work, women) {
    return crowd(women).reduce((sum, { height, share }) => sum + (score(height, work).total <= bestScore(work) ? share : 0), 0);
  }

  return { BODY, SHOES, TO_TABLE, BACK_LIMIT, bestScore, PEOPLE, posture, score, crowd, suits };
})();
