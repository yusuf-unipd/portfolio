/* Drawing and controls of the line follower page. The robot and its programs are in line-model.js. */
"use strict";

(() => {
  const { FLOOR, LINE_WIDTH, BAR, ROBOT, SENSORS, PROGRAMS } = LINE;
  const $ = (id) => document.getElementById(id);
  const COLOUR = {
    ink: "#122d46", soft: "#5b7083", accent: "#00706b", line: "#c9d6dc", floor: "#ffffff",
    black: "#1c2a35", path: "#d9822b", body: "#e4f0ef", red: "#b03a2e",
  };
  const FONT = '"Segoe UI", system-ui, sans-serif';
  const TIMES = [1, 3, 10];
  const TIME_NAMES = ["real time", "3 times faster", "10 times faster"];
  
  // What each program does, in the order in which it asks. The model says which rule is active.
  const RULES = {
    trial1: [
      ["both sensors give 1", "both wheels ahead, the PID library sets the speed"],
      ["one sensor gives 0", "the program takes this for the line: stop for half a second"],
      ["after the stop", "half a second back, but the pins are set for ahead"],
    ],
    trial2: [
      ["at the start", "0.45 seconds straight ahead, to leave the black bar"],
      ["then 30 times per second", "error from −3 to 3 from the four sensors, PID controller, all white means 0"],
      ["all four black", "stop, this is the bar at the end"],
    ],
    trial3: [
      ["only the middle black", "forward"],
      ["middle and left black", "turn left on the spot"],
      ["middle and right black", "turn right on the spot"],
      ["all three black", "stop"],
      ["only the left black", "right wheel drives, left wheel stops"],
      ["only the right black", "left wheel drives, right wheel stops"],
      ["all white", "stop"],
    ],
    trial4: [
      ["four neighbours black", "stop"],
      ["all five black", "turn left"],
      ["the middle black", "forward"],
      ["middle right black", "turn right, left wheel a little faster"],
      ["middle left black", "turn left, right wheel a little faster"],
      ["only the right black", "sharp right, right wheel stops"],
      ["only the left black", "sharp left, left wheel stops"],
      ["nothing fits, for example all white", "the last movement goes on"],
    ],
    final: [
      ["one to three black", "their average is the position of the line, steer against position and change"],
      ["all white", "turn to the side where the line was"],
      ["four or five black", "a crossing, keep the direction"],
    ],
  };
  const WHY = {                                  // why a lap ended too early
    trial1: {
      1: "Lost the line. This program reads black and white the wrong way round, so it creeps ahead and never steers.",
      2: "Lost the line. This program reads black and white the wrong way round, so it creeps ahead and never steers.",
    },
    trial2: { 1: "Lost the line. All four sensors are white, and this program takes that for “straight ahead”.", 2: "Stopped too early. All four sensors were black, and this program takes that for the end." },
    trial3: { 3: "Stopped. All three sensors are black, and this program takes that for the end.", 6: "Stopped. No sensor sees the line, and then this program switches the motors off." },
    trial4: { 0: "Stopped. Four sensors are black, and this program takes that for the end.", 7: "Lost the line. No rule fits when all sensors are white, so the last movement goes on." },
    final: {},
  };

  let track = null;
  let trackPath = null;                          // the line as a drawing, in metres
  let run = null;
  let running = false;
  let trace = [];
  let pen = null;                                // points of the line that is being drawn
  let lastFrame = 0;
  let shownRule = -2;
  const tracks = {};                             // finished tracks and their results
  const background = SMOOTH.background();

  const chosen = (name) => document.querySelector(`input[name="${name}"]:checked`).value;
  const seconds = (value) => `${value.toFixed(1)} s`;

  // ------------------------------------------------------------------ a new run
  function useTrack() {
    const name = chosen("track");
    if (!tracks[name] && name !== "own") tracks[name] = { track: LINE.track(name), rows: null };
    const entry = tracks[name];
    track = entry ? entry.track : null;
    trackPath = null;
    if (track) {
      trackPath = new Path2D();
      track.points.forEach(([x, y], i) => (i ? trackPath.lineTo(x, y) : trackPath.moveTo(x, y)));
      trackPath.closePath();
    }
    $("floor").classList.toggle("drawing", name === "own");
    showResults();
    if (entry && !entry.rows) {
      background(LINE.compare(entry.track, (rows) => {
        entry.rows = rows;
        if (tracks[chosen("track")] === entry) showResults();
      }), (rows) => {
        entry.rows = rows;
        entry.done = true;
        if (tracks[chosen("track")] === entry) showResults();
      });
    } else if (!entry || entry.done) background([][Symbol.iterator]());          // nothing to calculate
  }

  function restart(go) {
    trace = [];
    run = track ? new LINE.Run(track, chosen("program"), { base: Number($("base").value) }) : null;
    setRunning(Boolean(go && run));
    $("start").disabled = !run;
    $("back").disabled = !run;
    if (!run) tell("Draw a closed line in the picture, with the mouse or your finger.");
    else if (go) tell("The robot follows the line.");
    else tell("Press Start.");
    showValues();
  }

  function setRunning(value) {
    running = value;
    $("start").textContent = running ? "Pause" : run && run.state !== "drives" ? "Another lap" : "Start";
  }

  function whyLost() {
    const reason = WHY[run.name][run.board.rule];
    if (reason) return reason;
    if (run.name === "final" && chosen("track") === "own") return "You win: the final code lost your line.";
    return "Lost the line. This speed is too high here.";
  }

  function tell(text, bad = false) {
    if ($("message").textContent !== text) $("message").textContent = text;
    $("message").classList.toggle("bad", bad);
  }

  function useProgram(base) {                    // every program brings its own base speed
    $("base").value = base || PROGRAMS[chosen("program")].base;
    showSettings();
    const list = $("rules");
    list.replaceChildren(...RULES[chosen("program")].map(([when, what]) => {
      const row = document.createElement("li");
      const condition = document.createElement("strong");
      condition.textContent = when;
      row.append(condition, document.createTextNode(` ${what}`));
      return row;
    }));
    shownRule = -2;
  }

  function showSettings() {
    const own = PROGRAMS[chosen("program")].base;
    const value = Number($("base").value);
    $("baseOut").textContent = value === own ? `${value}, as in the program` : `${value} instead of ${own}`;
    $("fastOut").textContent = TIME_NAMES[Number($("fast").value)];
  }

  // ------------------------------------------------------------------ drawing
  function prepare(canvas, ratio) {
    const density = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.clientWidth || 1080;
    const height = Math.round(width * ratio);
    if (canvas.width !== Math.round(width * density) || canvas.height !== Math.round(height * density)) {
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
    }
    const g = canvas.getContext("2d");
    g.setTransform(density, 0, 0, density, 0, 0);
    g.clearRect(0, 0, width, height);
    return { g, width, height };
  }

  function drawBar(g) {                          // black bar at the start, in metres
    if (!run || !run.program.bar) return;
    const [x, y] = track.at(track.start);
    g.save();
    g.translate(x, y);
    g.rotate(track.heading(track.start));
    g.fillStyle = COLOUR.black;
    g.fillRect(-BAR.wide / 2, -BAR.long / 2, BAR.wide, BAR.long);
    g.restore();
  }

  function drawFloor() {
    const { g, width, height } = prepare($("floor"), FLOOR.height / FLOOR.width);
    const scale = width / FLOOR.width;
    g.fillStyle = COLOUR.floor;
    g.strokeStyle = COLOUR.line;
    g.lineWidth = 1;
    g.beginPath();
    g.roundRect(0.5, 0.5, width - 1, height - 1, 6);
    g.fill();
    g.stroke();

    if (pen) {                                   // the visitor draws
      g.strokeStyle = COLOUR.black;
      g.lineWidth = LINE_WIDTH * scale;
      g.lineCap = "round";
      g.lineJoin = "round";
      g.beginPath();
      pen.forEach(([x, y], i) => (i ? g.lineTo(x * scale, height - y * scale) : g.moveTo(x * scale, height - y * scale)));
      g.stroke();
      return;
    }
    if (!run) {
      g.fillStyle = COLOUR.soft;
      g.font = `${Math.max(15, Math.min(22, width / 40))}px ${FONT}`;
      g.textAlign = "center";
      g.textBaseline = "middle";
      g.fillText("Draw a closed line here", width / 2, height / 2);
      return;
    }

    g.save();
    g.translate(0, height);
    g.scale(scale, -scale);                      // now in metres, y points up
    g.strokeStyle = COLOUR.black;
    g.lineWidth = LINE_WIDTH;
    g.lineJoin = "round";
    g.stroke(trackPath);
    drawBar(g);
    if (trace.length > 1) {
      g.strokeStyle = COLOUR.path;
      g.lineWidth = 2 / scale;
      g.beginPath();
      trace.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.stroke();
    }
    drawRobot(g, scale);
    g.restore();
  }

  function drawRobot(g, scale) {                 // the car from above, forward is to the right
    g.save();
    g.translate(run.x, run.y);
    g.rotate(run.angle);
    g.lineWidth = Math.max(0.004, 1.2 / scale);
    g.strokeStyle = COLOUR.ink;
    g.fillStyle = "rgba(0, 112, 107, 0.78)";
    g.beginPath();
    g.roundRect(-0.125, -0.05, 0.25, 0.1, 0.018);
    g.fill();
    g.stroke();
    g.fillStyle = COLOUR.ink;
    for (const end of [-1, 1]) {
      for (const side of [-1, 1]) {
        g.beginPath();
        g.roundRect((end * ROBOT.axles) / 2 - 0.0325, (side * ROBOT.side) / 2 - 0.0135, 0.065, 0.027, 0.005);
        g.fill();
      }
    }
    g.fillRect(0.12, -0.03, ROBOT.ahead - 0.12, 0.006);            // holders of the sensors
    g.fillRect(0.12, 0.024, ROBOT.ahead - 0.12, 0.006);
    g.fillRect(ROBOT.ahead - 0.008, -0.045, 0.016, 0.09);
    for (const pin of run.program.sensors) {
      g.fillStyle = run.sees(SENSORS[pin]) ? "#ffd21f" : COLOUR.floor;
      g.beginPath();
      g.arc(ROBOT.ahead, SENSORS[pin], 0.0062, 0, 2 * Math.PI);
      g.fill();
    }
    g.restore();
  }

  function drawSensors() {                       // the floor under the sensors, forward is up
    const canvas = $("sensors");
    const { g, width, height } = prepare(canvas, 0.62);
    g.fillStyle = COLOUR.floor;
    g.fillRect(0, 0, width, height);
    if (run && !pen) {
      const scale = width / 0.2;
      g.save();
      g.translate(width / 2, height * 0.52);
      g.scale(scale, -scale);
      g.rotate(Math.PI / 2 - run.angle);
      const [x, y] = run.place(0);
      g.translate(-x, -y);
      g.strokeStyle = COLOUR.black;
      g.lineWidth = LINE_WIDTH;
      g.lineJoin = "round";
      g.stroke(trackPath);
      drawBar(g);
      g.restore();
      g.lineWidth = 2;
      for (const pin of run.program.sensors) {
        const black = run.sees(SENSORS[pin]);
        g.fillStyle = black ? "#ffd21f" : COLOUR.floor;
        g.strokeStyle = black ? "#ffffff" : COLOUR.soft;
        g.beginPath();
        g.arc(width / 2 - SENSORS[pin] * scale, height * 0.52, 0.0062 * scale, 0, 2 * Math.PI);
        g.fill();
        g.stroke();
      }
    }
    g.strokeStyle = COLOUR.line;
    g.lineWidth = 1;
    g.strokeRect(0.5, 0.5, width - 1, height - 1);
  }

  // ------------------------------------------------------------------ numbers
  function showValues() {
    $("valLap").textContent = run ? seconds(run.lap || run.time) : "–";
    $("valMean").textContent = run && run.time > 0.2 ? `${(1000 * run.mean).toFixed(0)} mm` : "–";
    $("valSpeed").textContent = run ? `${Math.abs((run.leftSpeed + run.rightSpeed) / 2).toFixed(2)} m/s` : "–";
    const rate = run && run.time > 1 ? run.board.decisions / run.time : 0;
    $("valRate").textContent = !rate ? "–" : rate > 900 ? "over 1,000" : `${Math.round(rate)}`;
    const rule = run ? run.board.rule : -1;
    if (rule !== shownRule) {
      [...$("rules").children].forEach((row, i) => row.classList.toggle("active", i === rule));
      shownRule = rule;
    }
  }

  function showResults() {
    const entry = tracks[chosen("track")];
    for (const name of Object.keys(PROGRAMS)) {
      const row = document.querySelector(`[data-program="${name}"]`);
      row.classList.toggle("now", name === chosen("program"));
      const result = entry && entry.rows && entry.rows[name];
      const [own, best] = row.querySelectorAll("td");
      own.textContent = !entry ? "–" : !result ? "…" : result.own.state === "ready" ? seconds(result.own.lap) : "no lap";
      own.classList.toggle("bad", Boolean(result && result.own.state !== "ready"));
      best.textContent = !entry ? "–" : !result || !result.done ? "…" : result.best ? `${seconds(result.best.lap)} (${result.best.base})` : "no lap";
      best.classList.toggle("bad", Boolean(result && result.done && !result.best));
    }
  }

  // ------------------------------------------------------------------ the clock
  function frame(now) {
    const passed = Math.min(0.05, (now - lastFrame) / 1000);
    lastFrame = now;
    if (running && run && !pen) {
      const steps = Math.round(passed * TIMES[Number($("fast").value)] * 1000);
      for (let i = 0; i < steps && run.state === "drives"; i++) {
        run.step();
        if (Math.round(run.time * 1000) % 15 === 0) trace.push(run.place(0));
      }
      if (run.state !== "drives") {
        setRunning(false);
        if (run.state === "ready") tell(`One lap in ${seconds(run.lap)}, on average ${(1000 * run.mean).toFixed(0)} mm away from the line.`);
        else tell(whyLost(), true);
      }
      showValues();
    }
    drawFloor();
    drawSensors();
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------ drawing a track by hand
  function penPlace(event) {
    const box = $("floor").getBoundingClientRect();
    return [((event.clientX - box.left) / box.width) * FLOOR.width, (1 - (event.clientY - box.top) / box.height) * FLOOR.height];
  }

  $("floor").addEventListener("pointerdown", (event) => {
    if (chosen("track") !== "own") return;
    event.preventDefault();
    try { $("floor").setPointerCapture(event.pointerId); } catch { /* the pointer is already gone */ }
    pen = [penPlace(event)];
    tell("Draw a closed line. The end is joined to the beginning.");
  });
  $("floor").addEventListener("pointermove", (event) => {
    if (pen) pen.push(penPlace(event));
  });
  const endOfLine = () => {
    if (!pen) return;
    const made = LINE.drawnTrack(pen);
    pen = null;
    if (made) tracks.own = { track: made, rows: null };
    useTrack();
    restart(Boolean(made));
    if (!made) tell("That line is too short. Draw a longer one, with the mouse or your finger.", true);
  };
  $("floor").addEventListener("pointerup", endOfLine);
  $("floor").addEventListener("pointercancel", endOfLine);

  // ------------------------------------------------------------------ controls
  for (const input of document.querySelectorAll('input[name="program"]')) {
    input.addEventListener("change", () => {
      useProgram();
      showResults();
      restart(running || (run && run.state !== "drives"));
    });
  }
  for (const input of document.querySelectorAll('input[name="track"]')) {
    input.addEventListener("change", () => {
      useTrack();
      restart(running || (run && run.state !== "drives"));
    });
  }
  $("base").addEventListener("input", () => {
    showSettings();
    restart(running || (run && run.state !== "drives"));
  });
  $("fast").addEventListener("input", showSettings);
  $("start").addEventListener("click", () => {
    if (run.state !== "drives") restart(true);
    else {
      setRunning(!running);
      tell(running ? "The robot follows the line." : "Paused.");
    }
  });
  $("back").addEventListener("click", () => restart(false));

  function choose(trackName, programName, base) {
    document.querySelector(`input[name="track"][value="${trackName}"]`).checked = true;
    document.querySelector(`input[name="program"][value="${programName}"]`).checked = true;
    useProgram(base);
    useTrack();
    restart(true);
    $("simulation").scrollIntoView({ behavior: "smooth", block: "start" });
  }
  const TRIES = {
    corner: () => choose("corners", "trial3"),
    faster: () => choose("oval", "trial4", 160),
    draw: () => choose("own", "final"),
  };
  for (const button of document.querySelectorAll("[data-try]")) {
    button.addEventListener("click", () => TRIES[button.dataset.try]());
  }

  useProgram();
  useTrack();
  restart(!window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  requestAnimationFrame((now) => {
    lastFrame = now;
    requestAnimationFrame(frame);
  });
})();
