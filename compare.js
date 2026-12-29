/* A photo on the left and my 3D model on the right. The line between them can be dragged. */
"use strict";

for (const view of document.querySelectorAll(".compare-view")) {
  const range = document.createElement("input");
  range.type = "range";
  range.min = 0;
  range.max = 100;
  range.setAttribute("aria-label", `Line between the photo and the 3D model of ${view.dataset.name}`);

  const grip = document.createElement("span");
  grip.className = "compare-grip";
  grip.setAttribute("aria-hidden", "true");
  grip.innerHTML = '<svg viewBox="0 0 24 24"><path d="M9 6l-6 6 6 6M15 6l6 6-6 6"/></svg>';

  view.append(range, grip);
  view.classList.add("ready");

  function show(percent) {
    const cut = Math.min(100, Math.max(0, percent));
    range.value = cut;
    range.setAttribute("aria-valuetext", `${Math.round(cut)}% photo`);
    view.style.setProperty("--cut", `${cut}%`);
  }

  function follow(event) {
    const box = view.getBoundingClientRect();
    show(100 * (event.clientX - box.left) / box.width);
  }

  range.addEventListener("input", () => show(range.valueAsNumber));

  let finger = null;                                  // where a finger came down: it may only want to scroll the page

  view.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    view.setPointerCapture(event.pointerId);
    if (event.pointerType === "touch") {
      finger = { x: event.clientX, y: event.clientY };
    } else {
      finger = null;
      event.preventDefault();
      follow(event);
    }
  });
  view.addEventListener("pointermove", (event) => {
    if (!view.hasPointerCapture(event.pointerId)) return;
    if (finger) {
      const sideways = Math.abs(event.clientX - finger.x);
      if (sideways < 8 || sideways < Math.abs(event.clientY - finger.y)) return;
      finger = null;
    }
    follow(event);
  });
  view.addEventListener("click", follow);
  show(50);
}
