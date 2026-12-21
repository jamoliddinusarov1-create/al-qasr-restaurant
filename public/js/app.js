{
const CFG = window.ALQASR_CONFIG || {};
const T = window.I18N;
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));

let lang = "uz";
try { lang = localStorage.getItem("alqasr-lang") || "uz"; } catch (e) {}
if (!T[lang]) lang = "uz";

const t = k => (T[lang] && T[lang][k]) || T.uz[k] || k;
// 409 = bir xil so'rov hozirgina qabul qilingan, 429 = juda ko'p urinish
const errText = (err, base) => t({ 409: "err.dup", 429: "err.many" }[err.message] || base);
const st = { menu: null, cat: "all", q: "", f: new Set() };

function applyLang() {
  document.documentElement.lang = lang;
  $$("[data-i]").forEach(el => { el.textContent = t(el.dataset.i); });
  $$("[data-ph]").forEach(el => { el.placeholder = t(el.dataset.ph); });
  $$(".langs button").forEach(b => b.setAttribute("aria-pressed", b.dataset.lang === lang));
  renderCats(); renderDishes(); renderGallery(); fillTimes();
  renderContent();
}

$$(".langs button").forEach(b => b.addEventListener("click", () => {
  lang = b.dataset.lang;
  try { localStorage.setItem("alqasr-lang", lang); } catch (e) {}
  applyLang();
}));

// mobile nav
const burger = $("#burger"), nav = $("#nav");
burger.addEventListener("click", () => {
  const o = nav.classList.toggle("open");
  burger.setAttribute("aria-expanded", o);
});
nav.addEventListener("click", e => { if (e.target.closest("a")) { nav.classList.remove("open"); burger.setAttribute("aria-expanded", false); } });

// ---------- menu ----------
const fmt = n => n.toLocaleString("ru-RU").replace(/,/g, " ") + " " + t("sum");
const tagIcon = { veg: "veg", spicy: "spicy", signature: "star" };

function match(d) {
  if (st.cat !== "all" && d.category !== st.cat) return false;
  if (st.f.has("veg") && !d.tags.includes("veg")) return false;
  if (st.f.has("spicy") && !d.tags.includes("spicy")) return false;
  if (st.f.has("signature") && !d.tags.includes("signature")) return false;
  if (st.f.has("nogluten") && d.allergens.includes("gluten")) return false;
  if (st.q) {
    const hay = [d.name.uz, d.name.ru, d.name.en, d.ingredients.uz, d.ingredients.ru, d.ingredients.en].join(" ").toLowerCase();
    if (!hay.includes(st.q)) return false;
  }
  return true;
}

function icons(d) {
  return `<i class="ic halal" title="${esc(t("tag.halal"))}"></i>` +
    d.tags.map(x => `<i class="ic ${tagIcon[x]}" title="${esc(t("tag." + x))}"></i>`).join("") +
    (d.allergens.length ? `<b class="al" title="${esc(t("dish.allergens") + ": " + d.allergens.map(a => t("al." + a)).join(", "))}">A${d.allergens.length}</b>` : "");
}

function photo(d) {
  return `<div class="ph"><span class="ini">${esc(d.name[lang].charAt(0))}</span><img src="${esc(d.image)}" alt="" loading="lazy" onerror="this.remove()"></div>`;
}

function renderCats() {
  if (!st.menu) return;
  const n = c => st.menu.dishes.filter(d => c === "all" || d.category === c).length;
  const list = [{ id: "all", name: { [lang]: t("menu.all") } }, ...st.menu.categories.filter(c => n(c.id) > 0)];
  $("#cats").innerHTML = list.map(c =>
    `<button type="button" role="tab" data-c="${esc(c.id)}" aria-selected="${st.cat === c.id}">${esc(c.name[lang])}<small>${n(c.id)}</small></button>`).join("");
}

function card(d) {
  return `<button type="button" class="dish" data-id="${d.id}">${photo(d)}
    <div class="body"><h3>${esc(d.name[lang])}</h3><p class="ing">${esc(d.ingredients[lang])}</p>
    <div class="meta"><span class="icons">${icons(d)}</span><span class="portion">${esc(d.portion)}</span></div>
    <span class="price">${esc(fmt(d.price))}</span></div></button>`;
}

function renderDishes() {
  if (!st.menu) return;
  const list = st.menu.dishes.filter(match);
  let html = "";
  if (st.cat === "all" && !st.q) {
    for (const c of st.menu.categories) {
      const ds = list.filter(d => d.category === c.id);
      if (ds.length) html += `<h3 class="cat-h">${esc(c.name[lang])}</h3>` + ds.map(card).join("");
    }
  } else html = list.map(card).join("");
  $("#dishes").innerHTML = html;
  $("#empty").hidden = list.length > 0;
}

