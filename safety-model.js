/* A robot and a person share one space. How fast may the robot move?
   The safety distance follows ISO/TS 15066 (speed and separation monitoring). */
"use strict";

const SAFETY = (() => {
  // ------------------------------------------------------------------ data in metres and seconds
  const P = {
    armRadius: 1.5,            // distance from the base to the gripper
    loadRadius: 0.3,           // half of the box and the gripper
    maxSpeed: 2.0,             // m/s at the gripper
    slowSpeed: 0.5,            // m/s in the slow field
    acceleration: 4.0,         // m/s2, also for braking
    gripTime: 0.5,             // s to take or to put down a box
    walkingSpeed: 1.6,         // m/s, from ISO 13855
    reactionTime: 0.2,         // s, scanner and control
    intrusion: 1.1,            // m, part C for a floor scanner 0.25 m above the ground
    uncertainty: 0.1,          // m, scanner and robot position
    fence: 2.4,                // m from the base to the fence, a square around the robot
    doorTime: 10,              // s to close the door and to start the robot again
    restartTime: 2,            // s until the robot starts again after a field is free
  };
  const ENVELOPE = P.armRadius + P.loadRadius;       // the robot never reaches further
  const PATH = Math.PI * P.armRadius;                // half a circle from the conveyor to the pallet

  // ------------------------------------------------------------------ safety distance
  // Way of the person until the robot stands still + way of the robot + braking + margins
  function safetyDistance(speed) {
    const braking = speed / P.acceleration;
    return P.walkingSpeed * (P.reactionTime + braking)
      + speed * P.reactionTime
      + speed ** 2 / (2 * P.acceleration)
      + P.intrusion + P.uncertainty;
  }

  // The highest speed for which the distance is still enough
  function allowedSpeed(distance) {
    const a = 1 / (2 * P.acceleration);
    const b = P.walkingSpeed / P.acceleration + P.reactionTime;
    const c = safetyDistance(0) - distance;
    if (c >= 0) return 0;
    return Math.min(P.maxSpeed, (-b + Math.sqrt(b * b - 4 * a * c)) / (2 * a));
  }

  const FIELDS = {
    stop: ENVELOPE + safetyDistance(P.maxSpeed),     // one field: stop
    slow: ENVELOPE + safetyDistance(P.maxSpeed),     // two fields: first slow,
    slowStop: ENVELOPE + safetyDistance(P.slowSpeed),  // then stop
  };

  // ------------------------------------------------------------------ robot cell
  class Cell {
    constructor(mode) {
      this.mode = mode;                  // "fence", "stop", "zones" or "distance"
      this.time = 0;
      this.boxes = 0;
      this.position = 0;                 // way along the path, 0 = conveyor, PATH = pallet
      this.direction = 1;
      this.speed = 0;
      this.waiting = P.gripTime;         // s left for taking or putting down a box
      this.loaded = false;
      this.blocked = 0;                  // s until the robot may start again
      this.person = { x: 0, y: -7 };
      this.seen = [];                    // distances of the last moments, for the reaction time
      this.limit = P.maxSpeed;
      this.distance = Infinity;
      this.closestWhileMoving = Infinity;
      this.stoppedTime = 0;
    }

    gripper() {
      const angle = Math.PI - this.position / P.armRadius;
      return { x: Math.cos(angle) * P.armRadius, y: Math.sin(angle) * P.armRadius };
    }

    // From the person to the nearest part of the arm or the box
    distanceToRobot() {
      const g = this.gripper();
      const share = (this.person.x * g.x + this.person.y * g.y) / P.armRadius ** 2;
      const t = Math.max(0, Math.min(1, share));
      return Math.max(0, Math.hypot(this.person.x - t * g.x, this.person.y - t * g.y) - P.loadRadius);
    }

    // What does the safety system allow?
    speedLimit(dt) {
      const fromBase = Math.hypot(this.person.x, this.person.y);
      const { mode } = this;
      let inside = false;
      if (mode === "fence") inside = Math.max(Math.abs(this.person.x), Math.abs(this.person.y)) < P.fence;
      if (mode === "stop") inside = fromBase < FIELDS.stop;
      if (mode === "zones") inside = fromBase < FIELDS.slowStop;
      if (inside) this.blocked = mode === "fence" ? P.doorTime : P.restartTime;
      else this.blocked = Math.max(0, this.blocked - dt);
      if (this.blocked > 0) return 0;
      if (mode === "zones" && fromBase < FIELDS.slow) return P.slowSpeed;
      if (mode === "distance") return allowedSpeed(this.distance);
      return P.maxSpeed;
    }

    step(dt) {
      this.time += dt;
      this.distance = this.distanceToRobot();
      this.seen.push(this.speedLimit(dt));
      if (this.seen.length > P.reactionTime / dt) this.limit = this.seen.shift();
      if (this.limit === 0) this.stoppedTime += dt;

      if (this.waiting > 0) {            // taking or putting down a box
        if (this.limit > 0) this.waiting -= dt;
        if (this.waiting <= 0) {
          if (this.loaded) this.boxes++;
          this.loaded = !this.loaded;
        }
        return;
      }
      const left = this.direction > 0 ? PATH - this.position : this.position;
      const wanted = Math.min(this.limit, Math.sqrt(2 * P.acceleration * Math.max(0, left)));
      const change = P.acceleration * dt;
      this.speed = Math.max(this.speed - change, Math.min(this.speed + change, wanted));
      this.position += this.direction * this.speed * dt;
      if (this.speed > 0.01) this.closestWhileMoving = Math.min(this.closestWhileMoving, this.distance);
      if (left < 0.004) {
        this.position = this.direction > 0 ? PATH : 0;
        this.direction *= -1;
        this.speed = 0;
        this.waiting = P.gripTime;
      }
    }

    // Moves the person towards a point, never faster than allowed
    walkTo(x, y, dt, speed = 1.2) {
      const dx = x - this.person.x;
      const dy = y - this.person.y;
      const far = Math.hypot(dx, dy);
      const way = Math.min(far, Math.min(speed, P.walkingSpeed) * dt);
      if (far > 1e-9) {
        this.person.x += dx / far * way;
        this.person.y += dy / far * way;
      }
      return far - way < 0.01;
    }
  }

  // ------------------------------------------------------------------ people around the cell
  const AISLE = 4.2;                                 // m from the base to people who walk past
  const TASK = { x: 1.95, y: -0.85 };                // beside the pallet, for example to check a label
  const STAY = 15;                                   // s
  const AWAY = { x: 0, y: -30 };

  class People {
    constructor(visits, passing, seed = 1) {
      this.rate = { visit: visits, pass: passing };  // per hour
      this.randomState = (seed >>> 0) || 1;
      this.next = { visit: this.pause("visit"), pass: this.pause("pass") };
      this.queue = [];
      this.route = null;
    }

    random() {                                       // mulberry32
      this.randomState = (this.randomState + 0x6D2B79F5) | 0;
      let t = this.randomState;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    pause(kind) {                                    // s to the next person, 50 to 150 % of the mean
      return this.rate[kind] > 0 ? 3600 / this.rate[kind] * (0.5 + this.random()) : Infinity;
    }

    // Points on the way. The person waits at a point for some seconds.
    plan(kind) {
      const side = this.random() < 0.5 ? 1 : -1;
      const start = { x: 8 * side, y: -AISLE, wait: 0 };
      const end = { x: -8 * side, y: -AISLE, wait: 0 };
      if (kind === "pass") return [start, end];
      return [start, { x: 3.1, y: -AISLE, wait: 0 }, { ...TASK, wait: STAY }, { x: 3.1, y: -AISLE, wait: 0 }, end];
    }

    step(cell, dt) {
      for (const kind of ["visit", "pass"]) {
        this.next[kind] -= dt;
        if (this.next[kind] <= 0) {
          this.next[kind] = this.pause(kind);
          this.queue.push(kind);
        }
      }
      if (!this.route) {
        if (!this.queue.length) return;
        this.kind = this.queue.shift();
        this.route = this.plan(this.kind);
        cell.person = { x: this.route[0].x, y: this.route[0].y };
        this.route.shift();
      }
      const point = this.route[0];
      if (!cell.walkTo(point.x, point.y, dt)) return;
      if (point.wait > 0) {
        point.wait -= dt;
        return;
      }
      this.route.shift();
      if (!this.route.length) {
        this.route = null;
        cell.person = { ...AWAY };
      }
    }
  }

  // Some hours of work in small parts: a page can go on drawing between two of them
  function* runInParts(mode, visits, passing, hours = 2, seed = 1, dt = 0.02) {
    const cell = new Cell(mode);
    cell.person = { ...AWAY };
    const people = new People(visits, passing, seed);
    const steps = Math.round(hours * 3600 / dt);
    for (let i = 0; i < steps; i++) {
      people.step(cell, dt);
      cell.step(dt);
      if (i % 2000 === 1999) yield;
    }
    return { boxesPerHour: cell.boxes / hours, stopped: cell.stoppedTime / cell.time, closest: cell.closestWhileMoving };
  }

  function run(...options) {
    const work = runInParts(...options);
    let part = work.next();
    while (!part.done) part = work.next();
    return part.value;
  }

  return { P, ENVELOPE, PATH, FIELDS, AISLE, TASK, STAY, AWAY, safetyDistance, allowedSpeed, Cell, People, run, runInParts };
})();

if (typeof module !== "undefined") module.exports = SAFETY;
