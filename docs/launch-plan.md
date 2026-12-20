# SeedScope launch plan

**19 December 2026 · Public promotion deferred.** [Workshop V2.2](design-references/workshop-first-v2-2.html) is the proposed design baseline. The next step is a private comparison with the public app. Use the findings to scope the [first roadmap milestone](roadmap.md#1-find-and-explain-a-first-village-world). The four-week public pilot starts only after players repeat the tasks on the improved build and the readiness checks pass.

## What the review found

A walkthrough of the public app in a private browser session used desktop and phone-sized viewports. These observations still need testing with first-time players and a physical phone.

- The first screen showed example seed 2120 with a populated map and **Copy seed** on desktop. The village preset was inside a dropdown, and its selected name was cut off at both widths.
- The default Java 1.21.4 village search returned 5,412 matches from 10,000 seeds. The list showed target coordinates but gave little help choosing between worlds. At phone width the completion message was below the visible search button.
- Seed 2 showed ten village pins. Four centers fell within the requested circle by calculation from the displayed coordinates. The inspector repeated the requirement without reporting the qualifying count.
- Loading a saved session restored its settings. Similar searches had the same generic title, and **Share recipe** reads the current draft even when the map shows a previous result.

## Compare prototypes before implementation

Use the [research notes and observation sheet](design-references/first-search.md) to compare the [public Workshop](https://seedscope-ahc.pages.dev/) with V2.2. Keep earlier alternatives for reference. The walkthrough identified risks, but we do not yet know how often players encounter them.

1. **First attempt.** Distribute first visits across the two interfaces and both device types. Give the [uncoached prompts](#first-visit-study) before pointing out any controls. If someone tries both interfaces, rotate the order and record their second attempt separately.
2. **Controlled comparison.** After the first attempt, use Java 1.21.4, seeds 0–7, three villages within 1,024 blocks of estimated spawn. Compare seeds 2 and 3. Ask what changes when the minimum becomes five and what a friend would receive. Record which actions were unavailable or simulated. V2.2 fixes the version and previews sharing locally. Exclude simulated scan time from performance comparisons.
3. **Decision.** Summarize failures by task and device, with participant counts and examples. Give wrong explanations and incorrect sharing priority over speed. Revise and retest troublesome interactions. Use the findings and the [production inventory](roadmap.md#production-capabilities-to-preserve) to scope the OpenSpec proposal. Revisit the overall layout only if the evidence warrants it.

### V2.2 follow-up checks

Use these scenarios after the uncoached tasks. Keep the expected outcomes with the facilitator.

| Scenario | Evidence to record |
| --- | --- |
| Switch between village and hut goals before scanning. | Can the player distinguish the two examples from completed results? |
| In the 67-match sample, select seed 2 and filter by `3`. | Can they explain why 10 of 67 remain, why seed 2 is still mapped and how to clear the filter? |
| Compare seeds 2 and 3 on a phone. | Can they find Pin, compare 453 and 886 blocks, keep their place and return to the inspector? Record unexpected tab changes. |
| Expand results, inspect a row and restore the map panels on a laptop. | Check whether controls obscure the map, the selected row stays findable and focus returns predictably. |
| Add a condition, run a second search and recover the first. | Can experienced players find the technical controls? Check full custom recipes, quad huts and restoration after reload on the live build. |

## First-visit study

Invite five to eight people new to SeedScope, including new Minecraft players and experienced survival or technical players. Cover desktop and physical phones. Start each session fresh, keep the [guide](usage.md) closed and give one prompt at a time. Keep the success criteria private. Use fresh participants for the repeat where possible and record any prior exposure.

| Player prompt | What to observe |
| --- | --- |
| “What are you looking at? What has happened so far?” | Distinguishes the example from a completed personal search. |
| “Find a world with villages near spawn.” | Identifies the Java version, starts the appropriate search within 60 seconds and notices completion without help. |
| “Pick a world. Why does it qualify?” | Explains the qualifying count, minimum and radius, and recognizes that spawn is estimated. |
| “Look at another world and decide which you prefer.” | Gives a concrete reason and returns to the same place in the list on a phone. |
| “How would you play in this world?” | Finds the seed, identifies the matching Java version and explains how to use the coordinates. |
| “Try another search, then send a friend the first world.” | Recovers the first search without rebuilding it. Predicts which seed and settings a recipient would receive. Verify delivery on the working build. |

Record device, build, first wrong turn, time to start, help given, completion and the player's own explanation. The 60-second target is provisional. Report outcomes by device with participant counts. Investigate recurring failures before widening promotion, especially a mistaken match count or a link to the wrong search.

Also ask where players would enter a seed from a friend. Record the gap now and test direct entry when roadmap item 2 ships. Keep that task and connected-biome searches outside the first launch decision.

## Before inviting a wider audience

- [ ] Repeat the first-visit study. Confirm unaided search, explanation and recovery on both desktop and phone. Resolve any incorrect match explanation or shared result and retest the affected task.
- [ ] Complete the [production capability checks](roadmap.md#production-capabilities-to-preserve) on the release candidate. Test both themes on a laptop and a physical phone. Check touch controls, zoomed text, keyboard navigation, focus after inspection and screen-reader feedback for completion and filtering.
- [ ] Repeat the larger scan on the working build with seeds 0–127. Check the village preset returns 67 matches and the filter scenario above preserves the selected world.
- [ ] Use Java 1.21.4 villages near estimated spawn (seeds 0–7, matches 2 and 3) and double huts near origin (seed 2120). Recheck each on the public build using the [verification guide](verification.md). Record the Java version, seed, coordinates, settings and limitations. Capture the matching Minecraft world in game.
- [ ] Test the planned sharing actions in clean sessions. Inspect seed 2, edit the minimum from three villages to five without rerunning, then check that **Share result** opens the original world and **Share search** loads the edited settings. Verify the technical example independently.
- [ ] Check the feedback route from the app. Ask for the version, recipe, expected result and what happened. Make it easy to report a mismatch.
- [ ] Review the [walkthrough](assets/walkthrough.mp4) and [comparison image](assets/comparison.png) against the updated interface. Refresh outdated footage before posting.

Optional preparation includes a tagged GitHub release with tested downloads, a memorable domain and search-friendly page titles. Decide whether privacy-friendly aggregate analytics would answer a specific question. Keep seeds and recipes out of tracking data. A small pilot can use direct feedback alone.

## Four-week pilot after the readiness check

| Week | Action | What to learn |
| --- | --- | --- |
| 1 | Prepare three reproducible finds. Lead with an in-game image, then show how to repeat the search. Record baseline traffic if available. | Can another player reproduce each find from the post? |
| 2 | Try one seed showcase in r/minecraftseeds. Address early problems before a separate farm-focused post in r/technicalminecraft. | Which players try a search, and where do they get stuck? |
| 3 | Turn the clearest example into a short video. Invite dream-world requests and reproduce a few within supported versions. | Which requests are hard to express with today's controls? |
| 4 | Group reports by frequency and impact. Publish a short follow-up with fixes and remaining limits where allowed. | Expand outreach, revise the examples or pause to fix the main obstacle? |

Check each community's current rules on self-promotion, links and flair. Ask moderators when unclear. Disclose that you maintain SeedScope. Share only where invited or permitted. Consider Minecraft Discord channels for follow-up and Rust or open-source communities for a separate engineering write-up about browser workers and verification.

## Technical post to try after the village showcase

**Can one AFK spot reach both witch huts? Java 1.21.4, seed 2120**

> I maintain SeedScope, a free browser tool for finding Minecraft worlds. On seed 2120, the point at X −96, Z −360 is about 109 blocks horizontally from each hut chunk center. That's a candidate spot to investigate. Farm height and spawning conditions still matter.
>
> To repeat the search, choose Witch Hut ×2 and Origin, set the target radius to 512 and the hut radius to 128, then scan 10,000 seeds starting at 0. Compare 2120 with 2142. What else would you check before building here?

Attach the verified world screenshot and, where allowed, the tested recipe link, [app](https://seedscope-ahc.pages.dev/) and [source](https://github.com/Rinlean/SeedScope). For a general audience, lead with the village example instead. Keep claims within Java 1.21.1 and 1.21.4 until other versions are verified.

## How to judge the pilot

Keep a weekly note with the channel, example, successful reproductions, confusing steps, accuracy reports, requested searches and resulting changes. Track visits separately from completed searches. GitHub stars and clones alone cannot establish player usage. Set numeric targets once there is a baseline.

For a future Codex for Open Source review, retain public release notes, resolved issues, contributor activity and aggregate usage evidence. Leave the existing application alone while it is pending. Recheck [program guidance](https://openai.com/form/codex-for-oss/) before considering another submission.
