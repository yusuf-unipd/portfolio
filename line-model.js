/* Line follower robot: track, motors, sensors and the programs. Nothing here needs the page, so it can be tested alone.
   The four trials are translated line by line from my Arduino files. */
"use strict";

const LINE = (() => {
  const FLOOR = { width: 3, height: 1.5 };       // m
  const LINE_WIDTH = 0.025;                      // m
  const CELL = 0.002;                            // m, size of a point of the floor picture
  const BAR = { long: 0.12, wide: 0.025 };       // m, black bar at the start for trial 2

  // The car has four wheels. It was not measured, so these are typical values for this kind of kit.
  const ROBOT = {
    side: 0.135,                                 // m, between the left and the right wheels
    axles: 0.115,                                // m, between the front and the rear wheels
    turning: 0.23,                               // m, four wheels slide in a curve: the car turns as if it were 1.7 times wider
    ahead: 0.15,                                 // m, from the middle of the car to the sensors
    still: 35,                                   // a motor starts to turn above this PWM value (0 to 255)
    perStep: 0.0052,                             // m/s for every PWM step above it
    lag: 0.15,                                   // s, time constant of the motors with the weight of the robot
    brake: 0.03,                                 // s, time constant when the driver brakes
    grip: 4,                                     // m/s2, more than this and the wheels slide
  };

  // Pins of the Arduino. Sensors: distance from the middle, left is positive.
  const A0 = "A0";
  const A1 = "A1";
  const A2 = "A2";
  const A3 = "A3";
  const A4 = "A4";
  const SENSORS = {
    LEFT: 0.016, RIGHT: -0.016,                            // two sensors, trial 1
    11: 0.0255, 8: 0.0085, 7: -0.0085, 6: -0.0255,         // four sensors, trial 2
    [A4]: 0.034, [A1]: 0.017, [A0]: 0, [A2]: -0.017, [A3]: -0.034,       // three sensors in trial 3, later five
  };
  const HIGH = 1;
  const LOW = 0;
  const SERIAL = 960;                            // characters per second at 9600 baud
  const BUFFER = 63;                             // characters that can wait
  const PASS = 0.001;                            // s for one pass of a short loop, rounded up

  // ------------------------------------------------------------------ track
  function smooth(points, times) {               // cuts the corners of a closed line
    let list = points;
    for (let n = 0; n < times; n++) {
      const next = [];
      list.forEach(([x, y], i) => {
        const [u, v] = list[(i + 1) % list.length];
        next.push([0.75 * x + 0.25 * u, 0.75 * y + 0.25 * v], [0.25 * x + 0.75 * u, 0.25 * y + 0.75 * v]);
      });
      list = next;
    }
    return list;
  }

  class Track {
    constructor(points, step = 0.0025) {         // closed line through the points
      this.points = [];
      const pieces = points.map(([x, y], i) => {
        const [u, v] = points[(i + 1) % points.length];
        return { x, y, u, v, length: Math.hypot(u - x, v - y) };
      });
      const total = pieces.reduce((sum, piece) => sum + piece.length, 0);
      const count = Math.max(8, Math.round(total / step));
      let index = 0;
      let before = 0;
      for (let i = 0; i < count; i++) {
        const s = (i * total) / count;
        while (index < pieces.length - 1 && before + pieces[index].length < s) before += pieces[index++].length;
        const piece = pieces[index];
        const share = piece.length ? (s - before) / piece.length : 0;
        this.points.push([piece.x + share * (piece.u - piece.x), piece.y + share * (piece.v - piece.y)]);
      }
      this.length = total;
      this.count = count;
      this.step = total / count;
      this.start = 0;
      this.paint();
    }

    paint() {
      this.columns = Math.round(FLOOR.width / CELL);
      this.rows = Math.round(FLOOR.height / CELL);
      this.floor = new Uint8Array(this.columns * this.rows);
      const reach = Math.ceil(LINE_WIDTH / 2 / CELL);
      const limit = (LINE_WIDTH / 2 / CELL) ** 2;
      for (const [x, y] of this.points) {
        const column = Math.round(x / CELL);
        const row = Math.round(y / CELL);
        for (let r = Math.max(0, row - reach); r <= Math.min(this.rows - 1, row + reach); r++) {
          for (let c = Math.max(0, column - reach); c <= Math.min(this.columns - 1, column + reach); c++) {
            if ((c - column) ** 2 + (r - row) ** 2 <= limit) this.floor[r * this.columns + c] = 1;
          }
        }
      }
    }

    at(index) {
      return this.points[((index % this.count) + this.count) % this.count];
    }

    heading(index, reach = 4) {
      const [x, y] = this.at(index - reach);
      const [u, v] = this.at(index + reach);
      return Math.atan2(v - y, u - x);
    }

    startAtStraight() {                          // the start is in the middle of the straightest 40 cm
      const half = Math.round(0.2 / this.step);
      let best = Infinity;
      for (let i = 0; i < this.count; i += 4) {
        const [x, y] = this.at(i - half);
        const [u, v] = this.at(i + half);
        const [mx, my] = this.at(i);
        const bend = 2 * half * this.step - Math.hypot(u - x, v - y) + Math.hypot(mx - (x + u) / 2, my - (y + v) / 2);
        if (bend < best - 1e-6) {
          best = bend;
          this.start = i;
        }
      }
      return this;
    }

    black(x, y, withBar) {
      const column = Math.round(x / CELL);
      const row = Math.round(y / CELL);
      if (column < 0 || row < 0 || column >= this.columns || row >= this.rows) return 0;
      if (this.floor[row * this.columns + column]) return 1;
      if (!withBar) return 0;
      const [u, v] = this.at(this.start);
      const angle = this.heading(this.start);
      const along = (x - u) * Math.cos(angle) + (y - v) * Math.sin(angle);
      const across = -(x - u) * Math.sin(angle) + (y - v) * Math.cos(angle);
      return Math.abs(along) <= BAR.wide / 2 && Math.abs(across) <= BAR.long / 2 ? 1 : 0;
    }
  }

  const POINTS = {
    oval: () => {
      const points = [];
      for (let i = 0; i < 60; i++) {
        const angle = -Math.PI / 2 + (Math.PI * i) / 60;
        points.push([2.2 + 0.5 * Math.cos(angle), 0.75 + 0.5 * Math.sin(angle)]);
      }
      for (let i = 0; i < 60; i++) {
        const angle = Math.PI / 2 + (Math.PI * i) / 60;
        points.push([0.8 + 0.5 * Math.cos(angle), 0.75 + 0.5 * Math.sin(angle)]);
      }
      return points;
    },
    curves: () => smooth([
      [0.35, 0.3], [1.15, 0.25], [1.5, 0.65], [1.95, 0.25], [2.65, 0.3], [2.75, 0.85],
      [2.35, 1.25], [1.95, 0.85], [1.5, 1.25], [1.0, 0.85], [0.75, 1.3], [0.25, 1.05],
    ], 5),
    corners: () => [
      [0.3, 0.25], [1.2, 0.25], [1.2, 0.6], [1.8, 0.6], [1.8, 0.25], [2.7, 0.25],
      [2.7, 1.25], [2.1, 1.25], [2.1, 0.95], [0.9, 0.95], [0.9, 1.25], [0.3, 1.25],
    ],
  };

  function track(name) {
    return new Track(POINTS[name]()).startAtStraight();
  }

  // A line drawn by hand: points that are too close together disappear, the corners become round.
  function drawnTrack(points) {
    const kept = [];
    for (const [x, y] of points) {
      const px = Math.min(FLOOR.width - 0.12, Math.max(0.12, x));
      const py = Math.min(FLOOR.height - 0.12, Math.max(0.12, y));
      const last = kept[kept.length - 1];
      if (!last || Math.hypot(px - last[0], py - last[1]) >= 0.05) kept.push([px, py]);
    }
    if (kept.length > 3 && Math.hypot(kept[0][0] - kept[kept.length - 1][0], kept[0][1] - kept[kept.length - 1][1]) < 0.05) kept.pop();
    if (kept.length < 6) return null;
    const result = new Track(smooth(kept, 3));
    return result.length < 1.2 ? null : result.startAtStraight();
  }

  // ------------------------------------------------------------------ Arduino
  class Board {
    constructor(run) {
      this.run = run;
      this.pin = { 2: LOW, 3: LOW, 4: LOW, 5: LOW };
      this.pwm = { 9: 0, 10: 0 };
      this.waiting = 0;                          // characters in the serial buffer
      this.since = 0;
      this.decisions = 0;
      this.rule = -1;                            // the line of the program that is active, for the page
    }
    digitalRead(pin) {
      return this.run.sees(SENSORS[pin]);
    }
    digitalWrite(pin, level) {
      this.pin[pin] = level;
    }
    analogWrite(pin, value) {                    // values outside 0 to 255 never reach the motor
      const whole = Math.trunc(value);
      this.pwm[pin] = whole < 0 || whole > 255 ? 0 : whole;
    }
    print(text) {                                // returns the time that the program has to wait
      const now = this.run.time;
      this.waiting = Math.max(0, this.waiting - (now - this.since) * SERIAL) + String(text).length;
      this.since = now;
      return Math.max(0, (this.waiting - BUFFER) / SERIAL);
    }
    motor(enable, forward, backward) {           // what the L298N does with one motor
      const direction = this.pin[forward] - this.pin[backward];
      return { direction, power: this.pwm[enable] };
    }
  }

  // ------------------------------------------------------------------ the programs
  // test1.ino, trial 1: two sensors and the PID library. Above the line the sensors give 1, but this program waits for 0.
  function* trial1(a, base) {
    const LEFT_SENSOR = "LEFT";
    const RIGHT_SENSOR = "RIGHT";
    const BACK_SPEED = 50;
    const pid = () => {                          // PID_v1 with setpoint 1: Kp 5, Ki 0.2, Kd 0.1, a new value every 100 ms
      const state = { at: -1, sum: 0, before: 0, output: 0 };
      return (input, now) => {
        if (now - state.at >= 0.1) {
          const error = 1 - input;
          state.sum = Math.max(0, Math.min(255, state.sum + 0.02 * error));
          state.output = Math.max(0, Math.min(255, 5 * error + state.sum - (input - state.before)));
          state.before = input;
          state.at = now;
        }
        return state.output;
      };
    };
    const leftPID = pid();
    const rightPID = pid();
    while (true) {
      const LeftSensor = a.digitalRead(LEFT_SENSOR);
      const RightSensor = a.digitalRead(RIGHT_SENSOR);
      const leftSpeed = Math.max(0, base - leftPID(LeftSensor, a.run.time));
      const rightSpeed = Math.max(0, base - rightPID(RightSensor, a.run.time));
      a.decisions++;
      let back = LeftSensor === LOW;
      if (!back) {
        a.digitalWrite(4, HIGH);
        a.digitalWrite(5, LOW);
        a.analogWrite(10, leftSpeed);
        back = RightSensor === LOW;
        if (!back) {
          a.digitalWrite(2, HIGH);
          a.digitalWrite(3, LOW);
          a.analogWrite(9, rightSpeed);
        }
      }
      if (back) {                                // moveBack(): stop, wait, half a second back. But the pins are set for ahead.
        for (const pin of [2, 3, 4, 5]) a.digitalWrite(pin, LOW);
        a.rule = 1;
        yield 0.5;
        a.digitalWrite(4, HIGH);
        a.digitalWrite(5, LOW);
        a.digitalWrite(2, HIGH);
        a.digitalWrite(3, LOW);
        a.analogWrite(10, BACK_SPEED);
        a.analogWrite(9, BACK_SPEED);
        a.rule = 2;
        yield 0.5;
      } else {
        a.rule = 0;
        yield PASS;
      }
    }
  }

  // test4.ino, trial 2: four sensors and a PID controller. Starts and stops at a black bar.
  function* trial2(a, base) {
    const irSensors = [6, 7, 8, 11];
    const irReadings = [0, 0, 0, 0];
    const kp = 13;
    const ki = 0.0096;
    const kd = 2.5;
    let error = 0;
    let previousError = 0;
    let integral = 0;
    let output = 0;
    let motor1newSpeed = 0;
    let motor2newSpeed = 0;
    let flag1 = 0;
    let flag2 = 0;
    let flag3 = 0;

    const readIRSensors = () => irSensors.forEach((pin, i) => { irReadings[i] = a.digitalRead(pin); });
    const allBlack = () => irReadings.every((reading) => reading === 1);
    const forward = () => {
      a.digitalWrite(2, HIGH);
      a.digitalWrite(3, LOW);
      a.digitalWrite(4, HIGH);
      a.digitalWrite(5, LOW);
    };
    const RULES = { "0001": 3, "0011": 2, "0010": 1, "0110": 0, "0100": -1, "1100": -2, "1000": -3, "0000": 0 };
    const calculateError = () => {
      const pattern = irReadings.join("");
      if (pattern in RULES) error = RULES[pattern];
    };

    readIRSensors();
    while (flag1 === 0) {
      if (allBlack()) flag1 = 1;
      yield PASS + a.print("0\r\n");
      readIRSensors();
    }
    while (flag1 === 1 && flag2 === 0) {
      if (flag3 === 0) {
        a.analogWrite(9, 70);
        a.analogWrite(10, 70);
        forward();
        a.rule = 0;
        yield 0.45;
        flag3 = 1;
      }
      readIRSensors();
      calculateError();
      integral += error;
      output = kp * error + ki * integral + kd * (error - previousError);
      previousError = error;
      motor2newSpeed = Math.trunc(base + output);
      motor1newSpeed = Math.trunc(base - output);
      a.analogWrite(9, motor2newSpeed);
      a.analogWrite(10, motor1newSpeed);
      forward();
      a.rule = 1;
      a.decisions++;
      readIRSensors();
      if (allBlack()) {
        a.analogWrite(9, 0);
        a.analogWrite(10, 0);
        for (const pin of [2, 3, 4, 5]) a.digitalWrite(pin, LOW);
        flag2 = 1;
        a.rule = 2;
      }
      yield PASS + a.print(`motor1Speed ${motor1newSpeed}\r\nmotor2Speed ${motor2newSpeed}\r\n`);
    }
    while (true) yield 0.05;
  }

  // Line_Follower_Robot.ino, trial 3: three sensors and simple rules.
  function* trial3(a, base) {
    const MS = A0;
    const LS = A1;
    const RS = A2;
    const R_Speed = base - 2;
    const L_Speed = base + 2;
    const motors = (LM1, LM2, RM1, RM2, text, rule) => {
      a.analogWrite(9, R_Speed);
      a.analogWrite(10, L_Speed);
      a.digitalWrite(3, LM1);
      a.digitalWrite(2, LM2);
      a.digitalWrite(5, RM1);
      a.digitalWrite(4, RM2);
      a.rule = rule;
      return a.print(`${text}\r\n`);
    };
    while (true) {
      let wait = 0;
      if (a.digitalRead(MS)) {
        if (!a.digitalRead(LS) && !a.digitalRead(RS)) wait = motors(LOW, HIGH, LOW, HIGH, "move forward", 0);
        else if (a.digitalRead(LS) && !a.digitalRead(RS)) wait = motors(LOW, HIGH, HIGH, LOW, "Sharp Left", 1);
        else if (!a.digitalRead(LS) && a.digitalRead(RS)) wait = motors(HIGH, LOW, LOW, HIGH, "Sharp Right", 2);
        else wait = motors(LOW, LOW, LOW, LOW, "Stop", 3);
      } else if (a.digitalRead(LS) && !a.digitalRead(RS)) wait = motors(LOW, HIGH, LOW, LOW, "Left", 4);
      else if (!a.digitalRead(LS) && a.digitalRead(RS)) wait = motors(LOW, LOW, LOW, HIGH, "Right", 5);
      else if (!a.digitalRead(LS) && !a.digitalRead(RS)) {
        for (const pin of [2, 3, 4, 5]) a.digitalWrite(pin, LOW);
        a.rule = 6;
      }
      a.decisions++;
      yield 0.005 + wait;
    }
  }

  // trial 4: five sensors, no waiting. If no rule fits, the last movement goes on.
  function* trial4(a, base) {
    const R_Speed = base;
    const L_Speed = base - 1;
    const LFSensor = [0, 0, 0, 0, 0];
    const drive = (right, left, IN1, IN2, IN3, IN4) => {
      if (right !== null) {
        a.analogWrite(9, right);
        a.analogWrite(10, left);
      }
      a.digitalWrite(2, IN1);
      a.digitalWrite(3, IN2);
      a.digitalWrite(4, IN3);
      a.digitalWrite(5, IN4);
    };
    const car_forward = () => drive(R_Speed, L_Speed, HIGH, LOW, HIGH, LOW);
    const car_turn_left = () => drive(R_Speed + 18, L_Speed, HIGH, LOW, HIGH, LOW);
    const car_turn_right = () => drive(R_Speed, L_Speed + 18, HIGH, LOW, HIGH, LOW);
    const car_Stop = () => drive(null, null, LOW, LOW, LOW, LOW);
    const car_turn_sharp_left = () => drive(R_Speed + 21, L_Speed, HIGH, LOW, LOW, LOW);
    const car_turn_sharp_right = () => drive(R_Speed, L_Speed + 21, LOW, LOW, HIGH, LOW);
    const is = (...levels) => LFSensor.every((reading, i) => reading === levels[i]);
    while (true) {
      LFSensor[0] = a.digitalRead(A4);
      LFSensor[1] = a.digitalRead(A1);
      LFSensor[2] = a.digitalRead(A0);
      LFSensor[3] = a.digitalRead(A2);
      LFSensor[4] = a.digitalRead(A3);
      a.rule = 7;
      if (is(0, 1, 1, 1, 1)) { car_Stop(); a.rule = 0; }
      else if (is(1, 1, 1, 1, 0)) { car_Stop(); a.rule = 0; }
      else if (is(1, 1, 1, 1, 1)) { car_turn_left(); a.rule = 1; }
      else if (LFSensor[2] === 1) { car_forward(); a.rule = 2; }
      else if (LFSensor[1] === 0 && LFSensor[3] === 1) { car_turn_right(); a.rule = 3; }
      else if (LFSensor[1] === 1 && LFSensor[3] === 0) { car_turn_left(); a.rule = 4; }
      else if (LFSensor[0] === 0 && LFSensor[4] === 1) { car_turn_sharp_right(); a.rule = 5; }
      else if (LFSensor[0] === 1 && LFSensor[4] === 0) { car_turn_sharp_left(); a.rule = 6; }
      a.decisions++;
      yield PASS;
    }
  }

  // line-follower-final.ino, the final code: the same five sensors, now with the position of the line and a memory.
  const FINAL = { period: 0.005, kp: 30, kd: 3.5, filter: 0.1, lost: 7 };
  function* final(a, base, tune = FINAL) {
    const SENSOR = [A4, A1, A0, A2, A3];         // from left to right
    const WEIGHT = [4, 2, 0, -2, -4];
    let position = 0;                            // of the line, from -4 (right) to 4 (left)
    let slope = 0;
    const drive = (enable, forward, backward, speed) => {
      a.digitalWrite(forward, speed >= 0 ? HIGH : LOW);
      a.digitalWrite(backward, speed >= 0 ? LOW : HIGH);
      a.analogWrite(enable, Math.min(255, Math.trunc(Math.abs(speed))));
    };
    while (true) {
      let sum = 0;
      let count = 0;
      SENSOR.forEach((pin, i) => {
        if (a.digitalRead(pin) === HIGH) {
          sum += WEIGHT[i];
          count++;
        }
      });
      const before = position;
      a.rule = 0;
      if (count === 0) {                         // line lost: turn to the side where it was
        if (position > 0) position = tune.lost;
        else if (position < 0) position = -tune.lost;
        a.rule = 1;
      } else if (count < 4) position = sum / count;
      else a.rule = 2;                           // four or five sensors: a crossing, keep the direction
      slope += tune.filter * ((position - before) / tune.period - slope);
      const turn = tune.kp * position + tune.kd * slope;
      drive(9, 2, 3, base + turn);
      drive(10, 4, 5, base - turn);
      a.decisions++;
      yield tune.period;
    }
  }

  const PROGRAMS = {
    trial1: { run: trial1, base: 100, bar: false, sensors: ["LEFT", "RIGHT"] },
    trial2: { run: trial2, base: 60, bar: true, sensors: [11, 8, 7, 6] },
    trial3: { run: trial3, base: 70, bar: false, sensors: [A1, A0, A2] },
    trial4: { run: trial4, base: 55, bar: false, sensors: [A4, A1, A0, A2, A3] },
    final: { run: final, base: 150, bar: false, sensors: [A4, A1, A0, A2, A3] },
  };

  // ------------------------------------------------------------------ one run on a track
  class Run {
    constructor(track, name, options = {}) {
      this.track = track;
      this.name = name;
      this.program = PROGRAMS[name];
      this.options = { base: this.program.base, left: 1, right: 1, offset: 0, tune: undefined, ...options };
      this.angle = track.heading(track.start) + (this.options.angle || 0);
      const [x, y] = track.at(track.start);
      this.x = x - ROBOT.ahead * Math.cos(this.angle) - this.options.offset * Math.sin(this.angle);
      this.y = y - ROBOT.ahead * Math.sin(this.angle) + this.options.offset * Math.cos(this.angle);
      this.leftSpeed = 0;
      this.rightSpeed = 0;
      this.time = 0;
      this.wake = 0;
      this.index = track.start;                  // nearest point of the line
      this.travelled = 0;                        // points of the line since the start
      this.distance = 0;                         // m, from the middle of the sensors to the line
      this.sum = 0;
      this.worst = 0;
      this.outside = 0;                          // s without progress near the line
      this.state = "drives";                     // later "ready" or "lost"
      this.lap = null;
      this.board = new Board(this);
      this.loop = this.program.run(this.board, this.options.base, this.options.tune);
    }

    place(offset) {                              // position of a sensor on the floor
      return [
        this.x + ROBOT.ahead * Math.cos(this.angle) - offset * Math.sin(this.angle),
        this.y + ROBOT.ahead * Math.sin(this.angle) + offset * Math.cos(this.angle),
      ];
    }

    sees(offset) {
      const [x, y] = this.place(offset);
      return this.track.black(x, y, this.program.bar);
    }

    step(dt = 0.001) {
      if (this.state !== "drives") return;
      while (this.wake <= this.time + 1e-9) this.wake = Math.max(this.wake, this.time) + this.loop.next().value;

      const right = this.board.motor(9, 2, 3);
      const left = this.board.motor(10, 4, 5);
      this.rightSpeed = follow(this.rightSpeed, right, this.options.right, dt);
      this.leftSpeed = follow(this.leftSpeed, left, this.options.left, dt);
      const speed = (this.leftSpeed + this.rightSpeed) / 2;
      const most = ROBOT.grip / Math.max(0.05, Math.abs(speed));             // rad/s, limit in a curve
      const turning = (this.rightSpeed - this.leftSpeed) / ROBOT.turning;
      this.angle += Math.max(-most, Math.min(most, turning)) * dt;
      this.x += speed * Math.cos(this.angle) * dt;
      this.y += speed * Math.sin(this.angle) * dt;
      this.time += dt;
      this.watch(dt);
    }

    watch(dt) {                                  // where is the robot on the lap?
      const [x, y] = this.place(0);
      const { count } = this.track;
      const reach = 14;
      let best = Infinity;
      let shift = 0;
      for (let k = -reach; k <= reach; k++) {
        const [u, v] = this.track.at(this.index + k);
        const d = (u - x) ** 2 + (v - y) ** 2;
        if (d < best) {
          best = d;
          shift = k;
        }
      }
      this.index += shift;
      const before = this.travelled;
      this.travelled += shift;
      this.distance = Math.sqrt(best);
      this.sum += this.distance * dt;
      this.worst = Math.max(this.worst, this.distance);
      const far = this.distance > 0.1 || x < 0 || y < 0 || x > FLOOR.width || y > FLOOR.height;
      const still = Math.abs(this.leftSpeed) + Math.abs(this.rightSpeed) < 0.004 && this.time > 0.5;
      this.outside = far || still ? this.outside + dt : 0;
      if (this.program.bar ? still && this.travelled > 0.9 * count : before < count && this.travelled >= count) {
        this.state = "ready";
        this.lap = this.time - (this.program.bar ? this.outside : 0);
      } else if (this.outside > 1.5 || (far && this.distance > 0.35)) this.state = "lost";
      else if (this.time > 240) this.state = "lost";
    }

    get mean() {
      return this.time ? this.sum / this.time : 0;
    }
  }

  function follow(speed, motor, strength, dt) {
    const wanted = motor.direction * strength * ROBOT.perStep * Math.max(0, motor.power - ROBOT.still);
    const change = (wanted - speed) * (1 - Math.exp(-dt / (motor.direction ? ROBOT.lag : ROBOT.brake)));
    return speed + Math.max(-ROBOT.grip * dt, Math.min(ROBOT.grip * dt, change));
  }

  function* driving(track, name, options) {      // a complete lap without a picture, in small parts
    const run = new Run(track, name, options);
    while (run.state === "drives") {
      for (let k = 0; k < 2000 && run.state === "drives"; k++) run.step();
      yield;
    }
    return run;
  }

  function lap(track, name, options) {
    const drive = driving(track, name, options);
    let part = drive.next();
    while (!part.done) part = drive.next();
    return part.value;
  }

  // Every program on one track: its lap as it was, and the fastest base speed at which three different robots finish.
  const ROBOTS = [{}, { right: 0.92 }, { left: 0.92 }];
  const FASTEST = 200;
  function* compare(track, tell = () => {}) {
    const rows = {};
    for (const name of Object.keys(PROGRAMS)) {
      const row = { own: yield* driving(track, name), best: null };
      rows[name] = row;
      tell(rows);
      for (let base = 60; base <= FASTEST; base += 10) {
        let slowest = 0;
        for (const robot of ROBOTS) {
          const run = yield* driving(track, name, { base, ...robot });
          slowest = run.state === "ready" ? Math.max(slowest, run.lap) : Infinity;
          if (slowest === Infinity) break;
        }
        if (slowest < (row.best ? row.best.lap : Infinity)) row.best = { base, lap: slowest };
      }
      row.done = true;
      tell(rows);
    }
    return rows;
  }

  return { FLOOR, LINE_WIDTH, BAR, ROBOT, SENSORS, PROGRAMS, FINAL, Track, Run, track, drawnTrack, lap, compare };
})();
