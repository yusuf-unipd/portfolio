/* The packing station that the PLC controls: a belt with parts, a pneumatic gripper and a belt with boxes.
   Lengths in metres, times in seconds. The machine only knows the outputs of the PLC and gives back sensors. */
"use strict";

const MACHINE = (() => {
  const M = {
    pickX: 0.95, boxX: 1.55,                           // positions of the gripper
    strokePick: 0.25, strokeBox: 0.45,                 // the way down is longer above the box
    slideSpeed: 1.0, liftSpeed: 1.0,                   // m/s
    partSpeed: 0.35, boxSpeed: 0.55,                   // m/s
    partSize: 0.1, boxSize: 0.34, partsPerBox: 4,
    vacuumTime: 0.22,                                  // s until the vacuum holds a part
    releaseTime: 0.08,
  };

  class Station {
    constructor(seed = 1) {
      this.randomState = (seed >>> 0) || 1;
      this.time = 0;
      this.parts = [0.05, 0.35, 0.65].map((x) => ({ x }));       // front edge of each part on the belt
      this.boxes = [{ x: M.boxX, content: 0 }, { x: M.boxX - 0.75, content: 0 }];
      this.slide = 0;                                  // 0 = pick position, 1 = box position
      this.lift = 0;                                   // 0 = up, 1 = down
      this.vacuum = 0;                                 // 0 to 1
      this.holding = false;
      this.falling = null;                             // a lost part on its way to the floor
      this.packed = 0;
      this.fullBoxes = 0;
      this.lost = 0;
      this.wrongBoxes = 0;                             // boxes that left without exactly four parts
      this.crash = null;
      this.faults = { noParts: false, noBoxes: false, leak: false, doorOpen: false, emergency: false };
      this.nextPart = 0.5;
    }

    random() {
      this.randomState = (this.randomState + 0x6D2B79F5) | 0;
      let t = this.randomState;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    // ---------------------------------------------------------------- sensors
    boxInPlace() {
      return this.boxes.find((box) => Math.abs(box.x - M.boxX) < 0.012) || null;
    }

    partAtStop() {
      return this.parts.length > 0 && this.parts[0].x > M.pickX - 0.004;
    }

    sensors() {
      return {
        EStopOk: !this.faults.emergency,
        DoorClosed: !this.faults.doorOpen,
        PartAtStop: this.partAtStop(),
        BoxInPlace: Boolean(this.boxInPlace()),
        AtPick: this.slide < 0.01,
        AtBox: this.slide > 0.99,
        GripperUp: this.lift < 0.01,
        GripperDown: this.lift > 0.99,
        VacuumOk: this.vacuum > 0.8,
      };
    }

    // ---------------------------------------------------------------- one small time step
    step(outputs, dt) {
      this.time += dt;
      this.moveParts(outputs, dt);
      this.moveBoxes(outputs, dt);
      if (outputs.Air) this.moveGripper(outputs, dt);  // without air the cylinders stay where they are
      this.updateVacuum(outputs, dt);
      if (this.falling) {
        const { box } = this.falling;
        this.falling.y -= 2.5 * dt;
        if (box && this.falling.y < 0.2) {             // it lands in the box
          this.putIn(box);
          this.falling = null;
        } else if (this.falling.y < -0.2) this.falling = null;
      }
    }

    moveParts(outputs, dt) {
      if (outputs.PartBelt) {
        let limit = M.pickX;
        for (const part of this.parts) {
          part.x = Math.max(part.x, Math.min(limit, part.x + M.partSpeed * dt));
          limit = part.x - M.partSize - 0.02;
        }
      }
      this.nextPart -= dt;
      const last = this.parts[this.parts.length - 1];
      if (this.nextPart <= 0 && !this.faults.noParts && (!last || last.x > M.partSize + 0.03)) {
        this.parts.push({ x: 0 });
        this.nextPart = 0.8 + 0.5 * this.random();
      }
    }

    moveBoxes(outputs, dt) {
      if (outputs.BoxBelt) {
        for (const box of this.boxes) box.x += M.boxSpeed * dt;
        if (this.lift > 0.3 && this.slide > 0.6) this.collide("The box belt moved while the gripper was in the box.");
      }
      for (const box of this.boxes) {
        if (!box.left && box.x > M.boxX + 0.05) {
          box.left = true;
          if (box.content !== M.partsPerBox) this.wrongBoxes++;
        }
      }
      this.boxes = this.boxes.filter((box) => box.x < 2.6);
      const last = this.boxes[this.boxes.length - 1];
      if (!this.faults.noBoxes && (!last || last.x > M.boxX - 0.03)) this.boxes.push({ x: (last ? last.x : M.boxX) - 0.75, content: 0 });
    }

    moveGripper(outputs, dt) {
      const goal = (now, target, speed) => (target > now ? Math.min(target, now + speed * dt) : Math.max(target, now - speed * dt));
      const slide = goal(this.slide, outputs.MoveToBox ? 1 : 0, M.slideSpeed / (M.boxX - M.pickX));
      if (slide !== this.slide && this.lift > 0.25) {
        this.collide("The gripper moved sideways while it was down.");
        return;
      }
      this.slide = slide;
      this.lift = goal(this.lift, outputs.MoveDown ? 1 : 0, M.liftSpeed / this.stroke());
    }

    stroke() {
      return this.slide < 0.5 ? M.strokePick : M.strokeBox;
    }

    updateVacuum(outputs, dt) {
      const box = this.boxInPlace();
      const touching = this.holding || (this.lift > 0.95 && this.slide < 0.02 && this.partAtStop());
      const highest = this.faults.leak ? 0.45 : 1;
      if (outputs.Vacuum && touching) this.vacuum = Math.min(highest, this.vacuum + dt / M.vacuumTime);
      else this.vacuum = Math.max(0, this.vacuum - dt / M.releaseTime);
      if (this.holding && this.vacuum > highest) this.vacuum = highest;

      if (!this.holding && this.vacuum > 0.6 && this.partAtStop() && this.lift > 0.95 && this.slide < 0.02) {
        this.holding = true;                           // the part belongs to the gripper now
        this.parts.shift();
      }
      if (this.holding && this.vacuum < 0.5) {         // the part comes off
        this.holding = false;
        const above = this.slide > 0.99 && box && box.content < M.partsPerBox ? box : null;
        if (above && this.lift > 0.9) this.putIn(above);
        else {
          if (!above) this.lost++;
          this.falling = { x: M.pickX + this.slide * (M.boxX - M.pickX), y: 0.67 - this.lift * this.stroke(), box: above };
        }
      }
    }

    putIn(box) {
      box.content++;
      this.packed++;
      if (box.content === M.partsPerBox) this.fullBoxes++;
    }

    collide(text) {
      if (!this.crash) this.crash = text;
    }
  }

  // ------------------------------------------------------------------ PLC and machine together
  class Plant {
    constructor(program, seed) {
      this.plc = PLC.compile(program);
      this.station = new Station(seed);
      this.buttons = { StartButton: false, StopButton: false, ResetButton: false };
      this.outputs = {};
      this.cycle = 0.01;                               // s, one PLC cycle
      this.timeIn = {};
    }

    get state() {
      return this.plc.get("State");
    }

    run(seconds) {
      const cycles = Math.round(seconds / this.cycle);
      for (let i = 0; i < cycles; i++) {
        this.outputs = this.plc.scan({ ...this.station.sensors(), ...this.buttons }, this.cycle * 1000);
        this.station.step(this.outputs, this.cycle);
        this.timeIn[this.state] = (this.timeIn[this.state] || 0) + this.cycle;
      }
    }

    press(button, seconds = 0.1) {
      this.buttons[button] = true;
      this.run(seconds);
      this.buttons[button] = false;
      this.run(0.02);
    }

    start() {                                          // Reset, wait for the home position, Start
      this.press("ResetButton");
      this.run(4);
      this.press("StartButton");
      this.run(1.5);
    }
  }

  // ------------------------------------------------------------------ acceptance tests
  const STATE = { CLEARING: 1, STOPPED: 2, STARTING: 3, IDLE: 4, SUSPENDED: 5, EXECUTE: 6, STOPPING: 7, ABORTING: 8, ABORTED: 9, HOLDING: 10, HELD: 11, UNHOLDING: 12, RESETTING: 15 };
  const moving = (o) => o.PartBelt || o.BoxBelt || o.Air;

  // A fault comes and goes, then the operator brings the machine back with Reset and Start
  function interrupt(plant, fault) {
    const { station } = plant;
    station.faults[fault] = true;
    plant.run(0.4 + 2 * station.random());
    station.faults[fault] = false;
    for (let k = 0; k < 40 && plant.state !== STATE.EXECUTE; k++) {
      plant.press(plant.state === STATE.IDLE ? "StartButton" : "ResetButton");
      plant.run(0.4);
    }
  }

  function interruptOften(plant, expect, fault, times) {
    plant.start();
    for (let k = 0; k < times; k++) {
      plant.run(2 + 5 * plant.station.random());
      interrupt(plant, fault);
    }
    expect(plant.station.wrongBoxes === 0, `${plant.station.wrongBoxes} boxes with a wrong number of parts`);
    expect(plant.station.packed > times / 2, "almost nothing was packed");
  }

  const TESTS = [
    ["Packs at least 17 parts in 60 seconds and loses none", (plant, expect) => {
      plant.start();
      const before = plant.station.packed;
      plant.run(60);
      expect(plant.station.packed - before >= 17, `only ${plant.station.packed - before} parts`);
      expect(plant.station.lost === 0, `${plant.station.lost} parts lost`);
    }],
    ["Does not start without the Start button", (plant, expect) => {
      plant.press("ResetButton");
      plant.run(20);
      expect(plant.state === STATE.IDLE, "not in Idle");
      expect(plant.station.packed === 0, "it started alone");
    }],
    ["Stop: finishes the part in the gripper, then stands still", (plant, expect) => {
      plant.start();
      plant.run(7.3);
      plant.press("StopButton");
      plant.run(6);
      expect(plant.state === STATE.STOPPED, "not in Stopped");
      expect(!moving(plant.outputs), "something still moves");
      expect(plant.station.lost === 0 && !plant.station.holding, "a part was not finished");
    }],
    ["Emergency stop: belts and air are off in the next cycle, at any moment", (plant, expect) => {
      plant.start();
      for (let k = 0; k < 40; k++) {
        plant.run(0.37);
        plant.station.faults.emergency = true;
        plant.run(0.01);
        expect(!moving(plant.outputs), "still moving");
        plant.run(0.5);
        plant.station.faults.emergency = false;
        plant.press("ResetButton");
        plant.run(0.2);
        plant.start();
      }
    }],
    ["No restart when the emergency stop is released", (plant, expect) => {
      plant.start();
      plant.run(3);
      plant.station.faults.emergency = true;
      plant.run(1);
      plant.station.faults.emergency = false;
      plant.run(5);
      plant.press("StartButton");
      plant.run(3);
      expect(!moving(plant.outputs), "it moved without a reset");
    }],
    ["Open door: the machine stands still", (plant, expect) => {
      plant.start();
      plant.run(4);
      plant.station.faults.doorOpen = true;
      plant.run(0.01);
      expect(!moving(plant.outputs), "still moving");
      plant.run(10);
      expect(plant.state === STATE.ABORTED, "not in Aborted");
    }],
    ["Vacuum leak: holds with an alarm within 3 seconds and goes on after a reset", (plant, expect) => {
      plant.start();
      plant.run(1);
      plant.station.faults.leak = true;
      plant.run(6);
      expect(plant.state === STATE.HELD, "not in Held");
      expect(plant.plc.get("Alarm") !== 0, "no alarm");
      plant.station.faults.leak = false;
      const before = plant.station.packed;
      plant.press("ResetButton");
      plant.run(15);
      expect(plant.station.packed > before + 2, "it does not go on");
    }],
    ["No parts: waits and goes on alone", (plant, expect) => {
      plant.start();
      plant.station.faults.noParts = true;
      plant.run(25);
      expect(plant.state === STATE.SUSPENDED, "not in Suspended");
      const before = plant.station.packed;
      plant.station.faults.noParts = false;
      plant.run(20);
      expect(plant.station.packed > before + 2, "it does not go on");
    }],
    ["No empty box: puts nothing on the belt and goes on alone", (plant, expect) => {
      plant.start();
      plant.station.faults.noBoxes = true;
      plant.run(40);
      expect(plant.state === STATE.SUSPENDED, "not in Suspended");
      expect(plant.station.lost === 0, "parts lost");
      const before = plant.station.packed;
      plant.station.faults.noBoxes = false;
      plant.run(20);
      expect(plant.station.packed > before + 2, "it does not go on");
    }],
    ["A blocked Start button does not start the machine again", (plant, expect) => {
      plant.start();
      plant.buttons.StartButton = true;
      plant.run(2);
      plant.station.faults.doorOpen = true;
      plant.run(1);
      plant.station.faults.doorOpen = false;
      plant.press("ResetButton");
      plant.run(0.5);
      plant.press("ResetButton");
      plant.run(10);
      expect(plant.state === STATE.IDLE, "it started again");
    }],
    ["The gripper never moves sideways while it is down", (plant, expect) => {
      plant.start();
      plant.run(90);
      expect(!plant.station.crash, plant.station.crash);
    }],
    ["20 minutes with random buttons and faults: no crash, no movement with an open door", (plant, expect) => {
      const station = plant.station;
      const names = Object.keys(station.faults);
      for (let k = 0; k < 1200; k++) {
        const dice = station.random();
        if (dice < 0.05) station.faults[names[Math.floor(station.random() * names.length)]] = true;
        else if (dice < 0.17) for (const name of names) station.faults[name] = false;
        else if (dice < 0.37) plant.press("ResetButton", 0.05);
        else if (dice < 0.52) plant.press("StartButton", 0.05);
        else if (dice < 0.55) plant.press("StopButton", 0.05);
        plant.run(1);
        const unsafe = station.faults.doorOpen || station.faults.emergency;
        expect(!(unsafe && moving(plant.outputs)), "moved with an open door");
        expect(!station.crash, station.crash);
      }
      expect(station.packed > 40, "almost nothing was packed");
      expect(station.wrongBoxes === 0, `${station.wrongBoxes} boxes with a wrong number of parts`);
    }],
    ["100 emergency stops in the middle of the work: no part is lost, every box gets four parts", (plant, expect) => {
      interruptOften(plant, expect, "emergency", 100);
      expect(plant.station.lost === 0, `${plant.station.lost} parts lost`);
    }],
    ["60 vacuum leaks in the middle of the work: every box still gets four parts", (plant, expect) => {
      interruptOften(plant, expect, "leak", 60);
    }],
    ["Stop works in every state: while it resets, while it starts and while it waits for a box", (plant, expect) => {
      const stops = (where) => {
        plant.press("StopButton");
        plant.run(5);
        expect(plant.state === STATE.STOPPED && !moving(plant.outputs), `it does not stop while it ${where}`);
      };
      plant.start();
      plant.run(2.4);
      plant.station.faults.emergency = true;
      plant.run(0.1);
      plant.station.faults.emergency = false;
      plant.press("ResetButton");
      plant.press("ResetButton", 0.03);
      stops("resets");
      plant.press("ResetButton");
      plant.run(4);
      plant.press("StartButton");
      plant.run(0.3);
      stops("starts");
      plant.start();
      plant.station.faults.noBoxes = true;
      plant.run(40);
      stops("waits for a box");
    }],
  ];

  function runTest(program, index) {
    const [name, test] = TESTS[index];
    const problems = [];
    const plant = new Plant(program, index + 1);
    try {
      test(plant, (fine, text) => { if (!fine && !problems.length) problems.push(text); });
    } catch (error) {
      problems.push(error.message);
    }
    return { name, passed: problems.length === 0, problem: problems[0] || "", seconds: plant.station.time };
  }

  function runTests(program) {
    return TESTS.map((test, index) => runTest(program, index));
  }

  // Parts per minute without any fault
  function speedTest(program) {
    const plant = new Plant(program, 3);
    plant.start();
    plant.run(10);
    const before = plant.station.packed;
    plant.run(120);
    return (plant.station.packed - before) / 2;
  }

  return { M, STATE, TESTS, Station, Plant, runTest, runTests, speedTest };
})();

if (typeof module !== "undefined") module.exports = MACHINE;
