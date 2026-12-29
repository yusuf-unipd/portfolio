/* Drawing and controls of the packing station. The PLC is in plc-runtime.js, the machine in plc-machine.js. */
"use strict";

(() => {
  const { M, STATE, Plant } = MACHINE;
  const $ = (id) => document.getElementById(id);
  const COLOUR = {
    ink: "#122d46", soft: "#5b7083", accent: "#00706b", line: "#c9d6dc", red: "#c0392b", amber: "#d69e2e",
    green: "#2e8b57", part: "#5b9bd5", partEdge: "#2f6ea5", box: "#d9b36a", boxEdge: "#9a7a35", steel: "#cfdbe0", white: "#ffffff",
  };
  const FONT = '"Segoe UI", system-ui, sans-serif';
  const ORDER = ["STOPPED", "RESETTING", "IDLE", "STARTING", "EXECUTE", "SUSPENDED", "STOPPING", "HOLDING", "HELD", "UNHOLDING", "ABORTING", "ABORTED", "CLEARING"];
  const nice = (name) => name.charAt(0) + name.slice(1).toLowerCase();
  const nameOf = (number) => Object.keys(STATE).find((name) => STATE[name] === number) || "?";
  const MESSAGES = {
    STOPPED: "The machine is stopped. Press Reset to bring it to the home position.",
    RESETTING: "The machine moves to its home position.",
    IDLE: "Ready. Press Start.",
    STARTING: "Attention, the machine starts.",
    EXECUTE: "The machine is packing.",
    SUSPENDED: "Waiting. The machine goes on alone as soon as parts and boxes are there.",
    STOPPING: "Finishing the part in the gripper, then stopping.",
    HOLDING: "Something is wrong. The gripper moves up.",
    HELD: "Alarm: the vacuum does not hold the part. Repair it, then press Reset.",
    UNHOLDING: "Trying again.",
    ABORTING: "Stopping at once.",
    ABORTED: "Everything is off. Make it safe, then press Reset.",
    CLEARING: "Clearing the alarm.",
  };

  let plant;
  let lastFrame = 0;
  let rest = 0;

  // ------------------------------------------------------------------ program
  function loadProgram(text, running = true) {
    const old = plant;
    plant = new Plant(text, 1 + Math.floor(Math.random() * 1e6));
    if (old) Object.assign(plant.station.faults, old.station.faults);
    if (running) {
      plant.start();
      plant.run(2);
    }
    buildSignals();
  }

  function sayCode(text, bad = false) {
    $("codeMessage").textContent = text;
    $("codeMessage").classList.toggle("bad", bad);
  }

  function tryToLoad() {
    try {
      loadProgram($("code").value);
      sayCode("The program is loaded and runs.");
      return true;
    } catch (error) {
      sayCode(error.message, true);
      if (error.line) markLine(error.line);
      return false;
    }
  }

  function markLine(number) {
    const lines = $("code").value.split("\n");
    const start = lines.slice(0, number - 1).join("\n").length + (number > 1 ? 1 : 0);
    $("code").focus();
    $("code").setSelectionRange(start, start + (lines[number - 1] || "").length);
    $("code").scrollTop = Math.max(0, (number - 8) * parseFloat(getComputedStyle($("code")).lineHeight));
  }

  function runTests() {
    let results;
    let speed = 0;
    try {
      results = MACHINE.runTests($("code").value);
      speed = MACHINE.speedTest($("code").value);
    } catch (error) {
      sayCode(error.message, true);
      if (error.line) markLine(error.line);
      return;
    }
    const passed = results.filter((row) => row.passed).length;
    sayCode(`${passed} of ${results.length} tests passed. The machine packs ${speed.toFixed(1)} parts per minute.`, passed < results.length);
    $("testList").replaceChildren(...results.map((row) => {
      const item = document.createElement("li");
      item.className = row.passed ? "passed" : "failed";
      item.textContent = row.passed ? row.name : `${row.name}: ${row.problem}`;
      return item;
    }));
  }

  // ------------------------------------------------------------------ inputs, outputs and states
  function buildSignals() {
    const list = [...plant.plc.inputs.map((name) => [name, "in"]), ...plant.plc.outputs.map((name) => [name, "out"])];
    $("signals").replaceChildren(...list.map(([name, kind]) => {
      const item = document.createElement("li");
      item.dataset.name = name;
      item.className = kind;
      item.textContent = name;
      return item;
    }));
  }

  $("states").replaceChildren(...ORDER.map((name) => {
    const item = document.createElement("li");
    item.dataset.state = name;
    item.textContent = nice(name);
    return item;
  }));

  function showValues() {
    const name = nameOf(plant.state);
    $("valState").textContent = nice(name);
    $("valStep").textContent = plant.plc.get("Step") ?? "–";
    $("valParts").textContent = plant.station.packed;
    $("valBoxes").textContent = plant.station.fullBoxes;
    for (const item of $("states").children) item.classList.toggle("active", item.dataset.state === name);
    for (const item of $("signals").children) item.classList.toggle("on", plant.plc.get(item.dataset.name) === true);
    let text = MESSAGES[name] || "";
    let bad = ["HOLDING", "HELD", "ABORTING", "ABORTED"].includes(name);
    if (plant.station.crash) {
      text = `Crash! ${plant.station.crash} Load a better program.`;
      bad = true;
    }
    if ($("message").textContent !== text) $("message").textContent = text;
    $("message").classList.toggle("bad", bad);
  }

  // ------------------------------------------------------------------ drawing
  const VIEW = { left: -0.12, right: 2.5, top: 1.1, bottom: -0.03 };
  const BELT_Y = 0.42;
  const BOX_Y = 0.1;

  function drawMachine() {
    const canvas = $("machine");
    const density = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.clientWidth || 1080;
    const height = width * (VIEW.top - VIEW.bottom) / (VIEW.right - VIEW.left);
    if (canvas.width !== Math.round(width * density) || canvas.height !== Math.round(height * density)) {
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
    }
    const g = canvas.getContext("2d");
    g.setTransform(density, 0, 0, density, 0, 0);
    g.clearRect(0, 0, width, height);
    const s = width / (VIEW.right - VIEW.left);
    const X = (x) => (x - VIEW.left) * s;
    const Y = (y) => (VIEW.top - y) * s;
    const { station } = plant;
    const { outputs } = plant;

    // Housing with a door
    const open = station.faults.doorOpen;
    g.strokeStyle = open ? COLOUR.red : COLOUR.line;
    g.lineWidth = open ? 3 : 2;
    g.setLineDash(open ? [9, 7] : []);
    g.strokeRect(X(0.62), Y(1.05), 1.3 * s, 1.05 * s);
    g.setLineDash([]);
    label(g, open ? "door open" : "door", X(1.89), Y(0.93), open ? COLOUR.red : COLOUR.soft, "right", s);

    drawBelt(g, X, Y, s, -0.12, 1.03, BELT_Y, outputs.PartBelt);
    drawBelt(g, X, Y, s, 0.55, 2.5, BOX_Y, outputs.BoxBelt);
    label(g, "parts", X(0.02), Y(BELT_Y - 0.13), COLOUR.soft, "left", s);
    label(g, "boxes", X(2.42), Y(BOX_Y - 0.1), COLOUR.soft, "right", s);

    // Stop at the end of the part belt
    g.fillStyle = COLOUR.ink;
    g.fillRect(X(M.pickX + 0.052), Y(BELT_Y + 0.07), 0.018 * s, 0.07 * s);
    for (const part of station.parts) drawPart(g, X, Y, s, part.x, BELT_Y);
    for (const box of station.boxes) drawBox(g, X, Y, s, box);
    if (station.falling) drawPart(g, X, Y, s, station.falling.x, station.falling.y);

    // Rail, slide and suction cup
    const x = M.pickX + station.slide * (M.boxX - M.pickX);
    const cup = BELT_Y + M.partSize + M.strokePick - station.stroke() * station.lift;
    g.fillStyle = COLOUR.steel;
    g.fillRect(X(0.78), Y(0.98), 0.98 * s, 0.05 * s);
    g.fillStyle = COLOUR.ink;
    g.fillRect(X(x - 0.075), Y(1.0), 0.15 * s, 0.12 * s);
    g.fillStyle = "#8fa3af";
    g.fillRect(X(x - 0.016), Y(0.9), 0.032 * s, Math.max(0, 0.9 - cup - 0.03) * s);
    g.fillStyle = station.vacuum > 0.8 ? COLOUR.accent : COLOUR.ink;
    g.beginPath();
    g.moveTo(X(x - 0.02), Y(cup + 0.035));
    g.lineTo(X(x + 0.02), Y(cup + 0.035));
    g.lineTo(X(x + 0.036), Y(cup));
    g.lineTo(X(x - 0.036), Y(cup));
    g.fill();
    if (station.holding) drawPart(g, X, Y, s, x, cup - M.partSize);

    // Signal lamp
    const lamps = [["Red", COLOUR.red], ["Yellow", COLOUR.amber], ["Green", COLOUR.green]];
    lamps.forEach(([name, colour], i) => {
      g.fillStyle = outputs[name] ? colour : "#e3eaed";
      g.strokeStyle = COLOUR.soft;
      g.lineWidth = 1;
      g.fillRect(X(2.12), Y(1.02 - i * 0.075), 0.075 * s, 0.066 * s);
      g.strokeRect(X(2.12), Y(1.02 - i * 0.075), 0.075 * s, 0.066 * s);
    });
    g.fillStyle = COLOUR.soft;
    g.fillRect(X(2.15), Y(0.8), 0.015 * s, 0.1 * s);
  }

  function label(g, text, x, y, colour, align, s) {
    g.fillStyle = colour;
    g.font = `${Math.max(11, Math.min(14, s * 0.034))}px ${FONT}`;
    g.textAlign = align;
    g.textBaseline = "alphabetic";
    g.fillText(text, x, y);
  }

  function drawBelt(g, X, Y, s, from, to, y, moves) {
    g.fillStyle = COLOUR.steel;
    g.strokeStyle = moves ? COLOUR.accent : COLOUR.soft;
    g.lineWidth = 2;
    g.beginPath();
    g.roundRect(X(from), Y(y), (to - from) * s, 0.055 * s, 0.027 * s);
    g.fill();
    g.stroke();
    if (!moves) return;
    const shift = (plant.station.time * 0.35) % 0.16;
    g.strokeStyle = COLOUR.accent;
    g.lineWidth = 1.5;
    for (let x = from + 0.06 + shift; x < to - 0.05; x += 0.16) {
      g.beginPath();
      g.moveTo(X(x), Y(y - 0.015));
      g.lineTo(X(x + 0.02), Y(y - 0.0275));
      g.lineTo(X(x), Y(y - 0.04));
      g.stroke();
    }
  }

  function drawPart(g, X, Y, s, x, y) {
    const size = M.partSize * s;
    g.fillStyle = COLOUR.part;
    g.strokeStyle = COLOUR.partEdge;
    g.lineWidth = 1.5;
    g.fillRect(X(x) - size / 2, Y(y) - size, size, size);
    g.strokeRect(X(x) - size / 2, Y(y) - size, size, size);
  }

  function drawBox(g, X, Y, s, box) {
    for (let k = 0; k < box.content; k++) {
      drawPart(g, X, Y, s, box.x + (k % 2 ? 0.075 : -0.075), BOX_Y + 0.01 + 0.104 * Math.floor(k / 2));
    }
    g.strokeStyle = COLOUR.boxEdge;
    g.lineWidth = Math.max(2, 0.013 * s);
    g.fillStyle = "rgba(217, 179, 106, 0.38)";
    g.beginPath();
    g.moveTo(X(box.x - M.boxSize / 2), Y(BOX_Y + 0.25));
    g.lineTo(X(box.x - M.boxSize / 2), Y(BOX_Y + 0.004));
    g.lineTo(X(box.x + M.boxSize / 2), Y(BOX_Y + 0.004));
    g.lineTo(X(box.x + M.boxSize / 2), Y(BOX_Y + 0.25));
    g.fill();
    g.stroke();
  }

  // ------------------------------------------------------------------ clock
  function frame(now) {
    rest += Math.min(0.05, (now - lastFrame) / 1000 || 0);
    lastFrame = now;
    const seconds = Math.floor(rest / 0.01) * 0.01;
    if (seconds > 0) {
      plant.run(seconds);
      rest -= seconds;
    }
    drawMachine();
    showValues();
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------ controls
  for (const [id, button] of [["reset", "ResetButton"], ["start", "StartButton"], ["stop", "StopButton"]]) {
    const release = () => { plant.buttons[button] = false; };
    $(id).addEventListener("click", () => {
      plant.buttons[button] = true;
      setTimeout(release, 150);
    });
  }
  $("emergency").addEventListener("click", () => {
    const pressed = !plant.station.faults.emergency;
    plant.station.faults.emergency = pressed;
    $("emergency").setAttribute("aria-pressed", String(pressed));
    $("emergency").textContent = pressed ? "Release the emergency stop" : "Emergency stop";
  });
  for (const box of document.querySelectorAll("[data-fault]")) {
    box.addEventListener("change", () => { plant.station.faults[box.dataset.fault] = box.checked; });
  }
  $("load").addEventListener("click", tryToLoad);
  $("tests").addEventListener("click", runTests);
  $("original").addEventListener("click", () => {
    $("code").value = PLC_PROGRAM;
    $("testList").replaceChildren();
    tryToLoad();
  });
  $("mistake").addEventListener("click", () => {
    const right = "IF GripperUp THEN Step := 50; END_IF;";
    $("code").value = PLC_PROGRAM.replace(right, "Step := 50;                  // mistake: does not wait");
    tryToLoad();
    runTests();
    $("codeMessage").scrollIntoView({ block: "center" });
  });
  $("code").addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") tryToLoad();
  });

  $("code").value = PLC_PROGRAM;
  loadProgram(PLC_PROGRAM);
  requestAnimationFrame(frame);
})();
