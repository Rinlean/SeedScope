(() => {
  const byId = id => document.getElementById(id);
  const system = matchMedia("(prefers-color-scheme: dark)");
  const theme = byId("theme");
  let choice;
  try { choice = localStorage.getItem("seedscope.theme"); } catch {}
  function paint() {
    const dark = choice === "dark" || (choice !== "light" && system.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    theme.textContent = dark ? "☾ Candlelight" : "☀ Daylight";
    theme.title = dark ? "Switch to Daylight" : "Switch to Candlelight";
  }
  paint();
  system.addEventListener("change", paint);
  theme.onclick = () => {
    choice = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
    paint();
    try { localStorage.setItem("seedscope.theme", choice); } catch {}
  };

  function disclosure(id, expanded) {
    const button = byId(id);
    button.setAttribute("aria-expanded", String(expanded));
    button.onclick = () => button.setAttribute("aria-expanded", String(button.getAttribute("aria-expanded") !== "true"));
  }
  const wide = !matchMedia("(max-width: 900px)").matches;
  disclosure("ledger-toggle", true);
  function expandLedger() {
    byId("ledger-toggle").setAttribute("aria-expanded", "true");
  }
  document.querySelector('nav a[href="#results"]').addEventListener("click", expandLedger);
  byId("inspection-back").addEventListener("click", expandLedger);
  disclosure("inspector", wide);
  disclosure("recipe-toggle", wide);
  const finder = byId("finder");
  const about = byId("about");
  let previousFocus;
  function navigate() {
    const hash = location.hash || "#finder";
    if (hash === "#results" || hash.startsWith("#inspect-seed-")) expandLedger();
    const showAbout = hash === "#about";
    document.querySelectorAll("nav a").forEach(link => link.classList.toggle("active", link.hash === hash));
    if (showAbout) previousFocus = document.activeElement;
    const returning = finder.hidden;
    finder.hidden = showAbout;
    about.hidden = !showAbout;
    if (showAbout) {
      about.querySelector("h1").focus({ preventScroll: true });
      window.scrollTo(0, 0);
    } else if (returning) {
      (previousFocus?.closest("a,button") || byId("recipe-toggle")).focus({ preventScroll: true });
      window.dispatchEvent(new Event("resize"));
      if (hash === "#finder") window.scrollTo(0, 0);
      else document.getElementById(hash.slice(1))?.scrollIntoView();
    }
  }
  window.addEventListener("hashchange", navigate);
  navigate();
})();
