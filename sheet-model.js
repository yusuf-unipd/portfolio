/* Robot axis, input shaper and thin sheet. The first two are the same methods as in my C++ code:
   reference_generator.hpp and input_shaper.hpp. The sheet comes from the finite element model (sheet-data.js). */
"use strict";

const SHEET = (() => {
  const LIMITS = { speed: 2, acceleration: 5, jerk: 50 };      // m/s, m/s2, m/s3
  const CYCLE = 0.001;                                         // s
  const AIR = 0.5 * 1.2 * 1.2;                                 // half density times drag
  const DAMPING = 0.01;
  const ALLOWED = 5;                                           // mm

  const advance = (s, jerk, t) => ({
    position: s.position + t * (s.speed + t * (s.acceleration / 2 + (t * jerk) / 6)),
    speed: s.speed + t * (s.acceleration + (t * jerk) / 2),
    acceleration: s.acceleration + t * jerk,
  });

  /* Fastest move of one axis. "Push, then stop": the axis pushes towards the target and starts to stop
     at the moment when the stopping point is exactly the target. */
  class Axis {
    constructor(limits = LIMITS) {
      this.limits = limits;
      this.state = { position: 0, speed: 0, acceleration: 0 };
      this.plan = [];
      this.clock = 0;
      this.duration = 0;
      this.target = 0;
      this.start = this.state;
    }

    // Quickest change to another speed, ending with zero acceleration: three parts with constant jerk.
    changeSpeed(s, speed) {
      const { acceleration: top, jerk: j } = this.limits;
      const natural = s.speed + (s.acceleration * Math.abs(s.acceleration)) / (2 * j);
      const side = speed >= natural ? 1 : -1;
      const a = side * s.acceleration;
      const gain = side * (speed - s.speed);
      if (a > top) {
        return [
          { duration: (a - top) / j, jerk: -side * j },
          { duration: Math.max(gain - (a * a) / (2 * j), 0) / top, jerk: 0 },
          { duration: top / j, jerk: -side * j },
        ];
      }
      const peak = Math.sqrt(Math.max(j * gain + (a * a) / 2, 0));
      if (peak <= top) {
        return [
          { duration: Math.max(peak - a, 0) / j, jerk: side * j },
          { duration: 0, jerk: 0 },
          { duration: peak / j, jerk: -side * j },
        ];
      }
      return [
        { duration: (top - a) / j, jerk: side * j },
        { duration: (gain - (2 * top * top - a * a) / (2 * j)) / top, jerk: 0 },
        { duration: top / j, jerk: -side * j },
      ];
    }

    stoppingPoint(s) {
      return this.changeSpeed(s, 0).reduce((state, part) => advance(state, part.jerk, part.duration), s).position;
    }

    moveTo(target) {
      const start = this.state;
      const direction = target >= this.stoppingPoint(start) ? 1 : -1;
      const plan = [];
      let s = start;
      let found = false;
      for (const part of this.changeSpeed(start, direction * this.limits.speed)) {
        const end = advance(s, part.jerk, part.duration);
        if (part.duration > 0 && direction * (this.stoppingPoint(end) - target) >= 0) {
          let low = 0;
          let high = part.duration;
          for (let i = 0; i < 50; i++) {
            const middle = (low + high) / 2;
            if (direction * (this.stoppingPoint(advance(s, part.jerk, middle)) - target) < 0) low = middle;
            else high = middle;
          }
          plan.push({ duration: high, jerk: part.jerk });
          s = advance(s, part.jerk, high);
          found = true;
          break;
        }
        plan.push(part);
        s = end;
      }
      if (!found) {
        const rest = Math.max(direction * (target - this.stoppingPoint(s)), 0) / this.limits.speed;
        plan.push({ duration: rest, jerk: 0 });
        s = advance(s, 0, rest);
      }
      plan.push(...this.changeSpeed(s, 0));
      this.plan = plan.filter((part) => part.duration > 0);
      this.duration = this.plan.reduce((sum, part) => sum + part.duration, 0);
      this.start = start;
      this.target = target;
      this.clock = 0;
    }

    step() {
      this.clock += CYCLE;
      if (this.clock >= this.duration) {
        this.state = { position: this.target, speed: 0, acceleration: 0 };
        return this.state;
      }
      let time = this.clock;
      let s = this.start;
      for (const part of this.plan) {
        if (time <= part.duration) {
          this.state = advance(s, part.jerk, time);
          break;
        }
        s = advance(s, part.jerk, part.duration);
        time -= part.duration;
      }
      return this.state;
    }

    get moving() { return this.clock < this.duration; }
  }

  /* Parts of the shaper: [time in s, size]. EI accepts the largest error of the frequency.
     ZVD leaves less swing if the frequency is right. */
  function shaperParts(type, frequency) {
    const root = Math.sqrt(1 - DAMPING * DAMPING);
    const half = 1 / (2 * frequency * root);
    const k = Math.exp((-DAMPING * Math.PI) / root);
    const sizes = { ei: [0.2625, 0.475 * k, 0.2625 * k * k], zvd: [1, 2 * k, k * k] }[type];
    if (!sizes) return [[0, 1]];
    const sum = sizes[0] + sizes[1] + sizes[2];
    return sizes.map((size, i) => [i * half, size / sum]);
  }

  class Shaper {
    constructor(position) {
      this.memory = 2048;
      this.position = new Float64Array(this.memory).fill(position);
      this.speed = new Float64Array(this.memory);
      this.acceleration = new Float64Array(this.memory);
      this.newest = 0;
      this.parts = [[0, 1]];
    }

    step(s) {
      this.newest = (this.newest + 1) % this.memory;
      this.position[this.newest] = s.position;
      this.speed[this.newest] = s.speed;
      this.acceleration[this.newest] = s.acceleration;
      const out = { position: 0, speed: 0, acceleration: 0 };
      for (const [time, size] of this.parts) {
        const cycles = time / CYCLE;
        const whole = Math.floor(cycles);
        const rest = cycles - whole;
        const late = (this.newest + this.memory - whole) % this.memory;
        const later = (late + this.memory - 1) % this.memory;
        for (const name of ["position", "speed", "acceleration"]) {
          out[name] += size * (this[name][late] + rest * (this[name][later] - this[name][late]));
        }
      }
      return out;
    }

    get extraTime() { return this.parts[this.parts.length - 1][0]; }
  }

  /* Thin sheet on the gripper: a few natural shapes, each one like a weight on a spring, plus the air. */
  class Sheet {
    constructor(data, factor = 1) {
      this.data = data;
      this.number = data.frequency.length;
      this.omega = data.frequency.map((f) => 2 * Math.PI * f * factor);
      this.q = new Float64Array(this.number);
      this.v = new Float64Array(this.number);
    }

    push(q, v, robot, speed) {
      const { drive, airShape, airArea } = this.data;
      const out = new Float64Array(this.number);
      for (let point = 0; point < airArea.length; point++) {
        let wind = speed;
        for (let i = 0; i < this.number; i++) wind += airShape[point][i] * v[i];
        const force = AIR * airArea[point] * Math.abs(wind) * wind;
        for (let i = 0; i < this.number; i++) out[i] -= airShape[point][i] * force;
      }
      for (let i = 0; i < this.number; i++) {
        out[i] -= drive[i] * robot + 2 * DAMPING * this.omega[i] * v[i] + this.omega[i] ** 2 * q[i];
      }
      return out;
    }

    // One cycle, fourth order Runge-Kutta method
    step(before, after) {
      const dt = CYCLE;
      const n = this.number;
      const { q, v } = this;
      const middleA = (before.acceleration + after.acceleration) / 2;
      const middleV = (before.speed + after.speed) / 2;
      const moved = (base, slope, t) => base.map((value, i) => value + t * slope[i]);
      const k1 = this.push(q, v, before.acceleration, before.speed);
      const v2 = moved(v, k1, dt / 2);
      const k2 = this.push(moved(q, v, dt / 2), v2, middleA, middleV);
      const v3 = moved(v, k2, dt / 2);
      const k3 = this.push(moved(q, v2, dt / 2), v3, middleA, middleV);
      const v4 = moved(v, k3, dt);
      const k4 = this.push(moved(q, v3, dt), v4, after.acceleration, after.speed);
      for (let i = 0; i < n; i++) {
        q[i] += (dt / 6) * (v[i] + 2 * v2[i] + 2 * v3[i] + v4[i]);
        v[i] += (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]);
      }
    }

    // Swing of the corner relative to the gripper, in mm
    corner() {
      return 1000 * this.data.corner.reduce((sum, shape, i) => sum + shape * this.q[i], 0);
    }

    // Shape of the long edge, in m
    profile() {
      return this.data.edge.map((shapes) => shapes.reduce((sum, shape, i) => sum + shape * this.q[i], 0));
    }
  }

  /* Robot, shaper and sheet together. */
  class Cell {
    constructor(data) {
      this.data = data;
      this.expected = data.frequency[0];
      this.measured = false;
      this.axis = new Axis();
      this.shaper = new Shaper(0);
      this.robot = { position: 0, speed: 0, acceleration: 0 };
      this.sheet = new Sheet(data);
      this.time = 0;
    }

    setReal(factor) { this.sheet.omega = this.data.frequency.map((f) => 2 * Math.PI * f * factor); }

    setControl(mode) {
      this.mode = mode;
      const stretch = mode === "slow" ? this.data.slow : 1;
      this.axis.limits = {
        speed: LIMITS.speed / stretch,
        acceleration: LIMITS.acceleration / stretch ** 2,
        jerk: LIMITS.jerk / stretch ** 3,
      };
      this.shaper.parts = shaperParts(mode === "shaper" ? (this.measured ? "zvd" : "ei") : "none", this.expected);
    }

    learn(frequency) {
      this.expected = frequency;
      this.measured = true;
    }

    moveTo(target) { this.axis.moveTo(target); }

    step() {
      const next = this.shaper.step(this.axis.step());
      this.sheet.step(this.robot, next);
      this.robot = next;
      this.time += CYCLE;
    }

    get moving() { return this.axis.moving || Math.abs(this.robot.position - this.axis.target) > 1e-6; }
  }

  return { LIMITS, CYCLE, ALLOWED, Axis, Shaper, Sheet, Cell, shaperParts };
})();
