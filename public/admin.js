const API = "/api";
const TOKEN_KEY = "ka_admin_token";
const NAME_KEY = "ka_admin_nama";
const LIST_LIMIT = 20;

let token = localStorage.getItem(TOKEN_KEY) || "";
let adminNama = localStorage.getItem(NAME_KEY) || "";
let currentStatus = "";
let listOffset = 0;
let listHasMore = false;
let listLoading = false;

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

function showLogin(msg) {
  el("loginScreen").classList.remove("hidden");
  el("adminApp").classList.add("hidden");
  if (msg) {
    el("admErr").textContent = msg;
    el("admErr").classList.remove("hidden");
  } else {
    el("admErr").classList.add("hidden");
  }
}

function showAdmin() {
  el("loginScreen").classList.add("hidden");
  el("adminApp").classList.remove("hidden");
  el("adminName").textContent = adminNama || "Admin";
  loadStats();
  loadList();
}

async function doAdminLogin() {
  el("admErr").classList.add("hidden");
  const email = el("admEmail").value.trim().toLowerCase();
  const password = el("admPass").value;
  const btn = document.querySelector('button[onclick="doAdminLogin()"]');
  if (btn) btn.disabled = true;
  try {
    const res = await fetch(API + "/admin/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Gagal masuk admin");
    token = data.token;
    adminNama = data.nama || data.email;
    localStorage.setItem(TOKEN_KEY, token);
    localStorage.setItem(NAME_KEY, adminNama);
    el("admPass").value = "";
    showAdmin();
  } catch (e) {
    el("admErr").textContent = e.message;
    el("admErr").classList.remove("hidden");
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function adminLogout() {
  if (token) {
    try {
      await fetch(API + "/logout", {
        method: "POST",
        headers: { "authorization": "Bearer " + token }
      });
    } catch (e) {}
  }
  token = ""; adminNama = "";
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(NAME_KEY);
  showLogin();
}

async function adminFetch(path, opts = {}) {
  const res = await fetch(API + path, {
    ...opts,
    headers: {
      "content-type": "application/json",
      "authorization": "Bearer " + token,
      ...(opts.headers || {})
    }
  });
  if (res.status === 401) {
    adminLogout();
    throw new Error("Sesi admin berakhir. Silakan masuk lagi.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Permintaan gagal");
  return data;
}

async function verifyAdmin() {
  if (!token) { showLogin(); return; }
  try {
    const me = await adminFetch("/admin/me");
    adminNama = me.nama || me.email;
    localStorage.setItem(NAME_KEY, adminNama);
    showAdmin();
  } catch (e) {
    showLogin();
  }
}

async function loadStats() {
  try {
    const res = await fetch(API + "/stats");
    if (!res.ok) return;
    const s = await res.json();
    el("aTotal").textContent = s.total || 0;
    el("aOpen").textContent = s.open || 0;
    el("aDone").textContent = (s.status && s.status.Selesai) || 0;
    const k1 = (s.byKampus && s.byKampus["1"]) || { total: 0, open: 0 };
    const k2 = (s.byKampus && s.byKampus["2"]) || { total: 0, open: 0 };
    const k3 = (s.byKampus && s.byKampus["3"]) || { total: 0, open: 0 };
    el("aK1").textContent = k1.total + " (" + k1.open + " terbuka)";
    el("aK2").textContent = k2.total + " (" + k2.open + " terbuka)";
    el("aK3").textContent = k3.total + " (" + k3.open + " terbuka)";
  } catch (e) {}
}

function setStatusFilter(st) {
  currentStatus = st;
  document.querySelectorAll("[data-st]").forEach(b => b.classList.toggle("active", b.dataset.st === st));
  loadList();
}

async function loadList(reset = true) {
  if (listLoading) return;
  listLoading = true;
  if (reset) listOffset = 0;

  const params = new URLSearchParams();
  const k = el("aKampus").value;
  const kat = el("aKat").value;
  const urg = el("aUrg").value;
  const q = el("aQ").value.trim();
  if (k) params.set("kampus", k);
  if (currentStatus) params.set("status", currentStatus);
  if (kat) params.set("kategori", kat);
  if (urg) params.set("urgensi", urg);
  if (q) params.set("q", q);
  params.set("sort", "darurat");
  params.set("limit", String(LIST_LIMIT));
  params.set("offset", String(listOffset));

  const box = el("listBox");
  if (reset) box.innerHTML = `<div class="card empty">Memuat...</div>`;

  try {
    const res = await fetch(API + "/aspirasi?" + params.toString(), {
      headers: { "authorization": "Bearer " + token }
    });
    if (res.status === 401) { adminLogout(); return; }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || "Gagal memuat daftar");
    const list = data.aspirasi || [];

    const existingMore = el("adminLoadMoreWrap");
    if (existingMore) existingMore.remove();

    if (reset && !list.length) {
      box.innerHTML = `<div class="card empty">Tidak ada aspirasi pada filter ini.</div>`;
      listHasMore = false;
      return;
    }

    const html = list.map(a => renderAdminCard(a)).join("");
    if (reset) box.innerHTML = html;
    else box.insertAdjacentHTML("beforeend", html);

    listOffset += list.length;
    listHasMore = !!data.hasMore;

    if (listHasMore) {
      const wrap = document.createElement("div");
      wrap.id = "adminLoadMoreWrap";
      wrap.style.textAlign = "center";
      wrap.style.marginTop = "8px";
      wrap.innerHTML = `<button type="button" class="btn-outline" onclick="loadMoreList()">Muat lebih banyak</button>`;
      box.appendChild(wrap);
    }
  } catch (e) {
    if (reset) box.innerHTML = `<div class="card empty">Gagal memuat: ${escapeHtml(e.message)}</div>`;
  } finally {
    listLoading = false;
  }
}

function loadMoreList() {
  if (!listHasMore || listLoading) return;
  loadList(false);
}

function renderAdminCard(a) {
  const urgCls = a.urgensi === "Darurat" ? "b-darurat" : a.urgensi === "Sedang" ? "b-sedang" : "";
  const stCls = a.status === "Baru" ? "b-baru" : a.status === "Dibaca" ? "b-dibaca" : a.status === "Dibalas" ? "b-dibalas" : "b-selesai";
  const statuses = ["Baru", "Dibaca", "Dibalas", "Selesai"];
  const statusBtns = statuses.map(st => `
    <button type="button" class="status-btn ${a.status === st ? "on" : ""}" onclick="ubahStatus('${escapeHtml(a.id)}','${st}')">${st}</button>
  `).join("");
  const balasan = Array.isArray(a.balasan) ? a.balasan : [];
  const balasanHtml = balasan.map(b => `
    <div class="balasan-item">
      <div class="balasan-meta">
        <span>${escapeHtml(b.penulis)} · ${fmtTime(b.created_at)}</span>
        <button type="button" class="btn-danger" onclick="hapusBalasan('${escapeHtml(b.id)}')">Hapus</button>
      </div>
      <p class="balasan-isi">${escapeHtml(b.isi)}</p>
    </div>
  `).join("");

  const pelaporText = a.pelapor_nim
    ? `${escapeHtml(a.pelapor_nim)}${a.pelapor_nama ? " — " + escapeHtml(a.pelapor_nama) : ""}`
    : `<span style="color:var(--muted)">Tidak tercatat (data sebelum update)</span>`;

  return `
    <article class="card" style="margin-bottom:12px">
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
      ${a.ada_foto ? `<div style="margin-bottom:10px"><a href="${API}/aspirasi/${encodeURIComponent(a.id)}/foto" target="_blank" rel="noopener noreferrer"><img class="asp-foto" loading="lazy" alt="Foto bukti" src="${API}/aspirasi/${encodeURIComponent(a.id)}/foto"></a><button type="button" class="btn-danger" onclick="hapusFotoBukti('${escapeHtml(a.id)}')">Hapus foto</button></div>` : ""}
      <div style="font-size:12px;color:var(--text-2);background:var(--surface-2);border:1px solid var(--border);border-radius:6px;padding:8px 10px;margin-bottom:10px">
        <strong>Pelapor (khusus admin):</strong> ${pelaporText}
      </div>
      <div style="font-size:12px;color:var(--muted);margin-bottom:8px">
        Dukungan mahasiswa: <strong>${a.dukungan || 0}</strong>
      </div>
      <div class="admin-actions">
        <span style="font-size:11px;font-weight:700;color:var(--muted);align-self:center;margin-right:4px">Status:</span>
        ${statusBtns}
        <button type="button" class="btn-danger" style="margin-left:auto" onclick="hapusAspirasi('${escapeHtml(a.id)}')">Hapus Tiket</button>
      </div>
      ${balasan.length ? `<div style="margin-top:8px"><div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.08em;color:var(--accent);margin-bottom:6px">Balasan (${balasan.length})</div>${balasanHtml}</div>` : ""}
      <div class="reply-box">
        <div class="field" style="margin-bottom:8px">
          <label>Tambah balasan pengelola</label>
          <textarea id="rep-${escapeHtml(a.id)}" placeholder="Tulis tanggapan resmi untuk mahasiswa..."></textarea>
        </div>
        <button class="btn" onclick="kirimBalasan('${escapeHtml(a.id)}')">Kirim Balasan</button>
      </div>
    </article>
  `;
}

async function ubahStatus(id, status) {
  try {
    await adminFetch("/aspirasi/" + encodeURIComponent(id) + "/status", {
      method: "POST",
      body: JSON.stringify({ status })
    });
    loadList();
    loadStats();
  } catch (e) { alert(e.message); }
}

async function kirimBalasan(id) {
  const ta = el("rep-" + id);
  const isi = ta ? ta.value.trim() : "";
  if (isi.length < 3) { alert("Balasan minimal 3 karakter."); return; }
  try {
    await adminFetch("/aspirasi/" + encodeURIComponent(id) + "/balasan", {
      method: "POST",
      body: JSON.stringify({ isi })
    });
    loadList();
    loadStats();
  } catch (e) { alert(e.message); }
}

async function hapusBalasan(id) {
  if (!confirm("Hapus balasan ini?")) return;
  try {
    await adminFetch("/balasan/" + encodeURIComponent(id), { method: "DELETE" });
    loadList();
    loadStats();
  } catch (e) { alert(e.message); }
}

async function hapusFotoBukti(id) {
  if (!confirm("Hapus foto ini?")) return;
  try {
    await adminFetch("/aspirasi/" + encodeURIComponent(id) + "/foto", { method: "DELETE" });
    loadList();
  } catch (e) { alert(e.message); }
}

async function hapusAspirasi(id) {
  if (!confirm("Hapus tiket " + id + " beserta balasan, dukungan, dan fotonya? Tindakan ini tidak bisa dibatalkan.")) return;
  try {
    await adminFetch("/aspirasi/" + encodeURIComponent(id), { method: "DELETE" });
    loadList();
    loadStats();
  } catch (e) { alert(e.message); }
}

let debounceT = null;
function debounceList() {
  clearTimeout(debounceT);
  debounceT = setTimeout(() => loadList(), 250);
}

verifyAdmin();
