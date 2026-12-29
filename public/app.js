const API = "/api";
const LOKASI_K1 = [
  "R. Teori 1 (1 TIA)", "R. Teori 2 (1 TEKIN)", "R. Teori 3 PODCAST", "R. Teori 4 (3 SIA)",
  "R. Teori 5 (5 TIA)", "R. Teori 6", "R. Teori 8 (5 SI A)",
  "R. LAB 1", "R. LAB 2", "LAB 3",
  "R. DOSEN (Tengah)", "R. DOSEN (Timur)", "R. DOSEN (Selatan)",
  "R. LEMBAGA", "R. ADMINISTRASI", "R. RAPAT",
  "R. FAKULTAS S&T", "R. FAKULTAS A.I & P.S",
  "R. WAREK", "R. REKTOR",
  "TOILET / WC (Utara)", "TOILET / WC (Timur)", "TOILET / WC (Barat)", "TOILET / WC (Selatan)",
  "PARKIR", "AULA", "MUSHOLA",
  "R. UKM & BEM", "SERVER", "R. SARPRAS",
  "KOPERASI", "GUDANG KOPERASI",
  "PERPUSTAKAAN", "R. YAYASAN",
  "R. KPI", "R. MTK", "R. PAI",
  "R. BD", "PONDOK PUTRI"
];

const SESSION_KEY = "ka_mhs_token";
const EXPIRES_KEY = "ka_mhs_expires";
const NAME_KEY = "ka_mhs_nama";

let token = localStorage.getItem(SESSION_KEY) || "";
let namaUser = localStorage.getItem(NAME_KEY) || "";
let expiresAt = Number(localStorage.getItem(EXPIRES_KEY) || 0);
let sessionTimer = null;
let feedStatus = "";
let feedTimer = null;
let statsCache = null;

function el(id) { return document.getElementById(id); }
function escapeHtml(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, c => ({
    "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"
  }[c]));
}
function fmtTime(ts) {
  if (!ts) return "-";
  const d = new Date(ts);
  return d.toLocaleDateString("id-ID", { day: "2-digit", month: "short", year: "numeric" }) + " " +
         d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" });
}
function toggleNav(force) {
  const open = force === undefined ? !document.body.classList.contains("nav-open") : force;
  document.body.classList.toggle("nav-open", open);
}

function applyTheme(name) {
  const th = name === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", th);
  try { localStorage.setItem("ka_theme", th); } catch (e) {}
  document.querySelectorAll("[data-theme-btn]").forEach(b => {
    b.classList.toggle("active", b.dataset.themeBtn === th);
  });
}
document.querySelectorAll("[data-theme-btn]").forEach(btn => {
  btn.addEventListener("click", () => applyTheme(btn.dataset.themeBtn));
});
applyTheme(document.documentElement.getAttribute("data-theme") || "light");

function showGate(msg) {
  el("studentGate").style.display = "flex";
  el("appShell").classList.add("hidden");
  if (msg) {
    el("gateErr").textContent = msg;
    el("gateErr").classList.remove("hidden");
  } else {
    el("gateErr").classList.add("hidden");
  }
  stopSessionTimer();
}

function showApp() {
  el("studentGate").style.display = "none";
  el("appShell").classList.remove("hidden");
  renderAuth();
  startSessionTimer();
}

function stopSessionTimer() {
  if (sessionTimer) { clearInterval(sessionTimer); sessionTimer = null; }
}

function startSessionTimer() {
  stopSessionTimer();
  if (!expiresAt) return;
  updateTimerText();
  sessionTimer = setInterval(() => {
    if (Date.now() >= expiresAt) {
      autoLogout("Sesi 60 menit berakhir. Silakan masuk kembali.");
      return;
    }
    updateTimerText();
  }, 1000);
}

function updateTimerText() {
  const span = el("sessionTimer");
  if (!span) return;
  const rem = Math.max(0, Math.floor((expiresAt - Date.now()) / 1000));
  const m = String(Math.floor(rem / 60)).padStart(2, "0");
  const s = String(rem % 60).padStart(2, "0");
  span.textContent = `Sesi ${m}:${s}`;
}

