const API = "/api";
const LOKASI_K1 = [
  "R. Teori 1 (1 TIA)", "R. Teori 2 (1 TEKIN)", "R. Teori 3 / PODCAST", "R. Teori 4 (3 SIA)",
  "R. Teori 5 (5 TIA)", "R. Teori 6", "R. Teori 8 (5 SI A)",
  "R. LAB 1", "R. LAB 2", "LAB 3",
  "R. DOSEN (Utara)", "R. DOSEN (Tengah)", "R. DOSEN (Selatan)",
  "R. LEMBAGA", "R. ADMINISTRASI", "R. RAPAT",
  "R. FAKULTAS S&T", "R. FAKULTAS A.I & P.S",
  "R. WAREK", "R. REKTOR",
  "TOILET / WC (Utara)", "TOILET / WC (Timur)", "TOILET / WC (Barat)",
  "PARKIR", "AULA", "MUSHOLA",
  "R. UKM & BEM", "SERVER", "R. SARPRAS",
  "KOPERASI", "GUDANG KOPERASI",
  "R. DOSEN", "R. BD", "PERPUSTAKAAN",
  "R. KPI", "R. MTK", "R. PAI",
  "R. YAYASAN", "PONDOK PUTRI"
];

const ZONES = [
  { nama: "Sayap Timur (UKM, Server & Sarpras)", rooms: ["R. UKM & BEM", "SERVER", "R. SARPRAS", "KOPERASI", "GUDANG KOPERASI"] },
  { nama: "Blok Selatan (Perpustakaan & Lab 3)", rooms: ["PERPUSTAKAAN", "LAB 3", "R. DOSEN", "R. BD"] },
  { nama: "Gedung Utama Lt. 1–2 (Rektorat & Admin)", rooms: ["R. LEMBAGA", "R. ADMINISTRASI", "R. FAKULTAS A.I & P.S", "R. DOSEN (Tengah)", "R. LAB 2", "R. RAPAT", "R. WAREK", "R. REKTOR"] },
  { nama: "Gedung Utama Lt. 3–4 (Ruang Teori & Lab 1)", rooms: ["R. Teori 1 (1 TIA)", "R. Teori 2 (1 TEKIN)", "R. LAB 1", "R. DOSEN (Utara)", "R. FAKULTAS S&T", "R. Teori 3 / PODCAST", "R. Teori 4 (3 SIA)", "R. Teori 5 (5 TIA)"] },
  { nama: "Area Tengah (Aula, Parkir & Mushola)", rooms: ["PARKIR", "AULA", "MUSHOLA"] },
  { nama: "Blok Tenggara (Pondok Putri & Ruang Kelas)", rooms: ["R. YAYASAN", "R. KPI", "R. MTK", "R. PAI", "R. Teori 6", "R. Teori 8 (5 SI A)", "PONDOK PUTRI"] }
];

const SESSION_KEY = "ka_mhs_token";
const EXPIRES_KEY = "ka_mhs_expires";
const NAME_KEY = "ka_mhs_nama";
const DRAFT_KEY = "ka_draft_aspirasi";
const FEED_LIMIT = 20;

let token = localStorage.getItem(SESSION_KEY) || "";
let namaUser = localStorage.getItem(NAME_KEY) || "";
let expiresAt = Number(localStorage.getItem(EXPIRES_KEY) || 0);
let sessionTimer = null;
let feedStatus = "Aktif";
let feedTimer = null;
let feedOffset = 0;
let feedHasMore = false;
let feedLoading = false;
let statsCache = null;
let activeZoneRooms = null;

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
  const gate = el("studentGate");
  gate.classList.remove("hidden");
  gate.style.display = "flex";
  if (msg) {
    el("gateErr").textContent = msg;
    el("gateErr").classList.remove("hidden");
  } else {
    el("gateErr").classList.add("hidden");
  }
}

function closeGate() {
  const gate = el("studentGate");
  gate.classList.add("hidden");
  gate.style.display = "";
}

