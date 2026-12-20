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
  const results = byId("results");
  const toggle = byId("ledger-toggle");
  const expand = byId("expand-results");
  function drawer(mode) {
    results.dataset.drawer = mode;
    toggle.setAttribute("aria-expanded", String(mode !== "collapsed"));
    expand.setAttribute("aria-expanded", String(mode === "expanded"));
    expand.textContent = mode === "expanded" ? "Preview results" : "Expand results";
  }
  drawer("preview");
  results.addEventListener("preview", () => drawer("preview"));
  toggle.onclick = () => drawer(results.dataset.drawer === "collapsed" ? "preview" : "collapsed");
  expand.onclick = () => drawer(results.dataset.drawer === "expanded" ? "preview" : "expanded");
  function expandLedger() { drawer("expanded"); }
  document.querySelector('nav a[href="#results"]').addEventListener("click", expandLedger);
  const tabs = [...byId("phone-tabs").querySelectorAll("[role=tab]")];
  for (const [index, tab] of tabs.entries()) {
    tab.onclick = () => {
      byId("finder").dataset.tab = tab.id.slice(4);
      for (const item of tabs) {
        item.setAttribute("aria-selected", String(item === tab));
        item.tabIndex = item === tab ? 0 : -1;
      }
    };
    tab.onkeydown = event => {
      const next = {ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: tabs.length - 1}[event.key];
      if (next === undefined) return;
      event.preventDefault();
      const item = tabs[(next + tabs.length) % tabs.length];
      item.click();
      item.focus();
    };
  }
  tabs[0].click();
  byId("inspection-back").addEventListener("click", event => {
    const row = document.getElementById(event.currentTarget.hash.slice(1));
    if (!row?.classList.contains("inspect-result")) return;
    event.preventDefault();
    if (results.dataset.drawer === "collapsed") drawer("preview");
    const destination = row.closest("tr").hidden ? byId("outside-filter") : row;
    destination.focus({preventScroll:true});
    results.scrollIntoView({block:"start"});
    if (destination === row) row.scrollIntoView({block:"nearest", inline:"nearest"});
  });
  disclosure("inspector", wide);
  disclosure("recipe-toggle", true);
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
