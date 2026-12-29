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

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

async function getSession(request, env) {
  const auth = request.headers.get("Authorization") || "";
  const token = auth.replace(/^Bearer\s+/i, "").trim();
  if (!token) return null;
  const row = await env.DB.prepare(
    "SELECT token, nim_hash, expires_at FROM mahasiswa_session WHERE token = ?"
  ).bind(token).first();
  if (!row || row.expires_at < Date.now()) return null;
  return row;
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;

    try {
      // POST /api/login
      if (path === "/api/login" && method === "POST") {
        const body = await request.json();
        const nim = String(body.nim || "").trim();
        const nama = String(body.nama || "").trim();
        if (!nim || !nama) return json({ error: "NIM dan nama wajib diisi." }, 400);

        const mhs = await env.DB.prepare(
          "SELECT nim, nama FROM mahasiswa WHERE nim = ?"
        ).bind(nim).first();

        if (!mhs || mhs.nama.trim().toLowerCase() !== nama.toLowerCase()) {
          return json({ error: "NIM atau nama tidak cocok." }, 401);
        }

        const secret = env.SESSION_SECRET || "default-secret";
        const nimHash = await hashNim(nim, secret);
        const token = crypto.randomUUID();
        const expiresAt = Date.now() + 24 * 60 * 60 * 1000;

        await env.DB.prepare(
          "INSERT INTO mahasiswa_session (token, nim_hash, expires_at) VALUES (?, ?, ?)"
        ).bind(token, nimHash, expiresAt).run();

        return json({ token, nama: mhs.nama });
      }

      // GET /api/aspirasi?kampus=A
      if (path === "/api/aspirasi" && method === "GET") {
        const kampus = url.searchParams.get("kampus") || "";
        let query = `
          SELECT a.id, a.kampus, a.judul, a.isi, a.kategori, a.status, a.created_at,
            (SELECT COUNT(*) FROM dukungan d WHERE d.aspirasi_id = a.id) AS dukungan
          FROM aspirasi a
        `;
        let stmt;
        if (kampus && ["A", "B", "C"].includes(kampus)) {
          query += " WHERE a.kampus = ? ORDER BY a.created_at DESC LIMIT 100";
          stmt = env.DB.prepare(query).bind(kampus);
        } else {
          query += " ORDER BY a.created_at DESC LIMIT 100";
          stmt = env.DB.prepare(query);
        }
        const { results } = await stmt.all();
        return json({ aspirasi: results || [] });
      }

      // POST /api/aspirasi
      if (path === "/api/aspirasi" && method === "POST") {
        const session = await getSession(request, env);
        if (!session) return json({ error: "Silakan login dulu." }, 401);

        const body = await request.json();
        const kampus = String(body.kampus || "").toUpperCase();
        const kategori = String(body.kategori || "").trim();
        const judul = String(body.judul || "").trim();
        const isi = String(body.isi || "").trim();

        if (!["A", "B", "C"].includes(kampus)) return json({ error: "Pilih kampus A/B/C." }, 400);
        if (judul.length < 5) return json({ error: "Judul minimal 5 karakter." }, 400);
        if (isi.length < 10) return json({ error: "Isi minimal 10 karakter." }, 400);
        if (!kategori) return json({ error: "Pilih kategori." }, 400);

        const since = Date.now() - 24 * 60 * 60 * 1000;
        const countRow = await env.DB.prepare(
          "SELECT COUNT(*) AS c FROM aspirasi WHERE nim_hash = ? AND created_at > ?"
        ).bind(session.nim_hash, since).first();
        if (countRow && countRow.c >= 5) {
          return json({ error: "Maksimal 5 aspirasi per hari." }, 429);
        }

        const id = crypto.randomUUID();
        await env.DB.prepare(
          "INSERT INTO aspirasi (id, kampus, judul, isi, kategori, status, nim_hash, created_at) VALUES (?, ?, ?, ?, ?, 'Baru', ?, ?)"
        ).bind(id, kampus, judul, isi, kategori, session.nim_hash, Date.now()).run();

        return json({ ok: true, id });
      }

      // POST /api/aspirasi/:id/dukungan
      const dukungMatch = path.match(/^\/api\/aspirasi\/([^/]+)\/dukungan$/);
      if (dukungMatch && method === "POST") {
        const session = await getSession(request, env);
        if (!session) return json({ error: "Silakan login dulu." }, 401);
        const aspirasiId = dukungMatch[1];
        await env.DB.prepare(
          "INSERT OR IGNORE INTO dukungan (aspirasi_id, device_hash, created_at) VALUES (?, ?, ?)"
        ).bind(aspirasiId, session.nim_hash, Date.now()).run();
        const row = await env.DB.prepare(
          "SELECT COUNT(*) AS c FROM dukungan WHERE aspirasi_id = ?"
        ).bind(aspirasiId).first();
        return json({ ok: true, dukungan: row ? row.c : 0 });
      }

      // GET /api/me
      if (path === "/api/me" && method === "GET") {
        const session = await getSession(request, env);
        return json({ loggedIn: !!session });
      }

      return env.ASSETS.fetch(request);
    } catch (err) {
      return json({ error: "Server error: " + err.message }, 500);
    }
  },
};