async function autoLogout(msg) {
  await clearSessionServer();
  token = ""; namaUser = ""; expiresAt = 0;
  localStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(EXPIRES_KEY);
  localStorage.removeItem(NAME_KEY);
  showGate(msg);
}

async function clearSessionServer() {
  if (!token) return;
  try {
    await fetch(API + "/logout", {
      method: "POST",
      headers: { "authorization": "Bearer " + token }
    });
  } catch (e) {}
}

async function doLoginGate() {
  el("gateErr").classList.add("hidden");
  const input = el("gLogin") || el("lLogin");
  const login = input ? input.value.trim() : "";
  if (!login) {
    el("gateErr").textContent = "Masukkan NIM atau nama lengkap.";
    el("gateErr").classList.remove("hidden");
    return;
  }
  try {
    const res = await fetch(API + "/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ login })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Gagal masuk");
    token = data.token;
    namaUser = data.nama;
    expiresAt = data.expiresAt || (Date.now() + 60 * 60 * 1000);
    localStorage.setItem(SESSION_KEY, token);
    localStorage.setItem(NAME_KEY, namaUser);
    localStorage.setItem(EXPIRES_KEY, String(expiresAt));
    if (input) input.value = "";
    showApp();
    loadStats();
    loadDashUnanswered();
    loadFeed();
  } catch (e) {
    el("gateErr").textContent = e.message;
    el("gateErr").classList.remove("hidden");
  }
}

async function logoutUser() {
  await autoLogout("");
  el("gateErr").classList.add("hidden");
}

function renderAuth() {
  const area = el("topAuth");
  area.innerHTML = `
    <span class="user-pill" id="sessionTimer">Sesi 60:00</span>
    <span class="user-pill">${escapeHtml(namaUser)}</span>
    <button class="btn-ghost" onclick="logoutUser()">Keluar</button>
  `;
  el("sendLoginNotice").classList.add("hidden");
  el("sendFormWrap").classList.remove("hidden");
  updateTimerText();
}

async function verifySessionOnLoad() {
  if (!token) { showGate(); return; }
  if (expiresAt && Date.now() >= expiresAt) {
    await autoLogout("Sesi sebelumnya sudah berakhir. Silakan masuk kembali.");
    return;
  }
  try {
    const res = await fetch(API + "/me", {
      headers: { "authorization": "Bearer " + token }
    });
    const data = await res.json();
    if (!res.ok || !data.loggedIn) {
      await autoLogout("Sesi tidak valid. Silakan masuk kembali.");
      return;
    }
    if (data.expiresAt) {
      expiresAt = data.expiresAt;
      localStorage.setItem(EXPIRES_KEY, String(expiresAt));
    }
    showApp();
    loadStats();
    loadDashUnanswered();
    loadFeed();
  } catch (e) {
    await autoLogout("Gagal memeriksa sesi.");
  }
}

const VIEW_TITLES = {
  dash: "Ikhtisar", feed: "Aliran Aspirasi", send: "Kirim Aspirasi",
  track: "Lacak Tiket", map: "Denah Kampus", sop: "Panduan Biro", share: "Bagikan"
};
function go(view) {
  document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
  const target = el("view-" + view);
  if (target) target.classList.add("active");
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  el("topTitle").textContent = VIEW_TITLES[view] || "Kotak Aspirasi";
  toggleNav(false);
  if (view === "dash") loadStats();
  if (view === "feed") loadFeed();
  if (view === "map") loadStats().then(renderMap);
  if (view === "share") initShare();
}

function syncLokasiField() {
  const k = el("inKampus").value;
  const wrap = el("lokasiWrap");
  if (k === "1") wrap.classList.remove("hidden");
  else { wrap.classList.add("hidden"); el("inLokasi").value = ""; }
}

function initLokasiOptions() {
  const sel = el("inLokasi");
  sel.innerHTML = '<option value="">Pilih ruangan / area</option>' +
    LOKASI_K1.map(x => `<option value="${escapeHtml(x)}">${escapeHtml(x)}</option>`).join("");
}

