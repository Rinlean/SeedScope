# Finding a first world

19 December 2026 · Research notes and paper sketches for the [roadmap](../roadmap.md#uiux-research-before-implementation)

**Test a search-led start and a compact Workshop side by side.** The key question is whether seeing an example map helps a player choose a search or makes them think it has already run. Use the map-led sketch as a third option if the example proves helpful. No layout has been selected.

These notes combine the [public app walkthrough](../launch-plan.md#what-the-review-found), existing SeedScope captures, live comparisons and product documentation. No participant sessions have taken place. The [visual reference collection](index.html) covers additional map tools, palettes and icons.

## Hands-on comparisons

I used a private desktop browser and resized selected pages to 390 × 844 CSS pixels. Phone observations describe layout at that width. They say nothing about touch accuracy or performance on a physical device.

| Live task | Observed behavior | Implication for the study |
| --- | --- | --- |
| [Chunkbase](https://www.chunkbase.com/apps/seed-map#seed=2&platform=java_1_21_4&dimension=overworld&x=0&z=0&zoom=0.5) · Enter 2, select Java 1.21.4 and zoom once | The URL included seed, version, dimension, center and zoom. Zoom changed from 0.5 to 0.75 and the warning about hidden features disappeared. Search opened a list including villages and witch huts. | Distinguish features visible at this zoom from the number that qualified. Ask whether zooming should change the result. Keep the evaluated rule in a result link even if the camera moves. |
| [MC Seed Map](https://mcseedmap.net/1.21.4-Java/2) · Enter 2, select Java 1.21.4, open the map and inspect Seed finder at phone width | The start screen confirmed a numeric seed before loading. The URL retained version and seed. The finder separated desired biomes and structures, offered “Find next seed” and suggested increasing ranges. I reached the structure picker but could not complete a selection. | Test the short goal-first entry of A. Keep instructions for an empty scan close to the action. Compare finding one more seed with choosing among several in a later study. |
| [Airbnb](https://www.airbnb.com/) · Search Tokyo without dates, narrow to phone width and choose Wifi | The page kept the location and date summary visible, showed quick filters and marked one active filter after the change. The map described 20 stays while search reported over 1,000 homes. | In C, ask what the count refers to. A map total, a match count and a draft minimum need distinct labels. Avoid a single unexplained filter badge. |
| [Google Maps](https://www.google.com/maps) · Search for coffee near Tokyo Station and select Saza Coffee KITTE Marunouchi | Search offered price, rating and hours. Opening a place exposed a second set of actions including directions, saving and sharing. | Put “Share result” on the world and “Share search” in the editor. Ask participants to predict the contents before opening either preview. |

AllTrails stopped at a device check. Linear, Figma and Raycast opened public product pages. Their in-product interactions below remain documentation references. No accounts, bookings or external shares were used.

## Workshop V2.2 · Map space and result selection

Open [V2.2](workshop-first-v2-2.html) beside [V2.1](workshop-first-v2-1.html) at the same width. Keep the first attempt uncoached. Record whether the participant can explain which world is on the map, which results are visible and which rule will run next.

| Task after the first attempt | What to check |
| --- | --- |
| Choose **67 matches**, leave seed 2 selected and type `3` into the seed filter. | The list shows 10 of 67 and explains why seed 2 is absent. Clear the filter without losing the map. |
| Expand the results, inspect seed 3 and pin it in the inspector. Switch to seed 2. | The nearest village changes from 886 to 453 blocks. Compare distances without confusing the two maps. |
| Close the drawer, expand the atlas and restore the panels. Try dragging, keyboard arrows with the map focused, zoom and Fit. | Can the player recover their place and distinguish map movement from changing seeds? |
| On a phone, inspect a result, open the secondary actions, change the minimum and return to the previous recipe. | Does the player find sharing and saving? Do they understand that the draft has changed? Can they find Recent searches in Recipe? |

V2.2 adds wider biome samples around the same 120 worlds. Each center was checked against V2.1. Pan and zoom are bounded by the sampled area. The expanded list temporarily replaces the workspace, and the preview keeps the atlas visible. Pinning compares measurements, not synchronized maps. History and favorites last only for this page session. The condition editor and ranges remain limited to the study fixtures. Use the production app for full recipe, storage and sharing checks.

## Workshop V2.1 · Contextual examples and anchored results

Open the [V2.1 mockup](workshop-first-v2-1.html) in a modern browser. Compare with [V2](workshop-first-v2.html) using separate first attempts. The decision is whether matching the example to the goal improves comprehension without making the preview look like an automatic search.

| Try | Watch for |
| --- | --- |
| Switch between villages and huts before searching. Change the village minimum to five. | Does the player distinguish a preset example from the edited draft? The example changes with the goal only. |
| Scan the first eight seeds with three villages, then edit the minimum to five. Preview both sharing actions before rerunning. | Can they identify which rule produced the selected seed? Can they recover from zero matches by changing the minimum back to three? |
| Use **67 matches**, sort by distance, filter by seed number, inspect another candidate and save it. | Can they return to the result via Favorites and keep track of which map is open? Try arrow keys and the phone layout. |
| Add a spawn biome and a nearest-village condition. Collapse the side panels or expand the map, then restore the workspace. | Does the player find the extra conditions and retain their settings? Check how much terrain is visible with the drawer open. |

The prototype filters fixed Java 1.21.4 samples locally. The 128-seed range contains 118 seeds with at least one village within 1,024 blocks of estimated spawn, including 67 with at least three. Ten seeds without a match for the minimum supported rule need no map. The technical example uses two matches in seeds 2120–2143. The local WASM build supplied biome tiles, coordinates and structure data. These samples are not independent Minecraft verification.

The condition editor supports a subset of rules. Progress is simulated, maps zoom within their sampled extent, and share and copy actions display previews. Favorites last until reload. Use the live app to evaluate performance, arbitrary ranges, persistent history and full recipe editing. No participant results have been recorded.

## Hybrid V2 · Workshop first

Open the [Workshop-first mockup](workshop-first-v2.html). The original header, three columns and bottom results area remain in place. The first visit offers two goals inside the recipe panel. The example stays visible until a scan replaces it. On phones the recipe opens first, then the map, with the selected seed above all three tabs.

Test the main risk first. With villages selected and huts visible, ask which world is on the map and what pressing Search seeds will do. Compare with the [guided start](guided-workshop.html) using separate first attempts. Watch whether players notice the drawer, inspect the other result, save a favorite and return to it after switching goals. Check whether they can distinguish a changed minimum from the rule used for the selected seed.

The mockup embeds fixed Java 1.21.4 biome samples from the local WASM build using the Workshop atlas palette. Village seeds 2 and 3 each have four eligible centers within 1,024 blocks of estimated spawn. The nearest distances round to 453 and 886 blocks. The technical scan uses seeds 2120–2143 and shows the two double-hut matches. Map zoom enlarges the stored samples. Advanced settings describe the fixed ranges. Sharing and copying only preview text, and favorites last until reload. This study does not run searches or validate actual in-game spawn.

## Hybrid · Guided Workshop

Open the [hybrid mockup](guided-workshop.html) to try A’s goal selection followed by the existing Workshop layout. The header uses SeedScope’s original artwork. On desktop the recipe stays left of the atlas, the inspector stays right and the results sit below. On a phone, switch between Recipe, Map and Inspector. The selected seed and evaluated rule stay above all three.

Try **Find village worlds**, change the minimum to five and compare **Share search** with **Share result**. Run the edited search, then restore the previous match. Repeat in Candlelight. The example and the double-hut goal both show seed 2120, so ask the player which one represents a completed scan.

The hybrid opens the first match automatically. Test whether players recognize that other matches exist and understand how to revise the recipe without returning to onboarding. Only the first match is interactive. Use the live build to test comparison, real sharing and persistence. Keep A and C available as separate alternatives until the study.

## Comparing A and C

Open the [interactive design study](first-search-mockups.html) locally. Switch between Desktop and Phone. Start with the village goal, run the simulated scan, inspect seed 2, change the minimum to five and compare the two share previews before running the draft. The top controls also jump to individual states.

The layouts differ at entry and in the results list. A keeps the example optional. C shows it beside the editor and removes it once a scan finishes. Both use the same inspector and empty state so those differences do not influence the comparison. The map is a schematic. Only the seed 2 village path is interactive. Other goals and seed 3 are placeholders. No world generation, persistence or clipboard access occurs.

For a first-impression test, show just one concept per person before revealing the comparison. Use the original [baseline prompts](../launch-plan.md#first-visit-study) on the live app first with a separate group where possible. Record whether the participant mistakes seed 2120 for their result, discovers the village goal and can explain which settings will travel with seed 2. Use the live build for timing, keyboard and technical-recipe checks.

## What transfers from other apps?

A trail or rental is one place among many on the same map. A seed is an entire world. **Choosing a different seed replaces the map. Choosing a village stays in the same world.** Keep the seed number visible during both actions. Never plot candidates from several seeds on one terrain layer.

| Reference and detail to inspect | Try in SeedScope | Risk to check |
| --- | --- | --- |
| [Airbnb search](https://www.airbnb.com/help/article/252) connects listings with places of interest and offers additional filters. | Put the nearest qualifying village's distance beside the seed. Keep the full recipe one action away. | The nearest village alone cannot explain a requirement for three. Always include the count. |
| [AllTrails mobile list view](https://support.alltrails.com/hc/en-gb/articles/360041612232-How-to-use-list-view-to-explore-trails) gives players a way back from map to list. | Test a labeled “Back to 2 worlds” control that restores the row, scroll and focus. | A generic map/list switch could imply both seeds share one map. |
| [Google Maps nearby search](https://support.google.com/maps/answer/4610185?hl=en) marks results around an anchor and lets people return to it. | Keep estimated spawn labeled and emphasize qualifying villages. Put other pins under “Nearby features”. | Panning or zooming must never recalculate the rule around the screen center. |
| [Linear filter screenshots](https://linear.app/docs/filters) show applied criteria and nested conditions. Main filters travel in the URL. | Keep a readable summary of the evaluated conditions with the result. Edit the next search separately. | Automatically sharing the editor state could send a five-village draft with a three-village result. |
| [Figma panel controls](https://help.figma.com/hc/en-us/articles/360039831974-Explore-the-navigation-bar-and-left-sidebar) let people minimize panels around a canvas. | Collapse layers and history first. Keep the selected seed and match explanation visible. | Hiding the entire editor leaves new players searching for a way to start. |
| [Raycast Action Panel](https://manual.raycast.com/action-panel) distinguishes an item's primary action from contextual commands. | Make “Inspect” the row action. Put copy and share beside the selected seed. Offer shortcuts after testing keyboard focus. | A hidden menu or keyboard-only action would hinder phone users. |
| [Chunkbase Seed Map](https://www.chunkbase.com/apps/seed-map) starts with a known seed, version and dimension. | Keep Java version visible and clearly distinguish future “Explore a seed” from “Find a world”. | A prominent numeric input could be mistaken for the first seed in a scan. Defer direct entry to milestone 2. |

## Annotated Workshop captures

The linked images are existing [Workshop captures](../../scripts/capture-workshop.mjs). The phone example has both panels deliberately collapsed. The [walkthrough](../launch-plan.md#what-the-review-found) describes the fresh phone view with the editor open.

[![Desktop Workshop with the hut example, recipe and Inspector](workshop-light.png)](workshop-light.png)

1. **Upper left.** “Custom” gives no indication that the preset menu contains a village search. Try a visible goal with the full name and keep the supported version beside it.
2. **Above the map.** “Copy seed” competes with the small example label. Test “Example world · No search run” above the seed. Keep the example available after starting a search without mixing it into results.
3. **Right column.** Both huts show 108.8 of 128 blocks. Reuse this pairing of measured and required values for villages. A bar that stops at three would hide the fourth qualifying village, so use a count in words.
4. **Bottom edge.** At 1440 × 1000 the results heading barely fits. Keep a link to results beside the scan status even when the table is below the fold.

| Example with panels closed | Completed technical search |
| --- | --- |
| ![Phone map with collapsed search and Inspector](workshop-phone.png) | ![Phone results showing farthest hut distances](workshop-results-phone.png) |
| The map fits, but starting a search requires recognizing the collapsed heading. Test a named action above the map. | A player can compare hut distances before inspecting. Test village count and nearest distance in the same space. Move CSV into secondary actions. |

## Paper sketches

Use the same task and data for each design. Sketches show proposed labels and placement. Keep the Workshop artwork, both themes and advanced recipes. Leave the example accessible in every option. The seed numbers below refer to the small test scan, not the default 10,000-seed range.

### A · Search first

```text
Desktop                                    Phone
Find a world            Java 1.21.4         Find a world   Java 1.21.4
[Villages near spawn]   [Witch hut farms]   [Villages near spawn]
3 villages within 1,024 blocks              [Witch hut farms] [Custom]
of estimated spawn     [Edit]               3 within 1,024 blocks [Edit]
[Search seeds]   [Custom]   [See example]   [Search seeds] [See example]
```

Open the results list after the scan. Selecting a row opens the map and explanation. Favor A if players start correctly but mistake the visible example in other versions for a personal result. Watch for technical players losing their place when revising a rule.

### B · Map first

```text
Desktop                                    Phone
[Find a world] [Villages near spawn]        [Villages near spawn] [More]
Example world 2120 · No search run          Example 2120 · No search run
┌───────────────────────┬──────────────┐    ┌───────────────────────────┐
│                       │ Example huts │    │        Example map        │
│      Example map      │ [Details]    │    └───────────────────────────┘
└───────────────────────┴──────────────┘    [Find a world] Java 1.21.4
```

Choosing a goal opens a short editable search panel. On completion the panel offers the results list. Favor B only if players understand the example and can reach the search without extra help. Check whether phone controls cover the target.

### C · Compact Workshop

```text
Desktop                                    Phone
Java 1.21.4       Example 2120 · No run     Java 1.21.4   [Edit search]
[Villages near    ┌───────────────────┐     Villages near spawn
 spawn]           │                   │     3 within 1,024 blocks
[Hut farms]       │    Example map    │     [Search seeds] [Custom]
[Custom]          │                   │     Example 2120 · No run
[Search seeds]    └───────────────────┘     [Map] [Hut farms]
```

After a search, let the desktop list occupy the left column with “Edit search” above it. On phone, replace the sticky scan action with “View 2 worlds”. Favor C if players can revise settings efficiently and still identify which recipe produced the map. Check whether the narrow column truncates the goal again.

## Shared test states

| Moment | What the participant should be able to establish |
| --- | --- |
| Scanning | The scan is running, how many seeds have been checked and how to stop. Announce completion once. Avoid announcing every progress update. |
| Complete | Java 1.21.4, start 0, scan 8, minimum 3 villages within 1,024 blocks of estimated spawn. Offer seeds 2 and 3. Preserve list position when returning. |
| Inspect seed 2 | “4 villages within 1,024 blocks · 3 required”. Estimated spawn X −24, Z 8. Nearest village center X −408, Z 248, about 453 blocks away. The count comes from displayed coordinates and needs independent verification. Keep the map-wide total of ten separate. |
| Edited draft | Change the minimum to five. “Share result” retains seed 2 and its three-village rule. “Share search” uses five. Ask what each link will open before simulating it. |
| No matches | Rerun the eight seeds. Show “No matches in these 8 seeds” with actions to edit the rule or search a different range. Keep the prior search recoverable. |
| Technical check | Return to the double-hut recipe and inspect seed 2120. Make sure simplified controls still expose the origin and both radii. |

## How to decide

Run the [baseline prompts](../launch-plan.md#first-visit-study) before showing sketches. Let players start with the default range. For comparison tasks supply the same completed eight-seed scan to everyone, so nobody has to discover advanced settings first. Give each newcomer one layout first and record that attempt separately from any later comparisons.

Record one row per attempt. Use anonymous participant codes. Keep first wrong turns and player explanations separate from the observer's suggested fixes.

| Participant / device | Build or sketch / order | Task | Time to start | First wrong turn / help | Outcome and player's explanation |
| --- | --- | --- | --- | --- | --- |
| | | | | | |

Compare errors by device before considering speed. A player who says ten villages qualify or shares the edited rule has exposed a problem even if they finished quickly. With five to eight participants, use repeated observations to revise individual interactions. Avoid ranking three layouts by small differences in averages.

Before choosing a layout, test focus order, keyboard return to the selected row, text enlargement, touch targets and whether pin shapes remain distinct without color in both themes. Paper sketches cannot verify these behaviors. Check them in a working prototype and repeat the [release checks](../launch-plan.md#before-inviting-a-wider-audience) on the public build.