$("#cats").addEventListener("click", e => {
  const b = e.target.closest("button"); if (!b) return;
  st.cat = b.dataset.c; renderCats(); renderDishes();
  $("#menu").scrollIntoView({ block: "start" });
});
$("#q").addEventListener("input", e => { st.q = e.target.value.trim().toLowerCase(); renderDishes(); });
$("#filters").addEventListener("click", e => {
  const b = e.target.closest(".chip"); if (!b) return;
  const f = b.dataset.f;
  st.f.has(f) ? st.f.delete(f) : st.f.add(f);
  b.setAttribute("aria-pressed", st.f.has(f));
  renderDishes();
});

// dish details
const dlg = $("#dish");
$("#dishes").addEventListener("click", e => {
  const b = e.target.closest(".dish"); if (!b) return;
  const d = st.menu.dishes.find(x => x.id == b.dataset.id);
  const tags = ["halal", ...d.tags].map(x => `<span><i class="ic ${tagIcon[x] || x}"></i>${esc(t("tag." + x))}</span>`).join("");
  dlg.innerHTML = `<button class="x" type="button" aria-label="Close">×</button>${photo(d)}<div class="in">
    <h3>${esc(d.name[lang])}</h3><div class="tagrow">${tags}</div>
    <dl><dt>${esc(t("dish.ingredients"))}</dt><dd>${esc(d.ingredients[lang])}</dd>
    <dt>${esc(t("dish.portion"))}</dt><dd>${esc(d.portion)}</dd>
    <dt>${esc(t("dish.allergens"))}</dt><dd>${esc(d.allergens.length ? d.allergens.map(a => t("al." + a)).join(", ") : t("dish.none"))}</dd>
    <dt>${esc(t("dish.price"))}</dt><dd class="price">${esc(fmt(d.price))}</dd></dl></div>`;
  if (dlg.showModal) dlg.showModal(); else dlg.setAttribute("open", "");
});
dlg.addEventListener("click", e => { if (e.target === dlg || e.target.closest(".x")) dlg.close ? dlg.close() : dlg.removeAttribute("open"); });

// Avval backend (/api/menu), ishlamasa statik fayl
const getJson = u => fetch(u).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); });
getJson(CFG.menuEndpoint || "data/menu.json").catch(() => getJson("data/menu.json"))
  .then(m => { m.dishes = m.dishes.filter(d => d.available !== false); st.menu = m; renderCats(); renderDishes(); })
  .catch(() => { $("#dishes").innerHTML = `<p class="empty">Menu could not be loaded.</p>`; });

// ---------- gallery ----------
const gal = ["interior", "feast", "grill", "plov", "family", "tea"];
function renderGallery() {
  $("#gallery").innerHTML = gal.map((g, i) =>
    `<figure><img src="img/gallery/${g}.jpg" alt="${esc(t("gal." + (i + 1)))}" loading="lazy" onerror="this.remove()"><figcaption>${esc(t("gal." + (i + 1)))}</figcaption></figure>`).join("");
}
const G = $("#gallery");
const step = dir => G.scrollBy({ left: dir * (G.firstElementChild?.offsetWidth + 14 || 300), behavior: "smooth" });
$("#gprev").addEventListener("click", () => step(-1));
$("#gnext").addEventListener("click", () => step(1));
G.addEventListener("keydown", e => { if (e.key === "ArrowLeft") step(-1); if (e.key === "ArrowRight") step(1); });

// ---------- map ----------
$("#showmap").addEventListener("click", () => {
  const src = (st.yx && st.yx.embed) || CFG.yandexEmbed || CFG.mapEmbed;
  $("#map").innerHTML = `<iframe src="${esc(src)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" title="Yandex xarita" allowfullscreen></iframe>`;
});

// ---------- reservation ----------
const form = $("#rform"), msg = $("#rmsg"), send = $("#rsend");
const pad = n => String(n).padStart(2, "0");
const dateIn = $("#r-date"), timeIn = $("#r-time");

