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
const st = { menu: null, cat: "all", q: "", f: new Set() };

function applyLang() {
  document.documentElement.lang = lang;
  $$("[data-i]").forEach(el => { el.textContent = t(el.dataset.i); });
  $$("[data-ph]").forEach(el => { el.placeholder = t(el.dataset.ph); });
  $$(".langs button").forEach(b => b.setAttribute("aria-pressed", b.dataset.lang === lang));
  renderCats(); renderDishes(); renderGallery();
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
  const list = [{ id: "all", name: { [lang]: t("menu.all") } }, ...st.menu.categories];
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
  $("#map").innerHTML = `<iframe src="${esc(CFG.mapEmbed)}" loading="lazy" referrerpolicy="no-referrer-when-downgrade" title="Map"></iframe>`;
});

// ---------- reservation ----------
const form = $("#rform"), msg = $("#rmsg"), send = $("#rsend");
const d0 = new Date(); const pad = n => String(n).padStart(2, "0");
$("#r-date").min = `${d0.getFullYear()}-${pad(d0.getMonth() + 1)}-${pad(d0.getDate())}`;

form.addEventListener("submit", async e => {
  e.preventDefault();
  let ok = true;
  $$("#rform [required]").forEach(i => { const bad = !i.value.trim() || !i.checkValidity(); i.setAttribute("aria-invalid", bad); if (bad) ok = false; });
  const phone = $("#r-phone"); if (phone.value.replace(/\D/g, "").length < 9) { phone.setAttribute("aria-invalid", true); ok = false; }
  if (!ok) { msg.className = "msg err"; msg.textContent = t("res.invalid"); return; }
  const data = Object.fromEntries(new FormData(form)); data.lang = lang;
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
    form.reset(); $("#r-guests").value = 2;
  } catch (err) {
    msg.className = "msg err"; msg.textContent = t("res.err");
  } finally { send.disabled = false; }
});
form.addEventListener("input", e => e.target.removeAttribute("aria-invalid"));

applyLang();
}