async function kirimAspirasi() {
  el("kirimErr").classList.add("hidden");
  el("receiptBox").classList.add("hidden");
  const payload = {
    kampus: el("inKampus").value,
    lokasi: el("inLokasi").value,
    kategori: el("inKategori").value,
    urgensi: el("inUrgensi").value,
    judul: el("inJudul").value.trim(),
    isi: el("inIsi").value.trim()
  };
  try {
    const res = await fetch(API + "/aspirasi", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "authorization": "Bearer " + token
      },
      body: JSON.stringify(payload)
    });
    const data = await res.json();
    if (res.status === 401) { await autoLogout("Sesi berakhir. Silakan masuk kembali."); return; }
    if (!res.ok) throw new Error(data.error || "Gagal mengirim aspirasi");
    el("inJudul").value = "";
    el("inIsi").value = "";
    el("receiptBox").innerHTML = `Aspirasi berhasil dikirim. Simpan kode tiket berikut untuk pelacakan:<br>
      <strong class="mono" style="font-size:16px;display:inline-block;margin-top:4px">${escapeHtml(data.id)}</strong>`;
    el("receiptBox").classList.remove("hidden");
    loadStats();
  } catch (e) {
    el("kirimErr").textContent = e.message;
    el("kirimErr").classList.remove("hidden");
  }
}

function renderAspirasiCard(a) {
  const urgCls = a.urgensi === "Darurat" ? "b-darurat" : a.urgensi === "Sedang" ? "b-sedang" : "b-rendah";
  const stCls = a.status === "Baru" ? "b-baru" : a.status === "Dibaca" ? "b-dibaca" : a.status === "Dibalas" ? "b-dibalas" : "b-selesai";
  const balasan = Array.isArray(a.balasan) ? a.balasan : [];
  const balasanHtml = balasan.length ? `
    <div class="balasan-wrap">
      <div class="balasan-label">Balasan Pengelola (${balasan.length})</div>
      ${balasan.map(b => `
        <div class="balasan-item">
          <div class="balasan-meta">${escapeHtml(b.penulis)} · ${fmtTime(b.created_at)}</div>
          <p class="balasan-isi">${escapeHtml(b.isi)}</p>
        </div>
      `).join("")}
    </div>` : "";

  return `
    <article class="card">
      <div class="asp-head">
        <span class="mono" style="font-weight:700;color:var(--text)">${escapeHtml(a.id)}</span>
        <span>Kampus ${escapeHtml(a.kampus)}</span>
        ${a.lokasi ? `<span>· ${escapeHtml(a.lokasi)}</span>` : ""}
        <span>· ${escapeHtml(a.kategori)}</span>
        <span class="badge ${urgCls}">${escapeHtml(a.urgensi)}</span>
        <span class="badge ${stCls}">${escapeHtml(a.status)}</span>
        <span style="margin-left:auto">${fmtTime(a.created_at)}</span>
      </div>
      <h3 class="asp-title">${escapeHtml(a.judul)}</h3>
      <p class="asp-isi">${escapeHtml(a.isi)}</p>
      <div class="asp-foot">
        <span>Pelapor anonim</span>
        <div style="display:flex;gap:8px;align-items:center">
          <button class="btn-outline" onclick="dukung('${escapeHtml(a.id)}', this)">
            Saya juga mengalami (${a.dukungan || 0})
          </button>
        </div>
      </div>
      ${balasanHtml}
    </article>
  `;
}

async function dukung(id, btn) {
  if (!token) { showGate("Masuk dulu untuk mendukung."); return; }
  const res = await fetch(API + "/aspirasi/" + encodeURIComponent(id) + "/dukungan", {
    method: "POST",
    headers: { "authorization": "Bearer " + token }
  });
  const data = await res.json();
  if (res.status === 401) { await autoLogout("Sesi berakhir. Silakan masuk kembali."); return; }
  if (res.ok) btn.textContent = "Saya juga mengalami (" + data.dukungan + ")";
  else alert(data.error || "Gagal mendukung");
}

