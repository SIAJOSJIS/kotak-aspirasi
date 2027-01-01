async function hashNim(nim, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(nim));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256hex(str) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(str));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function verifyPassword(password, stored) {
  const parts = String(stored || "").split(":");
  let saltHex, hashHex, iterations;
  if (parts.length === 3 && parts[0] === "v2") {
    saltHex = parts[1]; hashHex = parts[2]; iterations = 50000;
  } else if (parts.length === 2) {
    saltHex = parts[0]; hashHex = parts[1]; iterations = 100000;
  } else {
    return { valid: false, needsRehash: false };
  }
  if (!saltHex || !hashHex) return { valid: false, needsRehash: false };
  const salt = Uint8Array.from(saltHex.match(/../g).map((h) => parseInt(h, 16)));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations, hash: "SHA-256" },
    key,
    256
  );
  const got = [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
  if (got.length !== hashHex.length) return { valid: false, needsRehash: false };
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got.charCodeAt(i) ^ hashHex.charCodeAt(i);
  return { valid: diff === 0, needsRehash: iterations === 100000 };
}

async function hashPasswordNew(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const saltHex = [...salt].map((b) => b.toString(16).padStart(2, "0")).join("");
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 50000, hash: "SHA-256" },
    key,
    256
  );
  const hashHex = [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `v2:${saltHex}:${hashHex}`;
}

function json(data, status = 200, cacheControl = "no-store") {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": cacheControl,
      "x-content-type-options": "nosniff",
      "referrer-policy": "strict-origin-when-cross-origin",
    },
  });
}

function getSecret(env) {
  const s = env.SESSION_SECRET;
  if (!s) throw new Error("SESSION_SECRET belum diset");
  return s;
}

function makeTicketId(kampus) {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
  return `KA-${kampus}-${hex}`;
}

function bearerToken(request) {
  const auth = request.headers.get("Authorization") || "";
  return auth.replace(/^Bearer\s+/i, "").trim();
}

const FOTO_KEY = (id) => `foto/${id}.jpg`;

async function getStudentSession(request, env) {
  const token = bearerToken(request);
  if (!token) return null;
  const tokenHash = await sha256hex(token);
  const row = await env.DB.prepare(
    "SELECT token, nim_hash, nim, expires_at FROM mahasiswa_session WHERE token = ?"
  ).bind(tokenHash).first();
  if (!row || row.expires_at < Date.now()) return null;
  return row;
}

async function getAdminSession(request, env) {
  const token = bearerToken(request);
  if (!token) return null;
  const tokenHash = await sha256hex(token);
  const row = await env.DB.prepare(
    "SELECT s.token, s.email, s.expires_at, a.nama FROM admin_session s JOIN admin a ON a.email = s.email WHERE s.token = ?"
  ).bind(tokenHash).first();
  if (!row || row.expires_at < Date.now()) return null;
  return row;
}

