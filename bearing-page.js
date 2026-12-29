/* Drawing, sound and controls of the bearing page. The method is in bearing-model.js. */
"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
  const COLOUR = {
    ink: "#122d46", soft: "#5b7083", accent: "#00706b", line: "#c9d6dc", red: "#b03a2e",
    steel: "#dfe8ea", ball: "#ffffff", rhythm: "#c48a17",
  };
  const FONT = '"Segoe UI", system-ui, sans-serif';
  const { rate, limit, recordings } = BEARING_DATA;
  const LETTERS = "ABCDEFGH";
  const SOUND_SPEED = [1, 0.5, 0.25, 0.125];
  const SOUND_NAMES = ["normal", "2 times slower", "4 times slower", "8 times slower"];
  const SLOW_MOTION = 60;
  const HIGHEST_FREQUENCY = 520;           // Hz, right end of the chart

  const results = new Map();               // calculated once for each motor
  const solved = new Set();
  let motor = 0;
  let answer = null;                       // the part that the visitor compares with
  let angle = 0;                           // of the shaft in the drawing
  let flash = 0;
  let lastFrame = 0;
  let audio = null;
  let source = null;

  // ------------------------------------------------------------------ results
  function result(index) {
    if (!results.has(index)) results.set(index, BEARING.examine(recordings[index], rate));
    return results.get(index);
  }

  // What the physics can say: a part, or "none"
  function verdict(index) {
    const entries = Object.entries(result(index).scores).sort((a, b) => b[1] - a[1]);
    return entries[0][1] > limit ? entries[0][0] : "none";
  }

  const millimetres = (recording) => (recording.size * 0.0254).toFixed(2);
  const partName = { "Inner race": "the inner race", "Outer race": "the outer race", Ball: "a ball" };

  // ------------------------------------------------------------------ answers
  function choose(part) {
    answer = part;
    const recording = recordings[motor];
    const right = verdict(motor);
    const expected = BEARING.rhythms(recording.rpm);
    for (const button of document.querySelectorAll("[data-answer]")) {
      button.setAttribute("aria-pressed", String(button.dataset.answer === part));
    }

    if (part !== right) {
      const hint = part === "none"
        ? "Look again. One rhythm stands out. Choose a part and compare the lines."
        : `The peaks do not fit the lines of ${partName[part]}, ${Math.round(expected[part])} shocks per second.`;
      say(hint, true);
      return draw();
    }

    solved.add(motor);
    if (part !== "none") {
      say(`Right. The shocks come about ${Math.round(expected[part])} times per second. This is ${partName[part]}, with a damage of ${millimetres(recording)} mm.`);
    } else if (recording.part === "Healthy") {
      say("Right. No rhythm stands out, and this bearing is healthy.");
    } else {
      say(`Right, there is no clear sign. But this bearing is damaged: ${partName[recording.part]}, ${millimetres(recording)} mm. This is why I do not trust one method alone.`);
    }
    showSolved();
    return draw();
  }

  function say(text, bad = false) {
    $("message").textContent = text;
    $("message").classList.toggle("bad", bad);
  }

  function showSolved() {
    $("solved").textContent = `${solved.size} of ${recordings.length}`;
    for (const label of document.querySelectorAll("#motors label")) {
      label.classList.toggle("done", solved.has(Number(label.dataset.motor)));
    }
    const known = solved.has(motor);
    const { scores } = result(motor);
    for (const [id, part] of [["scoreInner", "Inner race"], ["scoreOuter", "Outer race"], ["scoreBall", "Ball"]]) {
      $(id).textContent = known ? scores[part].toFixed(1) : "–";
      $(id).classList.toggle("high", known && scores[part] > limit);
    }
  }

  // ------------------------------------------------------------------ drawing
  function prepare(canvas, ratio) {
    const density = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.clientWidth || 340;
    const height = Math.max(230, width * ratio);
    if (canvas.width !== Math.round(width * density) || canvas.height !== Math.round(height * density)) {
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
    }
    const g = canvas.getContext("2d");
    g.setTransform(density, 0, 0, density, 0, 0);
    g.clearRect(0, 0, width, height);
    return { g, width, height };
  }

  function drawSpectrum() {
    const { g, width, height } = prepare($("spectrum"), 0.46);
    const { step, height: peaks } = result(motor).spectrum;
    const recording = recordings[motor];
    const left = 14;
    const right = 14;
    const top = 26;
    const bottom = 30;
    const count = Math.floor(HIGHEST_FREQUENCY / step);
    const first = Math.ceil(12 / step);
    const background = BEARING.median(peaks.subarray(first, count));
    let highest = 0;
    for (let k = first; k < count; k++) highest = Math.max(highest, peaks[k]);
    highest = Math.max(highest * 1.08, 12 * background);
    const X = (frequency) => left + frequency / HIGHEST_FREQUENCY * (width - left - right);
    const Y = (value) => top + (1 - value / highest) * (height - top - bottom);

    g.font = `13px ${FONT}`;
    g.textBaseline = "alphabetic";
    g.lineWidth = 1;
    for (let frequency = 0; frequency <= 500; frequency += 100) {
      g.strokeStyle = COLOUR.line;
      g.beginPath();
      g.moveTo(X(frequency), top);
      g.lineTo(X(frequency), height - bottom);
      g.stroke();
      g.fillStyle = COLOUR.soft;
      g.textAlign = frequency === 0 ? "left" : "center";
      g.fillText(frequency, X(frequency), height - bottom + 18);
    }
    g.textAlign = "right";
    g.fillText("shocks per second", width - right, 15);

    if (answer && answer !== "none") {     // rhythm of the chosen part and its multiples
      const expected = BEARING.rhythms(recording.rpm)[answer];
      g.strokeStyle = COLOUR.rhythm;
      g.lineWidth = 2;
      g.setLineDash([3, 5]);
      for (let multiple = 1; multiple * expected < HIGHEST_FREQUENCY; multiple++) {
        g.beginPath();
        g.moveTo(X(multiple * expected), top);
        g.lineTo(X(multiple * expected), height - bottom);
        g.stroke();
      }
      g.setLineDash([]);
      g.fillStyle = "#8a5f0a";
      g.textAlign = "left";
      g.fillText(`${answer}: ${Math.round(expected)}`, X(expected) + 6, top + 12);
    }

    g.strokeStyle = COLOUR.ink;
    g.lineWidth = 1.4;
    g.lineJoin = "round";
    g.beginPath();
    for (let k = first; k < count; k++) {
      if (k === first) g.moveTo(X(k * step), Y(peaks[k]));
      else g.lineTo(X(k * step), Y(peaks[k]));
    }
    g.stroke();
  }

  function drawBearing(seconds) {
    const { g, width, height } = prepare($("bearing"), 1);
    const middle = { x: width / 2, y: height / 2 };
    const outside = Math.min(width, height) / 2 - 10;
    const scale = outside / 26;            // the bearing is 52 mm wide
    const circle = 39.04 / 2 * scale;
    const radius = 7.94 / 2 * scale;
    const { shaft, cage } = BEARING.rhythms(recordings[motor].rpm);
    const known = solved.has(motor) ? recordings[motor].part : null;

    angle += 2 * Math.PI * shaft / SLOW_MOTION * seconds;
    const cageAngle = angle * cage / shaft;

    const ring = (r1, r2, fill) => {
      g.beginPath();
      g.arc(middle.x, middle.y, r1, 0, 2 * Math.PI);
      g.moveTo(middle.x + r2, middle.y);
      g.arc(middle.x, middle.y, r2, 0, 2 * Math.PI, true);
      g.fillStyle = fill;
      g.fill();
      g.strokeStyle = COLOUR.ink;
      g.lineWidth = 1.5;
      g.stroke();
    };
    ring(outside, circle + radius * 0.86, COLOUR.steel);
    ring(circle - radius * 0.86, 12.5 * scale, COLOUR.steel);

    // A line on the inner ring shows that it turns
    g.beginPath();
    g.moveTo(middle.x + Math.cos(angle) * 12.5 * scale, middle.y + Math.sin(angle) * 12.5 * scale);
    g.lineTo(middle.x + Math.cos(angle) * (circle - radius), middle.y + Math.sin(angle) * (circle - radius));
    g.stroke();

    const mark = (x, y) => {
      g.beginPath();
      g.arc(x, y, 5 + 7 * flash, 0, 2 * Math.PI);
      g.fillStyle = `rgba(176, 58, 46, ${0.85 - 0.4 * flash})`;
      g.fill();
    };

    const spin = angle * (1 - BEARING.RATIO ** 2) / (2 * BEARING.RATIO);
    let hit = false;
    for (let i = 0; i < BEARING.BALLS; i++) {
      const place = cageAngle + 2 * Math.PI * i / BEARING.BALLS;
      const x = middle.x + Math.cos(place) * circle;
      const y = middle.y + Math.sin(place) * circle;
      g.beginPath();
      g.arc(x, y, radius, 0, 2 * Math.PI);
      g.fillStyle = COLOUR.ball;
      g.fill();
      g.strokeStyle = COLOUR.ink;
      g.stroke();
      if (known === "Outer race" && near(place, Math.PI / 2)) hit = true;
      if (known === "Inner race" && near(place, angle)) hit = true;
      if (known === "Ball" && i === 0) {
        const own = place - spin;
        mark(x + Math.cos(own) * radius * 0.8, y + Math.sin(own) * radius * 0.8);
        if (near(own, place) || near(own, place + Math.PI)) hit = true;
      }
    }
    flash = hit ? 1 : Math.max(0, flash - seconds * 5);
    if (known === "Outer race") mark(middle.x, middle.y + circle + radius);
    if (known === "Inner race") {
      mark(middle.x + Math.cos(angle) * (circle - radius), middle.y + Math.sin(angle) * (circle - radius));
    }
  }

  // Are two directions almost the same?
  function near(a, b) {
    const difference = Math.abs(((a - b) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI);
    return difference < 0.08;
  }

  function draw() {
    drawSpectrum();
    showSolved();
  }

  function frame(now) {
    const seconds = Math.min(0.05, (now - lastFrame) / 1000 || 0);
    lastFrame = now;
    drawBearing(seconds);
    if (moving) requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------ sound
  function stopSound() {
    if (source) source.stop();
    source = null;
    $("listen").textContent = "Listen";
  }

  function startSound() {
    if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
    const { signal } = result(motor);
    const n = signal.length;
    const buffer = audio.createBuffer(1, n, rate);
    const sound = buffer.getChannelData(0);
    const level = Math.sqrt(signal.reduce((sum, value) => sum + value * value, 0) / n);
    const fade = 240;                      // 20 ms at both ends, so that the loop does not click
    for (let i = 0; i < n; i++) {
      const edge = Math.min(1, i / fade, (n - 1 - i) / fade);
      sound[i] = Math.max(-1, Math.min(1, 0.13 * signal[i] / level)) * edge;
    }
    source = audio.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    source.playbackRate.value = SOUND_SPEED[Number($("slow").value)];
    source.connect(audio.destination);
    audio.resume();
    source.start();
    $("listen").textContent = "Stop the sound";
  }

  // ------------------------------------------------------------------ controls
  function selectMotor(index) {
    const playing = Boolean(source);
    stopSound();
    motor = index;
    answer = solved.has(index) ? verdict(index) : null;
    if (answer) choose(answer);
    else {
      for (const button of document.querySelectorAll("[data-answer]")) button.setAttribute("aria-pressed", "false");
      say(`Motor ${LETTERS[index]}, ${recordings[index].rpm} turns per minute. Look at the peaks, then choose a part.`);
      draw();
    }
    if (playing) startSound();
    if (!moving) drawBearing(0);
  }

  recordings.forEach((recording, index) => {
    const label = document.createElement("label");
    label.dataset.motor = index;
    label.innerHTML = `<input type="radio" name="motor" value="${index}"> <span>${LETTERS[index]}</span>`;
    label.querySelector("input").checked = index === 0;
    label.querySelector("input").addEventListener("change", () => selectMotor(index));
    $("motors").append(label);
  });
  for (const button of document.querySelectorAll("[data-answer]")) {
    button.addEventListener("click", () => {
      choose(button.dataset.answer);
      if (!moving) drawBearing(0);
    });
  }
  $("listen").addEventListener("click", () => (source ? stopSound() : startSound()));
  $("slow").addEventListener("input", () => {
    const step = Number($("slow").value);
    $("slowOut").textContent = SOUND_NAMES[step];
    if (source) source.playbackRate.value = SOUND_SPEED[step];
  });
  window.addEventListener("resize", () => {
    draw();
    if (!moving) drawBearing(0);
  });

  const moving = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  selectMotor(0);
  drawBearing(0);
  if (moving) requestAnimationFrame(frame);
})();
