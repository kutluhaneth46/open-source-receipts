const slot = document.getElementById("badge-slot");

function place(frame) {
  const r = slot.getBoundingClientRect();
  const top = r.top + scrollY + (r.height - frame.offsetHeight) / 2;
  const left = r.left + scrollX + (r.width - frame.offsetWidth) / 2;
  frame.classList.add("is-docked");
  frame.style.setProperty("top", `${Math.round(top)}px`, "important");
  frame.style.setProperty("left", `${Math.round(left)}px`, "important");
}

function watch() {
  const frame = document.getElementById("nl-badge-frame");
  if (!frame) return false;
  const update = () => place(frame);
  addEventListener("resize", update);
  new ResizeObserver(update).observe(document.body);
  new ResizeObserver(update).observe(frame);
  if (document.fonts) document.fonts.ready.then(update);
  update();
  return true;
}

if (!watch()) {
  const mo = new MutationObserver(() => { if (watch()) mo.disconnect(); });
  mo.observe(document.documentElement, { childList: true, subtree: true });
}