// Telefon: "+998 " doim turadi, qolgani "XX XXX XX XX" bo'lib formatlanadi
const phoneIn = $("#r-phone"), PFX = "+998 ";
function phoneDigits(v) {
  let d = v.replace(/\D/g, "");
  if (v.trim().startsWith("+998")) d = d.slice(3); // "+998" prefiksining raqamlari
  while (d.length > 9 && d.startsWith("998")) d = d.slice(3); // "+998..." qayta yozilsa yoki joylansa
  return d.slice(0, 9);
}
function fmtPhone(d) {
  const p = [d.slice(0, 2), d.slice(2, 5), d.slice(5, 7), d.slice(7, 9)].filter(Boolean);
  return PFX + p.join(" ");
}
phoneIn.addEventListener("input", () => {
  const v = phoneIn.value, d = phoneDigits(v.trim().startsWith("+998") ? v : "+998" + v);
  phoneIn.value = fmtPhone(d);
  phoneIn.setSelectionRange(phoneIn.value.length, phoneIn.value.length);
});
const keepCaret = () => { if (phoneIn.selectionStart < PFX.length) phoneIn.setSelectionRange(phoneIn.value.length, phoneIn.value.length); };
phoneIn.addEventListener("focus", () => setTimeout(keepCaret, 0));
phoneIn.addEventListener("click", keepCaret);
phoneIn.addEventListener("keydown", e => {
  if ((e.key === "Backspace" && phoneIn.selectionStart <= PFX.length && phoneIn.selectionEnd <= PFX.length) || (e.key === "Delete" && phoneIn.selectionStart < PFX.length)) e.preventDefault();
});

// Vaqt: 24 soatlik, har 30 daqiqada, 09:00 – 22:30
function fillTimes() {
  const cur = timeIn.value;
  let o = `<option value="">${esc(t("res.timepick"))}</option>`;
  for (let h = 9; h <= 22; h++) for (const m of ["00", "30"]) o += `<option value="${pad(h)}:${m}">${pad(h)}:${m}</option>`;
  timeIn.innerHTML = o; timeIn.value = cur;
}

// Sana: KK/OO/YYYY, raqam yozilganda "/" o'zi qo'yiladi
dateIn.addEventListener("input", e => {
  if (e.inputType && e.inputType.startsWith("delete")) return;
  const d = dateIn.value.replace(/\D/g, "").slice(0, 8);
  dateIn.value = d.length > 4 ? `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}` : d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
});
// "24/12/2026" -> "2026-12-24" (noto'g'ri yoki o'tgan sana bo'lsa null)
function parseDate(v) {
  const m = v.trim().match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{4})$/); if (!m) return null;
  const [dd, mm, yy] = [+m[1], +m[2], +m[3]];
  const d = new Date(yy, mm - 1, dd);
  if (d.getFullYear() !== yy || d.getMonth() !== mm - 1 || d.getDate() !== dd) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  if (d < today || yy > today.getFullYear() + 1) return null;
  return `${yy}-${pad(mm)}-${pad(dd)}`;
}

form.addEventListener("submit", async e => {
  e.preventDefault();
  let ok = true;
  $$("#rform [required]").forEach(i => { const bad = !i.value.trim() || !i.checkValidity(); i.setAttribute("aria-invalid", bad); if (bad) ok = false; });
  if (!ok) { msg.className = "msg err"; msg.textContent = t("res.invalid"); return; }
  if (phoneDigits(phoneIn.value).length !== 9) { phoneIn.setAttribute("aria-invalid", true); msg.className = "msg err"; msg.textContent = t("res.badphone"); phoneIn.focus(); return; }
  const iso = parseDate(dateIn.value);
  if (!iso) { dateIn.setAttribute("aria-invalid", true); msg.className = "msg err"; msg.textContent = t("res.baddate"); dateIn.focus(); return; }
  const data = Object.fromEntries(new FormData(form)); data.lang = lang; data.date = iso;
  msg.className = "msg"; msg.textContent = t("res.sending"); send.disabled = true;
  try {
    if (!CFG.bookingEndpoint) {
      await new Promise(r => setTimeout(r, 700));
      msg.className = "msg ok"; msg.textContent = t("res.ok") + " " + t("res.demo");
    } else {
      const r = await fetch(CFG.bookingEndpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok || !out.ok) throw new Error(r.status);
      msg.className = "msg ok"; msg.textContent = t("res.ok") + (out.demo ? " " + t("res.demo") : "");
    }
    form.reset(); $("#r-guests").value = 2; phoneIn.value = PFX;
  } catch (err) {
    msg.className = "msg err"; msg.textContent = errText(err, "res.err");
  } finally { send.disabled = false; }
});
form.addEventListener("input", e => e.target.removeAttribute("aria-invalid"));

