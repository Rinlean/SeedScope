(() => {
  const $ = id => document.getElementById(id);
  const system = matchMedia("(prefers-color-scheme: dark)");
  const compact = matchMedia("(max-width: 900px), (max-height: 540px)");
  const theme = $("theme");
  const guideKey = "seedscope.guide.dismissed.v1";
  let choice, dismissed;
  try {
    choice = localStorage.getItem("seedscope.theme");
    dismissed = localStorage.getItem(guideKey);
  } catch {}
  function paint() {
    const dark = choice === "dark" || (choice !== "light" && system.matches);
    const name = dark ? "dark" : "light";
    document.documentElement.dataset.theme = name;
    for (const button of theme.children) button.ariaPressed = String(button.dataset.theme === name);
  }
  paint();
  system.addEventListener("change", paint);
  for (const button of theme.children) button.onclick = () => {
    choice = button.dataset.theme;
    paint();
    try { localStorage.setItem("seedscope.theme", choice); } catch {}
  };

  for (const id of ["inspector", "recipe-toggle", "telemetry-toggle"]) {
    const button = $(id);
    button.onclick = () => button.ariaExpanded = String(button.ariaExpanded !== "true");
  }
  const results = $("results");
  const toggle = $("ledger-toggle");
  const expand = $("expand-results");
  function drawer(mode) {
    results.dataset.drawer = mode;
    if (mode === "preview") {
      $("specimen-strip").querySelector('[aria-pressed=true]')?.scrollIntoView({block:"nearest", inline:"nearest"});
    }
    toggle.ariaExpanded = String(mode !== "collapsed");
    expand.ariaExpanded = String(mode === "expanded");
    expand.textContent = mode === "expanded" ? "Specimen strip" : "Full table";
  }
  drawer("preview");
  for (const mode of ["preview", "expanded"]) results.addEventListener(mode, () => drawer(mode));
  toggle.onclick = () => drawer(results.dataset.drawer === "collapsed" ? "preview" : "collapsed");
  expand.onclick = () => drawer(results.dataset.drawer === "expanded" ? "preview" : "expanded");

  const finder = $("finder");
  const tabs = [...$("phone-tabs").children];
  function selectTab(tab) {
    finder.dataset.tab = tab.id.slice(4);
    for (const item of tabs) {
      item.ariaSelected = String(item === tab);
      item.tabIndex = item === tab ? 0 : -1;
    }
    if (tab === $("tab-inspector")) $("telemetry-toggle").ariaExpanded = "true";
    if (tab === $("tab-recipe")) $("recipe-toggle").ariaExpanded = "true";
  }
  for (const [index, tab] of tabs.entries()) {
    tab.onclick = () => selectTab(tab);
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
  $("inspection-back").onclick = event => {
    if (event.currentTarget.hash === "#favorites") {
      window.addEventListener("hashchange", () => {
        $("favorites-body").querySelector('.inspect-favorite[aria-pressed="true"]')?.focus();
      }, {once: true});
      return;
    }
    const row = $(event.currentTarget.hash.slice(1));
    if (!row?.classList.contains("inspect-result")) return;
    event.preventDefault();
    drawer("expanded");
    const destination = row.closest("tr").hidden ? $("outside-filter") : row;
    destination.focus({preventScroll:true});
    destination.scrollIntoView({block:"nearest", inline:"nearest"});
  };

  const overlays = [$("favorites"), $("about")];
  let previousFocus;
  function navigate() {
    const hash = location.hash || "#finder";
    const overlay = overlays.find(view => "#" + view.id === hash);
    if (hash === "#results" || hash.startsWith("#inspect-seed-")) drawer("expanded");
    for (const link of document.querySelectorAll("nav a")) {
      if (link.hash === (overlay ? hash : "#finder")) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    const returning = finder.inert;
    if (overlay && !returning) previousFocus = document.activeElement;
    finder.inert = Boolean(overlay);
    for (const view of overlays) view.hidden = view !== overlay;
    if (overlay) {
      if (!coach.hidden) closeTour(false);
      overlay.querySelector("h1,h2").focus({preventScroll:true});
    } else if (returning) {
      (previousFocus?.closest("a,button") || $("recipe-toggle")).focus({preventScroll:true});
    }
  }
  window.addEventListener("hashchange", navigate);

  // Use the actual island, tab bar and dock bounds, including wrapped text at high zoom.
  for (const [element, name] of [[document.querySelector("header"), "header"], [$("phone-tabs"), "tabs"], [results, "dock"]]) {
    new ResizeObserver(() => {
      document.documentElement.style.setProperty("--" + name, element.offsetHeight + "px");
      positionTour();
    }).observe(element);
  }
  const coach = $("tour-coachmark");
  const steps = [
    ["recipe-panel", "Build a world recipe", "Pick a preset and open the sentence to edit its rules. Search seeds runs locally. Example worlds are separate from your matches."],
    ["result-inspection", "Read the telemetry", "Select a match to inspect it. Hover, focus or tap a landmark for its bearing. Pin a seed to compare worlds."],
    ["results", "Explore matched worlds", "Choose a card or step with [ and ]. Biome Strata show sampled terrain. Open Full table to sort, filter or export."],
    ["theme", "Choose Light or Dark", "Try Overworld Noon or Midnight Scope. Your browser remembers the choice. Reopen these tips anytime with Guide."],
  ];
  let step = 0;
  let anchor;
  function positionTour() {
    if (coach.hidden || !anchor) return;
    const sheet = compact.matches && step < 2 && innerHeight > 540;
    finder.style.setProperty("--tour-space", sheet ? coach.offsetHeight + 8 + "px" : "0px");
    const rect = anchor.getBoundingClientRect();
    const width = coach.offsetWidth, height = coach.offsetHeight;
    const left = step === 0 ? rect.right + 12 : rect.left - width - 12;
    const side = left >= 8 && left + width <= innerWidth - 8;
    const x = side ? left : (innerWidth - width) / 2;
    const y = sheet ? rect.bottom + 8 : side ? rect.top : step === 2 ? rect.top - height - 12 :
      step === 3 ? rect.bottom + 12 : rect.bottom - height;
    coach.style.left = Math.max(8, x) + "px";
    coach.style.top = Math.max(8, Math.min(innerHeight - height - 8, y)) + "px";
  }
  function showStep(index, focus = true) {
    step = index;
    const [id, title, text] = steps[step];
    anchor?.classList.remove("tour-target");
    anchor = $(id);
    if (step < 2) {
      if (finder.classList.contains("map-expanded")) $("expand-map")?.click();
      if (compact.matches) selectTab($(step ? "tab-inspector" : "tab-recipe"));
      $(step ? "telemetry-toggle" : "recipe-toggle").ariaExpanded = "true";
    }
    if (step === 2 || results.dataset.drawer === "expanded") drawer("preview");
    anchor.classList.add("tour-target");
    $("tour-step").textContent = "Guide · " + (step + 1) + " of 4";
    $("tour-title").textContent = title;
    $("tour-text").textContent = text;
    $("tour-back").hidden = !step;
    $("tour-next").textContent = step === 3 ? "Done" : "Next";
    coach.hidden = false;
    positionTour();
    if (focus) $("tour-title").focus({preventScroll:true});
  }
  function closeTour(restore = true) {
    coach.hidden = true;
    finder.style.removeProperty("--tour-space");
    anchor?.classList.remove("tour-target");
    try { localStorage.setItem(guideKey, "1"); } catch {}
    if (restore) $("open-guide").focus({preventScroll:true});
  }
  $("tour-next").onclick = () => step === 3 ? closeTour() : showStep(step + 1);
  $("tour-back").onclick = () => showStep(step - 1);
  $("skip-tour").onclick = () => closeTour();
  $("open-guide").onclick = () => {
    if (finder.inert) {
      location.hash = "finder";
      navigate();
    }
    showStep(0);
  };
  document.addEventListener("keydown", event => {
    if (event.key !== "Escape" || document.querySelector("dialog[open]")) return;
    if (!coach.hidden) closeTour();
    else if (finder.inert) location.hash = "finder";
    else if (results.dataset.drawer === "expanded") {
      drawer("preview");
      expand.focus();
    }
  });
  new ResizeObserver(positionTour).observe(coach);
  window.addEventListener("resize", positionTour);
  navigate();
  // A verified result opens Inspector on phones, hiding the first step's anchor.
  // Leave the tour available for the next ordinary visit.
  const linkedResult = new URLSearchParams(location.search).has("result_v1");
  if (!dismissed && !finder.inert && !location.hash && !linkedResult) showStep(0, false);
})();
