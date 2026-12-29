/* Drawing and controls of the live rewinder simulation. The physics is in rewinder-model.js. */
"use strict";

(() => {
  const { p, Machine, Ramp } = REWINDER;
  const $ = (id) => document.getElementById(id);
  const COLOUR = {
    ink: "#122d46", soft: "#5b7083", accent: "#00706b", line: "#c9d6dc", red: "#b03a2e",
    paper: "#e9dcc3", edge: "#b79f72", drum: "#dfe8ea", white: "#ffffff",
  };
  const FONT = '"Segoe UI", system-ui, sans-serif';
  const TIMES = [1, 5, 20, 60];
  const TIME_NAMES = ["real time", "5 times faster", "20 times faster", "60 times faster"];
  const SET = 5450;                        // metres of paper in one set of new rolls

  let machine = new Machine();
  let ramp = new Ramp();
  let mode = 2;
  let eccentric = 0;                       // m, reel out of round
  let target = 0;                          // m/s
  let rate = p.accel;
  let running = false;
  let phase = "ready";                     // ready, run, stop, change (new cores), empty
  let setPaper = 0;                        // metres on the new rolls
  let standing = 0;                        // s since the machine stands still
  let drumAngle = 0;
  let plan = [];                           // what "Do it for me" does later: [time, action]
  let log = [];                            // [time, tension, speed] for the chart
  let steps = 0;
  let warned = false;
  let lastFrame = 0;

  const lineSpeed = () => Number($("speed").value) / 60;

  function say(text, bad = false) {
    $("message").textContent = text;
    $("message").classList.toggle("bad", bad);
  }

  // ------------------------------------------------------------------ operation
  function freshReel() {
    machine = new Machine();
    ramp = new Ramp();
    target = 0;
    running = false;
    phase = "ready";
    setPaper = 0;
    standing = 0;
    plan = [];
    log = [];
    steps = 0;
    warned = false;
    say("A new reel is ready. Press Start.");
    draw();
  }

  function start() {
    if (machine.broken || machine.R <= p.Dend / 2 + 1e-4) freshReel();
    if (setPaper >= SET) setPaper = 0;
    target = lineSpeed();
    rate = p.accel;
    phase = "run";
    running = true;
    say("Speeding up.");
  }

  function stop(fast) {
    if (!running) return;
    target = 0;
    rate = fast ? p.fast : p.accel;
    phase = "stop";
    say(fast ? "Fast stop: four times harder than a normal stop." : "Stopping.");
  }

  function brakeTo(newPhase, text) {
    target = 0;
    rate = p.accel;
    phase = newPhase;
    say(text);
  }

  // ------------------------------------------------------------------ simulation
  function simulate(seconds) {
    const count = Math.round(seconds / p.dt);
    for (let i = 0; i < count && running; i++) oneStep();
  }

  function oneStep() {
    const [v, a] = ramp.next(target, rate);
    const before = machine.paper;
    machine.step(mode, v, a, eccentric);
    setPaper += Math.max(0, machine.paper - before);
    drumAngle += machine.v * p.dt / 0.28;

    if (steps % 25 === 0) {
      log.push([machine.time, machine.T / p.width, 60 * machine.v]);
      if (log.length > 1800) log.shift();
    }
    steps++;

    if (machine.broken) {
      say("The paper broke. Take a new reel, or press Start.", true);
      running = false;
      plan = [];
      return;
    }
    if (machine.loose > 0.05 && !warned) {
      warned = true;
      say("The paper hangs loose: the heavy reel still turns too fast.", true);
    }
    if (plan.length && machine.time >= plan[0][0]) plan.shift()[1]();

    if (phase === "run") {
      const brakingWay = v * v / (2 * p.accel) + v;
      if (setPaper > SET - brakingWay) brakeTo("change", "The new rolls are full. Stopping to change them.");
      else if (machine.R < p.Dend / 2 + 0.012) brakeTo("empty", "The reel is almost empty.");
    }
    if (v === 0 && machine.v < 1e-3 && phase !== "ready") standStill();
    else standing = 0;
  }

  function standStill() {
    standing += p.dt;
    if (phase === "change" && standing > 6) {
      setPaper = 0;
      standing = 0;
      target = lineSpeed();
      phase = "run";
      say("New cores are in. Speeding up.");
    } else if (phase === "stop") {
      if (standing > 0.3 && standing - p.dt <= 0.3 && !warned) say("Standing still.");
      if (standing > 12) {                 // the paper settles after a stop
        running = false;
        phase = "ready";
        say("Standing still. The paper is still in one piece.");
      }
    } else if (phase === "empty" && standing > 3) {
      running = false;
      say("The reel is empty: 16 km of paper are on the new rolls.");
    }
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

  // A roll with a line that shows how it turns
  function roll(g, { x, y }, radius, angle, fill, edge) {
    g.beginPath();
    g.arc(x, y, radius, 0, 2 * Math.PI);
    g.fillStyle = fill;
    g.fill();
    g.strokeStyle = edge;
    g.lineWidth = 1.5;
    g.stroke();
    g.beginPath();
    g.moveTo(x + Math.cos(angle) * radius * 0.25, y + Math.sin(angle) * radius * 0.25);
    g.lineTo(x + Math.cos(angle) * radius * 0.92, y + Math.sin(angle) * radius * 0.92);
    g.stroke();
  }

  // Green at the target, red when the paper is loose or the tension is too high
  function paperColour(tension) {
    if (tension < 5) return COLOUR.red;
    const high = Math.min(1, Math.max(0, (tension - 360) / 400));
    if (high <= 0.15) return COLOUR.accent;
    return `rgb(${Math.round(176 * high)}, ${Math.round(112 - 54 * high)}, ${Math.round(107 - 61 * high)})`;
  }

  function drawMachine() {
    const { g, width: W, height: H } = prepare($("machine"), 0.35, 220);
    const s = Math.min(H * 0.44 / 0.75, W / 4.9);      // pixels per metre
    const floor = H - 18;
    const small = 0.055 * s + 2;
    const drumRadius = 0.28 * s;
    const reelRadius = machine.R * s;
    const rollRadius = Math.max(4, Math.sqrt(0.038 ** 2 + setPaper * p.thickness / Math.PI) * s);

    const reel = { x: W * 0.17, y: floor - 0.8 * s };
    const guide = { x: W * 0.44, y: H * 0.3 };
    const cell = { x: W * 0.58, y: H * 0.44 };
    const knives = { x: W * 0.69, y: H * 0.3 };
    const drum1 = { x: W * 0.8, y: floor - drumRadius * 1.15 };
    const drum2 = { x: drum1.x + 2.12 * drumRadius, y: drum1.y };
    const half = (drum2.x - drum1.x) / 2;
    const newRoll = { x: drum1.x + half, y: drum1.y - Math.sqrt(Math.max(0, (drumRadius + rollRadius) ** 2 - half ** 2)) };

    // Floor and stand
    g.strokeStyle = COLOUR.line;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, floor);
    g.lineTo(W, floor);
    g.moveTo(reel.x - 0.35 * s, floor);
    g.lineTo(reel.x, reel.y);
    g.lineTo(reel.x + 0.35 * s, floor);
    g.stroke();

    // Paper
    g.strokeStyle = paperColour(machine.T / p.width);
    g.lineWidth = 3;
    g.lineJoin = "round";
    g.beginPath();
    g.moveTo(reel.x, reel.y - reelRadius);
    if (machine.broken) {
      g.quadraticCurveTo(reel.x + 0.5 * s, reel.y - reelRadius - 8, reel.x + 0.75 * s, reel.y);
      g.moveTo(guide.x + 40, guide.y + 40);
    } else {
      const sag = Math.min(0.62 * H, machine.loose * 0.16 * s);
      const middle = { x: (reel.x + guide.x) / 2, y: (reel.y - reelRadius + guide.y - small) / 2 };
      g.quadraticCurveTo(middle.x, middle.y + 2 * sag, guide.x, guide.y - small);
    }
    g.lineTo(cell.x, cell.y + small);
    g.lineTo(knives.x, knives.y - small);
    g.lineTo(drum1.x - drumRadius * 0.6, drum1.y - drumRadius * 0.8);
    g.stroke();

    // Rolls
    roll(g, reel, reelRadius, machine.theta, COLOUR.paper, COLOUR.edge);
    g.beginPath();
    g.arc(reel.x, reel.y, 0.045 * s, 0, 2 * Math.PI);
    g.fillStyle = COLOUR.ink;
    g.fill();
    for (const place of [guide, cell, knives]) roll(g, place, small, drumAngle * 4, COLOUR.white, COLOUR.ink);
    roll(g, drum1, drumRadius, drumAngle, COLOUR.drum, COLOUR.ink);
    roll(g, drum2, drumRadius, drumAngle, COLOUR.drum, COLOUR.ink);
    roll(g, newRoll, rollRadius, -drumAngle * drumRadius / rollRadius, COLOUR.paper, COLOUR.edge);

    g.fillStyle = COLOUR.soft;
    g.font = `${W < 620 ? 11 : 14}px ${FONT}`;
    g.textAlign = "center";
    g.fillText("reel", reel.x, floor + 14);
    g.fillText("load cell", cell.x, cell.y + small + 20);
    g.fillText("knives", knives.x, knives.y - small - 9);
    g.fillText("winding drums", newRoll.x, floor + 14);
  }

  function drawChart() {
    const { g, width, height } = prepare($("chart"), 0.28, 200);
    const left = 48;
    const right = 12;
    const top = 14;
    const bottom = 26;
    const highest = 900;
    const from = Math.max(0, machine.time - 90);
    const X = (time) => left + (time - from) / 90 * (width - left - right);
    const Y = (value) => top + (1 - Math.min(value, highest) / highest) * (height - top - bottom);

    g.font = `13px ${FONT}`;
    g.textAlign = "right";
    g.lineWidth = 1;
    for (const value of [0, 300, 600, 900]) {
      g.strokeStyle = value === 300 ? COLOUR.accent : COLOUR.line;
      g.setLineDash(value === 300 ? [5, 5] : []);
      g.beginPath();
      g.moveTo(left, Y(value));
      g.lineTo(width - right, Y(value));
      g.stroke();
      g.fillStyle = COLOUR.soft;
      g.fillText(value, left - 7, Y(value) + 4);
    }
    g.setLineDash([]);

    const rows = log.filter((row) => row[0] >= from);
    const curve = (column, colour, wide) => {
      g.strokeStyle = colour;
      g.lineWidth = wide;
      g.beginPath();
      rows.forEach((row, i) => (i ? g.lineTo(X(row[0]), Y(row[column])) : g.moveTo(X(row[0]), Y(row[column]))));
      g.stroke();
    };
    curve(2, "#a9bac4", 2);
    curve(1, COLOUR.ink, 2.2);

    g.textAlign = "left";
    g.fillStyle = COLOUR.ink;
    g.fillText("tension (N/m)", left + 8, top + 12);
    g.fillStyle = "#7f94a0";
    g.fillText("line speed (m/min)", left + 110, top + 12);
  }

  function showValues() {
    let tension = `${Math.round(machine.T / p.width)} N/m`;
    if (machine.loose > 0.005) tension = `loose, ${machine.loose.toFixed(1)} m`;
    if (machine.broken) tension = "broken";
    const power = Math.round(machine.tau * machine.w / 100) / 10 + 0;      // + 0 turns -0 into 0
    $("valT").textContent = tension;
    $("valD").textContent = `${(2 * machine.R).toFixed(2)} m`;
    $("valM").textContent = `${Math.round(machine.tau).toLocaleString("en-GB")} N m`;
    $("valP").textContent = `${power.toFixed(1)} kW`;
  }

  function draw() {
    drawMachine();
    drawChart();
    showValues();
  }

  function frame(now) {
    const seconds = Math.min(0.05, (now - lastFrame) / 1000 || 0);
    lastFrame = now;
    if (running) {
      simulate(seconds * TIMES[Number($("fast").value)]);
      draw();
    }
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------ controls
  function setMode(value) {
    mode = value;
    document.querySelector(`input[name="mode"][value="${value}"]`).checked = true;
  }

  function setSlider(id, value) {
    $(id).value = value;
    $(id).dispatchEvent(new Event("input"));
  }

  const TRIES = {
    1: { mode: 2, speed: 600, round: 0, later: [[30, () => stop(false)]] },
    2: { mode: 4, speed: 600, round: 0, later: [[30, () => stop(false)]] },
    3: {
      mode: 3, speed: 500, round: 0.5, later: [
        [45, () => say("500 m/min: the critical speed. The tension swings.")],
        [75, () => {
          setSlider("speed", 700);
          say("700 m/min: calmer again.");
        }],
      ],
    },
  };

  function tryIt(number) {
    const wanted = TRIES[number];
    freshReel();
    setMode(wanted.mode);
    setSlider("speed", wanted.speed);
    setSlider("round", wanted.round);
    setSlider("fast", 1);
    start();
    plan = [...wanted.later];
    $("simulation").scrollIntoView({ block: "start" });
  }

  for (const input of document.querySelectorAll('input[name="mode"]')) {
    input.addEventListener("change", () => {
      mode = Number(input.value);
      machine.integral = 0;
    });
  }
  $("speed").addEventListener("input", () => {
    $("speedOut").textContent = `${$("speed").value} m/min`;
    if (phase === "run") target = lineSpeed();
  });
  $("round").addEventListener("input", () => {
    eccentric = Number($("round").value) / 1000;
    $("roundOut").textContent = `${$("round").value} mm`;
  });
  $("fast").addEventListener("input", () => {
    $("fastOut").textContent = TIME_NAMES[Number($("fast").value)];
  });
  $("start").addEventListener("click", start);
  $("stop").addEventListener("click", () => stop(false));
  $("emergency").addEventListener("click", () => stop(true));
  $("newReel").addEventListener("click", freshReel);
  for (const button of document.querySelectorAll("[data-try]")) {
    button.addEventListener("click", () => tryIt(button.dataset.try));
  }
  window.addEventListener("resize", draw);

  draw();
  requestAnimationFrame(frame);
})();