// ---------- telefon formatlagich (ariza/taklif formalari uchun) ----------
function attachPhone(input) {
  const P = "+998 ";
  input.addEventListener("input", () => {
    const v = input.value, d = phoneDigits(v.trim().startsWith("+998") ? v : "+998" + v);
    input.value = d.length ? fmtPhone(d) : (input.value.trim() ? P : "");
    input.setSelectionRange(input.value.length, input.value.length);
  });
  input.addEventListener("keydown", e => {
    if ((e.key === "Backspace" && input.selectionStart <= P.length && input.selectionEnd <= P.length) || (e.key === "Delete" && input.selectionStart < P.length)) e.preventDefault();
  });
}

// ---------- content: rahbar, brendlar, videolar, vakansiyalar, Yandex ----------
function renderContent() {
  const c = st.content; if (!c) return;
  renderLeaders(c); renderVideos(c); renderJobs(c); renderYandex(c);
}
function renderLeaders(c) {
  const L = c.leader || {}, brands = c.brands || [];
  const hasLeader = !!(L.name || L.photo || (L.quote && L.quote[lang]));
  const sec = $("#leaders");
  if (!hasLeader && !brands.length) { sec.hidden = true; return; }
  sec.hidden = false;
  let dir = "";
  if (hasLeader) {
    const photo = L.photo
      ? `<img src="${esc(L.photo)}" alt="${esc(L.name || "")}" loading="lazy">`
      : `<svg viewBox="0 0 24 24"><path d="M12 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10zm0 2c-5 0-9 2.5-9 6v2h18v-2c0-3.5-4-6-9-6z"/></svg>`;
    dir = `<div class="director"><div class="pic">${photo}</div><div>
      ${L.name ? `<h3>${esc(L.name)}</h3>` : ""}
      ${L.role && L.role[lang] ? `<p class="role">${esc(L.role[lang])}</p>` : ""}
      ${L.quote && L.quote[lang] ? `<blockquote>${esc(L.quote[lang])}</blockquote>` : ""}
    </div></div>`;
  }
  let br = "";
  if (brands.length) {
    br = `<div class="brands"><h4>${esc(t("lead.brands"))}</h4><div class="brand-row">` +
      brands.map(b => {
        const inner = b.logo ? `<img src="${esc(b.logo)}" alt="${esc(b.name || "")}" loading="lazy">` : esc(b.name || "");
        return b.url ? `<a class="logo" href="${esc(b.url)}" target="_blank" rel="noopener">${inner}</a>` : `<div class="logo">${inner}</div>`;
      }).join("") + `</div></div>`;
  }
  const g = $("#lead-grid");
  g.innerHTML = dir + br;
  g.classList.toggle("single", !(dir && br));
}
function renderVideos(c) {
  const vids = c.videos || [], sec = $("#videos");
  if (!vids.length) { sec.hidden = true; return; }
  sec.hidden = false;
  $("#vid-grid").innerHTML = vids.map(v => {
    const title = esc(v.title[lang] || v.title.uz || "");
    const style = v.poster ? ` style="background-image:url('${esc(v.poster)}')"` : "";
    return `<a class="vid" href="${esc(v.url)}" target="_blank" rel="noopener"${style} aria-label="${title}">
      <span class="play"><svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg></span>
      <span class="cap">${title}${v.duration ? `<small>${esc(v.duration)}</small>` : ""}</span></a>`;
  }).join("");
}
function renderJobs(c) {
  const jobs = c.vacancies || [], sec = $("#jobs");
  if (!jobs.length) { sec.hidden = true; return; }
  sec.hidden = false;
  $("#job-list").innerHTML = jobs.map(j => {
    const emp = j.employment === "part" ? t("job.pt") : t("job.ft");
    return `<article class="job"><div>
      <h3>${esc(j.title[lang] || j.title.uz)}</h3>
      <div class="pills"><span>${esc(emp)}</span></div>
      ${j.desc && j.desc[lang] ? `<p>${esc(j.desc[lang])}</p>` : ""}
    </div><div class="act">${j.salary ? `<span class="salary">${esc(j.salary)}</span>` : ""}
      <a class="btn gold" href="#apply" data-id="${j.id}">${esc(t("job.apply"))}</a></div></article>`;
  }).join("");
  $("#a-pos").innerHTML = jobs.map(j => `<option value="${j.id}">${esc(j.title[lang] || j.title.uz)}</option>`).join("");
}
function renderYandex(c) {
  const s = (c && c.settings) || {};
  st.yx = { embed: s.yandex_embed || CFG.yandexEmbed || CFG.mapEmbed, link: s.yandex_link || CFG.yandexLink || "", route: s.route_link || s.yandex_link || CFG.yandexLink || "" };
  const open = $("#yxopen"); if (open && st.yx.link) open.href = st.yx.link;
}

