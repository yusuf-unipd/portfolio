/* The inspection test: twelve photos, a clock, and the comparison with the AI. */
"use strict";

(() => {
  const $ = (id) => document.getElementById(id);
  const FOLDER = "images/inspection/";
  const SECONDS = 5;
  const COLOUR = { ink: "#122d46", soft: "#5b7083", accent: "#00706b", line: "#c9d6dc", red: "#c44536", good: "#8fb7b4" };
  const FONT = '"Segoe UI", system-ui, sans-serif';
  const TYPES = { pcb1: "Ultrasonic sensor, front", pcb2: "Ultrasonic sensor, back", pcb3: "Infrared sensor", pcb4: "Battery charger" };
  const KINDS = {
    bent: "bent part", melt: "melted plastic", missing: "missing part", scratch: "scratches", extra: "extra part",
    dirt: "dirt", damage: "damage", burnt: "burnt part", "wrong place": "part in the wrong place",
  };
  const { boards, scores, heat_size: [rows, columns] } = INSPECTION_DATA;
  const kindOf = (board) => board.kind.split(",").map((name) => KINDS[name] || name).join(" and ");

  let index = -1;
  let answers = [];
  let shownAt = 0;
  let timer = 0;

  // ------------------------------------------------------------------ the test
  // The next photos are loaded while the visitor looks at this one, so that a slow connection does not disturb the game
  const ahead = new Map();
  function loadAhead(from) {
    for (const { file } of boards.slice(from, from + 3)) {
      if (ahead.has(file)) continue;
      ahead.set(file, new Image());
      ahead.get(file).src = `${FOLDER}${file}.jpg`;
    }
  }

  function begin() {
    index = -1;
    loadAhead(0);
    answers = [];
    $("summary").hidden = true;
    $("begin").hidden = true;
    $("good").hidden = false;
    $("bad").hidden = false;
    next();
  }

  function next() {
    index++;
    if (index === boards.length) return finish();
    loadAhead(index + 1);
    const photo = $("photo");
    const board = `Board ${index + 1} of ${boards.length}`;
    const title = `${board}: ${TYPES[boards[index].type]}`;
    $("message").textContent = title;
    clearTimeout(timer);
    $("clock").classList.remove("run");
    const slow = setTimeout(() => {              // only for a slow connection: the old board must not stay there
      photo.classList.add("hidden");
      $("message").textContent = `${board}: the photo is loading.`;
    }, 200);
    photo.onload = () => {
      photo.onload = null;
      clearTimeout(slow);
      photo.classList.remove("hidden");
      $("message").textContent = title;
      shownAt = performance.now();
      void $("clock").offsetWidth;             // restarts the bar
      $("clock").classList.add("run");
      timer = setTimeout(() => {
        photo.classList.add("hidden");
        $("message").textContent = "Time is over. What do you think?";
      }, SECONDS * 1000);
    };
    photo.alt = `Circuit board ${index + 1}`;
    photo.src = `${FOLDER}${boards[index].file}.jpg`;
    return undefined;
  }

  function answer(defect) {
    if (index < 0 || index >= boards.length || !shownAt) return;
    answers.push({ defect, seconds: Math.min(SECONDS, (performance.now() - shownAt) / 1000) });
    shownAt = 0;
    next();
  }

  function finish() {
    clearTimeout(timer);
    $("clock").classList.remove("run");
    $("photo").classList.remove("hidden");
    $("photo").src = `${FOLDER}start.jpg`;
    $("good").hidden = true;
    $("bad").hidden = true;
    $("begin").hidden = false;
    $("begin").textContent = "Try again";
    const you = boards.filter((board, i) => answers[i].defect === board.defect).length;
    const ai = boards.filter((board) => (board.score > 1) === board.defect).length;
    const seconds = answers.reduce((sum, item) => sum + item.seconds, 0) / answers.length;
    $("valYou").textContent = `${you} of ${boards.length} right`;
    $("valAi").textContent = `${ai} of ${boards.length} right`;
    $("valTime").textContent = `you ${seconds.toFixed(1)} s, AI 0.06 s`;
    $("message").textContent = you > ai ? "You beat the AI." : you === ai ? "A draw." : "The AI was better this time.";
    $("summary").hidden = false;
    index = -1;
    showGallery();
  }

  // ------------------------------------------------------------------ the photos with the answers
  function showGallery() {
    $("gallery").replaceChildren(...boards.map((board, i) => {
      const item = document.createElement("li");
      const youRight = answers[i] && answers[i].defect === board.defect;
      const aiRight = (board.score > 1) === board.defect;
      const truth = board.defect ? `Defective: ${kindOf(board)}` : "Good";
      item.innerHTML = `<div class="photo"><img src="${FOLDER}${board.file}.jpg" width="896" height="576" loading="lazy" alt="Circuit board ${i + 1}, ${truth}"><canvas width="${columns}" height="${rows}"></canvas></div>
        <strong>${truth}</strong><span class="${youRight ? "yes" : "no"}">You: ${youRight ? "right" : "wrong"}</span> <span class="${aiRight ? "yes" : "no"}">AI: ${aiRight ? "right" : "wrong"}</span>`;
      drawHeat(item.querySelector("canvas"), board);
      if (board.defect) {
        const edge = document.createElement("img");
        edge.className = "edge";
        edge.src = `${FOLDER}${board.file}-defect.png`;
        edge.alt = "";
        item.querySelector(".photo").append(edge);
      }
      return item;
    }));
    showLayer();
  }

  function drawHeat(canvas, board) {
    const g = canvas.getContext("2d");
    const picture = g.createImageData(columns, rows);
    const values = Uint8Array.from(atob(board.heat), (letter) => letter.charCodeAt(0));
    values.forEach((value, k) => {             // 100 is the limit
      const share = Math.max(0, Math.min(1, (value - 72) / 60));
      picture.data[4 * k] = 255;
      picture.data[4 * k + 1] = Math.round(215 * (1 - share));
      picture.data[4 * k + 2] = 0;
      picture.data[4 * k + 3] = Math.round(215 * Math.sqrt(share));
    });
    g.putImageData(picture, 0, 0);
  }

  function showLayer() {
    const view = document.querySelector('input[name="view"]:checked').value;
    $("gallery").dataset.view = view;
  }

  // ------------------------------------------------------------------ the limit
  const all = scores.flatMap((group) => group.score.map((score, i) => ({ score, defect: Boolean(group.defect[i]) })));
  const goodBoards = all.filter((board) => !board.defect);
  const badBoards = all.filter((board) => board.defect);

  function judge(limit, missedCost) {
    const rejected = goodBoards.filter((board) => board.score > limit).length;
    const found = badBoards.filter((board) => board.score > limit).length;
    const cost = 990 * rejected / goodBoards.length * 2 + 10 * (1 - found / badBoards.length) * missedCost;
    return { rejected, found, cost };
  }

  function showLimit() {
    const limit = Number($("limit").value);
    const missedCost = Number($("cost").value);
    const now = judge(limit, missedCost);
    let best = limit;
    let lowest = Infinity;
    for (let test = 0.6; test <= 1.6; test += 0.01) {
      const { cost } = judge(test, missedCost);
      if (cost < lowest - 1e-9) {
        lowest = cost;
        best = test;
      }
    }
    $("limitOut").textContent = limit.toFixed(2);
    $("costOut").textContent = `${missedCost} €`;
    $("valFound").textContent = `${now.found} of ${badBoards.length}`;
    $("valFalse").textContent = `${now.rejected} of ${goodBoards.length}`;
    $("valCost").textContent = `${Math.round(now.cost).toLocaleString("en-GB")} €`;
    $("valBest").textContent = `${best.toFixed(2)} (${Math.round(lowest).toLocaleString("en-GB")} €)`;
    drawHistogram(limit);
  }

  function drawHistogram(limit) {
    const canvas = $("histogram");
    const density = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.clientWidth || 1080;
    const height = Math.max(230, width * 0.28);
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    const g = canvas.getContext("2d");
    g.setTransform(density, 0, 0, density, 0, 0);
    g.clearRect(0, 0, width, height);
    const from = 0.5;
    const to = 2.2;
    const size = 0.05;
    const count = Math.round((to - from) / size);
    const bins = (list) => {
      const result = new Array(count).fill(0);
      for (const { score } of list) result[Math.max(0, Math.min(count - 1, Math.floor((score - from) / size)))]++;
      return result;
    };
    const good = bins(goodBoards);
    const bad = bins(badBoards);
    const highest = Math.max(...good, ...bad);
    const top = 34;
    const bottom = 30;
    const X = (score) => 14 + (score - from) / (to - from) * (width - 28);
    const tall = (height - top - bottom) / highest;
    for (let i = 0; i < count; i++) {
      const x = X(from + i * size) + 1;
      const wide = X(from + (i + 1) * size) - x - 1;
      g.fillStyle = COLOUR.good;
      g.fillRect(x, height - bottom - good[i] * tall, wide / 2, good[i] * tall);
      g.fillStyle = COLOUR.red;
      g.fillRect(x + wide / 2, height - bottom - bad[i] * tall, wide / 2, bad[i] * tall);
    }
    g.font = `14px ${FONT}`;
    g.textBaseline = "middle";
    g.textAlign = "left";
    g.fillStyle = COLOUR.good;
    g.fillRect(16, 10, 13, 13);
    g.fillStyle = COLOUR.ink;
    g.fillText("good boards", 35, 17);
    g.fillStyle = COLOUR.red;
    g.fillRect(135, 10, 13, 13);
    g.fillStyle = COLOUR.ink;
    g.fillText("defective boards", 154, 17);
    g.fillStyle = COLOUR.soft;
    g.textAlign = "right";
    g.fillText("more unusual →", width - 16, height - 13);
    g.strokeStyle = COLOUR.ink;
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(X(limit), 28);
    g.lineTo(X(limit), height - bottom);
    g.stroke();
    g.fillStyle = COLOUR.ink;
    g.font = `600 14px ${FONT}`;
    g.textAlign = "center";
    g.fillText("limit", X(limit), height - 13);
  }

  // ------------------------------------------------------------------ controls
  $("begin").addEventListener("click", begin);
  $("good").addEventListener("click", () => answer(false));
  $("bad").addEventListener("click", () => answer(true));
  document.addEventListener("keydown", (event) => {
    if (event.ctrlKey || event.metaKey || event.altKey || $("good").hidden) return;
    if (event.key.toLowerCase() === "g") answer(false);
    if (event.key.toLowerCase() === "d") answer(true);
  });
  for (const radio of document.querySelectorAll('input[name="view"]')) radio.addEventListener("change", showLayer);
  $("limit").addEventListener("input", showLimit);
  $("cost").addEventListener("input", showLimit);
  window.addEventListener("resize", showLimit);
  $("total").textContent = all.length;
  showLimit();
})();