function showPublicShell() {
  closeGate();
  el("appShell").classList.remove("hidden");
  renderAuth();
  if (token) startSessionTimer();
  else stopSessionTimer();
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
      autoLogout("Sesi 30 menit berakhir. Silakan masuk kembali.");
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

function clearLocalSession() {
  token = ""; namaUser = ""; expiresAt = 0;
  localStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(EXPIRES_KEY);
  localStorage.removeItem(NAME_KEY);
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

async function autoLogout(msg) {
  await clearSessionServer();
  clearLocalSession();
  hapusFoto();
  showPublicShell();
  if (msg) showGate(msg);
  syncSendAuthUI();
}

async function doLoginGate() {
  const gateVisible = !el("studentGate").classList.contains("hidden");
  const input = gateVisible ? el("gLogin") : el("lLogin");
  const errBox = gateVisible ? el("gateErr") : el("loginErr");
  if (errBox) errBox.classList.add("hidden");

  const login = input ? input.value.trim() : "";
  if (!login) {
    if (errBox) {
      errBox.textContent = "Masukkan NIM atau nama lengkap.";
      errBox.classList.remove("hidden");
    }
    return;
  }
  try {
    const res = await fetch(API + "/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ login })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Gagal masuk");
    token = data.token;
    namaUser = data.nama;
    expiresAt = data.expiresAt || (Date.now() + 30 * 60 * 1000);
    localStorage.setItem(SESSION_KEY, token);
    localStorage.setItem(NAME_KEY, namaUser);
    localStorage.setItem(EXPIRES_KEY, String(expiresAt));
    if (input) input.value = "";
    closeGate();
    renderAuth();
    startSessionTimer();
    syncSendAuthUI();
    if (!el("appShell").classList.contains("hidden")) {
      loadStats();
      loadDashUnanswered();
      loadFeed();
    }
  } catch (e) {
    if (errBox) {
      errBox.textContent = e.message;
      errBox.classList.remove("hidden");
    }
  }
}

async function logoutUser() {
  await autoLogout("");
}

function renderAuth() {
  const area = el("topAuth");
  if (!area) return;
  if (token && namaUser) {
    area.innerHTML = `
      <span class="user-pill" id="sessionTimer">Sesi 30:00</span>
      <span class="user-pill">${escapeHtml(namaUser)}</span>
      <button class="btn-ghost" onclick="logoutUser()">Keluar</button>
    `;
    updateTimerText();
  } else {
    area.innerHTML = `<button class="btn" onclick="showGate()">Masuk</button>`;
  }
  syncSendAuthUI();
}

function syncSendAuthUI() {
  const notice = el("sendLoginNotice");
  const wrap = el("sendFormWrap");
  if (!notice || !wrap) return;
  if (token) {
    notice.classList.add("hidden");
    wrap.classList.remove("hidden");
  } else {
    notice.classList.remove("hidden");
    wrap.classList.add("hidden");
  }
}

async function verifySessionOnLoad() {
  if (!token) {
    showPublicShell();
    loadStats();
    loadDashUnanswered();
    loadFeed();
    return;
  }
  if (expiresAt && Date.now() >= expiresAt) {
    clearLocalSession();
    showPublicShell();
    loadStats();
    loadDashUnanswered();
    loadFeed();
    return;
  }
  try {
    const res = await fetch(API + "/me", {
      headers: { "authorization": "Bearer " + token }
    });
    if (res.status === 401 || !res.ok) {
      await clearSessionServer();
      clearLocalSession();
      showPublicShell();
      loadStats();
      loadDashUnanswered();
      loadFeed();
      return;
    }
    const data = await res.json().catch(() => ({}));
    if (!data.loggedIn) {
      clearLocalSession();
      showPublicShell();
      loadStats();
      loadDashUnanswered();
      loadFeed();
      return;
    }
    if (data.expiresAt) {
      expiresAt = data.expiresAt;
      localStorage.setItem(EXPIRES_KEY, String(expiresAt));
    }
    showPublicShell();
    loadStats();
    loadDashUnanswered();
    loadFeed();
  } catch (e) {
    showPublicShell();
    loadStats();
    loadDashUnanswered();
    loadFeed();
  }
}

const VIEW_TITLES = {
  dash: "Ikhtisar", feed: "Aliran Aspirasi", send: "Kirim Aspirasi",
  track: "Lacak Tiket", map: "Denah Kampus", sop: "Panduan Biro", share: "Bagikan"
};
function go(view, opts = {}) {
  document.querySelectorAll(".view").forEach(v => v.classList.remove("active"));
  const target = el("view-" + view);
  if (target) target.classList.add("active");
  document.querySelectorAll(".nav-btn").forEach(b => b.classList.toggle("active", b.dataset.view === view));
  el("topTitle").textContent = VIEW_TITLES[view] || "Kotak Aspirasi";
  toggleNav(false);
  if (view === "send") syncSendAuthUI();
  if (opts.skipLoad) return;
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

let fotoData = "";

function hapusFoto() {
  fotoData = "";
  if (el("inFoto")) el("inFoto").value = "";
  if (el("fotoWrap")) el("fotoWrap").classList.add("hidden");
}

async function pilihFoto() {
  const file = el("inFoto").files[0];
  fotoData = "";
  el("fotoWrap").classList.add("hidden");
  el("kirimErr").classList.add("hidden");
  if (!file) return;
  try {
    const img = await createImageBitmap(file);
    const skala = Math.min(1, 1280 / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * skala);
    c.height = Math.round(img.height * skala);
    const ctx = c.getContext("2d");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    let q = 0.8, data = c.toDataURL("image/jpeg", q);
    while (data.length > 800000 && q > 0.4) data = c.toDataURL("image/jpeg", q -= 0.1);
    if (data.length > 800000) throw new Error();
    fotoData = data;
    el("fotoPreview").src = data;
    el("fotoWrap").classList.remove("hidden");
  } catch (e) {
    hapusFoto();
    el("kirimErr").textContent = "Foto tidak bisa diproses atau terlalu besar. Coba foto lain (JPG atau PNG).";
    el("kirimErr").classList.remove("hidden");
  }
}

function saveDraft() {
  try {
    const draft = {
      kampus: el("inKampus").value,
      kategori: el("inKategori").value,
      lokasi: el("inLokasi").value,
      urgensi: el("inUrgensi").value,
      judul: el("inJudul").value,
      isi: el("inIsi").value
    };
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
  } catch (e) {}
}

function restoreDraft() {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) return;
    const d = JSON.parse(raw);
    if (d.kampus) el("inKampus").value = d.kampus;
    if (d.kategori) el("inKategori").value = d.kategori;
    syncLokasiField();
    if (d.lokasi && el("inKampus").value === "1") el("inLokasi").value = d.lokasi;
    if (d.urgensi) el("inUrgensi").value = d.urgensi;
    if (d.judul) el("inJudul").value = d.judul;
    if (d.isi) el("inIsi").value = d.isi;
  } catch (e) {}
}

function clearDraft() {
  try { localStorage.removeItem(DRAFT_KEY); } catch (e) {}
}

async function kirimAspirasi() {
  el("kirimErr").classList.add("hidden");
  el("receiptBox").classList.add("hidden");
  if (!token) {
    showGate("Masuk dulu untuk mengirim aspirasi.");
    return;
  }
  const payload = {
    kampus: el("inKampus").value,
    lokasi: el("inLokasi").value,
    kategori: el("inKategori").value,
    urgensi: el("inUrgensi").value,
    judul: el("inJudul").value.trim(),
    isi: el("inIsi").value.trim(),
    foto: fotoData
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
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { await autoLogout("Sesi berakhir. Silakan masuk kembali."); return; }
    if (!res.ok) throw new Error(data.error || "Gagal mengirim aspirasi");
    el("inJudul").value = "";
    el("inIsi").value = "";
    clearDraft();
    hapusFoto();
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
      ${a.ada_foto ? `<a href="${API}/aspirasi/${encodeURIComponent(a.id)}/foto" target="_blank" rel="noopener noreferrer"><img class="asp-foto" loading="lazy" alt="Foto bukti" src="${API}/aspirasi/${encodeURIComponent(a.id)}/foto"></a>` : ""}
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
  if (btn) btn.disabled = true;
  try {
    const res = await fetch(API + "/aspirasi/" + encodeURIComponent(id) + "/dukungan", {
      method: "POST",
      headers: { "authorization": "Bearer " + token }
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) { await autoLogout("Sesi berakhir. Silakan masuk kembali."); return; }
    if (!res.ok) throw new Error(data.error || "Gagal mendukung");
    if (btn) btn.textContent = "Saya juga mengalami (" + data.dukungan + ")";
  } catch (e) {
    alert(e.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function loadStats() {
  try {
    const res = await fetch(API + "/stats");
    if (!res.ok) return null;
    const s = await res.json();
    statsCache = s;
    el("sTotal").textContent = s.total || 0;
    el("sOpen").textContent = s.open || 0;
    el("sDone").textContent = (s.status && s.status.Selesai) || 0;
    el("cntSelesai").textContent = (s.status && s.status.Selesai) || 0;
    ["1","2","3"].forEach(k => {
      const d = (s.byKampus && s.byKampus[k]) || { total: 0, open: 0 };
      el("sK" + k).textContent = d.total;
      el("sK" + k + "sub").textContent = d.open + " belum dibalas";
    });
    return s;
  } catch (e) { return null; }
}

async function loadDashUnanswered() {
  const box = el("dashUnanswered");
  try {
    const res = await fetch(API + "/aspirasi?status=BelumDibalas&limit=5");
    if (!res.ok) throw new Error("Gagal memuat");
    const data = await res.json();
    const list = data.aspirasi || [];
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
  } catch (e) {
    box.innerHTML = `<div class="empty">Gagal memuat data. Coba muat ulang.</div>`;
  }
}

function setFeedStatus(st, opts = {}) {
  feedStatus = st;
  activeZoneRooms = null;
  document.querySelectorAll("[data-status]").forEach(b => b.classList.toggle("active", b.dataset.status === st));
  if (!opts.skipLoad) loadFeed();
}
function openFeedFilter(st) {
  go("feed", { skipLoad: true });
  setFeedStatus(st, { skipLoad: true });
  el("fQ").value = "";
  loadFeed();
}
function debounceFeed() {
  clearTimeout(feedTimer);
  feedTimer = setTimeout(() => {
    activeZoneRooms = null;
    loadFeed();
  }, 250);
}

async function loadFeed(opts = {}) {
  const reset = opts.reset !== false;
  if (feedLoading) return;
  feedLoading = true;

  if (reset) feedOffset = 0;

  const box = el("feedBox");
  const params = new URLSearchParams();
  const k = el("fKampus").value;
  const kat = el("fKat").value;
  const urg = el("fUrg").value;
  const sort = el("fSort").value;
  const q = el("fQ").value.trim();

  if (activeZoneRooms && k !== "1") {
    activeZoneRooms = null;
  }

  if (k) params.set("kampus", k);
  if (feedStatus) params.set("status", feedStatus);
  if (kat) params.set("kategori", kat);
  if (urg) params.set("urgensi", urg);
  if (sort) params.set("sort", sort);
  if (q) params.set("q", q);
  if (activeZoneRooms && activeZoneRooms.length && k === "1") {
    activeZoneRooms.forEach(r => params.append("lokasi", r));
  }
  params.set("limit", String(FEED_LIMIT));
  params.set("offset", String(feedOffset));

  if (reset) box.innerHTML = `<div class="card empty">Memuat...</div>`;

  try {
    const res = await fetch(API + "/aspirasi?" + params.toString());
    if (!res.ok) throw new Error("Gagal memuat aspirasi");
    const data = await res.json();
    const list = data.aspirasi || [];

    const existingMore = el("feedMoreWrap");
    if (existingMore) existingMore.remove();

    if (reset && !list.length) {
      box.innerHTML = `<div class="card empty">Tidak ada aspirasi yang cocok dengan filter.</div>`;
      feedHasMore = false;
      return;
    }

    const html = list.map(a => renderAspirasiCard(a)).join("");
    if (reset) box.innerHTML = html;
    else box.insertAdjacentHTML("beforeend", html);

    box.querySelectorAll(".card").forEach(c => c.style.marginBottom = "12px");
    feedOffset += (data.aspirasi || []).length;
    feedHasMore = !!data.hasMore;

    if (feedHasMore) {
      const wrap = document.createElement("div");
      wrap.id = "feedMoreWrap";
      wrap.style.textAlign = "center";
      wrap.style.marginTop = "10px";
      wrap.innerHTML = `<button class="btn-outline" onclick="loadMoreFeed()">Muat lebih banyak</button>`;
      box.appendChild(wrap);
    }
  } catch (e) {
    if (reset) box.innerHTML = `<div class="card empty">Gagal memuat: ${escapeHtml(e.message)}</div>`;
  } finally {
    feedLoading = false;
  }
}

function loadMoreFeed() {
  if (!feedHasMore || feedLoading) return;
  loadFeed({ reset: false });
}

async function lacakTiket() {
  el("trackErr").classList.add("hidden");
  el("trackOut").innerHTML = "";
  const code = el("trackIn").value.trim().toUpperCase();
  if (!code) {
    el("trackErr").textContent = "Masukkan kode tiket.";
    el("trackErr").classList.remove("hidden");
    return;
  }
  try {
    const res = await fetch(API + "/track/" + encodeURIComponent(code));
    const data = await res.json().catch(() => ({}));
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
  } catch (e) {
    el("trackErr").textContent = "Gagal melacak tiket. Coba lagi.";
    el("trackErr").classList.remove("hidden");
  }
}

function roomHeatClass(count) {
  if (!count) return "";
  if (count >= 3) return "heat-2";
  return "heat-1";
}

function makeRoom(name, flCls, extraCls, L, isStatic) {
  const cnt = (!isStatic && L[name]) ? L[name] : 0;
  const cls = `room ${flCls || ""} ${extraCls || ""} ${isStatic ? "static" : roomHeatClass(cnt)}`;
  if (isStatic) {
    return `<div class="${cls}"><span>${escapeHtml(name)}</span></div>`;
  }
  return `<button type="button" class="${cls}" data-room="${escapeHtml(name)}" onclick="filterByRoom(this.dataset.room)">
    <span>${escapeHtml(name)}</span>
    ${cnt ? `<span class="cnt">${cnt} aktif</span>` : ""}
  </button>`;
}

function renderMap() {
  const grid = el("floorGrid");
  if (!grid) return;
  const L = (statsCache && statsCache.lokasiKampus1) || {};

  grid.innerHTML = `
    <div class="map-top-grid">
      ${makeRoom("MASUK", "", "vertical span-row4", L, true)}
      ${makeRoom("R. Teori 1 (1 TIA)", "fl-4", "", L)}
      ${makeRoom("R. Teori 2 (1 TEKIN)", "fl-4", "", L)}
      ${makeRoom("TANGGA", "", "vertical span-row4", L, true)}
      ${makeRoom("R. Teori 3 / PODCAST", "fl-4", "", L)}
      ${makeRoom("R. Teori 4 (3 SIA)", "fl-4", "", L)}

      ${makeRoom("R. LAB 1", "fl-3", "", L)}
      ${makeRoom("R. DOSEN (Utara)", "fl-3", "", L)}
      ${makeRoom("R. FAKULTAS S&T", "fl-3", "", L)}
      ${makeRoom("R. Teori 5 (5 TIA)", "fl-3", "", L)}

      ${makeRoom("R. LEMBAGA", "fl-2", "", L)}
      ${makeRoom("R. ADMINISTRASI", "fl-2", "", L)}
      ${makeRoom("R. FAKULTAS A.I & P.S", "fl-2", "", L)}
      ${makeRoom("R. DOSEN (Tengah)", "fl-2", "", L)}

      ${makeRoom("R. LAB 2", "fl-1", "", L)}
      ${makeRoom("R. RAPAT", "fl-1", "", L)}
      ${makeRoom("R. WAREK", "fl-1", "", L)}
      ${makeRoom("R. REKTOR", "fl-1", "", L)}

      <div></div><div></div><div></div><div></div>
      <div></div>
      ${makeRoom("TOILET / WC (Utara)", "fl-wc", "", L)}
    </div>

    <div class="map-mid-grid">
      <div class="map-mid-left">
        <div class="parkir">${makeRoom("PARKIR", "", "", L)}</div>
        <div class="aula">${makeRoom("AULA", "", "", L)}</div>
        <div class="mushola">${makeRoom("MUSHOLA", "", "", L)}</div>
      </div>
      <div></div>
      <div class="map-right-wing">
        ${makeRoom("R. UKM & BEM", "fl-1", "", L)}
        ${makeRoom("SERVER", "fl-1", "", L)}
        ${makeRoom("TOILET / WC (Timur)", "fl-wc", "", L)}
        ${makeRoom("R. SARPRAS", "fl-1", "", L)}
        ${makeRoom("KOPERASI", "fl-1", "", L)}
        ${makeRoom("GUDANG KOPERASI", "fl-1", "", L)}
        ${makeRoom("TOILET / WC (Barat)", "fl-wc", "", L)}
      </div>
    </div>

    <div class="map-bottom-grid">
      <div class="legend-box">
        <div>
          <div style="font-weight:700;margin-bottom:4px">Lantai</div>
          <div class="legend-item"><span class="leg-sq leg-4"></span>Lantai 4</div>
          <div class="legend-item"><span class="leg-sq leg-3"></span>Lantai 3</div>
          <div class="legend-item"><span class="leg-sq leg-2"></span>Lantai 2</div>
          <div class="legend-item"><span class="leg-sq leg-1"></span>Lantai 1</div>
          <div class="legend-item"><span class="leg-sq leg-wc"></span>Toilet / WC</div>
        </div>
        <div class="compass">
          <div>U</div>
          <div class="compass-circle">&#9650;</div>
        </div>
      </div>

      <div style="display:flex;flex-direction:column;gap:6px">
        ${makeRoom("R. DOSEN", "fl-3", "", L)}
        <div style="flex:1"></div>
        ${makeRoom("R. BD", "fl-3", "", L)}
      </div>

      <div style="display:flex;flex-direction:column;gap:6px">
        ${makeRoom("PERPUSTAKAAN", "fl-2", "", L)}
        <div style="flex:1"></div>
        ${makeRoom("LAB 3", "fl-2", "", L)}
      </div>

      <div style="display:flex;flex-direction:column;gap:6px">
        ${makeRoom("R. YAYASAN", "fl-1", "", L)}
        <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px;flex:1">
          <div style="display:flex;flex-direction:column;gap:6px">
            ${makeRoom("R. KPI", "fl-3", "", L)}
            ${makeRoom("R. MTK", "fl-3", "", L)}
            ${makeRoom("R. PAI", "fl-3", "", L)}
          </div>
          <div style="display:flex;flex-direction:column;gap:6px">
            ${makeRoom("R. Teori 6", "fl-4", "", L)}
            ${makeRoom("R. Teori 8 (5 SI A)", "fl-2", "", L)}
          </div>
        </div>
        ${makeRoom("PONDOK PUTRI", "fl-1", "", L)}
      </div>
    </div>
  `;

  renderZoneRank(L);
}

function renderZoneRank(L) {
  const rankBox = el("zoneRank");
  if (!rankBox) return;
  const sum = (arr) => arr.reduce((a, k) => a + (L[k] || 0), 0);
  const zones = ZONES.map((z, idx) => ({ ...z, idx, count: sum(z.rooms) }));

  rankBox.innerHTML = zones.map(z => `
    <div class="zone-rank-row" onclick="filterByZone(${z.idx})">
      <span>${escapeHtml(z.nama)}</span>
      <strong>${z.count} tiket aktif</strong>
    </div>
  `).join("");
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
  go("feed", { skipLoad: true });
  el("fKampus").value = "1";
  setFeedStatus("Aktif", { skipLoad: true });
  activeZoneRooms = null;
  el("fQ").value = room;
  loadFeed();
}

function filterByZone(idx) {
  const z = ZONES[idx];
  if (!z) return;
  go("feed", { skipLoad: true });
  el("fKampus").value = "1";
  setFeedStatus("Aktif", { skipLoad: true });
  el("fQ").value = "";
  activeZoneRooms = z.rooms;
  loadFeed();
}

let shareInit = false;
function initShare() {
  const origin = location.origin;
  const appUrl = origin + "/app.html";
  el("shareAppUrl").value = appUrl;
  el("qrUrl").textContent = appUrl;
  if (!shareInit) {
    shareInit = true;
    try {
      if (typeof QRCode !== "undefined") {
        new QRCode(el("qrBox"), { text: appUrl, width: 190, height: 190 });
      } else {
        el("qrBox").textContent = "QR tidak tersedia";
      }
    } catch (e) { el("qrBox").textContent = "QR tidak tersedia"; }
  }
}
function copyShareLink() {
  const url = el("shareAppUrl").value;
  if (navigator.clipboard) navigator.clipboard.writeText(url);
}

["inKampus","inKategori","inLokasi","inUrgensi","inJudul","inIsi"].forEach(id => {
  const node = el(id);
  if (!node) return;
  node.addEventListener("input", saveDraft);
  node.addEventListener("change", saveDraft);
});

(function addGateCancel() {
  const card = document.querySelector("#studentGate .gate-card");
  if (!card) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "btn-outline";
  btn.style.width = "100%";
  btn.style.marginTop = "8px";
  btn.textContent = "Batal";
  btn.onclick = closeGate;
  card.insertBefore(btn, card.querySelector(".gate-back"));
})();

initLokasiOptions();
restoreDraft();
syncLokasiField();
verifySessionOnLoad();

document.addEventListener("click", (e) => {
  const img = e.target.closest("a img.asp-foto");
  if (!img) return;
  e.preventDefault();
  const box = document.createElement("div");
  box.className = "lightbox";
  box.innerHTML = '<button type="button" aria-label="Tutup foto">&times; Tutup</button><img alt="Foto bukti">';
  box.querySelector("img").src = img.src;
  const esc = (ev) => { if (ev.key === "Escape") tutup(); };
  const tutup = () => { box.remove(); document.removeEventListener("keydown", esc); };
  box.addEventListener("click", (ev) => { if (ev.target.tagName !== "IMG") tutup(); });
  document.addEventListener("keydown", esc);
  document.body.appendChild(box);
});
