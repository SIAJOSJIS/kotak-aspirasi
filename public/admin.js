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
    const data = await res.json();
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