// Vakansiya kartasidan "Ariza topshirish" bosilsa, lavozimni tanlaydi
$("#job-list").addEventListener("click", e => { const b = e.target.closest("[data-id]"); if (b) $("#a-pos").value = b.dataset.id; });

// Kontentni yuklash (backend, bo'lmasa jim o'tadi)
getJson(CFG.contentEndpoint || "/api/content").then(c => { st.content = c; renderContent(); }).catch(() => {});

// ---------- ariza formasi ----------
const aform = $("#aform");
if (aform) {
  const amsg = $("#amsg"), asend = $("#asend"), aphone = $("#a-phone");
  attachPhone(aphone);
  aform.addEventListener("input", e => e.target.removeAttribute("aria-invalid"));
  aform.addEventListener("submit", async e => {
    e.preventDefault();
    let ok = true;
    $$("#aform [required]").forEach(i => { const bad = !i.value.trim() || !i.checkValidity(); i.setAttribute("aria-invalid", bad); if (bad) ok = false; });
    if (phoneDigits(aphone.value).length !== 9) { aphone.setAttribute("aria-invalid", true); ok = false; }
    if (!ok) { amsg.className = "msg err"; amsg.textContent = t("form.invalid"); return; }
    const data = { vacancy_id: $("#a-pos").value || null, position: $("#a-pos").selectedOptions[0]?.textContent || "", name: $("#a-name").value, phone: aphone.value, age: +$("#a-age").value, lang, website: aform.website.value };
    amsg.className = "msg"; amsg.textContent = t("form.sending"); asend.disabled = true;
    try {
      const r = await fetch(CFG.applyEndpoint || "/api/vacancy-apply", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });
      const out = await r.json().catch(() => ({}));
      if (!r.ok || !out.ok) throw new Error(r.status);
      amsg.className = "msg ok"; amsg.textContent = t("apply.ok");
      aform.reset(); aphone.value = "+998 ";
    } catch (err) { amsg.className = "msg err"; amsg.textContent = errText(err, "form.err"); }
    finally { asend.disabled = false; }
  });
}

// ---------- taklif / shikoyat formasi ----------
const fform = $("#fform");
if (fform) {
  const fmsg = $("#fmsg"), fsend = $("#fsend"), fmedia = $("#f-media");
  let fbKind = "suggest";
  $("#fb-seg").addEventListener("click", e => {
    const b = e.target.closest("button"); if (!b) return;
    fbKind = b.dataset.k; $$("#fb-seg button").forEach(x => x.classList.toggle("on", x === b));
  });
  $("#f-drop").addEventListener("click", () => fmedia.click());
  fmedia.addEventListener("change", () => {
    const f = fmedia.files[0], el = $("#f-fname");
    if (f) { el.hidden = false; el.textContent = t("fb.file") + " " + f.name; } else el.hidden = true;
  });
  attachPhone($("#f-phone"));
  fform.addEventListener("submit", async e => {
    e.preventDefault();
    const message = $("#f-msg").value.trim(), file = fmedia.files[0];
    if (message.length < 3 && !file) { $("#f-msg").setAttribute("aria-invalid", true); fmsg.className = "msg err"; fmsg.textContent = t("form.invalid"); return; }
    if (file && file.size > 25_000_000) { fmsg.className = "msg err"; fmsg.textContent = t("fb.filetypes"); return; }
    const fd = new FormData();
    fd.set("kind", fbKind); fd.set("name", $("#f-name").value); fd.set("phone", $("#f-phone").value);
    fd.set("message", message); fd.set("lang", lang); fd.set("website", fform.website.value);
    if (file) fd.set("media", file);
    fmsg.className = "msg"; fmsg.textContent = t("form.sending"); fsend.disabled = true;
    try {
      const r = await fetch(CFG.feedbackEndpoint || "/api/feedback", { method: "POST", body: fd });
      const out = await r.json().catch(() => ({}));
      if (!r.ok || !out.ok) throw new Error(r.status);
      fmsg.className = "msg ok"; fmsg.textContent = t("form.ok");
      fform.reset(); $("#f-fname").hidden = true; $$("#fb-seg button").forEach((x, i) => x.classList.toggle("on", i === 0)); fbKind = "suggest";
    } catch (err) { fmsg.className = "msg err"; fmsg.textContent = errText(err, "form.err"); }
    finally { fsend.disabled = false; }
  });
  fform.addEventListener("input", e => e.target.removeAttribute("aria-invalid"));
}

applyLang();
}
