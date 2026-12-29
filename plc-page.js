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
    RESETTING: "The machine moves to its home position.",
    IDLE: "Ready. Press Start.",
    STARTING: "Attention, the machine starts.",
    EXECUTE: "The machine is packing.",
    STOPPING: "Finishing the part in the gripper, then stopping.",
    HOLDING: "Something is wrong. The gripper moves up.",
    UNHOLDING: "Trying again.",
    CLEARING: "Clearing the alarm.",
  };
  const SHORT = { StartButton: "Start", StopButton: "Stop", ResetButton: "Reset" };

  let plant;
  let lastFrame = 0;
  let rest = 0;
  let shownState = "";                                 // the state on the screen, and the one before
  let stateBefore = "";
  let hint = "";                                       // answer to a button that has no effect now
  let hintUntil = 0;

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

  // The tests run in a worker. If the browser does not allow one (page opened from a file), they run here, one per picture.
  let worker = null;
  let testRun = 0;

  function runTests() {
    const text = $("code").value;
    try {
      new Plant(text, 1);
    } catch (error) {
      sayCode(error.message, true);
      if (error.line) markLine(error.line);
      return;
    }
    const total = MACHINE.TESTS.length;
    const run = ++testRun;                             // a second click starts again and forgets the first run
    let passed = 0;
    if (worker) worker.terminate();
    worker = null;
    $("testList").replaceChildren();
    sayCode(`Test 1 of ${total}`);

    const show = ({ row, speed, problem }) => {
      if (run !== testRun) return;
      if (problem) sayCode(problem, true);
      if (row) {
        if (row.passed) passed++;
        const item = document.createElement("li");
        item.className = row.passed ? "passed" : "failed";
        item.textContent = row.passed ? row.name : `${row.name}: ${row.problem}`;
        $("testList").append(item);
        const done = $("testList").children.length;
        sayCode(`Test ${Math.min(total, done + 1)} of ${total}`);
      }
      if (speed !== undefined) sayCode(`${passed} of ${total} tests passed. The machine packs ${speed.toFixed(1)} parts per minute.`, passed < total);
    };

    const runHere = (index = 0) => requestAnimationFrame(() => {
      if (run !== testRun) return;
      if (index < total) {
        show({ row: MACHINE.runTest(text, index) });
        runHere(index + 1);
      } else show({ speed: MACHINE.speedTest(text) });
    });
    try {
      worker = new Worker("plc-worker.js");
      worker.onmessage = (event) => show(event.data);
      worker.onerror = (event) => {                    // no worker here: do the tests on the page
        event.preventDefault();
        if (run !== testRun) return;
        worker = null;
        passed = 0;
        $("testList").replaceChildren();
        runHere();
      };
      worker.postMessage({ text });
    } catch (error) {
      runHere();
    }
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

  // What the operator sees, and what to do next
  function messageFor(name) {
    const { faults, crash } = plant.station;
    if (crash) return `Crash! ${crash} Load a better program.`;
    if (name === "ABORTED" || name === "ABORTING") {
      if (faults.emergency) return "Emergency stop: everything is off. Release it, then press Reset.";
      if (faults.doorOpen) return "The door is open: everything is off. Close it, then press Reset.";
      return "Safe again. A machine must not start alone: press Reset.";
    }
    if (name === "STOPPED") return stateBefore === "ABORTED" ? "The alarm is cleared. Press Reset again to go to the home position." : "Stopped. Press Reset to go to the home position.";
    if (name === "HELD") return faults.leak ? "Alarm: the vacuum does not hold the part. Repair the leak, then press Reset." : "The leak is repaired. Press Reset to go on.";
    if (name === "SUSPENDED") return `Waiting for ${faults.noBoxes ? "an empty box" : "parts"}. Then the machine goes on alone.`;
    return MESSAGES[name] || "";
  }

  // The button that helps now is filled
  function nextButton(name) {
    const { faults } = plant.station;
    if (faults.emergency || faults.doorOpen) return "";
    if (name === "ABORTED" || name === "STOPPED" || (name === "HELD" && !faults.leak)) return "reset";
    return name === "IDLE" ? "start" : "";
  }

  function whyNoEffect(button, name) {
    const { faults } = plant.station;
    if (faults.emergency) return "First release the emergency stop.";
    if (faults.doorOpen) return "First close the door.";
    if (button === "StopButton") return "The machine already stands still.";
    if (button === "ResetButton") return name === "IDLE" ? "The machine is ready. Press Start." : "Reset is not needed now.";
    return ["ABORTED", "STOPPED", "HELD"].includes(name) ? "Start works only after Reset." : "The machine is already on.";
  }

  const say = (id, text) => { if ($(id).textContent !== text) $(id).textContent = text; };

  function showValues() {
    const name = nameOf(plant.state);
    if (name !== shownState) {
      stateBefore = shownState;
      shownState = name;
      hint = "";
      for (const item of $("states").children) item.classList.toggle("active", item.dataset.state === name);
    }
    say("valState", nice(name));
    say("valStep", String(plant.plc.get("Step") ?? "–"));
    say("valParts", String(plant.station.packed));
    say("valBoxes", String(plant.station.fullBoxes));
    for (const item of $("signals").children) item.classList.toggle("on", plant.plc.get(item.dataset.name) === true);
    say("message", hint && performance.now() < hintUntil ? hint : messageFor(name));
    $("message").classList.toggle("bad", Boolean(plant.station.crash) || ["HOLDING", "HELD", "ABORTING", "ABORTED"].includes(name));
    const next = nextButton(name);
    for (const id of ["reset", "start", "stop"]) $(id).classList.toggle("next", id === next);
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
    const small = s < 220;                 // on a phone there is only space for the important label
    if (open || !small) label(g, open ? "door open" : "door", X(1.89), Y(small ? 0.8 : 0.93), open ? COLOUR.red : COLOUR.soft, "right", s);

    drawBelt(g, X, Y, s, -0.12, 1.03, BELT_Y, outputs.PartBelt);
    drawBelt(g, X, Y, s, 0.55, 2.5, BOX_Y, outputs.BoxBelt);
    label(g, "parts", X(0.02), Y(BELT_Y - 0.13), COLOUR.soft, "left", s);
    if (!small) label(g, "boxes", X(2.42), Y(BOX_Y - 0.1), COLOUR.soft, "right", s);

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
  // Every click is one complete press, also two quick ones, and the answer comes at once
  for (const [id, button] of [["reset", "ResetButton"], ["start", "StartButton"], ["stop", "StopButton"]]) {
    $(id).addEventListener("click", () => {
      const before = plant.state;
      plant.press(button, 0.03);
      showValues();
      if (plant.state === before) {
        hint = whyNoEffect(button, nameOf(before));
        hintUntil = performance.now() + 2500;
        showValues();
      }
    });
  }
  $("emergency").addEventListener("click", () => {
    const pressed = !plant.station.faults.emergency;
    plant.station.faults.emergency = pressed;
    hint = "";
    $("emergency").setAttribute("aria-pressed", String(pressed));
    $("emergency").textContent = pressed ? "Release" : "Emergency stop";
    plant.run(0.02);
    showValues();
  });
  for (const box of document.querySelectorAll("[data-fault]")) {
    box.addEventListener("change", () => {
      plant.station.faults[box.dataset.fault] = box.checked;
      hint = "";
    });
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
