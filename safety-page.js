/* Drawing and controls of the robot cell. The model is in safety-model.js. */
"use strict";

(() => {
  const { P, FIELDS, AISLE, AWAY, Cell, People, safetyDistance } = SAFETY;
  const $ = (id) => document.getElementById(id);
  const COLOUR = {
    ink: "#122d46", soft: "#5b7083", accent: "#00706b", line: "#c9d6dc", red: "#b03a2e",
    amber: "#c48a17", box: "#d9b36a", boxEdge: "#9a7a35", floor: "#e6edef", white: "#ffffff",
  };
  const FONT = '"Segoe UI", system-ui, sans-serif';
  const MODES = [
    ["fence", "Fence with a door"],
    ["stop", "Scanner: stop"],
    ["zones", "Scanner: slow, then stop"],
    ["distance", "Speed follows the distance"],
  ];
  const TIMES = [1, 5, 20];
  const TIME_NAMES = ["real time", "5 times faster", "20 times faster"];
  const STEP = 0.02;                       // s
  const VIEW = { left: -7, right: 7, top: 3.1, bottom: -5.9 };      // metres

  let cell;
  let people;
  let pointer = null;                      // where the visitor points at, in metres
  let lastFrame = 0;
  let rest = 0;                            // time that is not simulated yet
  const results = {};
  const fresh = new Set();                 // bars that belong to the present sliders
  const background = SMOOTH.background();

  const chosenMode = () => document.querySelector('input[name="mode"]:checked').value;

  function restart() {
    cell = new Cell(chosenMode());
    cell.person = { ...AWAY };
    people = new People(Number($("visits").value), Number($("passing").value), 1 + Math.floor(Math.random() * 1e6));
    people.next.visit = Math.min(people.next.visit, 25);
    people.next.pass = Math.min(people.next.pass, 4);
  }

  // ------------------------------------------------------------------ drawing
  function prepare(canvas, ratio, lowest) {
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

  const scaleOf = (width) => width / (VIEW.right - VIEW.left);

  function drawCell() {
    const { g, width, height } = prepare($("cell"), (VIEW.top - VIEW.bottom) / (VIEW.right - VIEW.left), 0);
    const s = scaleOf(width);
    const X = (x) => (x - VIEW.left) * s;
    const Y = (y) => (VIEW.top - y) * s;
    const gripper = cell.gripper();
    const size = Math.max(10, Math.min(14, s * 0.19));
    g.font = `${size}px ${FONT}`;
    g.textAlign = "center";
    g.textBaseline = "middle";

    // Aisle
    g.fillStyle = COLOUR.floor;
    g.fillRect(0, Y(-AISLE + 0.75), width, 1.5 * s);
    g.strokeStyle = COLOUR.white;
    g.setLineDash([10, 8]);
    g.lineWidth = 2;
    for (const y of [-AISLE + 0.75, -AISLE - 0.75]) {
      g.beginPath();
      g.moveTo(0, Y(y));
      g.lineTo(width, Y(y));
      g.stroke();
    }
    g.setLineDash([]);
    g.fillStyle = COLOUR.soft;
    g.fillText("aisle", X(-6.3), Y(-AISLE));

    drawProtection(g, X, Y, s, gripper);

    // Conveyor on the left, pallet on the right
    g.fillStyle = "#cfdbe0";
    g.fillRect(X(-7), Y(0.38), 5.75 * s, 0.76 * s);
    g.fillStyle = COLOUR.soft;
    const flow = cell.loaded || cell.waiting > 0 ? 0 : 0.35;
    for (let k = 0; k < 6; k++) drawBox(g, X(-2.3 - k * 0.85 - flow), Y(0), 0.52 * s);
    if (!cell.loaded && cell.direction < 0) drawBox(g, X(-1.5), Y(0), 0.52 * s);
    g.fillStyle = "#d8c7a6";
    g.fillRect(X(0.95), Y(0.62), 1.24 * s, 1.24 * s);
    const layer = cell.boxes % 4;
    for (let k = 0; k < layer; k++) {
      drawBox(g, X(1.27 + 0.58 * (k % 2)), Y(0.3 - 0.58 * Math.floor(k / 2)), 0.52 * s);
    }
    g.fillStyle = COLOUR.soft;
    g.fillText("conveyor", X(-5.9), Y(-0.65));
    g.fillText("pallet", X(1.57), Y(-0.88));

    // Robot: base, arm and gripper
    g.strokeStyle = COLOUR.ink;
    g.lineCap = "round";
    g.lineWidth = 0.24 * s;
    g.beginPath();
    g.moveTo(X(0), Y(0));
    g.lineTo(X(gripper.x), Y(gripper.y));
    g.stroke();
    g.fillStyle = COLOUR.ink;
    g.beginPath();
    g.arc(X(0), Y(0), 0.34 * s, 0, 2 * Math.PI);
    g.fill();
    if (cell.loaded) drawBox(g, X(gripper.x), Y(gripper.y), 0.52 * s);
    g.fillStyle = COLOUR.white;
    g.beginPath();
    g.arc(X(gripper.x), Y(gripper.y), 0.1 * s, 0, 2 * Math.PI);
    g.fill();

    drawPerson(g, X, Y, s);
  }

  function drawBox(g, x, y, size) {
    g.fillStyle = COLOUR.box;
    g.strokeStyle = COLOUR.boxEdge;
    g.lineWidth = 1;
    g.fillRect(x - size / 2, y - size / 2, size, size);
    g.strokeRect(x - size / 2, y - size / 2, size, size);
  }

  function drawProtection(g, X, Y, s, gripper) {
    const circle = (radius, fill, edge) => {
      g.beginPath();
      g.arc(X(0), Y(0), radius * s, 0, 2 * Math.PI);
      g.fillStyle = fill;
      g.fill();
      g.strokeStyle = edge;
      g.lineWidth = 1.5;
      g.stroke();
    };
    if (cell.mode === "stop") circle(FIELDS.stop, "rgba(176, 58, 46, 0.12)", COLOUR.red);
    if (cell.mode === "zones") {
      circle(FIELDS.slow, "rgba(196, 138, 23, 0.14)", COLOUR.amber);
      circle(FIELDS.slowStop, "rgba(176, 58, 46, 0.14)", COLOUR.red);
    }
    if (cell.mode === "fence") {
      const r = P.fence;
      g.strokeStyle = COLOUR.ink;
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(X(r), Y(-r + 1.2));
      g.lineTo(X(r), Y(r));
      g.lineTo(X(-r), Y(r));
      g.lineTo(X(-r), Y(-r));
      g.lineTo(X(r - 1.2), Y(-r));
      g.stroke();
      const open = cell.blocked > 0;       // the door
      g.strokeStyle = open ? COLOUR.red : COLOUR.accent;
      g.beginPath();
      g.moveTo(X(r - 1.2), Y(-r));
      if (open) g.lineTo(X(r - 1.2), Y(-r - 1.2));
      else g.lineTo(X(r), Y(-r));
      g.moveTo(X(r), Y(-r));
      g.lineTo(X(r), Y(-r + 1.2));
      g.stroke();
      g.fillStyle = COLOUR.soft;
      g.fillText("door", X(r + 0.55), Y(-r + 0.1));
    }
    if (cell.mode === "distance") {        // the area that the robot needs to stop in time
      const width = 2 * (safetyDistance(cell.speed) + P.loadRadius) * s;
      g.lineCap = "round";
      const layer = (line, colour) => {
        g.strokeStyle = colour;
        g.lineWidth = line;
        g.beginPath();
        g.moveTo(X(0), Y(0));
        g.lineTo(X(gripper.x), Y(gripper.y));
        g.stroke();
      };
      layer(width + 3, "#9cc4c1");
      layer(width, "#dcebea");
    }
  }

  function drawPerson(g, X, Y, s) {
    const { x, y } = cell.person;
    if (y < VIEW.bottom - 1) return;
    if (cell.mode === "distance") {        // line to the nearest part of the robot
      const tip = cell.gripper();
      const share = Math.max(0, Math.min(1, (x * tip.x + y * tip.y) / P.armRadius ** 2));
      g.strokeStyle = COLOUR.soft;
      g.lineWidth = 1.2;
      g.setLineDash([4, 5]);
      g.beginPath();
      g.moveTo(X(x), Y(y));
      g.lineTo(X(share * tip.x), Y(share * tip.y));
      g.stroke();
      g.setLineDash([]);
    }
    const r = Math.max(5, 0.17 * s);
    g.fillStyle = COLOUR.accent;
    g.strokeStyle = COLOUR.white;
    g.lineWidth = 2;
    g.beginPath();
    g.ellipse(X(x), Y(y), r * 1.75, r * 0.95, 0, 0, 2 * Math.PI);
    g.fill();
    g.stroke();
    g.fillStyle = COLOUR.ink;
    g.beginPath();
    g.arc(X(x), Y(y), r * 0.78, 0, 2 * Math.PI);
    g.fill();
  }

  // ------------------------------------------------------------------ comparison of the four kinds
  function* testModes(visits, passing) {
    for (const [mode] of MODES) {
      let sum = 0;
      for (const seed of [1, 2]) sum += (yield* SAFETY.runInParts(mode, visits, passing, 2, seed)).boxesPerHour;
      results[mode] = sum / 2;
      fresh.add(mode);
      drawChart();
    }
  }

  function compare() {
    const visits = Number($("visits").value);
    const passing = Number($("passing").value);
    fresh.clear();
    drawChart();
    background(testModes(visits, passing));
    $("chartText").textContent = `Boxes per hour with ${visits} visits to the pallet and ${passing} people who walk past, without your own walks. A visitor stays 15 seconds. After the door is closed, the robot needs 10 seconds to start again.`;
  }

  function drawChart() {
    const { g, width, height } = prepare($("chart"), 0.22, 190);
    const narrow = width < 620;
    const left = narrow ? 12 : 230;
    const row = (height - 16) / MODES.length;
    const full = 560;
    MODES.forEach(([mode, name], i) => {
      const y = 8 + i * row;
      const value = results[mode];
      const long = (width - left - 14) * (value || 0) / full;
      const bar = narrow ? row * 0.42 : row * 0.62;
      const top = narrow ? y + row * 0.5 : y + (row - bar) / 2;
      g.textBaseline = "middle";
      g.textAlign = narrow ? "left" : "right";
      g.fillStyle = COLOUR.ink;
      g.font = `${mode === cell.mode ? 600 : 400} 14.5px ${FONT}`;
      g.fillText(name, narrow ? left : left - 14, narrow ? y + row * 0.26 : y + row / 2);
      if (value === undefined) return;     // not calculated yet
      g.globalAlpha = fresh.has(mode) ? 1 : 0.35;
      g.fillStyle = mode === cell.mode ? COLOUR.accent : "#9fb0ba";
      g.fillRect(left, top, long, bar);
      g.globalAlpha = 1;
      g.fillStyle = COLOUR.white;
      g.font = `600 14px ${FONT}`;
      g.textAlign = "right";
      g.fillText(Math.round(value), left + long - 10, top + bar / 2 + 0.5);
    });
  }

  // ------------------------------------------------------------------ values and message
  function showValues() {
    const here = cell.person.y > VIEW.bottom - 1;
    const distance = cell.distanceToRobot();
    $("valSpeed").textContent = `${cell.speed.toFixed(1)} m/s`;
    $("valDistance").textContent = here ? `${distance.toFixed(1)} m` : "nobody there";
    $("valNeeded").textContent = `${safetyDistance(cell.speed).toFixed(1)} m`;
    $("valBoxes").textContent = cell.boxes;
    let text = "The robot runs at full speed.";
    let bad = false;
    if (cell.limit === 0) {
      bad = true;
      text = cell.mode === "fence" ? "The door is open or was just closed. The robot stands still." : "The robot stands still.";
    } else if (cell.limit < P.maxSpeed - 0.05) {
      text = `The robot is slower: at most ${cell.limit.toFixed(1)} m/s.`;
    }
    if ($("message").textContent !== text) $("message").textContent = text;
    $("message").classList.toggle("bad", bad);
  }

  // ------------------------------------------------------------------ clock
  function frame(now) {
    const real = Math.min(0.05, (now - lastFrame) / 1000 || 0);
    lastFrame = now;
    rest += real * TIMES[Number($("fast").value)];
    while (rest >= STEP) {
      if (pointer) cell.walkTo(pointer.x, pointer.y, STEP, P.walkingSpeed);
      else people.step(cell, STEP);
      cell.step(STEP);
      rest -= STEP;
    }
    drawCell();
    showValues();
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------ controls
  function follow(event) {
    const box = $("cell").getBoundingClientRect();
    const s = scaleOf(box.width);
    const target = { x: VIEW.left + (event.clientX - box.left) / s, y: VIEW.top - (event.clientY - box.top) / s };
    if (!pointer && cell.person.y < VIEW.bottom - 1) {       // the person comes in from the aisle
      cell.person = { x: Math.max(-6.8, Math.min(6.8, target.x)), y: VIEW.bottom };
    }
    pointer = target;
  }
  function leave() {
    if (!pointer) return;
    pointer = null;
    people.route = [{ x: cell.person.x < 0 ? -8 : 8, y: -AISLE, wait: 0 }];
  }
  $("cell").addEventListener("pointermove", follow);
  $("cell").addEventListener("pointerdown", follow);
  $("cell").addEventListener("pointerleave", leave);
  $("cell").addEventListener("pointercancel", leave);
  $("cell").addEventListener("blur", leave);
  $("cell").addEventListener("keydown", (event) => {
    const move = { ArrowLeft: [-0.4, 0], ArrowRight: [0.4, 0], ArrowUp: [0, 0.4], ArrowDown: [0, -0.4] }[event.key];
    if (!move) return;
    event.preventDefault();
    if (!pointer) {
      if (cell.person.y < VIEW.bottom - 1) cell.person = { x: 3, y: -AISLE };
      pointer = { ...cell.person };
    }
    pointer = { x: pointer.x + move[0], y: pointer.y + move[1] };
  });

  for (const radio of document.querySelectorAll('input[name="mode"]')) {
    radio.addEventListener("change", () => {
      const { person, boxes, position, direction, loaded } = cell;
      const route = people.route;
      restart();
      Object.assign(cell, { person, boxes, position, direction, loaded });
      people.route = route;
      drawChart();
    });
  }
  const showSliders = () => {
    $("visitsOut").textContent = $("visits").value;
    $("passingOut").textContent = $("passing").value;
    $("fastOut").textContent = TIME_NAMES[Number($("fast").value)];
  };
  for (const id of ["visits", "passing", "fast"]) $(id).addEventListener("input", showSliders);
  for (const id of ["visits", "passing"]) {
    $(id).addEventListener("change", () => {
      people.rate = { visit: Number($("visits").value), pass: Number($("passing").value) };
      people.next = { visit: people.pause("visit"), pass: people.pause("pass") };
      people.queue = [];
      compare();
    });
  }
  window.addEventListener("resize", drawChart);

  showSliders();
  restart();
  compare();
  requestAnimationFrame(frame);
})();
