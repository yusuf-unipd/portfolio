/* Drawing and controls of the thin sheet. The model is in sheet-model.js. */
"use strict";

(() => {
  const { CYCLE, ALLOWED, Cell } = SHEET;
  const $ = (id) => document.getElementById(id);
  const COLOUR = {
    ink: "#122d46", soft: "#5b7083", accent: "#00706b", line: "#c9d6dc", red: "#b03a2e",
    rail: "#d5dfe4", calm: "#cfe6e3", white: "#ffffff",
  };
  const FONT = '"Segoe UI", system-ui, sans-serif';
  const HISTORY = 10;                      // s
  const HEIGHT = 2.35;                     // m, visible height of the picture
  const WAY = 1.5;                         // m, distance between the places A and B

  let cell;
  let swing = [];                          // [time, mm]
  let view = { scale: 200, left: 0.55, right: 4 };
  let lastFrame = 0;
  let rest = 0;
  let started = null;                      // time when the present move began
  let stopped = null;                      // time when the axis stopped
  let lastLoud = -Infinity;                // last moment with more than the allowed swing
  let largestAfter = 0;
  let reported = "";                       // last thing that was said about this move
  let measuring = null;
  let scaleOfChart = 40;

  const chosenMode = () => document.querySelector('input[name="mode"]:checked').value;
  const chosenSheet = () => SHEET_DATA.find((item) =>
    item.length === Number($("length").value) && item.thickness === Number($("thickness").value));
  const realFactor = () => 1 + Number($("real").value) / 100;
  const place = (side) => (view.left + view.right) / 2 + (side * WAY) / 2;          // -1 is A, +1 is B
  const say = (words, bad = false) => {
    $("message").textContent = words;
    $("message").classList.toggle("bad", bad);
  };

  function newSheet() {
    const position = cell ? cell.axis.target : place(-1);
    cell = new Cell(chosenSheet());
    for (const state of [cell.axis.state, cell.robot]) state.position = position;
    cell.axis.target = position;
    cell.shaper.position.fill(position);
    cell.setReal(realFactor());
    cell.setControl(chosenMode());
    swing = [];
    started = stopped = measuring = null;
    lastLoud = -Infinity;
    largestAfter = 0;
    $("measure").disabled = false;
    $("lengthOut").textContent = `${cell.data.length} m`;
    $("thicknessOut").textContent = `${cell.data.thickness} mm`;
    showReal();
    showValues();
  }

  // The next sheet of the same kind: the swing of the last move must not disturb the comparison
  function calmSheet() {
    cell.sheet.q.fill(0);
    cell.sheet.v.fill(0);
    started = stopped = null;
    lastLoud = -Infinity;
    largestAfter = 0;
    reported = "";
    say(`A new, calm sheet. Press "${$("other").textContent.trim()}".`);
  }

  function showReal() {
    const percent = Number($("real").value);
    $("realOut").textContent = percent === 0 ? "as calculated" : `${Math.abs(percent)}% ${percent < 0 ? "slower" : "faster"}`;
  }

  function command(x) {
    const target = Math.max(view.left, Math.min(view.right, x));
    if (Math.abs(target - cell.axis.target) < 0.002) return;
    if (started === null || !cell.moving) started = cell.time;
    stopped = null;
    largestAfter = 0;
    reported = "";
    cell.moveTo(target);
    if (!measuring) say("The axis is moving.");
  }

  const otherPlace = () => (cell.axis.target > place(0) ? place(-1) : place(1));

  /* The controller makes a short move without shaper and measures the time of three swings after the stop. */
  function measure() {
    cell.setControl("none");
    measuring = { crossings: [], last: 0 };
    $("measure").disabled = true;
    command(cell.axis.target + (cell.axis.target > place(0) ? -0.4 : 0.4));
    say("The axis makes a short move without the shaper and measures the swing.");
  }

  function endMeasurement(frequency) {
    const old = cell.expected;
    measuring = started = stopped = null;
    $("measure").disabled = false;
    document.querySelector('input[name="mode"][value="shaper"]').checked = true;
    cell.learn(frequency);
    cell.setControl("shaper");
    cell.sheet.q.fill(0);                  // the next sheet of the same kind
    cell.sheet.v.fill(0);
    say(`Measured: ${frequency.toFixed(2)} Hz instead of ${old.toFixed(2)} Hz. Now move the next sheet of this kind.`);
  }

  function watchMeasurement(value) {
    if (stopped === null || cell.time < stopped + 0.3) {
      measuring.last = value;
      return;
    }
    if (measuring.last < 0 && value >= 0) {
      const share = -measuring.last / (value - measuring.last);
      measuring.crossings.push(cell.time - CYCLE * (1 - share));
    }
    measuring.last = value;
    const { crossings } = measuring;
    if (crossings.length === 4) endMeasurement(3 / (crossings[3] - crossings[0]));
  }

  function simulate(seconds) {
    const steps = Math.round(seconds / CYCLE);
    for (let i = 0; i < steps; i++) {
      const wasMoving = cell.moving;
      cell.step();
      const value = cell.sheet.corner();
      if (Math.abs(value) > ALLOWED) lastLoud = cell.time;
      if (wasMoving && !cell.moving) stopped = cell.time;
      if (stopped !== null) largestAfter = Math.max(largestAfter, Math.abs(value));
      if (measuring) watchMeasurement(value);
      if (i % 10 === 0) swing.push([cell.time, value]);
    }
    while (swing.length && swing[0][0] < cell.time - HISTORY) swing.shift();
    report();
  }

  function report() {
    if (started === null || stopped === null || measuring) return;
    const calm = cell.time - lastLoud > 0.6 && cell.time - stopped > 0.4;
    const state = calm ? "calm" : largestAfter > ALLOWED ? "loud" : "";
    if (!state || state === reported) return;
    reported = state;
    const ready = Math.max(stopped, lastLoud) - started;
    if (calm) say(`The sheet is calm. The next step can start after ${ready.toFixed(1)} s.`);
    else say("The axis stands still, but the sheet still swings.", true);
  }

  function showValues() {
    const now = Math.abs(cell.sheet.corner());
    const recent = swing.slice(-70).reduce((most, [, value]) => Math.max(most, Math.abs(value)), now);
    $("valSwing").textContent = `${recent < 0.5 ? 0 : Math.round(recent)} mm`;
    $("valAfter").textContent = stopped === null ? "–" : `${largestAfter < 9.5 ? largestAfter.toFixed(1) : Math.round(largestAfter)} mm`;
    const calm = stopped !== null && started !== null && cell.time - lastLoud > 0.6 && cell.time - stopped > 0.4;
    if (calm) $("valReady").textContent = `${(Math.max(stopped, lastLoud) - started).toFixed(1)} s`;
    else $("valReady").textContent = started === null ? "–" : "not yet";
    $("valFrequency").textContent = `${cell.expected.toFixed(2)} Hz`;
    $("other").textContent = cell.axis.target > place(0) ? "Go to A" : "Go to B";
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

  function drawCell() {
    const { g, width, height } = prepare($("cell"), 0.46, 300);
    const s = height / HEIGHT;
    view = { scale: s, left: 0.4, right: width / s - 0.3 };
    const X = (x) => x * s;
    const Y = (y) => height / 2 - y * s;
    const x = cell.robot.position;

    // Rail and target
    g.fillStyle = COLOUR.rail;
    g.fillRect(0, Y(0.09), width, 0.18 * s);
    g.strokeStyle = COLOUR.white;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, Y(0));
    g.lineTo(width, Y(0));
    g.stroke();
    g.strokeStyle = COLOUR.accent;
    g.lineWidth = 1.5;
    g.setLineDash([5, 6]);
    g.beginPath();
    g.moveTo(X(cell.axis.target), Y(1.1));
    g.lineTo(X(cell.axis.target), Y(-1.1));
    g.stroke();
    g.setLineDash([]);

    g.fillStyle = COLOUR.soft;
    g.font = `600 ${Math.max(14, 0.1 * s)}px ${FONT}`;
    g.textAlign = "left";
    g.textBaseline = "middle";
    for (const [side, name] of [[-1, "A"], [1, "B"]]) {
      g.fillRect(X(place(side)) - 1, Y(-0.09), 2, 0.09 * s);
      g.fillText(name, X(place(side)) + 7, Y(-0.17));
    }

    // Gripper with five suction cups on its right side
    g.fillStyle = COLOUR.ink;
    g.fillRect(X(x - 0.26), Y(0.16), 0.2 * s, 0.32 * s);
    g.fillRect(X(x - 0.12), Y(0.36), 0.055 * s, 0.72 * s);
    g.fillStyle = COLOUR.soft;
    for (const y of [-0.3, -0.15, 0, 0.15, 0.3]) {
      g.fillRect(X(x - 0.065), Y(y + 0.012), 0.045 * s, 0.024 * s);
      g.fillRect(X(x - 0.022), Y(y + 0.03), 0.02 * s, 0.06 * s);
    }

    // Sheet: the long edge, true to scale
    const { length, thickness } = cell.data;
    const shape = cell.sheet.profile();
    g.strokeStyle = COLOUR.accent;
    g.lineCap = "round";
    g.lineJoin = "round";
    g.lineWidth = 2 + 1.2 * thickness;
    g.beginPath();
    shape.forEach((w, i) => {
      const y = length * (i / (shape.length - 1) - 0.5);
      if (i === 0) g.moveTo(X(x + w), Y(y));
      else g.lineTo(X(x + w), Y(y));
    });
    g.stroke();
  }

  function drawChart() {
    const { g, width, height } = prepare($("chart"), 0.27, 210);
    const left = 52;
    const right = width - 12;
    const top = 14;
    const bottom = height - 28;
    const largest = swing.reduce((most, [, value]) => Math.max(most, Math.abs(value)), 0);
    const wanted = Math.max(20, largest * 1.12);
    scaleOfChart += (wanted - scaleOfChart) * (wanted > scaleOfChart ? 0.35 : 0.04);
    const X = (time) => right - ((cell.time - time) / HISTORY) * (right - left);
    const Y = (mm) => (top + bottom) / 2 - (mm / scaleOfChart) * (bottom - top) / 2;

    g.fillStyle = COLOUR.calm;
    g.fillRect(left, Y(ALLOWED), right - left, Y(-ALLOWED) - Y(ALLOWED));
    const steps = [5, 10, 20, 50, 100, 200];
    const step = steps.find((value) => scaleOfChart / value < 3.2) || 200;
    g.font = `13.5px ${FONT}`;
    g.textBaseline = "middle";
    g.textAlign = "right";
    g.lineWidth = 1;
    for (let value = -step * 3; value <= step * 3; value += step) {
      if (Math.abs(value) > scaleOfChart) continue;
      g.strokeStyle = value === 0 ? COLOUR.soft : COLOUR.line;
      g.beginPath();
      g.moveTo(left, Y(value));
      g.lineTo(right, Y(value));
      g.stroke();
      g.fillStyle = COLOUR.soft;
      g.fillText(value === 0 ? "0 mm" : `${value}`.replace("-", "−"), left - 8, Y(value));
    }
    g.textBaseline = "alphabetic";
    g.textAlign = "left";
    g.fillText("10 s ago", left, height - 8);
    g.textAlign = "right";
    g.fillText("now", right, height - 8);

    if (stopped !== null && stopped > cell.time - HISTORY) {
      g.strokeStyle = COLOUR.ink;
      g.setLineDash([4, 5]);
      g.beginPath();
      g.moveTo(X(stopped), top);
      g.lineTo(X(stopped), bottom);
      g.stroke();
      g.setLineDash([]);
      g.fillStyle = COLOUR.ink;
      const roomRight = right - X(stopped) > 90;
      g.textAlign = roomRight ? "left" : "right";
      g.fillText("axis stops", X(stopped) + (roomRight ? 6 : -6), top + 10);
    }
    g.save();
    g.beginPath();
    g.rect(left, 0, right - left, height);
    g.clip();
    g.strokeStyle = COLOUR.accent;
    g.lineWidth = 2;
    g.lineJoin = "round";
    g.beginPath();
    swing.forEach(([time, value], i) => (i === 0 ? g.moveTo(X(time), Y(value)) : g.lineTo(X(time), Y(value))));
    g.stroke();
    g.restore();
  }

  function frame(now) {
    const passed = Math.min(0.05, (now - lastFrame) / 1000 || 0);
    lastFrame = now;
    rest += passed;
    const seconds = Math.floor(rest / CYCLE) * CYCLE;
    rest -= seconds;
    if (seconds > 0) simulate(seconds);
    drawCell();
    drawChart();
    showValues();
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------ controls
  const canvas = $("cell");
  let pressed = false;
  const point = (event) => command((event.clientX - canvas.getBoundingClientRect().left) / view.scale);
  canvas.style.touchAction = "pan-y";
  canvas.addEventListener("pointerdown", (event) => {
    pressed = true;
    canvas.setPointerCapture(event.pointerId);
    if (!measuring) point(event);
  });
  canvas.addEventListener("pointermove", (event) => { if (pressed && !measuring) point(event); });
  for (const name of ["pointerup", "pointercancel"]) canvas.addEventListener(name, () => { pressed = false; });
  canvas.addEventListener("keydown", (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key) || measuring) return;
    event.preventDefault();
    command(cell.axis.target + (event.key === "ArrowLeft" ? -0.25 : 0.25));
  });
  $("other").addEventListener("click", () => { if (!measuring) command(otherPlace()); });
  $("measure").addEventListener("click", measure);
  for (const input of document.querySelectorAll('input[name="mode"]')) {
    input.addEventListener("change", () => {
      if (measuring) return;
      cell.setControl(chosenMode());
      if (!cell.moving) calmSheet();
    });
  }
  for (const id of ["length", "thickness"]) $(id).addEventListener("input", newSheet);
  $("real").addEventListener("input", () => {
    cell.setReal(realFactor());
    showReal();
  });

  drawCellOnce();
  function drawCellOnce() {
    cell = new Cell(chosenSheet());
    drawCell();                            // sets the size of the picture
    cell = null;
    newSheet();
  }
  window.SHEET_PAGE = { command, simulate, get cell() { return cell; } };
  requestAnimationFrame(frame);
})();
