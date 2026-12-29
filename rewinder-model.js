/* Paper tension between the reel and the winding drums of a slitter-rewinder.
   The same equations and data as my MATLAB model (simulate_unwind.m), with steps of 2 ms. */
"use strict";

const REWINDER = (() => {
  // ------------------------------------------------------------------ data in SI units
  const p = {
    // paper, 80 g/m2
    width: 2.5, grammage: 0.080, thickness: 105e-6, E: 6.5e9, strength: 4800,
    // reel and shaft
    Dstart: 1.5, Dcore: 0.076, Dend: 0.2, J0: 10, frictionC: 20, frictionV: 0.5,
    // line
    accel: 0.5, fast: 2.0, smooth: 1.0, span: 8, lineLag: 0.05,
    // drive, load cell and controller
    motorLag: 0.005, cellLag: 0.010, dLag: 0.005, tauMax: 4000, dt: 0.002,
    cP: 0.10, cI: 0.30, cD: 0.70, trimMax: 0.40,
    inertiaError: 0.10,                    // the controller uses an inertia that is 10 % wrong
  };
  p.density = p.grammage / p.thickness;
  p.EA = p.E * p.thickness * p.width;
  p.Tref = 300 * p.width;
  p.kPaper = Math.PI / 2 * p.density * p.width;
  p.Rc4 = (p.Dcore / 2) ** 4;

  const inertia = (R) => p.J0 + p.kPaper * (R ** 4 - p.Rc4);
  const friction = (w) => p.frictionC * Math.tanh(w / 0.02) + p.frictionV * w;
  const limited = (value, limit) => Math.max(-limit, Math.min(limit, value));

  // ------------------------------------------------------------------ reel, paper and controller
  class Machine {
    constructor(R = p.Dstart / 2) {
      this.R0 = R;                         // radius at the start (m)
      this.R = R;                          // radius now (m)
      this.w = 0;                          // reel speed (rad/s)
      this.T = p.Tref;                     // paper tension (N)
      this.tau = -p.Tref * R;              // motor torque (N m), negative = braking
      this.Tm = p.Tref;                    // load cell (N)
      this.v = 0;                          // drum speed (m/s)
      this.theta = 0;                      // reel angle (rad)

      this.integral = 0;                   // memory of the controller
      this.dFilter = 0;
      this.last = p.Tref;
      this.aLine = 0;

      this.loose = 0;                      // metres of loose paper
      this.broken = false;
      this.paper = 0;                      // metres of paper that left the reel
      this.time = 0;
    }

    // mode 1: constant torque, 2: follows the diameter, 3: + inertia, 4: + tension controller
    controller(mode, vRef, aRef) {
      const { R } = this;
      this.aLine += p.dt / p.lineLag * (aRef - this.aLine);
      if (mode === 1) return -p.Tref * this.R0;

      let tau = -p.Tref * R;
      if (vRef > 0.01) tau += p.frictionC + p.frictionV * this.w;
      if (mode >= 3) {
        const estimate = p.J0 + (inertia(R) - p.J0) * (1 + p.inertiaError);
        tau += estimate * this.aLine / R;
      }
      if (mode === 4) tau -= this.trim() * R;
      else this.last = this.Tm;
      return limited(tau, p.tauMax);
    }

    // Correction from the load cell. The gains follow the natural frequency of reel and paper.
    trim() {
      const { R } = this;
      const error = p.Tref - this.Tm;
      const natural = Math.sqrt(p.EA / p.span * R * R / inertia(R));
      this.dFilter += p.dt / p.dLag * ((this.Tm - this.last) / p.dt - this.dFilter);
      this.last = this.Tm;
      const trim = p.cP * error + this.integral - p.cD / natural * this.dFilter;
      const limit = p.trimMax * p.Tref;
      if (Math.abs(trim) < limit || Math.sign(error) !== Math.sign(trim)) {
        this.integral += p.cI * natural * error * p.dt;
      }
      return limited(trim, limit);
    }

    // Change of every state per second
    slopes([w, T, tau, Tm, v, theta], tauCommand, vRef, eccentric) {
      const { R } = this;
      const vReel = R * w + eccentric * w * Math.cos(theta);
      return [
        (T * R + tau - friction(w)) / inertia(R),                   // torque balance of the reel
        (p.EA * (v - vReel) + p.Tref * vReel - T * v) / p.span,     // stretch of the paper
        (tauCommand - tau) / p.motorLag,                            // drive
        (T - Tm) / p.cellLag,                                       // load cell
        (vRef - v) / p.lineLag,                                     // winding drums
        w,
      ];
    }

    // One step with the 4th order Runge-Kutta method
    step(mode, vRef, aRef, eccentric = 0) {
      const h = p.dt;
      const tauCommand = this.controller(mode, vRef, aRef);
      const x = [this.w, this.T, this.tau, this.Tm, this.v, this.theta];
      const slope = (state) => this.slopes(state, tauCommand, vRef, eccentric);
      const moved = (k, share) => x.map((value, i) => value + share * k[i]);
      const k1 = slope(x);
      const k2 = slope(moved(k1, h / 2));
      const k3 = slope(moved(k2, h / 2));
      const k4 = slope(moved(k3, h));
      const y = x.map((value, i) => value + h / 6 * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));

      const fromReel = this.R * (this.w + y[0]) / 2;
      const toDrums = (this.v + y[4]) / 2;
      if (this.loose > 0 || y[1] < 0) {    // paper can pull but not push: it hangs loose
        this.loose = Math.max(0, this.loose + (fromReel - toDrums) * h);
        y[1] = 0;
      }
      this.paper += fromReel * h;
      [this.w, this.T, this.tau, this.Tm, this.v, this.theta] = y;
      this.R -= p.thickness * this.w * h / (2 * Math.PI);           // one layer less per turn
      this.time += h;
      if (this.T > p.strength * p.width) this.broken = true;
    }
  }

  // ------------------------------------------------------------------ speed ramp with rounded corners
  class Ramp {
    constructor() {
      this.raw = 0;
      this.buffer = new Float64Array(Math.round(p.smooth / p.dt));
      this.index = 0;
      this.sum = 0;
      this.count = 0;
      this.speed = 0;
    }

    // Next speed and acceleration on the way to the target speed
    next(target, rate) {
      this.raw += limited(target - this.raw, rate * p.dt);
      this.sum += this.raw - this.buffer[this.index];
      this.buffer[this.index] = this.raw;
      this.index = (this.index + 1) % this.buffer.length;
      this.count++;
      if (this.count % 50000 === 0) this.sum = this.buffer.reduce((a, b) => a + b, 0);    // no rounding errors
      const before = this.speed;
      this.speed = Math.abs(this.sum) < 1e-9 ? 0 : this.sum / this.buffer.length;
      return [this.speed, (this.speed - before) / p.dt];
    }
  }

  const criticalSpeed = 60 * Math.sqrt(2 * p.E * p.thickness / (Math.PI * p.density * p.span));
  return { p, Machine, Ramp, inertia, criticalSpeed };
})();

if (typeof module !== "undefined") module.exports = REWINDER;
