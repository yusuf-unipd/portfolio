/* Drawing and controls of the live fleet simulation. The model is in fleet-model.js. */
"use strict";

(() => {
  const { PLACES, ROADS, LINES, DOCKS, PARKING, NEXT } = FLEET;
  const $ = (id) => document.getElementById(id);
  const COLOUR = {
    ink: "#122d46", soft: "#5b7083", accent: "#00706b", line: "#c9d6dc", road: "#dde7ea",
    red: "#b03a2e", pallet: "#d9b36a", palletEdge: "#9a7a35", rest: "#9fb0ba", white: "#ffffff",
  };
  const FONT = '"Segoe UI", system-ui, sans-serif';
  const TIMES = [1, 10, 30, 100];
  const TIME_NAMES = ["real time", "10 times faster", "30 times faster", "100 times faster"];

  const WARM_UP = 18;                      // minutes of the shift that are over when the page opens

  // Goal for the right fleet size
  const GOAL_WAIT = 180;                   // s, for 19 of 20 pallets
  const GOAL_STOP = 0.001;                 // share of the time in which a line stands still

  let simulation;
  let running = true;
  let lastFrame = 0;
  let drawn = {};                          // smoothed position of each vehicle on the screen
  let study = null;                        // results of "Find the right fleet size"
  let search = 0;                          // number of the running search, a new one stops the old one

  // ------------------------------------------------------------------ settings
  function settings() {
    return {
      vehicles: Number($("vehicles").value),
      palletsPerHour: Number($("pallets").value),
      peak: Number($("peak").value) / 100,
      speed: Number($("speed").value),
    };
  }

  function showSettings() {
    const o = settings();
    $("vehiclesOut").textContent = o.vehicles;
    $("palletsOut").textContent = o.palletsPerHour;
    $("peakOut").textContent = o.peak ? `${Math.round(100 * o.peak)}% more pallets` : "none, even flow";
    $("speedOut").textContent = `${o.speed.toFixed(1)} m/s`;
    $("fastOut").textContent = TIME_NAMES[Number($("fast").value)];
  }

  function newShift() {
    simulation = new FLEET.Simulation({ ...settings(), seed: 1 + Math.floor(Math.random() * 1e6) });
    for (let i = 0; i < WARM_UP * 60 * 4; i++) simulation.step(0.25);
    drawn = {};
    setRunning(true);
  }

  function setRunning(value) {
    running = value;
    $("pause").textContent = running ? "Pause" : "Go on";
  }

  // ------------------------------------------------------------------ drawing
  function prepare(canvas, ratio, lowest = 210) {
    const density = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.clientWidth || 1080;
    const height = Math.max(lowest, width * ratio);
    if (canvas.width !== Math.round(width * density) || canvas.height !== Math.round(height * density)) {
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
    }
    const g = canvas.getContext("2d");
    g.setTransform(density, 0, 0, density, 0, 0);
    g.clearRect(0, 0, width, height);
    return { g, width, height };
  }

  const MARGIN = { left: 9, right: 9, top: 7, bottom: 8 };      // metres around the floor plan
  const WORLD = { width: 140 + MARGIN.left + MARGIN.right, height: 64 + MARGIN.top + MARGIN.bottom };

  function drawPlan(seconds) {
    const { g, width } = prepare($("plan"), WORLD.height / WORLD.width, 0);
    const scale = width / WORLD.width;
    const X = (x) => (x + MARGIN.left) * scale;
    const Y = (y) => (y + MARGIN.top) * scale;

    g.lineCap = "round";
    for (const pass of [{ colour: COLOUR.road, width: 6.4 * scale, dash: [] }, { colour: COLOUR.white, width: 1, dash: [5, 6] }]) {
      g.strokeStyle = pass.colour;
      g.lineWidth = pass.width;
      g.setLineDash(pass.dash);
      for (const [a, b] of ROADS) {
        g.beginPath();
        g.moveTo(X(PLACES[a][0]), Y(PLACES[a][1]));
        g.lineTo(X(PLACES[b][0]), Y(PLACES[b][1]));
        g.stroke();
      }
    }
    g.setLineDash([]);

    LINES.forEach((line, i) => drawStation(g, scale, X, Y, line, `Line ${i + 1}`));
    DOCKS.forEach((dock, i) => drawStation(g, scale, X, Y, dock, `Dock ${i + 1}`));
    drawParking(g, scale, X, Y);
    for (const vehicle of simulation.vehicles) drawVehicle(g, scale, X, Y, vehicle, seconds);
  }

  function drawStation(g, scale, X, Y, place, name) {
    const [x, y] = PLACES[place];
    const upright = place === "L2" || place === "L4" || place === "W2" || place === "W4";
    const side = upright ? Math.sign(y - 33) : Math.sign(x - 70);
    const box = upright
      ? { x: x - 9, y: y + side * 2.2 + (side < 0 ? -5.5 : 0), w: 18, h: 5.5 }
      : { x: x + side * 2.2 + (side < 0 ? -9.5 : 0), y: y - 7, w: 9.5, h: 14 };
    const waiting = simulation.waiting[place];
    const stopped = waiting && waiting.length >= simulation.options.buffer;

    g.fillStyle = stopped ? COLOUR.red : COLOUR.ink;
    g.beginPath();
    g.roundRect(X(box.x), Y(box.y), box.w * scale, box.h * scale, 4);
    g.fill();
    g.fillStyle = COLOUR.white;
    g.font = `600 ${Math.max(9, Math.min(14, 2.3 * scale))}px ${FONT}`;
    g.textAlign = "center";
    g.textBaseline = "middle";
    if (upright || scale > 5.2) g.fillText(name, X(box.x + box.w / 2), Y(box.y + box.h / 2));
    else {
      const [word, number] = name.split(" ");
      g.fillText(word, X(box.x + box.w / 2), Y(box.y + box.h / 2) - 6);
      g.fillText(number, X(box.x + box.w / 2), Y(box.y + box.h / 2) + 6);
    }

    if (!waiting) return;
    const size = Math.max(5, 2.2 * scale);
    waiting.forEach((pallet, i) => {       // pallets stand beside the road
      const px = upright ? X(x + 4.6) + (i % 2) * (size + 2) : X(x - 1) + i * (size + 2);
      const py = upright ? Y(y + (side < 0 ? -0.6 : -2)) + Math.floor(i / 2) * (size + 2) : Y(y + 4);
      drawPallet(g, px, py, size);
    });
  }

  function drawPallet(g, x, y, size) {
    g.fillStyle = COLOUR.pallet;
    g.strokeStyle = COLOUR.palletEdge;
    g.lineWidth = 1;
    g.fillRect(x, y, size, size);
    g.strokeRect(x, y, size, size);
  }

  function drawParking(g, scale, X, Y) {
    const [x, y] = PLACES[PARKING];
    g.fillStyle = COLOUR.white;
    g.strokeStyle = COLOUR.line;
    g.lineWidth = 1.5;
    g.beginPath();
    g.roundRect(X(x - 18), Y(y - 3), 36 * scale, 11 * scale, 5);
    g.fill();
    g.stroke();
    g.fillStyle = COLOUR.soft;
    g.font = `${Math.max(9, Math.min(13, 2.2 * scale))}px ${FONT}`;
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    g.fillText("Parking and charging", X(x), Y(y + 7));
  }

  function wantedPosition(vehicle) {
    if (vehicle.place === PARKING) {
      const column = (vehicle.id - 1) % 7;
      const row = Math.floor((vehicle.id - 1) / 7);
      return { x: PLACES.P[0] + (column - 3) * 4.6, y: PLACES.P[1] - 0.6 + row * 3.4, angle: 0 };
    }
    if (vehicle.place) {                   // at a line or a dock, facing it
      const [x, y] = PLACES[vehicle.place];
      const crossing = PLACES[NEXT[vehicle.place][PARKING]];
      return { x, y, angle: Math.atan2(y - crossing[1], x - crossing[0]) };
    }
    const { from, to, length } = vehicle.road;
    const dx = (PLACES[to][0] - PLACES[from][0]) / length;
    const dy = (PLACES[to][1] - PLACES[from][1]) / length;
    return {                               // vehicles keep to the right
      x: PLACES[from][0] + dx * vehicle.position - dy * 1.6,
      y: PLACES[from][1] + dy * vehicle.position + dx * 1.6,
      angle: Math.atan2(dy, dx),
    };
  }

  function drawVehicle(g, scale, X, Y, vehicle, seconds) {
    const wanted = wantedPosition(vehicle);
    const now = drawn[vehicle.id] || (drawn[vehicle.id] = { ...wanted });
    const share = 1 - Math.exp(-2.5 * seconds);
    now.x += (wanted.x - now.x) * share;
    now.y += (wanted.y - now.y) * share;
    now.angle = wanted.angle;

    const long = Math.max(11, 3.2 * scale);
    const wide = Math.max(7, 2.1 * scale);
    const resting = vehicle.place === PARKING && !vehicle.order;
    g.save();
    g.translate(X(now.x), Y(now.y));
    g.rotate(now.angle);
    g.fillStyle = vehicle.loaded ? COLOUR.accent : resting ? COLOUR.rest : COLOUR.white;
    g.strokeStyle = vehicle.loaded ? COLOUR.accent : resting ? COLOUR.rest : COLOUR.ink;
    g.lineWidth = 1.6;
    g.beginPath();
    g.roundRect(-long / 2, -wide / 2, long, wide, 2.5);
    g.fill();
    g.stroke();
    if (vehicle.loaded) drawPallet(g, -wide * 0.32, -wide * 0.32, wide * 0.64);
    g.restore();
  }

  // ------------------------------------------------------------------ chart
  function drawChart() {
    const { g, width, height } = prepare($("chart"), 0.29);
    const left = 44;
    const right = 14;
    const top = 26;
    const bottom = 44;
    const highest = 8;                     // minutes
    const Y = (minutes) => top + (1 - Math.min(minutes, highest) / highest) * (height - top - bottom);

    g.font = `13px ${FONT}`;
    g.textBaseline = "middle";
    for (const minutes of [0, 2, 4, 6, 8]) {
      g.strokeStyle = COLOUR.line;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(left, Y(minutes));
      g.lineTo(width - right, Y(minutes));
      g.stroke();
      g.fillStyle = COLOUR.soft;
      g.textAlign = "right";
      g.fillText(minutes, left - 8, Y(minutes));
    }

    const slot = (width - left - right) / study.sizes.length;
    study.sizes.forEach((size, i) => {
      const middle = left + (i + 0.5) * slot;
      const bar = Math.min(64, slot * 0.6);
      const row = study.rows[size];
      g.textAlign = "center";
      g.fillStyle = COLOUR.ink;
      g.font = `600 14px ${FONT}`;
      g.fillText(size, middle, height - bottom + 14);
      g.font = `12.5px ${FONT}`;
      g.fillStyle = COLOUR.soft;
      if (size === study.formula) g.fillText("formula", middle, height - bottom + 31);
      if (!row) return;
      const minutes = row.wait95 / 60;
      const label = minutes > highest ? `> ${highest}` : minutes.toFixed(1);
      g.fillStyle = row.good ? COLOUR.accent : COLOUR.red;
      g.fillRect(middle - bar / 2, Y(minutes), bar, Y(0) - Y(minutes));
      g.fillStyle = COLOUR.white;
      g.font = `600 14px ${FONT}`;
      g.fillText(label, middle, Y(minutes) + 13);
    });
    g.fillStyle = COLOUR.soft;
    g.font = `13px ${FONT}`;
    g.textAlign = "left";
    g.fillText("minutes", left, 11);
    g.textAlign = "right";
    g.fillText("number of vehicles", width - right, height - bottom + 31);

    g.strokeStyle = COLOUR.ink;
    g.setLineDash([6, 5]);
    g.lineWidth = 1.3;
    g.beginPath();
    g.moveTo(left, Y(GOAL_WAIT / 60));
    g.lineTo(width - right, Y(GOAL_WAIT / 60));
    g.stroke();
    g.setLineDash([]);
  }

  function chartText() {
    const { settings: o, best, formula } = study;
    const load = `${o.palletsPerHour} pallets per hour`;
    const goal = "Red: more than 3 minutes, or a line had to stop. The dashed line is my goal of 3 minutes.";
    const answer = best
      ? `The formula says ${formula}, the simulation ${best}.`
      : `The formula says ${formula}. The goal is not reached with the sizes shown here.`;
    return `Time in which 19 of 20 pallets are picked up, for different fleets and ${load}. ${answer} ${goal}`;
  }

  // ------------------------------------------------------------------ the right fleet size
  // Every fleet runs three shifts of eight hours. The work is cut into small pieces, so that
  // the page stays alive.
  function findFleet() {
    const number = ++search;
    const o = settings();
    const formula = FLEET.formula(o).vehicles;
    const first = Math.max(1, formula - 1);
    study = { settings: o, formula, sizes: Array.from({ length: 7 }, (_, i) => first + i), rows: {}, best: null };
    const jobs = [];
    for (const vehicles of study.sizes) for (const seed of [1, 2, 3]) jobs.push({ vehicles, seed });
    const runs = {};
    $("find").disabled = true;

    function next() {
      if (number !== search) return;
      const job = jobs.shift();
      if (!job) {
        $("find").disabled = false;
        $("chartText").textContent = chartText();
        return;
      }
      $("chartText").textContent = `Testing ${job.vehicles} vehicles for three shifts.`;
      const list = runs[job.vehicles] || (runs[job.vehicles] = []);
      list.push(FLEET.run({ ...o, ...job }, 8));
      if (list.length === 3) {
        const row = average(list);
        study.rows[job.vehicles] = row;
        if (row.good && !study.best) study.best = job.vehicles;
        drawChart();
      }
      setTimeout(next, 15);
    }
    drawChart();
    setTimeout(next, 15);
  }

  function average(list) {
    const mean = (key) => list.reduce((sum, run) => sum + run[key], 0) / list.length;
    const row = { wait95: mean("wait95"), stopped: mean("stopped") };
    row.good = row.wait95 <= GOAL_WAIT && row.stopped < GOAL_STOP;
    return row;
  }

  // Saved result for the first view, made with the same function
  const SAVED = { 6: [576, 0.0679], 7: [364, 0.0112], 8: [258, 0.0021], 9: [168, 0.0001], 10: [118, 0], 11: [106, 0], 12: [104, 0] };
  function showSaved() {
    const o = { vehicles: 7, palletsPerHour: 90, peak: 0.5, speed: 1.5 };
    study = { settings: o, formula: FLEET.formula(o).vehicles, sizes: Object.keys(SAVED).map(Number), rows: {}, best: 9 };
    for (const [size, [wait95, stopped]] of Object.entries(SAVED)) {
      study.rows[size] = { wait95, stopped, good: wait95 <= GOAL_WAIT && stopped < GOAL_STOP };
    }
    $("chartText").textContent = chartText();
  }

  // ------------------------------------------------------------------ values and message
  function showValues() {
    const result = simulation.result();
    const minutes = Math.floor(simulation.time / 60);
    $("valTime").textContent = `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")} h`;
    $("valDone").textContent = result.delivered.toLocaleString("en-GB");
    $("valWait").textContent = simulation.waits.length < 20 ? "–" : `${(result.wait95 / 60).toFixed(1)} min`;
    $("valStop").textContent = `${(100 * result.stopped).toFixed(1)}% of the time`;

    const stopped = LINES.filter((line) => simulation.waiting[line].length >= simulation.options.buffer);
    const minute = minutes % 60;
    const busy = simulation.options.peak > 0 && minute >= 20 && minute < 35;
    const bad = stopped.length > 0;
    let text = busy ? "Busy quarter: more pallets than usual." : "All lines are running.";
    if (bad) {
      const names = stopped.map((line) => LINES.indexOf(line) + 1).join(" and ");
      text = `Line ${names} has stopped: there is no place for the next pallet.`;
    }
    if (!running) text = "Pause.";
    if ($("message").textContent !== text) $("message").textContent = text;
    $("message").classList.toggle("bad", bad);
  }

  // ------------------------------------------------------------------ clock
  function frame(now) {
    const real = Math.min(0.05, (now - lastFrame) / 1000 || 0);
    lastFrame = now;
    const seconds = running ? real * TIMES[Number($("fast").value)] : 0;
    const steps = Math.ceil(seconds / 0.25);
    for (let i = 0; i < steps; i++) simulation.step(seconds / steps);
    drawPlan(seconds);
    showValues();
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------ controls
  const TRIES = {
    formula: { vehicles: 7, pallets: 90, peak: 50, speed: 1.5, fast: 2 },
    more: { vehicles: 9, pallets: 90, peak: 50, speed: 1.5, fast: 2 },
    level: { vehicles: 7, pallets: 90, peak: 0, speed: 1.5, fast: 2 },
  };
  for (const id of ["vehicles", "pallets", "peak", "speed"]) {
    $(id).addEventListener("input", showSettings);
    $(id).addEventListener("change", newShift);
  }
  $("fast").addEventListener("input", showSettings);
  $("again").addEventListener("click", newShift);
  $("pause").addEventListener("click", () => setRunning(!running));
  $("find").addEventListener("click", findFleet);
  for (const button of document.querySelectorAll("[data-try]")) {
    button.addEventListener("click", () => {
      for (const [id, value] of Object.entries(TRIES[button.dataset.try])) $(id).value = value;
      showSettings();
      newShift();
      $("simulation").scrollIntoView({ block: "start" });
    });
  }
  window.addEventListener("resize", drawChart);

  showSettings();
  showSaved();
  newShift();
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) setRunning(false);
  drawChart();
  requestAnimationFrame(frame);
})();
