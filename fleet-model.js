/* Driverless vehicles bring pallets from four production lines to four warehouse docks.
   The model moves in small time steps. Every road has two lanes. Only one vehicle at a time
   may be on a crossing or at a station. */
"use strict";

const FLEET = (() => {
  // ------------------------------------------------------------------ floor plan, in metres
  const PLACES = {
    A: [30, 18], B: [70, 18], C: [110, 18],
    D: [30, 48], E: [70, 48], F: [110, 48],
    L1: [8, 18], L2: [30, 4], L3: [8, 48], L4: [30, 62],
    W1: [132, 18], W2: [110, 4], W3: [132, 48], W4: [110, 62],
    P: [70, 62],
  };
  const ROADS = [
    ["A", "B"], ["B", "C"], ["D", "E"], ["E", "F"], ["A", "D"], ["B", "E"], ["C", "F"],
    ["L1", "A"], ["L2", "A"], ["L3", "D"], ["L4", "D"],
    ["W1", "C"], ["W2", "C"], ["W3", "F"], ["W4", "F"],
    ["P", "E"],
  ];
  const LINES = ["L1", "L2", "L3", "L4"];
  const DOCKS = ["W1", "W2", "W3", "W4"];
  const PARKING = "P";

  const DEFAULTS = {
    vehicles: 6,
    palletsPerHour: 60,        // all four lines together
    peak: 0.5,                 // 15 busy minutes in every hour with 50 % more pallets
    speed: 1.5,                // m/s
    acceleration: 0.4,         // m/s2
    handling: 30,              // s to load or to unload one pallet
    bodyLength: 2.4,           // m
    gap: 1.0,                  // m between two vehicles
    buffer: 4,                 // places for waiting pallets at each line
    runTime: 6.75 * 3600,      // s of driving with 80 % of the battery
    chargeTime: 46 * 60,       // s to charge these 80 % again
    charging: true,
    random: true,
    traffic: true,
    seed: 1,
  };

  // ------------------------------------------------------------------ shortest routes
  const { length: LENGTH, next: NEXT } = shortestRoutes();

  function shortestRoutes() {
    const names = Object.keys(PLACES);
    const length = {};
    const next = {};
    for (const a of names) {
      length[a] = {};
      next[a] = {};
      for (const b of names) length[a][b] = a === b ? 0 : Infinity;
    }
    for (const [a, b] of ROADS) {
      const metres = Math.hypot(PLACES[a][0] - PLACES[b][0], PLACES[a][1] - PLACES[b][1]);
      length[a][b] = metres;
      length[b][a] = metres;
      next[a][b] = b;
      next[b][a] = a;
    }
    for (const via of names) {
      for (const a of names) {
        for (const b of names) {
          const detour = length[a][via] + length[via][b];
          if (detour < length[a][b] - 1e-9) {
            length[a][b] = detour;
            next[a][b] = next[a][via];
          }
        }
      }
    }
    return { length, next };
  }

  // ------------------------------------------------------------------ textbook formula
  // Vehicles needed = work per hour / work that one vehicle can do per hour (Groover)
  function formula(options) {
    const o = { ...DEFAULTS, ...options };
    let loaded = 0;
    let empty = 0;
    for (const line of LINES) {
      for (const dock of DOCKS) {
        loaded += LENGTH[line][dock] / 16;
        empty += LENGTH[dock][line] / 16;
      }
    }
    const startsAndStops = 2 * o.speed / o.acceleration;
    const cycle = 2 * o.handling + (loaded + empty) / o.speed + startsAndStops;
    const available = o.charging ? o.runTime / (o.runTime + o.chargeTime) : 1;
    const exact = (o.palletsPerHour * cycle) / (3600 * available);
    return { loaded, empty, cycle, available, exact, vehicles: Math.ceil(exact - 1e-9) };
  }

  // ------------------------------------------------------------------ simulation
  class Simulation {
    constructor(options = {}) {
      this.options = { ...DEFAULTS, ...options };
      this.time = 0;
      this.randomState = (this.options.seed >>> 0) || 1;
      this.produced = 0;
      this.delivered = 0;
      this.stoppedTime = 0;                // time in which a line had to stop
      this.waits = [];                     // s from "pallet ready" to "pallet on the vehicle"

      this.lanes = {};                     // vehicles on each lane, the first one is in front
      for (const [a, b] of ROADS) {
        this.lanes[a + b] = [];
        this.lanes[b + a] = [];
      }
      this.owner = {};                     // which vehicle has a crossing or a station

      this.waiting = {};
      this.nextPallet = {};
      LINES.forEach((line, i) => {
        this.waiting[line] = [];
        this.nextPallet[line] = this.interval() * (i + 1) / 4;
      });

      this.vehicles = [];
      for (let i = 0; i < this.options.vehicles; i++) this.vehicles.push(this.newVehicle(i));
    }

    newVehicle(i) {
      return {
        id: i + 1,
        place: PARKING,                    // where it stands, or null on a road
        road: null,                        // { from, to, length } while driving
        position: 0,                       // m from the start of the road
        speed: 0,
        target: PARKING,
        order: null,
        loaded: false,
        handlingLeft: 0,
        leaving: null,                     // place that it still blocks with its rear
        battery: 0.55 + 0.4 * ((i * 0.618) % 1),
        mustCharge: false,
        state: "parked",
        timeIn: {},
      };
    }

    // Random number from 0 to 1. The same seed gives the same shift (mulberry32).
    random() {
      this.randomState = (this.randomState + 0x6D2B79F5) | 0;
      let t = this.randomState;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    }

    // ---------------------------------------------------------------- production lines
    palletRate() {                         // pallets per second from one line
      const { palletsPerHour, peak } = this.options;
      const average = palletsPerHour / 3600 / LINES.length;
      const minute = (this.time % 3600) / 60;
      const busy = minute >= 20 && minute < 35;
      return average * (busy ? 1 + peak : 1 - peak / 3);
    }

    interval() {                           // time to the next pallet, varies by about 50 %
      const mean = 1 / this.palletRate();
      if (!this.options.random) return mean;
      let sum = 0;
      for (let i = 0; i < 4; i++) sum -= Math.log(1 - this.random());
      return mean * sum / 4;
    }

    produce(dt) {
      for (const line of LINES) {
        if (this.waiting[line].length >= this.options.buffer) {
          this.stoppedTime += dt;          // no place for the next pallet: the line stops
          continue;
        }
        this.nextPallet[line] -= dt;
        if (this.nextPallet[line] <= 0) {
          this.waiting[line].push({ line, ready: this.time, taken: false });
          this.produced++;
          this.nextPallet[line] += this.interval();
        }
      }
    }

    // ---------------------------------------------------------------- fleet manager
    // The oldest pallet comes first. The nearest free vehicle gets it.
    dispatch() {
      const free = this.vehicles.filter((v) => !v.order && !v.mustCharge);
      if (!free.length) return;
      const orders = LINES.flatMap((line) => this.waiting[line]).filter((order) => !order.taken);
      orders.sort((a, b) => a.ready - b.ready);
      for (const order of orders) {
        if (!free.length) return;
        let nearest = 0;
        for (let i = 1; i < free.length; i++) {
          if (this.distanceTo(free[i], order.line) < this.distanceTo(free[nearest], order.line)) nearest = i;
        }
        const vehicle = free.splice(nearest, 1)[0];
        order.taken = true;
        vehicle.order = order;
        vehicle.target = order.line;
      }
    }

    distanceTo(vehicle, place) {
      if (!vehicle.road) return LENGTH[vehicle.place][place];
      return vehicle.road.length - vehicle.position + LENGTH[vehicle.road.to][place];
    }

    // ---------------------------------------------------------------- one time step
    step(dt) {
      this.time += dt;
      this.produce(dt);
      this.dispatch();
      for (const vehicle of this.vehicles) {
        if (this.options.charging) this.useBattery(vehicle, dt);
        if (vehicle.road) this.drive(vehicle, dt);
        else this.stand(vehicle, dt);
      }
    }

    note(vehicle, state, dt) {
      vehicle.state = state;
      vehicle.timeIn[state] = (vehicle.timeIn[state] || 0) + dt;
    }

    useBattery(vehicle, dt) {
      const { runTime, chargeTime } = this.options;
      const change = vehicle.place === PARKING ? 0.8 / chargeTime : -0.8 / runTime;
      vehicle.battery = Math.min(1, Math.max(0, vehicle.battery + change * dt));
      if (vehicle.battery < 0.2 && !vehicle.order) vehicle.mustCharge = true;
      if (vehicle.battery > 0.6) vehicle.mustCharge = false;
    }

    stand(vehicle, dt) {
      if (vehicle.place === vehicle.target) {
        if (!vehicle.order) {
          this.note(vehicle, vehicle.mustCharge ? "charging" : "parked", dt);
          return;
        }
        this.note(vehicle, "handling", dt);
        vehicle.handlingLeft -= dt;
        if (vehicle.handlingLeft > 1e-9) return;
        if (vehicle.loaded) this.unload(vehicle);
        else this.load(vehicle);
        return;
      }
      const to = NEXT[vehicle.place][vehicle.target];
      if (this.isBlocked(vehicle.place, to)) this.note(vehicle, "traffic", dt);
      else this.enterRoad(vehicle, vehicle.place, to, 0);
    }

    load(vehicle) {
      const queue = this.waiting[vehicle.order.line];
      queue.splice(queue.indexOf(vehicle.order), 1);
      this.waits.push(this.time - vehicle.order.ready);
      vehicle.loaded = true;
      vehicle.target = DOCKS[Math.floor(this.random() * DOCKS.length)];
    }

    unload(vehicle) {
      vehicle.loaded = false;
      vehicle.order = null;
      vehicle.target = PARKING;
      this.delivered++;
      this.dispatch();                     // perhaps there is a new order already
    }

    // ---------------------------------------------------------------- driving
    isBlocked(from, to) {                  // no room at the start of the next road?
      const { traffic, bodyLength, gap } = this.options;
      const lane = this.lanes[from + to];
      const last = lane[lane.length - 1];
      return Boolean(traffic && last && last.position < bodyLength + gap + 0.5);
    }

    enterRoad(vehicle, from, to, position) {
      vehicle.road = { from, to, length: LENGTH[from][to] };
      vehicle.place = null;
      vehicle.position = position;
      vehicle.leaving = from;
      this.lanes[from + to].push(vehicle);
    }

    // A vehicle must reserve the crossing or station ahead before it drives in.
    mayEnter(vehicle, isFirst, left, dt) {
      const { traffic, acceleration } = this.options;
      const to = vehicle.road.to;
      if (!traffic || to === PARKING || this.owner[to] === vehicle) return true;
      if (!isFirst || this.owner[to]) return false;
      const brakingDistance = vehicle.speed ** 2 / (2 * acceleration);
      if (left > brakingDistance + 1.5 + 2 * vehicle.speed * dt) return false;
      if (to !== vehicle.target && this.isBlocked(to, NEXT[to][vehicle.target])) return false;
      this.owner[to] = vehicle;
      return true;
    }

    drive(vehicle, dt) {
      const { speed, acceleration, bodyLength, gap, traffic } = this.options;
      const { from, to, length } = vehicle.road;
      const lane = this.lanes[from + to];
      const index = lane.indexOf(vehicle);
      const left = length - vehicle.position;
      const passes = to !== vehicle.target && to !== PARKING;

      if (vehicle.leaving && vehicle.position > bodyLength) {
        if (this.owner[vehicle.leaving] === vehicle) this.owner[vehicle.leaving] = null;
        vehicle.leaving = null;
      }

      // How far may it drive? Up to the vehicle ahead, the crossing or the target.
      const mayEnter = this.mayEnter(vehicle, index === 0, left, dt);
      let room = Infinity;
      if (traffic && index > 0) room = lane[index - 1].position - bodyLength - gap - vehicle.position;
      if (!mayEnter) room = Math.min(room, left - 0.4);
      else if (!passes) room = Math.min(room, left);

      const safeSpeed = Math.sqrt(2 * acceleration * Math.max(0, room));
      vehicle.speed = Math.min(speed, vehicle.speed + acceleration * dt, safeSpeed);
      vehicle.position += vehicle.speed * dt;

      const heldUp = vehicle.speed < 0.05 && left > 0.3;
      this.note(vehicle, heldUp ? "traffic" : vehicle.loaded ? "loaded" : "empty", dt);

      if (mayEnter && vehicle.position >= length - 0.05) this.arrive(vehicle, lane, index, passes);
    }

    arrive(vehicle, lane, index, passes) {
      const { to, length } = vehicle.road;
      lane.splice(index, 1);
      if (passes) {                        // straight on to the next road
        const carriedOver = Math.max(0, vehicle.position - length);
        this.enterRoad(vehicle, to, NEXT[to][vehicle.target], carriedOver);
        return;
      }
      vehicle.place = to;
      vehicle.road = null;
      vehicle.position = 0;
      vehicle.speed = 0;
      vehicle.leaving = null;
      vehicle.handlingLeft = this.options.handling;
    }

    // ---------------------------------------------------------------- results
    result() {
      const sorted = [...this.waits].sort((a, b) => a - b);
      const share = {};
      let total = 0;
      for (const vehicle of this.vehicles) {
        for (const [state, seconds] of Object.entries(vehicle.timeIn)) {
          share[state] = (share[state] || 0) + seconds;
          total += seconds;
        }
      }
      for (const state of Object.keys(share)) share[state] /= total;
      return {
        hours: this.time / 3600,
        produced: this.produced,
        delivered: this.delivered,
        meanWait: sorted.length ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 0,
        wait95: sorted.length ? sorted[Math.floor(0.95 * (sorted.length - 1))] : 0,
        stopped: this.stoppedTime / (this.time * LINES.length),
        share,
      };
    }
  }

  // Some hours of work in small parts: a page can go on drawing between two of them
  function* runInParts(options, hours, dt = 0.25) {
    const simulation = new Simulation(options);
    const steps = Math.round(hours * 3600 / dt);
    for (let i = 0; i < steps; i++) {
      simulation.step(dt);
      if (i % 500 === 499) yield;
    }
    return simulation.result();
  }

  function run(...options) {
    const work = runInParts(...options);
    let part = work.next();
    while (!part.done) part = work.next();
    return part.value;
  }

  return { PLACES, ROADS, LINES, DOCKS, PARKING, LENGTH, NEXT, DEFAULTS, formula, Simulation, run, runInParts };
})();

if (typeof module !== "undefined") module.exports = FLEET;
