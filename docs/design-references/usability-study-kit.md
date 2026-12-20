# SeedScope usability study kit (private comparison)

20 December 2026 · Facilitator packet for the [launch plan](../launch-plan.md#private-comparison) and [roadmap](../roadmap.md#uiux-research-before-implementation)

> **Authorization guardrail:** Do not recruit or contact external participants without explicit user authorization. Keep all participant notes anonymous (e.g., `P1`, `P2`) and keep observed behavior strictly separate from facilitator assumptions or proposed fixes.

---

## 1. Study goal & design

Compare the [public Workshop](https://seedscope-ahc.pages.dev/) against [Workshop V2.2](workshop-first-v2-2.html) across **5–8 participants new to SeedScope** (mix of casual/new Minecraft players and experienced survival or technical players) on **desktop** and **physical phones**.

### Rotation & isolation rules
- Start every session in a **clean private/incognito browser window** (empty `localStorage`, no saved sessions/favorites).
- Keep [docs/usage.md](../usage.md) closed.
- Give **one prompt at a time** without pointing out controls or defining terms unless the participant is stuck and asks for help (record any help given).
- **Rotate starting interface** so first-visit impressions are balanced across builds and devices:

| Participant slot | Experience profile | Device | First interface (uncoached) | Second interface (comparison) |
| --- | --- | --- | --- | --- |
| `P1` | New / survival | Desktop | Public app | Workshop V2.2 |
| `P2` | New / survival | Physical phone | Workshop V2.2 | Public app |
| `P3` | Technical / farm | Desktop | Workshop V2.2 | Public app |
| `P4` | Technical / farm | Physical phone | Public app | Workshop V2.2 |
| `P5` | New / survival | Desktop | Public app | Workshop V2.2 |
| `P6` | New / survival | Physical phone | Workshop V2.2 | Public app |
| `P7` *(optional)* | Technical / farm | Desktop | Public app | Workshop V2.2 |
| `P8` *(optional)* | New / survival | Physical phone | Public app | Workshop V2.2 |

*(Always record first-attempt results separately from second-attempt comparisons.)*

---

## 2. Facilitator pre-session checklist

- [ ] Open the assigned starting build in a clean private browser window (for V2.2 on a physical phone, serve locally over LAN or open the static file; do not rely solely on desktop 390 px emulation for phone slots). Reload V2.2 between sessions. The First visit button retains recent searches.
- [ ] Verify theme starts in default state (and note OS light/dark preference).
- [ ] Keep this packet and the expected answers **out of the participant's view**.
- [ ] Remind the participant: *"We are testing the tool, not you. Please think aloud as you go, and tell me what you expect to happen before clicking."*
- [ ] Exclude V2.2's simulated scan duration (~1 second) from any performance comparison with the live app.

---

## 3. Part A — Uncoached first-visit prompts

Give each prompt verbatim, one at a time. Record time to start, first wrong turn, help given, and the participant's own explanation.

| # | Verbatim player prompt | Private facilitator success criteria | Watch for (known risks) |
| --- | --- | --- | --- |
| 1 | *"What are you looking at? What has happened so far?"* | Distinguishes the example world from a completed personal search. | Thinking seed `2` or `2120` is already their own search result. |
| 2 | *"Find a world with villages near spawn."* | Identifies Java version (`1.21.4`), starts the village search within ~60 s (provisional target), and notices completion unaided. | Missing the preset dropdown on public app; missing completion below the fold on phone. |
| 3 | *"Pick a world. Why does it qualify?"* | States qualifying village count, minimum required, radius, and recognizes spawn is **estimated** (terrain may shift actual spawn). | Counting all 10 map pins instead of the 4 qualifying centers on seed `2`. |
| 4 | *"Look at another world and decide which you prefer."* | Gives a concrete comparison reason (e.g., nearest village distance) and returns to the same list position on phone. | Losing list scroll position, unexpected phone tab switch, or confusing two different worlds. |
| 5 | *"How would you play in this world?"* | Finds the exact seed number, matching Java version, and explains how to use the coordinates in Minecraft Java. | Missing Java version requirement or confusing Nether/Overworld/AFK coordinates. |
| 6 | *"Try another search, then send a friend the first world."* | Recovers the first search without rebuilding it; accurately predicts which seed and settings a recipient would receive. **Delivery check:** on the working/public build, open the generated link in a clean tab to verify what actually loads (public app shares current draft recipe; V2.2 previews locally only — record unavailable/simulated actions separately). | Confusing **Share result** vs **Share search**; sending a changed draft with an older seed. |
| 7 *(gap probe)* | *"Where would you type a seed a friend already gave you?"* | Record where they look and what they expect (do not score as a failure; informs Milestone 2). | Typing a friend's seed into `Start seed` by mistake. |

---

## 4. Part B — Controlled comparison (0–7 village scan & draft edit)

Run after Part A on the **same fixed recipe** so participants do not have to hunt for advanced range settings first:
- **Recipe:** Java `1.21.4`, **Villages near spawn**, start seed `0`, scan `8` seeds (`0–7`), minimum `3` villages within `1,024` blocks of estimated spawn.
- **Expected matches:** `2` and `3`.
  - **Seed `2`:** Estimated spawn `(-24, 8)`, `forest`, **4** qualifying villages, nearest `453` blocks at `(-408, 248)` (note: live app shows 10 total map pins; only 4 are within 1,024 blocks).
  - **Seed `3`:** Estimated spawn `(8, 8)`, `dark forest`, **4** qualifying villages, nearest `886` blocks at `(264, 856)`.
- **Draft-edit check:** With seed `2` selected, ask the participant to change minimum villages from `3` to `5` **without running the search yet**.
  - Ask: *"What is on the map right now? If you send this to a friend right now, what will they receive?"*
  - On V2.2, ask them to predict both **Share result** (seed `2` + original 3-village rule) and **Share search** (edited 5-village draft) before clicking.
  - Then run the edited search → expect **0 matches**; observe whether they recover without help.

---

## 5. Part C — V2.2 follow-up scenarios (facilitator cheat sheet)

Run these after Parts A & B on [Workshop V2.2](workshop-first-v2-2.html). Note which parts are simulated so live-build checks cover the rest.

| Scenario | Setup in V2.2 | Expected outcome & evidence to record | Simulated / live-build note |
| --- | --- | --- | --- |
| **1. Goal switching before scan** | Click `First visit` in top study bar. Switch between **Villages near spawn** and **Double witch huts**. | Seed switches `2` ↔ `2120`, both clearly labeled `Example · No scan yet`. Can the player distinguish both examples from completed results? | Local fixture preview only. |
| **2. Out-of-filter selection (67 matches)** | Click `67 matches` (`0–127`, seed `2` selected). Type `3` in `Find seed`. | List shows **10 of 67** (`3, 23, 34, 35, 36, 39, 53, 93, 113, 123`). Seed `2` remains mapped with banner `Seed 2 is outside this filter. Clear filter`. Can they explain why `2` is still mapped and clear the filter? | Live build must also be checked on `0–127` before launch. |
| **3. Mobile Pin comparison** | Phone view (`<=650px`) on `0–7` matches. Pin seed `2`, step/switch to seed `3`, compare `453` vs `886` blocks, return to list. | Can they discover `Pin for comparison` in Inspector, compare `453` vs `886`, keep their active tab and list position? Record any confusion about where Pin lives. | Pin is run-local; V2.2 does not persist across reload. |
| **4. Expanded results & map restore (laptop)** | Desktop width on `67 matches`. Click drawer `Expand`, inspect a row, then test map toolbar `Expand`/`Restore`, drag/arrow pan, zoom, and `Fit`. | Check whether floating toolbar/overlays obscure key pins, whether the selected row stays findable, and whether focus returns predictably. | Pan/zoom bounded to sampled tile in V2.2. |
| **5. Extra condition & search recovery** | Add a condition (e.g., `Spawn biome` or `Nearest village`), run a second search, then recover the first via `Recent searches` in Recipe. | Can experienced players find `+ Add condition` and `Recent searches`? Note that V2.2 resets map pan/selection on restore; check full custom recipes, quad huts, and reload persistence on the live build. | `Recent searches` and `Favorites` are in-memory only in V2.2. |

---

## 6. Observation log & error-triage rubric

Record **one row per task attempt**. Keep raw quotes/actions separate from interpretations.

| Code / Device | Prior exposure | Build & Order | Task | Time to start | First wrong turn / help given | Recovery | Unavailable / simulated actions | Outcome (`Pass` / `Assisted` / `Fail`) & player's own explanation |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `P1 · Desktop` | `None` | `Public (1st)` | `A2 Villages` | | | | | |
| | | | | | | | | |

### Triage priority after 5–8 sessions
1. **P0 — Wrong understanding or wrong share (must fix & retest before promotion):** Mistaking map-wide pins for qualifying count, mistaking an example for a completed scan, or sharing an edited draft when intending to share the inspected result.
2. **P1 — Recovery & navigation blocks:** Unable to return to a prior search, lost list position or unexpected tab jump on phone, inability to find the village goal or completion status unaided.
3. **P2 — Polish & discoverability:** Pin button placement, map toolbar overlay overlap, label wording, speed differences.

> **Decision rule:** Use recurring failures by task and device (with participant counts) plus [production-feature-inventory.md](production-feature-inventory.md) to prioritize Milestone 1 revisions. Reopen the overall three-column Workshop layout only if evidence shows smaller targeted fixes cannot resolve a recurring P0/P1 failure.
