/* Timeline, sorting of the orders and controls of the planning page. The method is in planning-model.js. */
"use strict";

(() => {
  const { COLOURS, FORMATS, SHIFT, schedule, simpleRule, best, day } = PLANNING;
  const $ = (id) => document.getElementById(id);
  const FILL = ["#ffffff", "#f2cf4a", "#e58a35", "#3f78b5", "#2b2f33"];
  const INK = ["#122d46", "#122d46", "#122d46", "#ffffff", "#ffffff"];
  const UI = { ink: "#122d46", soft: "#5b7083", line: "#c9d6dc", red: "#b03a2e", change: "#b9c5cc" };
  const FONT = '"Segoe UI", system-ui, sans-serif';

  let seed = 21;                           // the first day of the page
  let firstSequence = [];
  let sequence = [];
  let bestKnown = false;
  let drag = null;

  const share = () => Number($("share").value) / 100;
  const clock = (minutes) => {
    const total = Math.round(minutes) + 6 * 60;        // the shift starts at 6:00
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
  };

  function newDay() {
    firstSequence = day(seed);
    sequence = [...firstSequence];
    bestKnown = false;
    show();
  }

  // ------------------------------------------------------------------ list of orders
  function buildList() {
    const plan = schedule(sequence, share());
    $("orders").replaceChildren(...plan.rows.map(({ order, change, start, end, late }, i) => {
      const item = document.createElement("li");
      item.dataset.id = order.id;
      const name = `${COLOURS[order.colour]}, ${FORMATS[order.format]}`;
      const due = order.due === null ? "" : `<span class="due ${late ? "late" : "fine"}">truck ${clock(order.due)}</span>`;
      item.innerHTML = `<span class="grip" aria-hidden="true"></span>
        <span class="swatch" style="background:${FILL[order.colour]}"></span>
        <span class="what"><strong>${name}</strong> ${due}</span>
        <span class="when">${clock(start)} to ${clock(end)}</span>
        <span class="change">${change > 0 ? `${Math.round(change)} min before` : ""}</span>
        <span class="move"><button type="button" aria-label="Move ${name} up"${i === 0 ? " disabled" : ""}>↑</button><button type="button" aria-label="Move ${name} down"${i === sequence.length - 1 ? " disabled" : ""}>↓</button></span>`;
      const [up, down] = item.querySelectorAll("button");
      up.addEventListener("click", () => move(i, i - 1, 0));
      down.addEventListener("click", () => move(i, i + 1, 1));
      item.addEventListener("pointerdown", startDrag);
      return item;
    }));
    return plan;
  }

  function move(from, to, button) {
    const [order] = sequence.splice(from, 1);
    sequence.splice(to, 0, order);
    show();
    const target = $("orders").children[to].querySelectorAll("button")[button];
    if (!target.disabled) target.focus();
  }

  // ------------------------------------------------------------------ dragging with mouse or finger
  function startDrag(event) {
    if (event.target.closest("button") || event.button > 0) return;
    const item = event.currentTarget;
    if (event.pointerType === "touch" && !event.target.closest(".grip")) return;     // a finger can still scroll
    event.preventDefault();
    drag = { id: Number(item.dataset.id), pointer: event.pointerId };
    item.classList.add("dragged");
    window.addEventListener("pointermove", whileDragging);
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
  }

  function whileDragging(event) {
    if (!drag || event.pointerId !== drag.pointer) return;
    const items = [...$("orders").children];
    const from = sequence.findIndex((order) => order.id === drag.id);
    let to = items.findIndex((item) => {
      const box = item.getBoundingClientRect();
      return event.clientY < box.top + box.height / 2;
    });
    if (to < 0) to = items.length;
    if (to > from) to -= 1;
    if (to === from) return;
    const [order] = sequence.splice(from, 1);
    sequence.splice(to, 0, order);
    show();
    [...$("orders").children].find((item) => Number(item.dataset.id) === drag.id).classList.add("dragged");
  }

  function endDrag() {
    drag = null;
    for (const item of $("orders").children) item.classList.remove("dragged");
    window.removeEventListener("pointermove", whileDragging);
    window.removeEventListener("pointerup", endDrag);
    window.removeEventListener("pointercancel", endDrag);
  }

  // ------------------------------------------------------------------ timeline
  function drawPlan(plan) {
    const canvas = $("plan");
    const density = Math.min(2, window.devicePixelRatio || 1);
    const width = canvas.clientWidth || 1080;
    const height = width < 620 ? 150 : 170;
    canvas.width = Math.round(width * density);
    canvas.height = Math.round(height * density);
    canvas.style.height = `${height}px`;
    const g = canvas.getContext("2d");
    g.setTransform(density, 0, 0, density, 0, 0);
    g.clearRect(0, 0, width, height);
    const last = Math.max(SHIFT + 60, plan.end + 15);
    const X = (minutes) => 14 + minutes / last * (width - 28);
    const top = 46;
    const tall = 68;
    g.font = `12.5px ${FONT}`;
    g.textAlign = "center";
    g.textBaseline = "alphabetic";
    for (let hour = 0; hour * 60 <= last; hour += width < 620 ? 2 : 1) {
      g.strokeStyle = UI.line;
      g.lineWidth = 1;
      g.beginPath();
      g.moveTo(X(hour * 60), top - 8);
      g.lineTo(X(hour * 60), top + tall + 8);
      g.stroke();
      g.fillStyle = UI.soft;
      g.fillText(`${6 + hour}:00`, Math.max(26, Math.min(width - 24, X(hour * 60))), top + tall + 26);
    }
    for (const { order, change, start, end, late } of plan.rows) {
      g.fillStyle = UI.change;
      g.fillRect(X(start - change), top + tall * 0.3, X(start) - X(start - change), tall * 0.4);
      g.fillStyle = FILL[order.colour];
      g.strokeStyle = late ? UI.red : UI.ink;
      g.lineWidth = late ? 3 : 1.2;
      g.fillRect(X(start), top, X(end) - X(start), tall);
      g.strokeRect(X(start), top, X(end) - X(start), tall);
      g.fillStyle = INK[order.colour];
      g.font = `600 ${width < 620 ? 10.5 : 13}px ${FONT}`;
      const label = width < 620 ? ["¼", "½", "1"][order.format] : ["250", "500", "1 l"][order.format];
      g.fillText(label, (X(start) + X(end)) / 2, top + tall / 2 + 4);
      if (order.due !== null) {            // the truck
        g.fillStyle = late ? UI.red : "#00706b";
        g.beginPath();
        g.moveTo(X(order.due), top - 6);
        g.lineTo(X(order.due) - 6, top - 16);
        g.lineTo(X(order.due) + 6, top - 16);
        g.fill();
        g.font = `600 12px ${FONT}`;
        g.fillText("truck", X(order.due), top - 21);
      }
    }
    g.strokeStyle = UI.ink;
    g.lineWidth = 2.5;
    g.beginPath();
    g.moveTo(X(SHIFT), top - 12);
    g.lineTo(X(SHIFT), top + tall + 10);
    g.stroke();
    g.fillStyle = UI.ink;
    g.font = `600 12.5px ${FONT}`;
    g.fillText("end of shift", Math.min(width - 40, X(SHIFT)), 14);
  }

  // ------------------------------------------------------------------ values and message
  function show() {
    const plan = buildList();
    drawPlan(plan);
    const perfect = schedule(best(firstSequence, share()) || firstSequence, share());
    $("valLost").textContent = `${Math.round(plan.lost)} min`;
    $("valEnd").textContent = clock(plan.end);
    $("valLate").textContent = plan.late;
    const reached = plan.late === 0 && plan.end < perfect.end + 0.5;
    if (reached) bestKnown = true;
    $("valBest").textContent = bestKnown ? `${Math.round(perfect.lost)} min lost` : "?";
    $("shareOut").textContent = share() === 1 ? "100%, as today" : `${Math.round(100 * share())}%`;
    let text;
    let bad = false;
    if (plan.late) {
      text = plan.late === 1 ? "One order misses its truck." : "Two orders miss their truck.";
      bad = true;
    } else if (reached) text = plan.end > SHIFT ? "This is the best possible plan. Today, overtime cannot be avoided." : "This is the best possible plan.";
    else if (plan.end > SHIFT) {
      text = `Overtime: the last order is finished ${Math.round(plan.end - SHIFT)} minutes after the end of the shift.`;
      bad = true;
    } else text = `Good, everything is finished in time. ${bestKnown ? `The best plan needs ${Math.round(plan.end - perfect.end)} minutes less.` : "But there is still a better plan."}`;
    $("message").textContent = text;
    $("message").classList.toggle("bad", bad);
  }

  // ------------------------------------------------------------------ controls
  $("best").addEventListener("click", () => {
    const plan = best(firstSequence, share());
    if (plan) sequence = plan;
    bestKnown = true;
    show();
  });
  $("rule").addEventListener("click", () => {
    sequence = simpleRule(firstSequence);
    show();
  });
  $("first").addEventListener("click", () => {
    sequence = [...firstSequence];
    show();
  });
  $("newDay").addEventListener("click", () => {
    seed = 1 + Math.floor(Math.random() * 100000);
    newDay();
  });
  $("share").addEventListener("input", show);
  window.addEventListener("resize", () => drawPlan(schedule(sequence, share())));
  newDay();
})();