const normName = (s) => String(s || "").toLowerCase().replace(/\s+/g, " ").trim();
const KATEGORI_VALID = ["Fasilitas", "Akademik", "Parkir Kampus", "Layanan Mahasiswa", "Kantin"];

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    const method = request.method;
    const cache = caches.default;

    try {
      // ===== LOGIN MAHASISWA =====
      if (path === "/api/login" && method === "POST") {
        const body = await request.json().catch(() => ({}));
        const login = String(body.login || body.nim || body.nama || "").trim();
        if (!login || login.length > 120) {
          return json({ error: "Masukkan NIM atau nama lengkap." }, 400);
        }

        let mhs = await env.DB.prepare(
          "SELECT nim, nama FROM mahasiswa WHERE nim = ?"
        ).bind(login).first();

        if (!mhs) {
          const target = normName(login);
          const { results } = await env.DB.prepare(
            "SELECT nim, nama FROM mahasiswa WHERE nama_norm = ? LIMIT 2"
          ).bind(target).all();
          if (results && results.length === 1) {
            mhs = results[0];
          } else if (results && results.length > 1) {
            return json({ error: "Ada lebih dari satu mahasiswa dengan nama itu. Gunakan NIM." }, 409);
          }
        }

        if (!mhs) return json({ error: "NIM atau nama tidak ditemukan di data kampus." }, 401);

        const secret = getSecret(env);
        const nimHash = await hashNim(mhs.nim, secret);
        const token = crypto.randomUUID();
        const tokenHash = await sha256hex(token);
        const expiresAt = Date.now() + 30 * 60 * 1000;

        await env.DB.batch([
          env.DB.prepare("DELETE FROM mahasiswa_session WHERE expires_at < ?").bind(Date.now()),
          env.DB.prepare("DELETE FROM admin_session WHERE expires_at < ?").bind(Date.now()),
          env.DB.prepare(
            "INSERT INTO mahasiswa_session (token, nim_hash, nim, expires_at) VALUES (?, ?, ?, ?)"
          ).bind(tokenHash, nimHash, mhs.nim, expiresAt),
        ]);

        return json({ token, nama: mhs.nama, nim: mhs.nim, expiresAt });
      }

      if (path === "/api/me" && method === "GET") {
        const sess = await getStudentSession(request, env);
        if (!sess) return json({ loggedIn: false });
        return json({ loggedIn: true, expiresAt: sess.expires_at });
      }

      if (path === "/api/logout" && method === "POST") {
        const token = bearerToken(request);
        if (token) {
          const tokenHash = await sha256hex(token);
          await env.DB.batch([
            env.DB.prepare("DELETE FROM mahasiswa_session WHERE token = ?").bind(tokenHash),
            env.DB.prepare("DELETE FROM admin_session WHERE token = ?").bind(tokenHash),
          ]);
        }
        return json({ ok: true });
      }

      // ===== STATISTIK PUBLIK =====
      if (path === "/api/stats" && method === "GET") {
        const cacheKey = new Request(url.toString(), { method: "GET" });
        const hit = await cache.match(cacheKey);
        if (hit) return hit;

        const kampusFilter = url.searchParams.get("kampus") || "";
        let where = "";
        const params = [];
        if (["1", "2", "3"].includes(kampusFilter)) {
          where = " WHERE kampus = ?";
          params.push(kampusFilter);
        }

        const totalRow = await env.DB.prepare(
          "SELECT COUNT(*) AS total FROM aspirasi" + where
        ).bind(...params).first();

        const byStatus = await env.DB.prepare(
          "SELECT status, COUNT(*) AS c FROM aspirasi" + where + " GROUP BY status"
        ).bind(...params).all();

        const byKampus = await env.DB.prepare(
          "SELECT kampus, status, COUNT(*) AS c FROM aspirasi GROUP BY kampus, status"
        ).all();

        const byLokasi = await env.DB.prepare(
          "SELECT lokasi, COUNT(*) AS c FROM aspirasi WHERE kampus = '1' AND status != 'Selesai' AND lokasi != '' GROUP BY lokasi"
        ).all();

        const statusMap = { Baru: 0, Dibaca: 0, Dibalas: 0, Selesai: 0 };
        (byStatus.results || []).forEach((r) => { statusMap[r.status] = r.c; });

        const kampusMap = {};
        (byKampus.results || []).forEach((r) => {
          if (!kampusMap[r.kampus]) kampusMap[r.kampus] = { total: 0, Baru: 0, Dibaca: 0, Dibalas: 0, Selesai: 0, open: 0 };
          kampusMap[r.kampus].total += r.c;
          kampusMap[r.kampus][r.status] = r.c;
          if (r.status !== "Selesai") kampusMap[r.kampus].open += r.c;
        });

        const lokasiMap = {};
        (byLokasi.results || []).forEach((r) => { lokasiMap[r.lokasi] = r.c; });

        const response = json({
          total: totalRow ? totalRow.total : 0,
          status: statusMap,
          open: statusMap.Baru + statusMap.Dibaca,
          byKampus: kampusMap,
          lokasiKampus1: lokasiMap,
        }, 200, "public, max-age=30");

        ctx.waitUntil(cache.put(cacheKey, response.clone()));
        return response;
      }

      // ===== LIST ASPIRASI (PAGINATION) =====
      if (path === "/api/aspirasi" && method === "GET") {
        const adm = await getAdminSession(request, env);

        let cacheKey = null;
        if (!adm) {
          cacheKey = new Request(url.toString(), { method: "GET" });
          const hit = await cache.match(cacheKey);
          if (hit) return hit;
        }

        const kampus = url.searchParams.get("kampus") || "";
        const status = url.searchParams.get("status") || "";
        const kategori = url.searchParams.get("kategori") || "";
        const urgensi = url.searchParams.get("urgensi") || "";
        const q = (url.searchParams.get("q") || "").trim().toLowerCase().slice(0, 50);

        const limitRaw = parseInt(url.searchParams.get("limit") || "20", 10);
        const offsetRaw = parseInt(url.searchParams.get("offset") || "0", 10);
        const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? limitRaw : 20, 1), 50);
        const offset = Math.max(Number.isFinite(offsetRaw) ? offsetRaw : 0, 0);

        const conds = [];
        const params = [];

        if (["1", "2", "3"].includes(kampus)) { conds.push("a.kampus = ?"); params.push(kampus); }
        if (status === "Aktif") {
          conds.push("a.status IN ('Baru','Dibaca','Dibalas')");
        } else if (status === "BelumDibalas") {
          conds.push("a.status IN ('Baru','Dibaca')");
        } else if (["Baru", "Dibaca", "Dibalas", "Selesai"].includes(status)) {
          conds.push("a.status = ?"); params.push(status);
        }
        if (kategori) { conds.push("a.kategori = ?"); params.push(kategori); }
        if (["Rendah", "Sedang", "Darurat"].includes(urgensi)) { conds.push("a.urgensi = ?"); params.push(urgensi); }

        const lokasiParams = url.searchParams.getAll("lokasi")
          .map((s) => String(s || "").trim())
          .filter((s) => s && s.length <= 100)
          .slice(0, 100);
        if (lokasiParams.length > 0) {
          conds.push(`a.lokasi IN (${lokasiParams.map(() => "?").join(",")})`);
          params.push(...lokasiParams);
        }

        if (q) {
          conds.push("(lower(a.judul) LIKE ? OR lower(a.isi) LIKE ? OR lower(a.lokasi) LIKE ?)");
          const like = `%${q}%`;
          params.push(like, like, like);
        }

        const where = conds.length ? " WHERE " + conds.join(" AND ") : "";
        const orderBase = url.searchParams.get("sort") === "darurat"
          ? " ORDER BY CASE a.urgensi WHEN 'Darurat' THEN 1 WHEN 'Sedang' THEN 2 ELSE 3 END, a.created_at DESC"
          : " ORDER BY a.created_at DESC";

        const pelaporCol = adm ? "a.pelapor_nim" : "NULL AS pelapor_nim";

        const { results } = await env.DB.prepare(
          `SELECT a.id, a.kampus, a.lokasi, a.judul, a.isi, a.kategori, a.urgensi, a.status, a.created_at, a.updated_at,
            ${pelaporCol},
            EXISTS(SELECT 1 FROM aspirasi_foto f WHERE f.aspirasi_id = a.id) AS ada_foto,
            (SELECT COUNT(*) FROM dukungan d WHERE d.aspirasi_id = a.id) AS dukungan
           FROM aspirasi a${where}${orderBase} LIMIT ? OFFSET ?`
        ).bind(...params, limit + 1, offset).all();

        const rawList = results || [];
        const hasMore = rawList.length > limit;
        const list = hasMore ? rawList.slice(0, limit) : rawList;

        if (list.length) {
          const ids = list.map((x) => x.id);
          const placeholders = ids.map(() => "?").join(",");
          const { results: bals } = await env.DB.prepare(
            `SELECT id, aspirasi_id, isi, penulis, created_at FROM balasan WHERE aspirasi_id IN (${placeholders}) ORDER BY created_at ASC`
          ).bind(...ids).all();
          const byId = {};
          (bals || []).forEach((b) => {
            if (!byId[b.aspirasi_id]) byId[b.aspirasi_id] = [];
            byId[b.aspirasi_id].push(b);
          });

          let namaByNim = {};
          if (adm) {
            const nims = [...new Set(list.map((x) => x.pelapor_nim).filter(Boolean))];
            if (nims.length) {
              const ph2 = nims.map(() => "?").join(",");
              const { results: mhsRows } = await env.DB.prepare(
                `SELECT nim, nama FROM mahasiswa WHERE nim IN (${ph2})`
              ).bind(...nims).all();
              (mhsRows || []).forEach((m) => { namaByNim[m.nim] = m.nama; });
            }
          }

          list.forEach((a) => {
            a.balasan = byId[a.id] || [];
            if (adm) {
              a.pelapor_nama = namaByNim[a.pelapor_nim] || "";
            } else {
              delete a.pelapor_nim;
            }
          });
        }

        const response = json({ aspirasi: list, hasMore }, 200, adm ? "no-store" : "public, max-age=30");
        response.headers.set("vary", "Authorization");
        if (!adm && cacheKey) ctx.waitUntil(cache.put(cacheKey, response.clone()));
        return response;
      }

      // ===== KIRIM ASPIRASI =====
      if (path === "/api/aspirasi" && method === "POST") {
        const sess = await getStudentSession(request, env);
        if (!sess) return json({ error: "Silakan masuk sebagai mahasiswa terlebih dahulu." }, 401);

        const body = await request.json().catch(() => ({}));
        const kampus = String(body.kampus || "").trim();
        const lokasi = String(body.lokasi || "").trim();
        const kategori = String(body.kategori || "").trim();
        const urgensi = String(body.urgensi || "Sedang").trim();
        const judul = String(body.judul || "").trim();
        const isi = String(body.isi || "").trim();
        const foto = String(body.foto || "");

        if (foto && (foto.length > 1000000 || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+\/]+={0,2}$/.test(foto))) {
          return json({ error: "Foto terlalu besar (maks ~750KB) atau tidak valid." }, 400);
        }

        if (!["1", "2", "3"].includes(kampus)) return json({ error: "Pilih Kampus 1, 2, atau 3." }, 400);
        if (kampus === "1" && !lokasi) return json({ error: "Pilih lokasi ruangan untuk Kampus 1." }, 400);
        if (lokasi.length > 100) return json({ error: "Lokasi terlalu panjang." }, 400);
        if (!KATEGORI_VALID.includes(kategori)) return json({ error: "Kategori tidak valid." }, 400);
        if (!["Rendah", "Sedang", "Darurat"].includes(urgensi)) return json({ error: "Urgensi tidak valid." }, 400);
        if (judul.length < 5 || judul.length > 120) return json({ error: "Judul harus 5–120 karakter." }, 400);
        if (isi.length < 10 || isi.length > 1000) return json({ error: "Isi harus 10–1000 karakter." }, 400);

        const since = Date.now() - 24 * 60 * 60 * 1000;
        const countRow = await env.DB.prepare(
          "SELECT COUNT(*) AS c FROM aspirasi WHERE nim_hash = ? AND created_at > ?"
        ).bind(sess.nim_hash, since).first();
        if (countRow && countRow.c >= 5) {
          return json({ error: "Batas maksimal 5 aspirasi per hari tercapai." }, 429);
        }

        const now = Date.now();
        const fotoBase64 = foto ? foto.split(",")[1] : "";
        let id = "";
        let inserted = false;

        for (let attempt = 0; attempt < 5; attempt++) {
          id = makeTicketId(kampus);

          let storedInKV = false;
          if (fotoBase64 && env.FOTO_KV) {
            try {
              const bin = atob(fotoBase64);
              const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
              await env.FOTO_KV.put(FOTO_KEY(id), bytes);
              storedInKV = true;
            } catch (e) {
              console.error("KV put error:", e);
            }
          }

          const queries = [
            env.DB.prepare(
              `INSERT INTO aspirasi (id, kampus, lokasi, judul, isi, kategori, urgensi, status, nim_hash, pelapor_nim, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'Baru', ?, ?, ?, ?)`
            ).bind(id, kampus, lokasi, judul, isi, kategori, urgensi, sess.nim_hash, sess.nim || "", now, now),
          ];

          if (fotoBase64) {
            const dataCol = storedInKV ? "" : fotoBase64;
            queries.push(env.DB.prepare(
              "INSERT INTO aspirasi_foto (aspirasi_id, data, created_at) VALUES (?, ?, ?)"
            ).bind(id, dataCol, now));
          }

          try {
            await env.DB.batch(queries);
            inserted = true;
            break;
          } catch (e) {
            if (storedInKV) {
              try { await env.FOTO_KV.delete(FOTO_KEY(id)); } catch (_) {}
            }
            if (!String(e && e.message || e).includes("UNIQUE")) throw e;
          }
        }

        if (!inserted) return json({ error: "Gagal membuat kode tiket unik. Coba lagi." }, 500);
        return json({ ok: true, id });
      }

      // ===== LACAK TIKET =====
      const trackMatch = path.match(/^\/api\/track\/([^/]+)$/);
      if (trackMatch && method === "GET") {
        const code = decodeURIComponent(trackMatch[1]).trim().toUpperCase();
        const row = await env.DB.prepare(
          `SELECT id, kampus, lokasi, judul, isi, kategori, urgensi, status, created_at, updated_at,
            EXISTS(SELECT 1 FROM aspirasi_foto f WHERE f.aspirasi_id = aspirasi.id) AS ada_foto,
            (SELECT COUNT(*) FROM dukungan d WHERE d.aspirasi_id = aspirasi.id) AS dukungan
           FROM aspirasi WHERE id = ?`
        ).bind(code).first();
        if (!row) return json({ error: "Kode tiket tidak ditemukan." }, 404);
        const { results: balasan } = await env.DB.prepare(
          "SELECT id, isi, penulis, created_at FROM balasan WHERE aspirasi_id = ? ORDER BY created_at ASC"
        ).bind(row.id).all();
        row.balasan = balasan || [];
        return json({ aspirasi: row });
      }

      // ===== FOTO BUKTI (KV dulu, fallback D1) =====
      const fotoMatch = path.match(/^\/api\/aspirasi\/([^/]+)\/foto$/);
      if (fotoMatch && method === "GET") {
        const id = fotoMatch[1];
        if (env.FOTO_KV) {
          try {
            const stream = await env.FOTO_KV.get(FOTO_KEY(id), "stream");
            if (stream) {
              return new Response(stream, {
                headers: {
                  "content-type": "image/jpeg",
                  "x-content-type-options": "nosniff",
                  "cache-control": "no-store",
                },
              });
            }
          } catch (e) {
            console.error("KV get error:", e);
          }
        }
        const row = await env.DB.prepare("SELECT data FROM aspirasi_foto WHERE aspirasi_id = ?")
          .bind(id).first();
        if (!row || !row.data) return json({ error: "Foto tidak ditemukan." }, 404);
        return new Response(Uint8Array.from(atob(row.data), (c) => c.charCodeAt(0)), {
          headers: { "content-type": "image/jpeg", "x-content-type-options": "nosniff", "cache-control": "no-store" },
        });
      }
      if (fotoMatch && method === "DELETE") {
        const adm = await getAdminSession(request, env);
        if (!adm) return json({ error: "Akses admin diperlukan." }, 401);
        const id = fotoMatch[1];
        if (env.FOTO_KV) {
          try { await env.FOTO_KV.delete(FOTO_KEY(id)); } catch (e) {}
        }
        await env.DB.prepare("DELETE FROM aspirasi_foto WHERE aspirasi_id = ?").bind(id).run();
        return json({ ok: true });
      }

      // ===== DUKUNGAN =====
      const dukungMatch = path.match(/^\/api\/aspirasi\/([^/]+)\/dukungan$/);
      if (dukungMatch && method === "POST") {
        const sess = await getStudentSession(request, env);
        if (!sess) return json({ error: "Masuk dulu untuk ikut mendukung." }, 401);
        const aspirasiId = dukungMatch[1];

        const exists = await env.DB.prepare("SELECT id FROM aspirasi WHERE id = ?").bind(aspirasiId).first();
        if (!exists) return json({ error: "Aspirasi tidak ditemukan." }, 404);

        await env.DB.prepare(
          "INSERT OR IGNORE INTO dukungan (aspirasi_id, device_hash, created_at) VALUES (?, ?, ?)"
        ).bind(aspirasiId, sess.nim_hash, Date.now()).run();

        const row = await env.DB.prepare(
          "SELECT COUNT(*) AS c FROM dukungan WHERE aspirasi_id = ?"
        ).bind(aspirasiId).first();
        return json({ ok: true, dukungan: row ? row.c : 0 });
      }

      // ===== ADMIN LOGIN =====
      if (path === "/api/admin/login" && method === "POST") {
        const body = await request.json().catch(() => ({}));
        const email = String(body.email || "").trim().toLowerCase();
        const password = String(body.password || "");
        if (!email || !password) return json({ error: "Email dan kata sandi wajib diisi." }, 400);

        const failRow = await env.DB.prepare(
          "SELECT COUNT(*) AS c FROM admin_login_fail WHERE email = ? AND ts > ?"
        ).bind(email, Date.now() - 5 * 60 * 1000).first();
        if (failRow && failRow.c >= 5) {
          return json({ error: "Terlalu banyak percobaan masuk. Coba lagi dalam 5 menit." }, 429);
        }

        const admin = await env.DB.prepare(
          "SELECT email, nama, password_hash FROM admin WHERE email = ?"
        ).bind(email).first();

        let pwValid = false;
        let needsRehash = false;
        if (admin) {
          const r = await verifyPassword(password, admin.password_hash);
          pwValid = r.valid;
          needsRehash = r.needsRehash;
        }

        if (!admin || !pwValid) {
          await env.DB.prepare(
            "INSERT INTO admin_login_fail (email, ts) VALUES (?, ?)"
          ).bind(email, Date.now()).run();
          return json({ error: "Email atau kata sandi admin salah." }, 401);
        }

        if (needsRehash) {
          try {
            const newHash = await hashPasswordNew(password);
            await env.DB.prepare("UPDATE admin SET password_hash = ? WHERE email = ?")
              .bind(newHash, admin.email).run();
          } catch (e) {
            console.error("Admin rehash error:", e);
          }
        }

        await env.DB.prepare("DELETE FROM admin_login_fail WHERE email = ?").bind(email).run();

        const token = crypto.randomUUID();
        const tokenHash = await sha256hex(token);
        const expiresAt = Date.now() + 12 * 60 * 60 * 1000;

        await env.DB.batch([
          env.DB.prepare("DELETE FROM mahasiswa_session WHERE expires_at < ?").bind(Date.now()),
          env.DB.prepare("DELETE FROM admin_session WHERE expires_at < ?").bind(Date.now()),
          env.DB.prepare(
            "INSERT INTO admin_session (token, email, expires_at) VALUES (?, ?, ?)"
          ).bind(tokenHash, admin.email, expiresAt),
        ]);

        return json({ token, email: admin.email, nama: admin.nama });
      }

      if (path === "/api/admin/me" && method === "GET") {
        const adm = await getAdminSession(request, env);
        if (!adm) return json({ error: "Sesi admin tidak valid." }, 401);
        return json({ email: adm.email, nama: adm.nama });
      }

      // ===== ADMIN: UBAH STATUS =====
      const statusMatch = path.match(/^\/api\/aspirasi\/([^/]+)\/status$/);
      if (statusMatch && method === "POST") {
        const adm = await getAdminSession(request, env);
        if (!adm) return json({ error: "Akses admin diperlukan." }, 401);

        const body = await request.json().catch(() => ({}));
        const status = String(body.status || "").trim();
        if (!["Baru", "Dibaca", "Dibalas", "Selesai"].includes(status)) {
          return json({ error: "Status tidak valid." }, 400);
        }

        const id = statusMatch[1];
        const now = Date.now();
        const res = await env.DB.prepare(
          "UPDATE aspirasi SET status = ?, updated_at = ? WHERE id = ?"
        ).bind(status, now, id).run();

        if (!res.meta || res.meta.changes === 0) {
          return json({ error: "Aspirasi tidak ditemukan." }, 404);
        }
        return json({ ok: true });
      }

      // ===== ADMIN: BALAS ASPIRASI =====
      const balasMatch = path.match(/^\/api\/aspirasi\/([^/]+)\/balasan$/);
      if (balasMatch && method === "POST") {
        const adm = await getAdminSession(request, env);
        if (!adm) return json({ error: "Akses admin diperlukan." }, 401);

        const id = balasMatch[1];
        const exists = await env.DB.prepare("SELECT id, status FROM aspirasi WHERE id = ?").bind(id).first();
        if (!exists) return json({ error: "Aspirasi tidak ditemukan." }, 404);

        const body = await request.json().catch(() => ({}));
        const isi = String(body.isi || "").trim();
        if (isi.length < 3 || isi.length > 1000) {
          return json({ error: "Balasan harus 3–1000 karakter." }, 400);
        }

        const now = Date.now();
        const balasanId = crypto.randomUUID();
        const penulis = adm.nama || adm.email;

        await env.DB.prepare(
          "INSERT INTO balasan (id, aspirasi_id, isi, penulis, created_at) VALUES (?, ?, ?, ?, ?)"
        ).bind(balasanId, id, isi, penulis, now).run();

        const nextStatus = exists.status === "Baru" || exists.status === "Dibaca" ? "Dibalas" : exists.status;
        await env.DB.prepare(
          "UPDATE aspirasi SET status = ?, updated_at = ? WHERE id = ?"
        ).bind(nextStatus, now, id).run();

        return json({ ok: true, id: balasanId, status: nextStatus });
      }

      // ===== ADMIN: HAPUS BALASAN =====
      const delBalasMatch = path.match(/^\/api\/balasan\/([^/]+)$/);
      if (delBalasMatch && method === "DELETE") {
        const adm = await getAdminSession(request, env);
        if (!adm) return json({ error: "Akses admin diperlukan." }, 401);

        const balasanId = delBalasMatch[1];
        const row = await env.DB.prepare(
          "SELECT aspirasi_id FROM balasan WHERE id = ?"
        ).bind(balasanId).first();
        if (!row) return json({ error: "Balasan tidak ditemukan." }, 404);

        await env.DB.prepare("DELETE FROM balasan WHERE id = ?").bind(balasanId).run();

        const rem = await env.DB.prepare(
          "SELECT COUNT(*) AS c FROM balasan WHERE aspirasi_id = ?"
        ).bind(row.aspirasi_id).first();
        if (rem && rem.c === 0) {
          await env.DB.prepare(
            "UPDATE aspirasi SET status = 'Dibaca', updated_at = ? WHERE id = ? AND status = 'Dibalas'"
          ).bind(Date.now(), row.aspirasi_id).run();
        }
        return json({ ok: true });
      }

      // ===== ADMIN: HAPUS ASPIRASI =====
      const deleteAspMatch = path.match(/^\/api\/aspirasi\/([^/]+)$/);
      if (deleteAspMatch && method === "DELETE") {
        const adm = await getAdminSession(request, env);
        if (!adm) return json({ error: "Akses admin diperlukan." }, 401);

        const id = deleteAspMatch[1];
        const exists = await env.DB.prepare("SELECT id FROM aspirasi WHERE id = ?").bind(id).first();
        if (!exists) return json({ error: "Aspirasi tidak ditemukan." }, 404);

        if (env.FOTO_KV) {
          try { await env.FOTO_KV.delete(FOTO_KEY(id)); } catch (e) {}
        }

        await env.DB.batch([
          env.DB.prepare("DELETE FROM balasan WHERE aspirasi_id = ?").bind(id),
          env.DB.prepare("DELETE FROM dukungan WHERE aspirasi_id = ?").bind(id),
          env.DB.prepare("DELETE FROM aspirasi_foto WHERE aspirasi_id = ?").bind(id),
          env.DB.prepare("DELETE FROM aspirasi WHERE id = ?").bind(id),
        ]);
        return json({ ok: true });
      }

      if (path.startsWith("/api/")) {
        return json({ error: "Endpoint tidak ditemukan." }, 404);
      }

      return env.ASSETS.fetch(request);
    } catch (err) {
      console.error("Worker error:", err && err.stack ? err.stack : err);
      return json({ error: "Terjadi kesalahan server." }, 500);
    }
  },

  async scheduled(event, env, ctx) {
    const now = Date.now();
    try {
      await env.DB.batch([
        env.DB.prepare("DELETE FROM mahasiswa_session WHERE expires_at < ?").bind(now),
        env.DB.prepare("DELETE FROM admin_session WHERE expires_at < ?").bind(now),
        env.DB.prepare("DELETE FROM admin_login_fail WHERE ts < ?").bind(now - 24 * 60 * 60 * 1000),
      ]);
      console.log("Cron cleanup session ok:", now);
    } catch (e) {
      console.error("Cron cleanup error:", e && e.stack ? e.stack : e);
    }
  },
};