async function loadStats() {
  try {
    const res = await fetch(API + "/stats");
    const s = await res.json();
    statsCache = s;
    el("sTotal").textContent = s.total || 0;
    el("sOpen").textContent = s.open || 0;
    el("sDone").textContent = (s.status && s.status.Selesai) || 0;
    ["1","2","3"].forEach(k => {
      const d = (s.byKampus && s.byKampus[k]) || { total: 0, open: 0 };
      el("sK" + k).textContent = d.total;
      el("sK" + k + "sub").textContent = d.open + " belum dibalas";
    });
    return s;
  } catch (e) { return null; }
}

async function loadDashUnanswered() {
  const res = await fetch(API + "/aspirasi?status=BelumDibalas");
  const data = await res.json();
  const list = (data.aspirasi || []).slice(0, 5);
  const box = el("dashUnanswered");
  if (!list.length) {
    box.innerHTML = `<div class="empty">Belum ada aspirasi yang menunggu balasan.</div>`;
    return;
  }
  box.innerHTML = list.map(a => `
    <div style="padding:10px 0;border-top:1px solid var(--border);display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap">
      <div style="min-width:0">
        <div style="font-size:12px;color:var(--muted);margin-bottom:2px">
          <span class="mono">${escapeHtml(a.id)}</span> · Kampus ${escapeHtml(a.kampus)} · ${escapeHtml(a.kategori)}
        </div>
        <div style="font-size:14px;font-weight:600">${escapeHtml(a.judul)}</div>
      </div>
      <div style="font-size:12px;color:var(--muted);white-space:nowrap">${fmtTime(a.created_at)}</div>
    </div>
  `).join("");
}

function setFeedStatus(st) {
  feedStatus = st;
  document.querySelectorAll("[data-status]").forEach(b => b.classList.toggle("active", b.dataset.status === st));
  loadFeed();
}
function openFeedFilter(st) {
  go("feed");
  setFeedStatus(st);
}
function debounceFeed() {
  clearTimeout(feedTimer);
  feedTimer = setTimeout(loadFeed, 250);
}

async function loadFeed() {
  const params = new URLSearchParams();
  const k = el("fKampus").value;
  const kat = el("fKat").value;
  const urg = el("fUrg").value;
  const sort = el("fSort").value;
  const q = el("fQ").value.trim();
  if (k) params.set("kampus", k);
  if (feedStatus) params.set("status", feedStatus);
  if (kat) params.set("kategori", kat);
  if (urg) params.set("urgensi", urg);
  if (sort) params.set("sort", sort);
  if (q) params.set("q", q);

  const res = await fetch(API + "/aspirasi?" + params.toString());
  const data = await res.json();
  const list = data.aspirasi || [];
  const box = el("feedBox");
  if (!list.length) {
    box.innerHTML = `<div class="card empty">Tidak ada aspirasi yang cocok dengan filter.</div>`;
    return;
  }
  box.innerHTML = list.map(a => renderAspirasiCard(a)).join("");
  box.querySelectorAll(".card").forEach(c => c.style.marginBottom = "12px");
}

async function lacakTiket() {
  el("trackErr").classList.add("hidden");
  el("trackOut").innerHTML = "";
  const code = el("trackIn").value.trim().toUpperCase();
  if (!code) { el("trackErr").textContent = "Masukkan kode tiket."; el("trackErr").classList.remove("hidden"); return; }
  const res = await fetch(API + "/track/" + encodeURIComponent(code));
  const data = await res.json();
  if (!res.ok) {
    el("trackErr").textContent = data.error || "Tiket tidak ditemukan.";
    el("trackErr").classList.remove("hidden");
    return;
  }
  const a = data.aspirasi;
  const order = ["Baru", "Dibaca", "Dibalas", "Selesai"];
  const idx = order.indexOf(a.status);
  const timeline = order.map((st, i) => `
    <div class="tl-step ${i < idx ? "done" : i === idx ? "done current" : ""}">
      <div style="font-size:11px;text-transform:uppercase;letter-spacing:.06em">${st}</div>
      <div>${i < idx ? "Selesai tahap" : i === idx ? "Status saat ini" : "Menunggu"}</div>
    </div>
  `).join("");
  el("trackOut").innerHTML = `
    <div class="card">
      <div class="timeline">${timeline}</div>
      ${renderAspirasiCard(a)}
    </div>
  `;
}

