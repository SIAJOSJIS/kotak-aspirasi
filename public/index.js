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
