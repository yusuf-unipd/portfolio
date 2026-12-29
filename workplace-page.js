/* Drawing and controls of the workplace simulator. The models are in posture-model.js and workplace-model.js. */
"use strict";

(() => {
  const { BODY, SHOES, TO_TABLE, BACK_LIMIT, bestScore, score, suits } = WORKPLACE;
  const $ = (id) => document.getElementById(id);
  const COLOUR = { ink: "#122d46", soft: "#5b7083", accent: "#00706b", line: "#c9d6dc", table: "#9fb0ba", part: "#d9b36a", partEdge: "#9a7a35", leg: "#8a9baa" };
  const PART = ["#2e8b57", "#9bb53c", "#d69e2e", "#c0392b"];                     // score of a body part, 1 to 4
  const TOTAL = { 1: "#2e8b57", 2: "#2e8b57", 3: "#4c9f70", 4: "#c9c45a", 5: "#e0a13a", 6: "#d4693a", 7: "#b83a2e" };
  const FONT = '"Segoe UI", system-ui, sans-serif';
  const LIMITS = { hands: [0.4, 1.9], reach: [0.05, 0.6] };
  const PERSON_X = 0.72;                   // m, place of the ankle in the picture
  const VISIBLE = 2.2;                     // m, height of the picture
  const clamp = (value, [low, high]) => Math.max(low, Math.min(high, value));

  const setting = () => ({
    person: Number($("person").value) / 100,
    work: {
      hands: Number($("hands").value) / 100,
      reach: Number($("reach").value) / 100,
      weight: Number($("weight").value),
      repeated: $("repeated").checked,
    },
  });

  function prepare(canvas, ratio) {
    const density = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.clientWidth || 600;
    const height = width * ratio;
    if (canvas.width !== Math.round(width * density) || canvas.height !== Math.round(height * density)) {
      canvas.width = Math.round(width * density);
      canvas.height = Math.round(height * density);
    }
    const g = canvas.getContext("2d");
    g.setTransform(density, 0, 0, density, 0, 0);
    g.clearRect(0, 0, width, height);
    return { g, width, height };
  }

  // ------------------------------------------------------------------ person and table
  let scale = 250;
  function drawFigure({ person, work }, result) {
    const { g, height } = prepare($("figure"), 1);
    scale = height / VISIBLE;
    const X = (x) => (PERSON_X + x) * scale;
    const Y = (y) => height - (y + 0.05) * scale;
    const { pose, parts } = result;
    const lift = (point) => ({ x: point.x, y: point.y + SHOES });
    const hip = lift(pose.hip);
    const shoulder = lift(pose.shoulder);
    const elbow = lift(pose.elbow);
    const head = lift(pose.head);
    const hand = { x: TO_TABLE + work.reach, y: work.hands };
    const limb = (a, b, wide, colour) => {
      g.strokeStyle = colour;
      g.lineWidth = wide * scale;
      g.lineCap = "round";
      g.beginPath();
      g.moveTo(X(a.x), Y(a.y));
      g.lineTo(X(b.x), Y(b.y));
      g.stroke();
    };

    // Floor
    g.strokeStyle = COLOUR.line;
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, Y(0));
    g.lineTo(height, Y(0));
    g.stroke();

    // Table, or a shelf when the hands are high
    const board = work.hands - 0.06;
    g.fillStyle = COLOUR.table;
    g.fillRect(X(TO_TABLE), Y(board), 0.8 * scale, 0.04 * scale);
    if (board < 1.35) g.fillRect(X(TO_TABLE + 0.68), Y(board), 0.05 * scale, board * scale);
    else g.fillRect(X(TO_TABLE + 0.76), Y(2.1), 0.04 * scale, 2.1 * scale);
    g.fillStyle = COLOUR.part;
    g.strokeStyle = COLOUR.partEdge;
    g.lineWidth = 1.5;
    const size = 0.07 + 0.045 * Math.cbrt(work.weight);
    g.fillRect(X(hand.x - size / 2), Y(board + size), size * scale, size * scale);
    g.strokeRect(X(hand.x - size / 2), Y(board + size), size * scale, size * scale);

    // Person
    const knee = { x: hip.x * 0.4 + 0.015, y: 0.285 * person + SHOES };
    limb({ x: 0, y: 0.05 }, knee, 0.085, COLOUR.leg);
    limb(knee, hip, 0.115, COLOUR.leg);
    limb({ x: 0, y: 0.045 }, { x: 0.15, y: 0.045 }, 0.075, COLOUR.leg);
    limb(hip, shoulder, 0.17, PART[Math.min(parts.trunk, 4) - 1]);
    limb(shoulder, head, 0.075, PART[Math.min(parts.neck, 4) - 1]);
    g.fillStyle = COLOUR.leg;
    g.beginPath();
    g.arc(X(head.x), Y(head.y), BODY.head * person * scale, 0, 2 * Math.PI);
    g.fill();
    const armColour = pose.tooFar ? PART[3] : PART[Math.min(parts.upperArm, 4) - 1];
    limb(shoulder, elbow, 0.08, armColour);
    const tip = pose.tooFar
      ? { x: elbow.x + (hand.x - elbow.x) * (BODY.forearm * person) / Math.hypot(hand.x - elbow.x, hand.y - elbow.y), y: elbow.y + (hand.y - elbow.y) * (BODY.forearm * person) / Math.hypot(hand.x - elbow.x, hand.y - elbow.y) }
      : hand;
    limb(elbow, tip, 0.065, armColour);

    // Ring that can be dragged
    const handle = $("handle");
    handle.style.left = `${X(hand.x)}px`;
    handle.style.top = `${Y(hand.y)}px`;
  }

  // ------------------------------------------------------------------ map: every person, every height
  const MAP = { hands: [0.6, 1.8], person: [1.5, 2.0], columns: 30, rows: 20 };
  const background = SMOOTH.background();
  let wanted = "";                         // the map belongs to these settings
  let colours = null;

  // The colours need 600 postures. They are calculated in small parts, and only when the work changes.
  function* mapColours(work) {
    const list = [];
    for (let i = 0; i < MAP.columns; i++) {
      const hands = MAP.hands[0] + ((i + 0.5) * (MAP.hands[1] - MAP.hands[0])) / MAP.columns;
      for (let j = 0; j < MAP.rows; j++) {
        const size = MAP.person[0] + ((j + 0.5) * (MAP.person[1] - MAP.person[0])) / MAP.rows;
        list.push(TOTAL[score(size, { ...work, hands }).total]);
      }
      yield;
    }
    return list;
  }

  function drawMap({ person, work }) {
    const key = [work.reach, work.weight, work.repeated].join();
    if (key !== wanted) {
      wanted = key;
      background(mapColours(work), (list) => {
        colours = list;
        drawMap(setting());
      });
    }
    const { g, width, height } = prepare($("map"), 0.86);
    const left = 44;
    const right = width - 10;
    const top = 26;
    const bottom = height - 40;
    const { columns, rows } = MAP;
    const X = (hands) => left + ((hands - MAP.hands[0]) / (MAP.hands[1] - MAP.hands[0])) * (right - left);
    const Y = (size) => bottom - ((size - MAP.person[0]) / (MAP.person[1] - MAP.person[0])) * (bottom - top);
    const stepX = (MAP.hands[1] - MAP.hands[0]) / columns;
    const stepY = (MAP.person[1] - MAP.person[0]) / rows;
    for (let i = 0; colours && i < columns; i++) {
      for (let j = 0; j < rows; j++) {
        const hands = MAP.hands[0] + (i + 0.5) * stepX;
        const size = MAP.person[0] + (j + 0.5) * stepY;
        g.fillStyle = colours[i * rows + j];
        g.fillRect(X(hands - stepX / 2), Y(size + stepY / 2), (right - left) / columns + 0.6, (bottom - top) / rows + 0.6);
      }
    }
    g.fillStyle = COLOUR.soft;
    g.font = `13.5px ${FONT}`;
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    for (const hands of [60, 90, 120, 150, 180]) g.fillText(`${hands}`, Math.min(X(hands / 100), right - 10), bottom + 17);
    g.fillText("Height of the hands (cm)", (left + right) / 2, height - 5);
    g.textAlign = "left";
    g.fillText("Height of the person (cm)", 8, 16);
    g.textAlign = "right";
    g.textBaseline = "middle";
    for (const size of [150, 160, 170, 180, 190, 200]) g.fillText(`${size}`, left - 6, clamp(Y(size / 100), [top + 5, bottom - 5]));
    const x = X(clamp(work.hands, MAP.hands));
    const y = Y(person);
    for (const [colour, wide] of [["#ffffff", 6], [COLOUR.ink, 2.5]]) {
      g.strokeStyle = colour;
      g.lineWidth = wide;
      g.beginPath();
      g.arc(x, y, 9, 0, 2 * Math.PI);
      g.stroke();
    }
  }

  // ------------------------------------------------------------------ better place: good for this person and for the others,
  // and not further away from the present place than necessary
  const OTHERS = [1.55, 1.65, 1.75, 1.85];
  function improvement({ person, work }) {
    const now = score(person, work);
    let best = null;
    for (let reach = Math.min(0.2, work.reach); reach <= work.reach + 1e-9; reach += 0.05) {
      for (let hands = 0.7; hands <= 1.4 + 1e-9; hands += 0.05) {
        const place = { ...work, hands, reach };
        const result = score(person, place);
        const others = OTHERS.reduce((sum, size) => sum + score(size, place).total, 0);
        const change = Math.abs(hands - work.hands) + Math.abs(work.reach - reach);
        const value = 10 * result.total + others + change;
        if (!best || value < best.value - 1e-9) best = { value, hands, reach, total: result.total };
      }
    }
    return best && best.total < now.total ? best : null;
  }

  function show() {
    const now = setting();
    const result = score(now.person, now.work);
    $("personOut").textContent = `${Math.round(now.person * 100)} cm`;
    $("handsOut").textContent = `${Math.round(now.work.hands * 100)} cm`;
    $("reachOut").textContent = `${Math.round(now.work.reach * 100)} cm`;
    $("weightOut").textContent = `${now.work.weight} kg`;
    drawFigure(now, result);
    drawMap(now);
    $("valScore").textContent = result.total;
    $("valTrunk").textContent = `${Math.max(0, Math.round(result.pose.angles.trunk))}°`;
    $("valBack").textContent = `${Math.round(result.back / 50) * 50} N`.replace(/(\d)(?=\d{3} )/, "$1,");
    $("valBack").classList.toggle("bad", result.back > BACK_LIMIT);
    $("valCrowd").textContent = `${Math.round(100 * suits(now.work, 0.5))}%`;
    const better = improvement(now);
    $("improve").disabled = !better;
    const best = bestScore(now.work);
    const verdict = result.total <= best && now.work.repeated
      ? "as good as possible for work that repeats all the time"
      : POSTURE.LEVELS.find((level) => result.total <= level.up).name;
    const words = [`Score ${result.total}: ${verdict}.`];
    if (result.pose.tooFar) words.push("The person cannot reach this point.");
    if (better) words.push(`Better: hands at ${Math.round(better.hands * 100)} cm and the part ${Math.round(better.reach * 100)} cm from the edge.`);
    else if (result.total > best && now.work.weight >= 2) words.push("Another place does not help. The part is too heavy for work by hand.");
    $("message").textContent = words.join(" ");
    $("message").classList.toggle("bad", result.total >= 5);
  }

  let moving = 0;
  function improve() {
    const now = setting();
    const goal = improvement(now);
    if (!goal) return;
    const start = performance.now();
    cancelAnimationFrame(moving);
    const step = (time) => {
      const share = Math.min(1, (time - start) / 700);
      const smooth = share * share * (3 - 2 * share);
      $("hands").value = Math.round(100 * (now.work.hands + smooth * (goal.hands - now.work.hands)));
      $("reach").value = Math.round(100 * (now.work.reach + smooth * (goal.reach - now.work.reach)));
      show();
      if (share < 1) moving = requestAnimationFrame(step);
    };
    moving = requestAnimationFrame(step);
  }

  // ------------------------------------------------------------------ controls
  const figure = $("figure");
  let dragged = false;
  function drag(event) {
    const box = figure.getBoundingClientRect();
    const x = (event.clientX - box.left) / scale - PERSON_X;
    const y = (box.bottom - event.clientY) / scale - 0.05;
    $("reach").value = Math.round(100 * clamp(x - TO_TABLE, LIMITS.reach));
    $("hands").value = Math.round(100 * clamp(y, LIMITS.hands));
    showSoon();
  }
  const handle = $("handle");
  handle.addEventListener("pointerdown", (event) => {
    dragged = true;
    handle.setPointerCapture(event.pointerId);
    event.preventDefault();
  });
  handle.addEventListener("pointermove", (event) => { if (dragged) drag(event); });
  for (const name of ["pointerup", "pointercancel"]) handle.addEventListener(name, () => { dragged = false; });
  figure.addEventListener("click", drag);
  figure.addEventListener("keydown", (event) => {
    const change = { ArrowUp: ["hands", 2], ArrowDown: ["hands", -2], ArrowLeft: ["reach", -2], ArrowRight: ["reach", 2] }[event.key];
    if (!change) return;
    event.preventDefault();
    $(change[0]).value = Number($(change[0]).value) + change[1];
    show();
  });
  // One picture is enough, also when a fast mouse sends many changes
  let waiting = false;
  function showSoon() {
    if (waiting) return;
    waiting = true;
    requestAnimationFrame(() => {
      waiting = false;
      show();
    });
  }
  for (const id of ["person", "hands", "reach", "weight", "repeated"]) $(id).addEventListener("input", showSoon);
  $("improve").addEventListener("click", improve);
  window.addEventListener("resize", show);
  show();
})();