function roomHeatClass(count) {
  if (!count) return "";
  if (count >= 3) return "heat-2";
  return "heat-1";
}

function roomHTML(name, floorCls, extraCls, lokasiMap, staticRoom) {
  const cnt = (!staticRoom && lokasiMap[name]) ? lokasiMap[name] : 0;
  const cls = `room ${floorCls || ""} ${extraCls || ""} ${staticRoom ? "static" : roomHeatClass(cnt)}`;
  if (staticRoom) {
    return `<div class="${cls}"><span>${escapeHtml(name)}</span></div>`;
  }
  return `<button type="button" class="${cls}" onclick="filterByRoom('${escapeHtml(name)}')">
    <span>${escapeHtml(name)}</span>
    ${cnt ? `<span class="cnt">${cnt} aktif</span>` : ""}
  </button>`;
}

function renderMap() {
  const grid = el("floorGrid");
  if (!grid) return;
  const L = (statsCache && statsCache.lokasiKampus1) || {};

  grid.innerHTML = `
    <div class="map-title-row">
      <span>Denah Lokasi Ruang Kelas — Universitas Komputama (Kampus 1)</span>
      <span style="font-size:11px;color:var(--muted);font-weight:500">Semester Ganjil 2026/2027</span>
    </div>

    <!-- BLOK UTAMA (4 baris ruang kelas + tangga) -->
    <div class="plan-section plan-top-grid">
      ${roomHTML("MASUK", "fl-pub", "vertical", L, true)}
      <div class="plan-stack" style="grid-column: span 2; gap:6px">
        <div class="plan-row" style="grid-template-columns:1fr 1fr">
          ${roomHTML("R. Teori 1 (1 TIA)", "fl-4", "", L)}
          ${roomHTML("R. Teori 2 (1 TEKIN)", "fl-4", "", L)}
        </div>
        <div class="plan-row" style="grid-template-columns:1fr 1fr">
          ${roomHTML("R. LAB 1", "fl-3", "", L)}
          ${roomHTML("R. DOSEN (Tengah)", "fl-3", "", L)}
        </div>
        <div class="plan-row" style="grid-template-columns:1fr 1fr">
          ${roomHTML("R. LEMBAGA", "fl-2", "", L)}
          ${roomHTML("R. ADMINISTRASI", "fl-2", "", L)}
        </div>
        <div class="plan-row" style="grid-template-columns:1fr 1fr">
          ${roomHTML("R. LAB 2", "fl-1", "", L)}
          ${roomHTML("R. RAPAT", "fl-1", "", L)}
        </div>
      </div>
      ${roomHTML("TANGGA", "fl-pub", "vertical", L, true)}
      <div class="plan-stack" style="grid-column: span 2; gap:6px">
        <div class="plan-row" style="grid-template-columns:1fr 1fr">
          ${roomHTML("R. Teori 3 PODCAST", "fl-4", "", L)}
          ${roomHTML("R. Teori 4 (3 SIA)", "fl-4", "", L)}
        </div>
        <div class="plan-row" style="grid-template-columns:1fr 1fr">
          ${roomHTML("R. FAKULTAS S&T", "fl-3", "", L)}
          ${roomHTML("R. Teori 5 (5 TIA)", "fl-3", "", L)}
        </div>
        <div class="plan-row" style="grid-template-columns:1fr 1fr">
          ${roomHTML("R. FAKULTAS A.I & P.S", "fl-2", "", L)}
          ${roomHTML("R. DOSEN (Timur)", "fl-2", "", L)}
        </div>
        <div class="plan-row" style="grid-template-columns:1fr 1fr">
          ${roomHTML("R. WAREK", "fl-1", "", L)}
          ${roomHTML("R. REKTOR", "fl-1", "", L)}
        </div>
      </div>
      <div style="grid-column: span 4"></div>
      <div style="grid-column: span 6"></div>
      ${roomHTML("TOILET / WC (Utara)", "fl-wc", "", L)}
    </div>

    <!-- BLOK TENGAH (Parkir, Aula, Mushola, UKM, Server, Koperasi) -->
    <div class="plan-section plan-mid-grid">
      <div class="plan-stack">
        ${roomHTML("PARKIR", "fl-pub", "", L)}
        ${roomHTML("MUSHOLA", "fl-pub", "", L)}
      </div>
      <div class="plan-stack">
        ${roomHTML("AULA", "fl-pub", "", L)}
      </div>
      <div class="plan-stack">
        ${roomHTML("R. UKM & BEM", "fl-1", "", L)}
        ${roomHTML("SERVER", "fl-1", "", L)}
        ${roomHTML("TOILET / WC (Timur)", "fl-wc", "", L)}
        ${roomHTML("R. SARPRAS", "fl-1", "", L)}
        ${roomHTML("KOPERASI", "fl-1", "", L)}
        ${roomHTML("GUDANG KOPERASI", "fl-1", "", L)}
        ${roomHTML("TOILET / WC (Barat)", "fl-wc", "", L)}
      </div>
    </div>

    <!-- BLOK BAWAH (Perpustakaan, Lab 3, BD, KPI/MTK/PAI, Yayasan, Teori 6, Teori 8, Pondok Putri) -->
    <div class="plan-section plan-bottom-grid">
      <div class="plan-stack">
        ${roomHTML("R. DOSEN (Selatan)", "fl-3", "", L)}
        ${roomHTML("R. BD", "fl-3", "", L)}
      </div>
      <div class="plan-stack">
        ${roomHTML("PERPUSTAKAAN", "fl-2", "", L)}
        ${roomHTML("LAB 3", "fl-2", "", L)}
      </div>
      <div class="plan-stack">
        ${roomHTML("R. KPI", "fl-3", "", L)}
        ${roomHTML("R. MTK", "fl-3", "", L)}
        ${roomHTML("R. PAI", "fl-3", "", L)}
      </div>
      <div class="plan-stack">
        ${roomHTML("R. YAYASAN", "fl-1", "", L)}
        ${roomHTML("R. Teori 6", "fl-4", "", L)}
        ${roomHTML("R. Teori 8 (5 SI A)", "fl-2", "", L)}
        ${roomHTML("PONDOK PUTRI", "fl-1", "", L)}
      </div>
    </div>
  `;
}

