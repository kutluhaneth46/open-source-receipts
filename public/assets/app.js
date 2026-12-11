const FEATURED = "kutluhaneth46";
const LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9]|-(?=[A-Za-z0-9])){0,38}$/;
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

const $ = (sel) => document.querySelector(sel);
const els = {
  form: $("#counter"), input: $("#login"), btn: $("#print-btn"), hint: $("#hint-msg"),
  printer: $("#printer"), led: $("#printer-led"), roll: $("#roll"), receipt: $("#receipt"),
  actions: $("#actions"), dl: $("#dl-btn"), copy: $("#copy-btn"), perma: $("#perma-link"), note: $("#desk-note"),
  story: $("#story"), storyList: $("#story-list"), storyFoot: $("#story-foot"),
  kicker: $("#kicker"), headline: $("#headline"), lead: $("#lead"),
};

let current = null;
let printToken = 0;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const shortDate = (iso) => { const d = new Date(iso); return `${String(d.getUTCDate()).padStart(2, "0")} ${MONTHS[d.getUTCMonth()]}`; };
const serialText = (n) => `No. ${String(n).padStart(6, "0")}`;
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const minutes = (s) => Math.max(1, Math.ceil(s / 60));

function loginFromPath() {
  const m = location.pathname.match(/^\/r\/([^/?#]+)/);
  if (!m) return null;
  const v = decodeURIComponent(m[1]).replace(/^@/, "");
  return LOGIN_RE.test(v) ? v : null;
}

function setPrinting(on, label) {
  els.printer.classList.toggle("is-printing", on);
  els.led.textContent = label || (on ? "printing" : "ready");
  els.receipt.setAttribute("aria-busy", on ? "true" : "false");
  els.btn.disabled = on;
}

function barcode(seed) {
  let h = 2166136261;
  for (const c of seed) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
  const bars = [];
  for (let i = 0; i < 46; i++) {
    h ^= h << 13; h ^= h >>> 17; h ^= h << 5;
    const w = 1 + (Math.abs(h) % 3);
    bars.push(`<i style="width:${w}px;margin-right:${1 + (Math.abs(h >> 3) % 3)}px"></i>`);
  }
  return `<div class="barcode" aria-hidden="true">${bars.join("")}</div>`;
}

function lineHtml(l) {
  const repo = esc(l.repo).replaceAll("/", "/<wbr>").replaceAll("-", "-<wbr>").replaceAll("_", "_<wbr>").replaceAll(".", ".<wbr>");
  return `<div class="r-line">
    <div class="r-line__top"><a href="${esc(l.url)}" target="_blank" rel="noopener">${repo}&nbsp;#${l.number}</a><span class="r-line__date">${shortDate(l.mergedAt)}</span></div>
    <div class="r-line__title">${esc(l.title)}</div>
    <span class="stamp${l.mergedByBot ? " stamp--bot" : ""}">Merged ✓ @${esc(l.mergedBy)}</span>
  </div>`;
}

function headHtml(r) {
  return `<div class="r-head r-center">
      ${r.avatarUrl ? `<img class="r-avatar" src="${esc(r.avatarUrl)}" alt="" width="54" height="54" loading="lazy">` : ""}
      <div class="r-title">OPEN SOURCE RECEIPTS</div>
      <div class="r-muted">upstream work accepted in ${r.year}</div>
    </div>
    <hr class="r-rule">
    <div class="r-pair"><span>${serialText(r.serial)}</span><span>@${esc(r.login)}</span></div>
    <div class="r-pair r-muted"><span>${r.firstMerged ? `${shortDate(r.firstMerged)} → ${shortDate(r.lastMerged)}` : "no merges yet"}</span><span>${plural(r.repos, "repo")}</span></div>
    <hr class="r-rule r-rule--solid">`;
}

function footHtml(r) {
  const rank = r.rank && r.totalPrs > 0
    ? `<div class="r-pair"><span>UPSTREAM RANK</span><span>${r.rank.cohort >= 5 ? `top ${r.rank.topPercent}% · ` : ""}#${r.rank.place} of ${r.rank.cohort}</span></div>` : "";
  const skipped = r.skippedOwn || r.skippedSelf
    ? `<div class="r-pair r-muted"><span>left off: own repos</span><span>${r.skippedOwn}</span></div>
       <div class="r-pair r-muted"><span>left off: self merged</span><span>${r.skippedSelf}</span></div>` : "";
  return `<div class="r-total">TOTAL ACCEPTED: <b>${plural(r.totalPrs, "PR")}</b> · <span class="r-total__m">${plural(r.maintainers, "maintainer")}</span></div>
    <div class="r-pair"><span>PROJECT OWNERS</span><span>${r.owners}</span></div>
    ${rank}
    ${skipped}
    ${r.truncated ? `<div class="r-muted">Read up to the 500 most recent merges.</div>` : ""}
    ${barcode(`${r.login}:${r.serial}`)}
    <div class="r-center r-muted">${serialText(r.serial)} · printed ${new Date(r.updatedAt).toISOString().slice(0, 10)}</div>
    <hr class="r-rule">
    <div class="r-center r-thanks">Thank you for shipping</div>
    <div class="r-center r-muted r-perma"><span>keep this receipt</span><span>${esc(location.host)}/r/${esc(r.login)}</span></div>`;
}

async function printReceipt(r) {
  const token = ++printToken;
  current = r;
  setPrinting(true);
  els.actions.hidden = true;
  els.note.textContent = "";
  els.receipt.innerHTML = `${headHtml(r)}<div class="receipt__feed" id="feed"></div><div id="foot"></div>`;
  const feed = els.receipt.querySelector("#feed");
  const foot = els.receipt.querySelector("#foot");
  els.roll.classList.toggle("is-long", r.lines.length > 10);

  if (r.lines.length === 0) {
    feed.innerHTML = `<div class="r-empty">
      <div class="r-void">NO ITEMS</div>
      <p>No pull requests merged into someone else's repository in ${r.year} yet.</p>
      <p class="r-muted">Every receipt starts with one line. Pick an issue in a project you use.</p>
    </div>`;
  } else if (reduceMotion) {
    feed.innerHTML = r.lines.map(lineHtml).join("");
  } else {
    const delay = Math.max(35, Math.min(150, 4200 / r.lines.length));
    for (const l of r.lines) {
      if (token !== printToken) return;
      feed.insertAdjacentHTML("beforeend", lineHtml(l));
      if (feed.scrollHeight > feed.clientHeight) feed.scrollTop = feed.scrollHeight;
      await sleep(delay);
    }
    // Rewind the roll so the receipt reads from the first merge.
    if (feed.scrollTop > 0) {
      await sleep(700);
      if (token !== printToken) return;
      feed.scrollTo({ top: 0, behavior: "smooth" });
    }
  }
  if (token !== printToken) return;
  foot.innerHTML = footHtml(r);
  setPrinting(false, "done");
  fitFeed();
  els.actions.hidden = false;
  loadWall();
  els.perma.href = `/r/${encodeURIComponent(r.login)}`;
  loadStory(r, token);
}

function voidSlip(title, body, label = "VOID") {
  ++printToken;
  setHeadline(null);
  current = null;
  els.roll.classList.remove("is-long");
  els.actions.hidden = true;
  els.story.hidden = true;
  els.receipt.innerHTML = `<div class="r-center">
      <div class="r-title">OPEN SOURCE RECEIPTS</div>
      <hr class="r-rule">
      <div class="r-void">${esc(label)}</div>
      <p style="margin:.6rem 0 .3rem;font-weight:700">${esc(title)}</p>
      <p class="r-muted">${body}</p>
      <hr class="r-rule">
      <div class="r-muted">no charge</div>
    </div>`;
  setPrinting(false, label.toLowerCase());
}

async function getJson(url, init) {
  const res = await fetch(url, init);
  let body = null;
  try { body = await res.json(); } catch { body = { state: "error" }; }
  return { status: res.status, body };
}

async function load(login, { view = false } = {}) {
  setPrinting(true, "reading github");
  els.story.hidden = true;
  els.receipt.innerHTML = `<div class="r-center r-muted">Reading the year of @${esc(login)}…</div>`;
  let res;
  try {
    res = await getJson(`/api/receipt/${encodeURIComponent(login)}${view ? "?view=1" : ""}`);
  } catch {
    return voidSlip("The printer is offline.", "Check your connection and try again.", "OFFLINE");
  }
  const b = res.body;
  switch (b.state) {
    case "ok":
      document.title = `@${b.receipt.login} · Open Source Receipts 2026`;
      setHeadline(b.receipt.login);
      if (b.stale) els.note.textContent = "Showing the last saved copy while GitHub cools down.";
      return printReceipt(b.receipt);
    case "not_found":
      return voidSlip(`No GitHub user named @${login}.`, "Check the spelling. Usernames are the part after github.com/.");
    case "organization":
      return voidSlip(`@${b.login} is an organization.`, "Receipts are for people. Try one of its members instead.");
    case "invalid":
      return voidSlip("That is not a GitHub username.", "Letters, numbers and single hyphens, up to 39 characters.");
    case "rate_limited":
      return voidSlip("The printer is cooling down.",
        b.scope === "github"
          ? `GitHub asked us to slow down. Try again in about ${minutes(b.retryAfter)} minutes.`
          : `You printed a lot this hour. Try again in about ${minutes(b.retryAfter)} minutes, or open a receipt that is already on the wall.`,
        "PAUSED");
    default:
      return voidSlip("The printer jammed.", esc(b.message || "Something went wrong reading GitHub. Try again in a moment."), "JAM");
  }
}

function storyLoading() {
  els.story.hidden = false;
  els.storyList.innerHTML = [92, 78, 86].map((w) => `<li><span class="skeleton" style="width:${w}%"></span></li>`).join("");
  els.storyFoot.textContent = "Writing a story from the lines above. Each sentence has to cite one.";
}

function citeHtml(key, lines) {
  const l = lines.find((x) => `${x.repo}#${x.number}`.toLowerCase() === key.toLowerCase());
  const label = esc(key.split("/")[1] || key).replaceAll("-", "-<wbr>").replaceAll("_", "_<wbr>").replaceAll(".", ".<wbr>");
  return l ? `<a class="cite" href="${esc(l.url)}" target="_blank" rel="noopener" title="${esc(l.title)}">${label}</a>` : "";
}

async function loadStory(r, token) {
  if (!r.totalPrs) { els.story.hidden = true; return; }
  if (r.story) return renderStory(r.story, r, true);
  storyLoading();
  let res;
  try { res = await getJson(`/api/story/${encodeURIComponent(r.login)}`, { method: "POST" }); }
  catch { res = { body: { state: "unavailable" } }; }
  if (token !== printToken) return;
  const b = res.body;
  if (b.state === "ok") { r.story = b.story; return renderStory(b.story, r, b.cached); }
  els.storyList.innerHTML = "";
  const why = {
    rate_limited: `You have asked for a lot of stories this hour. Try again in about ${minutes(b.retryAfter || 600)} minutes.`,
    daily_limit: "Today's story ink has run out. It refills tomorrow.",
    no_cited_sentences: "The draft came back without a single sentence we could tie to a pull request, so none of it was printed.",
  }[b.state === "rate_limited" ? "rate_limited" : b.reason] || "The story writer is unavailable right now.";
  els.storyFoot.innerHTML = `${esc(why)} Your receipt above is complete and valid without it.`;
}

function renderStory(story, r, cached) {
  els.story.hidden = false;
  els.storyList.innerHTML = story.sentences
    .map((s) => `<li><div><p class="story__text">${esc(s.text)}</p><p class="story__cites">${s.cites.map((c) => citeHtml(c, r.lines)).join("")}</p></div></li>`)
    .join("");
  const struck = story.struck
    ? ` <span class="story__struck">${plural(story.struck, "sentence")}</span> struck for citing nothing on this receipt.`
    : " No sentence had to be struck.";
  els.storyFoot.innerHTML = `Written by <code>${esc(story.model || "gemini-3.1-flash-lite")}</code> through Netlify AI Gateway, checked against the receipt in Netlify Database.${struck}${cached ? " Saved copy." : ""}`;
}

/* share image */
async function drawImage(r) {
  await document.fonts.ready;
  const W = 900, pad = 64, mono = '"IBM Plex Mono", monospace';
  const maxLines = 14;
  const shown = r.lines.slice(-maxLines).reverse();
  const extra = r.lines.length - shown.length;
  const H = 520 + Math.max(1, shown.length) * 104 + (extra ? 50 : 0) + 260;
  const c = document.createElement("canvas");
  c.width = W; c.height = H;
  const g = c.getContext("2d");
  const ink = "#1d2140", pink = "#e0245e", blue = "#1f2a7a";

  g.fillStyle = "#f1ebdc"; g.fillRect(0, 0, W, H);
  g.strokeStyle = "rgba(31,42,122,.13)"; g.lineWidth = 1;
  for (let y = 32; y < H; y += 32) { g.beginPath(); g.moveTo(0, y + .5); g.lineTo(W, y + .5); g.stroke(); }
  const px = 90, pw = W - 180;
  g.fillStyle = "rgba(31,42,122,.18)"; g.fillRect(px + 10, 40 + 12, pw, H - 110);
  g.fillStyle = "#fdfbf4"; g.fillRect(px, 40, pw, H - 110);
  g.beginPath();
  for (let x = px; x <= px + pw; x += 16) { g.lineTo(x, H - 70); g.lineTo(x + 8, H - 58); }
  g.lineTo(px + pw, H - 70); g.closePath(); g.fill();

  const L = px + pad - 20, R = px + pw - pad + 20;
  let y = 110;
  g.textBaseline = "alphabetic"; g.fillStyle = ink;
  g.textAlign = "center"; g.font = `700 30px ${mono}`; g.fillText("OPEN SOURCE RECEIPTS", W / 2, y);
  y += 34; g.font = `400 20px ${mono}`; g.fillStyle = "#565a78"; g.fillText(`upstream work accepted in ${r.year}`, W / 2, y);
  y += 30; dashed(g, L, R, y);
  y += 40; g.fillStyle = ink; g.font = `600 22px ${mono}`;
  g.textAlign = "left"; g.fillText(serialText(r.serial), L, y);
  g.textAlign = "right"; g.fillText(`@${r.login}`, R, y);
  y += 26; g.fillStyle = blue; g.fillRect(L, y, R - L, 3);
  y += 44;

  if (!shown.length) {
    g.textAlign = "center"; g.fillStyle = pink; g.font = `700 44px ${mono}`; g.fillText("NO ITEMS", W / 2, y + 20); y += 90;
  }
  for (const l of shown) {
    g.textAlign = "left"; g.fillStyle = ink; g.font = `600 21px ${mono}`;
    g.fillText(fit(g, `${l.repo} #${l.number}`, R - L - 110), L, y);
    g.textAlign = "right"; g.fillStyle = "#565a78"; g.font = `500 20px ${mono}`; g.fillText(shortDate(l.mergedAt), R, y);
    y += 28; g.textAlign = "left"; g.fillStyle = "#3b3f60"; g.font = `400 19px ${mono}`;
    g.fillText(fit(g, l.title, R - L), L, y);
    y += 14;
    const stamp = `MERGED ✓ @${l.mergedBy}`.toUpperCase();
    g.font = `700 17px ${mono}`;
    const sw = g.measureText(stamp).width + 18;
    g.save(); g.translate(L, y); g.rotate(-0.025);
    g.strokeStyle = pink; g.lineWidth = 2.5; roundRect(g, 0, 0, sw, 28, 4); g.stroke();
    g.fillStyle = pink; g.fillText(stamp, 9, 20); g.restore();
    y += 62;
  }
  if (extra) { g.textAlign = "center"; g.fillStyle = "#565a78"; g.font = `500 19px ${mono}`; g.fillText(`+ ${extra} earlier lines on the full receipt`, W / 2, y); y += 50; }

  g.fillStyle = ink; g.fillRect(L, y, R - L, 3); y += 44;
  g.textAlign = "center"; g.font = `700 25px ${mono}`;
  g.fillText(`TOTAL ACCEPTED: ${plural(r.totalPrs, "PR")} · ${plural(r.maintainers, "maintainer")}`, W / 2, y);
  y += 22; g.fillRect(L, y, R - L, 3); y += 46;
  if (r.rank && r.totalPrs) { g.font = `500 20px ${mono}`; g.fillText(r.rank.cohort >= 5 ? `upstream rank: top ${r.rank.topPercent}% of ${r.rank.cohort} receipts` : `upstream rank: #${r.rank.place} of ${r.rank.cohort} receipts`, W / 2, y); y += 36; }
  let bx = W / 2 - 150, seed = r.serial * 7919 + r.login.length;
  while (bx < W / 2 + 150) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; const w = 1 + (seed % 4); g.fillRect(bx, y, w, 50); bx += w + 1 + ((seed >> 4) % 3); }
  y += 84; g.font = `600 20px ${mono}`; g.fillText("THANK YOU FOR SHIPPING", W / 2, y);
  y += 30; g.fillStyle = "#565a78"; g.font = `400 18px ${mono}`; g.fillText(`${location.host}/r/${r.login}`, W / 2, y);
  return c;
}
function dashed(g, a, b, y) { g.save(); g.strokeStyle = "#9fa3bf"; g.lineWidth = 2; g.setLineDash([8, 6]); g.beginPath(); g.moveTo(a, y); g.lineTo(b, y); g.stroke(); g.restore(); }
function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
function fit(g, text, max) { if (g.measureText(text).width <= max) return text; let t = text; while (t.length > 4 && g.measureText(t + "…").width > max) t = t.slice(0, -1); return t + "…"; }

els.dl.addEventListener("click", async () => {
  if (!current) return;
  els.dl.disabled = true;
  try {
    const canvas = await drawImage(current);
    const a = document.createElement("a");
    a.download = `open-source-receipt-${current.login}-${current.year}.png`;
    a.href = canvas.toDataURL("image/png");
    a.click();
    els.note.textContent = "Saved. Post it with your permalink.";
  } finally { els.dl.disabled = false; }
});

els.copy.addEventListener("click", async () => {
  if (!current) return;
  const url = `${location.origin}/r/${encodeURIComponent(current.login)}`;
  try { await navigator.clipboard.writeText(url); els.note.textContent = "Permalink copied."; }
  catch { els.note.textContent = url; }
});

function go(login) {
  const v = login.trim().replace(/^@/, "").replace(/^(https?:\/\/)?(www\.)?github\.com\//i, "").replace(/[?#].*$/, "").replace(/\/.*$/, "");
  if (!LOGIN_RE.test(v)) { els.hint.textContent = "Letters, numbers and single hyphens only."; els.input.focus(); return; }
  els.hint.textContent = "";
  history.pushState({ login: v }, "", `/r/${encodeURIComponent(v)}`);
  load(v, { view: true });
  if (matchMedia("(max-width: 960px)").matches) $(".desk").scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "start" });
}

const original = { kicker: els.kicker.textContent, headline: els.headline.innerHTML };
function setHeadline(login) {
  if (login && loginFromPath()) {
    els.kicker.textContent = "Receipt · 2026";
    const scale = Math.min(1, Math.max(0.5, 13 / (login.length + 1)));
    els.headline.innerHTML = `<span class="h-user" style="font-size:${scale.toFixed(3)}em">@${esc(login).replaceAll("-", "-<wbr>")}</span>open source year, signed by the maintainers`;
  } else {
    els.kicker.textContent = original.kicker;
    els.headline.innerHTML = original.headline;
  }
}

els.form.addEventListener("submit", (e) => { e.preventDefault(); go(els.input.value); });
document.querySelectorAll("[data-login]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); go(a.dataset.login); }));
addEventListener("popstate", () => {
  const l = loginFromPath();
  if (!l && /^\/r\//.test(location.pathname)) voidSlip("That is not a GitHub username.", "Letters, numbers and single hyphens, up to 39 characters.");
  else load(l || FEATURED);
});

/* Size the scrolling feed so it ends between two lines instead of slicing one. */
function fitFeed(r) {
  const feed = els.receipt.querySelector("#feed");
  if (!feed || !els.roll.classList.contains("is-long")) return;
  feed.style.maxHeight = "";
  if (feed.scrollHeight <= feed.clientHeight + 1) return;
  const lines = [...feed.querySelectorAll(".r-line")];
  if (lines.length < 2) return;
  const top = feed.getBoundingClientRect().top - feed.scrollTop;
  const limit = feed.clientHeight;
  let cut = 0;
  for (const l of lines) {
    const bottom = l.getBoundingClientRect().bottom - top;
    if (bottom <= limit) cut = bottom;
    else break;
  }
  if (cut > 0 && cut < feed.scrollHeight - 1) feed.style.maxHeight = `${Math.floor(cut)}px`;
}
let fitTimer = 0;
addEventListener("resize", () => { clearTimeout(fitTimer); fitTimer = setTimeout(() => fitFeed(), 150); });

/* wall */
async function loadWall() {
  try {
    const { body } = await getJson("/api/wall");
    if (body.state !== "ok") throw new Error();
    const rows = body.maintainers;
    $("#wall-body").innerHTML = rows.length
      ? rows.map((m) => `<tr><td><a class="m-link" href="https://github.com/${esc(m.login)}" target="_blank" rel="noopener">@${esc(m.login)}</a></td><td class="num">${m.contributors}</td><td class="num">${m.prs}</td><td class="mono hide-sm">${esc(m.latestRepo)}</td></tr>`).join("")
      : `<tr><td colspan="4">The ledger is empty. Print the first receipt.</td></tr>`;
    const t = body.totals;
    $("#tally").innerHTML = [[t.receipts, "receipts printed"], [t.lines, "lines on file"], [t.maintainers, "maintainers"], [t.repos, "repositories"]]
      .map(([n, l]) => `<div><strong>${n}</strong><span class="m-text-3">${l}</span></div>`).join("");
    $("#recent").innerHTML = body.recent.map((r) => `<a class="chip" href="/r/${esc(r.login)}" data-login="${esc(r.login)}">@${esc(r.login)} · ${r.totalPrs}</a>`).join("");
    $("#recent").querySelectorAll("[data-login]").forEach((a) => a.addEventListener("click", (e) => { e.preventDefault(); go(a.dataset.login); scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" }); }));
  } catch {
    $("#wall-body").innerHTML = `<tr><td colspan="4">The ledger could not be read right now.</td></tr>`;
  }
}

/* nav hides on the way down, returns on the way up */
let lastY = scrollY;
addEventListener("scroll", () => {
  const y = scrollY;
  $("#nav").classList.toggle("is-hidden", y > 140 && y > lastY);
  lastY = y;
}, { passive: true });

const start = loginFromPath();
if (!start && /^\/r\//.test(location.pathname)) {
  voidSlip("That is not a GitHub username.", "Letters, numbers and single hyphens, up to 39 characters.");
} else {
  load(start || FEATURED, { view: Boolean(start) });
}
loadWall();
