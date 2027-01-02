/* The sections under every project. Without this file they are normal sections that open with a click.
   With it, they become a row of buttons, and only one of them is open in each project. */
"use strict";

document.querySelectorAll(".more").forEach((box) => {
  const parts = [...box.querySelectorAll(":scope > details")];
  const row = document.createElement("div");
  row.className = "pills";
  const buttons = parts.map((part) => {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = part.querySelector("summary").textContent;
    button.setAttribute("aria-expanded", String(part.open));
    button.addEventListener("click", () => {
      const open = !part.open;
      parts.forEach((other) => { other.open = other === part && open; });
    });
    part.addEventListener("toggle", () => button.setAttribute("aria-expanded", String(part.open)));
    row.append(button);
    return button;
  });
  const pdf = box.querySelector(".as-pdf a");
  if (pdf) {
    pdf.textContent = "PDF";
    pdf.setAttribute("aria-label", "All of this as a PDF");
    row.append(pdf);
    box.querySelector(".as-pdf").remove();
  }
  if (buttons.length) box.prepend(row);
  box.classList.add("ready");
});