function switchMap(num) {
  document.querySelectorAll("[data-map]").forEach(b => b.classList.toggle("active", b.dataset.map === num));
  if (num === "1") {
    el("map1Wrap").classList.remove("hidden");
    el("mapComing").classList.add("hidden");
    loadStats().then(renderMap);
  } else {
    el("map1Wrap").classList.add("hidden");
    el("mapComing").classList.remove("hidden");
    el("comingNum").textContent = num;
  }
}

function filterByRoom(room) {
  go("feed");
  el("fKampus").value = "1";
  setFeedStatus("");
  el("fQ").value = room;
  loadFeed();
}

let shareInit = false;
function initShare() {
  const origin = location.origin;
  const appUrl = origin + "/app.html";
  const adminUrl = origin + "/admin.html";
  el("shareAppUrl").value = appUrl;
  el("shareAdminUrl").value = adminUrl;
  el("qrUrl").textContent = appUrl;
  if (!shareInit) {
    shareInit = true;
    try { new QRCode(el("qrBox"), { text: appUrl, width: 190, height: 190 }); }
    catch (e) { el("qrBox").textContent = "QR tidak tersedia"; }
  }
}
function copyShareLink() {
  const url = el("shareAppUrl").value;
  if (navigator.clipboard) navigator.clipboard.writeText(url);
}

initLokasiOptions();
verifySessionOnLoad();
