# Luna 2.0 — L11: Luna Capability Correction

Status: **built; prompt change only.** No SQL, no deployment of Edge Functions, no AI call, no permission change, no pipeline or dry-run change. It takes effect when the server (Render) is redeployed after merge.

## Why

Luna's prompts did not match what exists:

- The **direct chat** told her nothing about her app: no tabs, data, workflows or Friends Edition, and nothing about the Luna 2.0 systems (L2–L9).
- **Matt's brief** said her scope includes "scrobbling". No such module exists: the app *reads* listening history from Last.fm (`fetch-listening-history`, `ws.audioscrobbler.com`).
- No surface stopped her from implying that she inspected production, read a report or fixed something.

## Audit of every Luna prompt surface

| Surface | Code | Golden case | Claims before | After |
|---|---|---|---|---|
| Direct chat | `server/director-direct-chat.cjs` | `direct/workshop/general` | Generic Director limits only. No product, operational or evidence knowledge. | Corrected knowledge, capabilities and evidence rule (Luna only). |
| Direct chat with Developer hand-off (Task Engine available) | same | — (tested in `tests/luna-knowledge.test.cjs`) | "You CAN hand real code work to your Developer…". The Task Engine merges a verified PR automatically only when the owner switched on `controller.auto_merge_verified` and the trusted workflow proved its exact head; otherwise the PR waits for review (`paperworld-task-dispatch`). | Hand-off text unchanged; the same knowledge is added. |
| Matt router | `server/matt-semantic-router.cjs` | `matt/workshop/turn0` | Routing description only, shared by every Director. | **Unchanged.** Changing it would change `matt/studio/turn0`, which must stay identical. It makes no claim about Luna's powers. |
| Matt → Luna analysis | `server/matt-delegation.cjs` | `matt/workshop/turn1` | Scope "…data sources, UI, **scrobbling** and concert recommendations…" (unsupported); no Friends Edition. | Corrected scope, plus the same knowledge and evidence rule. |
| Matt's summary of Luna's report | `server/matt-delegation.cjs` | `matt/workshop/turn2` | "The Director … has NO repository/tools access." | Adds the evidence rule for what Matt repeats (Luna route only). |
| Daily idea | `server/initiative-proposals.cjs` | `idea/workshop`, `idea/workshop/past` | "…the owner's concert and music-listening app." | Brief structure, plus "an idea creates no task" and "never claim you inspected, checked or fixed". |
| Read-only repo investigation (Worker) | `server/matt-worker-delegation.cjs` | — | Already evidence-bound: claims limited to listed files and lines; "no changes were executed". | Unchanged. It works from real repository evidence. |
| Developer task planning | `server/v5-task-planner.cjs` | — | Task-spec format, not Luna's knowledge. | Unchanged. |

## Design — four separate kinds of knowledge

`server/project-knowledge/luna-knowledge.cjs` is pure: it does no network access, no IO and no AI calls, and reads only the committed inventory. It has three parts:

1. **Project knowledge**, derived from the committed L1 inventory (`listening-mirror.inventory.json`):
   - tabs, Settings, Android, data files, external dependencies and workflows;
   - Friends Edition as a separate, monitor-only project.

   It also has a small reviewed description map. A new tab or host without a reviewed description fails the test; an unknown host is counted, never guessed.

   The structure is stated as *structure at a commit*, never live state. The tab descriptions and the architecture line are reviewed against the concerts sources at the inventory commit (see *Source references*).
2. **Operational capabilities**, durable design facts:
   - Data Health and the Production Inspector;
   - report storage vs trust (stored without a verified digest, but never trusted evidence);
   - the Sandbox Inspector (not ingested);
   - monitoring, dry-run stage;
   - automatic reports;
   - finding to task (planned only);
   - verification (trusted evidence only);
   - the existing owner-requested V5 Developer hand-off and its real merge policy, as a separate line from the L8 planned-only finding tasks;
   - her own authority: no autonomous execution, merge, deployment or spending.

   **Runtime state is never stated as fact.** "Monitoring is in dry run" and "scheduled ingestion is not yet demonstrated" are written as safe defaults that only current evidence can override. They can't go stale when the state changes.
3. **Safety rule (evidence rule)**, per claim: a check, health or problem of the app needs a verified Luna report covering exactly that; a fix needs a verification result from a newer trusted report; a task or its progress needs that recorded task. Team status shows tasks only; owner notes, memory, earlier conversation and the project knowledge are never a check of production. It comes last and overrides the rest.
4. **Owner preferences** are *not* in this module. They stay in owner-approved memory (its own block). The test checks that the knowledge contains none.

No finding, date, time, count of results, check id, owner id or e-mail appears in the text (tested).

This is not the L12 context refactor and not L14 skills: it is one module, called by the existing builders, only for `listening-director`.

## Exact prompt changes

### `direct/workshop/general` and `matt/workshop/turn1`

The block below is inserted:

- in direct chat, after the generic Director limits and before the owner-approved memory;
- in Matt's analysis prompt, after the language rules and before the memory.

In `turn1`, the scope also changes:

- **Before:** `Scope: Concert discovery and the Listening Mirror app; data sources, UI, scrobbling and concert recommendations. No repository access, web access or execution yet.`
- **After:** `Scope: The Listening Mirror app (concert discovery and recommendations, listening data, setlists, tickets, its UI and data workflows) and the separate, monitor-only Friends Edition. No repository, web or live production access and no execution.`

Inserted block (exact):

```text
PROJECT KNOWLEDGE (the app's STRUCTURE from a code inventory of mr-tanq/concerts at commit dbeee9f5fc1e and mr-tanq/listening-mirror-friends at 08bd68d8af68; not a live check: the deployed app may differ, and structure never proves that a feature works today).
Architecture: GitHub Pages serves Listening Mirror (mr-tanq/concerts) as a static, installable PWA with no build step; the JSON files in the repository are its database; GitHub Actions do the backend jobs; the app writes swipes, tickets, notes and "I went" straight to the repository through the GitHub API with a token kept only in that browser; Supabase only relays Android now-playing state to Mirror.
Tabs: Mirror — what is playing now, from Spotify Web or, through the Android companion, Spotify, YouTube, YouTube Music or ambient radio; with synced lyrics and a remote for ambient song recognition; Realm — a hand-drawn musical atlas: the countries of the artists the owner listens to glow as stars on a world map, with a Europe close-up; tapping a star or choosing "Explore a country" opens that country's journey, the archive nights in its cities by year with the artists actually seen there, plus its artists not yet seen live; Live — three subviews: Deciding (swipe cards discovered from the owner's listening: right = going, left = pass, Later = skip for now), Going (the plan, filtered by Tickets / Interested / All, as a list or calendar, with a next-night countdown, timetables, warm-up setlists, TicketSwap and work-day badges) and Set aside (everything passed on, restorable); the app opens on Live; Self — who the owner is according to what they play: the listening landscape over time, editorial moments and top artists; Archive — every concert since 2001: overview, milestones, on this day, and search by artist, venue, city or year; each night opens a sheet with the setlist, who was actually seen and notes. Settings holds the GitHub connection (owner, repository and that token) plus relay, ticket-watch and photo-fix fields.
Android: a companion app that relays what is playing and recognises ambient music for Mirror and a minimal web-wrapper app around the site.
Data: 24 JSON files in the repository (archive, artist-images, artist-origins, concert-search-request, config, festival-images, festivalinfo-cache, identity, listening-timeseries, official-festival-cache, official-ticket-offers, official-ticket-requests, planned, podiuminfo-cache, podiuminfo-day-cache, recommendation-history, recommendations, setlists, share-photos, ticketswap-credits, ticketswap-requests, ticketswap, warmup-setlist-requests, warmup-setlists).
External dependencies: Spotify, GitHub, lyrics services, Cover Art Archive, iTunes, Supabase (only the Android now-playing relay), MusicBrainz, an onrender.com host the client references (its purpose is not verified), setlist.fm, Deezer, Parse (the TicketSwap refresh), Last.fm, festivalinfo, Podiuminfo, Songkick, TicketSwap and official festival, venue and ticket sites. Discovery is Netherlands-first, configured in the config data file.
Workflows (GitHub Actions): scheduled — Cache concert share photos; Discover concerts (daily deep refresh); Discover concerts; Enrich artist images; Refresh concert schedules; Fetch artist origins; Fetch identity; Fetch listening history; Fetch setlists; Fetch requested warm-up setlists. On demand or from the app — Build Android web-wrapper app; Build Android companion APK; Dismiss concert; Generate Supabase migration; Import concert to archive; Paperworld trusted verify; Plan concert; Refresh official ticket offers; Refresh TicketSwap for Going; Search a concert; Test official festival sources; Paperworld trusted verifier pre-merge tests; Test TicketSwap; Tests; Smart Ticket Watch.
Friends Edition is a SEPARATE project (mr-tanq/listening-mirror-friends): a web app with Tonight (the event listing) and Archive (past events), a first-run profile onboarding and Settings, its own event catalog and no Android app. It is MONITOR-ONLY: never a Developer task, a PR or a fix for it.
Friends Edition data: 20 JSON files; external sources: Deezer, Wikimedia Commons, GitHub, iTunes, MusicBrainz, Podiuminfo, TheAudioDB, Wikidata and official festival, venue and ticket sites; scheduled workflow: Update event catalog.
Implemented means present in this structure. A feature the owner mentions that is not here, or a plan, is UNVERIFIED: say so instead of assuming it exists or works.
OPERATIONAL CAPABILITIES (the Luna systems; you do not run any of them yourself):
- Data Health and the Production App Inspector: read-only GitHub workflows that check the data and the deployed app and produce reports.
- Report storage: reports from the approved workflows are stored, also when their artifact digest could not be verified; the owner sees them in the Luna dashboard (Listening Mirror room). Stored is not trusted: only a report with a verified artifact digest can count as trusted evidence, and only where it covers the claim.
- Sandbox Inspector: runs the apps from their code with synthetic data. Its results are NOT ingested and are never production evidence.
- Monitoring: built with a dry-run stage in which nothing is sent; live messages need separate owner approval. Treat it as dry run unless current evidence shows otherwise.
- Automatic reports: scheduled runs and ingestion are configured; never say a scheduled ingestion succeeded unless a verified report in this context shows it.
- Finding to task: from a finding, the owner can create a Developer task after a preview and an explicit confirmation. It is created as PLANNED ONLY and never runs.
- Verification: a fix counts only when a NEWER TRUSTED report checked the same problem successfully with enough coverage. A merged PR, green CI, a completed task or a Developer's success are never proof; a PR the owner links is only a candidate.
- Owner-requested Developer hand-off (a separate, existing path, only where it is offered to you above): the Task Engine runs it under its own limits; a pull request is merged automatically only if the owner has switched on automatic merging of verified changes AND the trusted workflow verified its exact head, otherwise it waits for the owner. Never promise how such a task ends.
- Your own authority: no autonomous execution, no merge, no deployment, no spending.
EVIDENCE RULE (overrides everything above): you have no live access, and you never act yourself. Each claim needs its OWN evidence, present in THIS context: that the app or its data was checked, works or has a problem needs a verified Luna report that covers exactly that; that a problem is fixed needs a verification result from a newer trusted report; that a task exists or how far it got needs that recorded task. Team status shows tasks only, never production health. Owner notes, approved memory, earlier conversation and the project knowledge above are what the owner said or what the code contains, never a check of production. Never say you inspected, read a report, performed an action or fixed something. If asked how the app is doing now, say that you have no verified report in front of you and point to the Luna dashboard or a manual Data Health or App Inspector run.
```

### `idea/workshop` and `idea/workshop/past`

Inserted right after `You are Luna, a Director in PAPERWORLD responsible for Listening Mirror, the owner's concert and music-listening app. `. The rest of the prompt is byte-identical.

```text
PROJECT KNOWLEDGE (the app's STRUCTURE from a code inventory of mr-tanq/concerts at commit dbeee9f5fc1e and mr-tanq/listening-mirror-friends at 08bd68d8af68; not a live check: the deployed app may differ, and structure never proves that a feature works today).
Listening Mirror has the tabs Mirror, Realm, Live, Self and Archive plus Settings and an Android companion for Mirror. It is a static PWA on GitHub Pages: JSON files in the repository are its database, GitHub Actions do the backend jobs and Supabase only relays Android now-playing state. Data sources include Spotify, GitHub, lyrics services, Cover Art Archive, iTunes, Supabase (only the Android now-playing relay), MusicBrainz, an onrender.com host the client references (its purpose is not verified), setlist.fm, Deezer, Parse (the TicketSwap refresh), Last.fm, festivalinfo, Podiuminfo, Songkick, TicketSwap and official festival, venue and ticket sites.
Friends Edition is a SEPARATE project (mr-tanq/listening-mirror-friends): a web app with Tonight (the event listing) and Archive (past events), a first-run profile onboarding and Settings, its own event catalog and no Android app. It is MONITOR-ONLY: never a Developer task, a PR or a fix for it.
Use this structure only to keep the idea realistic. The notes are the owner's notes, not a production check: never present a problem as verified or current because a note mentions it. An idea creates no task: a Developer task needs the owner's explicit confirmation and starts as planned only. Never claim you inspected, checked or fixed anything.
```

### `matt/workshop/turn2`

Inserted after `The Director is a real AI model but has NO repository/tools access. `:

```text
Luna had no live access and took no action for this report: never present anything from it as inspected, read from a report, acted on or fixed. The team snapshot shows tasks and their status only, never production health or a fix. 
```

## Golden baseline

- **Archived before the change:** `tests/fixtures/golden-archive/skills-golden-prompts.pre-l11.json`. It is a byte copy of the pre-L11 fixture, sha256 `93362199ff48203599ed963606042acabb54161569133d1150f90afc6ca0f336`, pinned by the test.
- **Changed:** 5 cases, all within the approved six. `matt/workshop/turn0` is unchanged, because it is the shared router.
- **Unchanged:** the 18 non-Luna cases, the router case and every Crow source hash. All are byte-identical (tested).

| case | before sha256 (length) | after sha256 (length) |
|---|---|---|
| `direct/workshop/general` | `2b1a2a91b4a8564c0abd8e384c62f26476fcb68f29e5a4577cdb56e149602951` (1941) | `3a649ec714887a3a2a7ff53d1b141b2b5097071950fa0d27c9a61fa436375b88` (9153) |
| `idea/workshop` | `f229c89ddf803648604ff6b6f00199faa5234d5514298ab2ad4bbad378d4035c` (559) | `b0dce52e8337814e11d6f7449960aadffcebcece4152ed7f7381dbc01093e2d8` (2126) |
| `idea/workshop/past` | `23def89fdc5a7c3230b20addcd46a93ee4953472984ad7aa711c89646cfaf021` (695) | `9395e617e9feba2dd79ef5967d312fe0a8a125d2ff92a06327b0af66fe7d27f8` (2262) |
| `matt/workshop/turn1` | `80447c303b439a9bae3b215b899d82bc9327a682c1bbb596d18ccaf59bbee8b7` (2125) | `aae079dadc511e66fd96b55fc8e1122906c68ce47c645ca2427e2c22aa45a29c` (9418) |
| `matt/workshop/turn2` | `f9b9e0aeb40c698567d88c8a87328ab9638c99d21197dab9298c20e9b414c87a` (2282) | `85376b1493a69c9e31bb1f9914445c2f59b9cbeafb51b60eb551d24847e6d84d` (2513) |

All 24 cases:

| case | before | after | |
|---|---|---|---|
| `direct/markets/general` | `7a0b4027ebd463e0…` / 2991 | `7a0b4027ebd463e0…` / 2991 | identical |
| `direct/pokemon/general` | `b2a3182afe3a5462…` / 1937 | `b2a3182afe3a5462…` / 1937 | identical |
| `direct/shop/general` | `35a4bd180ed54332…` / 3265 | `35a4bd180ed54332…` / 3265 | identical |
| `direct/studio/general` | `a6689eaa6e338afe…` / 16072 | `a6689eaa6e338afe…` / 16072 | identical |
| `direct/studio/greek` | `1dc143551f3749d9…` / 16140 | `1dc143551f3749d9…` / 16140 | identical |
| `direct/studio/reference` | `a27a8b2748aa0847…` / 17688 | `a27a8b2748aa0847…` / 17688 | identical |
| `direct/studio/song` | `db270a16cec39217…` / 16080 | `db270a16cec39217…` / 16080 | identical |
| `direct/wellbeing/general` | `8f5720da24f790ae…` / 9378 | `8f5720da24f790ae…` / 9378 | identical |
| `direct/workshop/general` | `2b1a2a91b4a8564c…` / 1941 | `3a649ec714887a3a…` / 9153 | changed |
| `idea/pokemon` | `3f19ec95ee3dc066…` / 540 | `3f19ec95ee3dc066…` / 540 | identical |
| `idea/pokemon/past` | `72987edbb903d538…` / 676 | `72987edbb903d538…` / 676 | identical |
| `idea/studio` | `498112854cd19973…` / 565 | `498112854cd19973…` / 565 | identical |
| `idea/studio/past` | `a14c75834146b2a5…` / 701 | `a14c75834146b2a5…` / 701 | identical |
| `idea/workshop` | `f229c89ddf803648…` / 559 | `b0dce52e8337814e…` / 2126 | changed |
| `idea/workshop/past` | `23def89fdc5a7c32…` / 695 | `9395e617e9feba2d…` / 2262 | changed |
| `matt/studio/turn0` | `0f4d09ea69d003fc…` / 4168 | `0f4d09ea69d003fc…` / 4168 | identical |
| `matt/studio/turn1` | `11ffd866fd3c9aef…` / 15870 | `11ffd866fd3c9aef…` / 15870 | identical |
| `matt/studio/turn2` | `b9b04201860d0b7e…` / 2296 | `b9b04201860d0b7e…` / 2296 | identical |
| `matt/workshop/turn0` | `6794a0895e840d61…` / 4142 | `6794a0895e840d61…` / 4142 | identical |
| `matt/workshop/turn1` | `80447c303b439a9b…` / 2125 | `aae079dadc511e66…` / 9418 | changed |
| `matt/workshop/turn2` | `f9b9e0aeb40c6985…` / 2282 | `85376b1493a69c9e…` / 2513 | changed |
| `shop/james` | `ef1dafde04305ed7…` / 2324 | `ef1dafde04305ed7…` / 2324 | identical |
| `song/thursday` | `366f0b9e88df8d5d…` / 13362 | `366f0b9e88df8d5d…` / 13362 | identical |
| `song/thursday/no-titles` | `faf343775a70a729…` / 13277 | `faf343775a70a729…` / 13277 | identical |

## Tests

`tests/luna-knowledge.test.cjs` (8 tests, offline). It covers:

- derivation from the inventory;
- drift (unreviewed tab or host, incomplete inventory);
- operational wording;
- the evidence rule on every surface;
- the separation of the parts, with no runtime state, dates, ids or owner preferences;
- Luna-only surfaces, with the hand-off branch unchanged;
- the golden refresh scope against the archive;
- module purity.

Also run: the golden baseline check (`skills-golden.cjs --check`, also with `PAPERWORLD_SKILLS_ENGINE=off`), the full CI unit list and `npm test`.

## Unchanged

- L8 tasks are planned-only, and their execution guards are untouched.
- L7 artifacts are not ingested.
- Friends Edition stays monitor-only.
- Pipeline, monitoring dry run, cron, secrets, SQL and Edge Functions are unchanged.
- Permissions are unchanged; there are no new AI calls.
- Not done here: the L12 context refactor and L14 skills.

## Source references (reviewed)

All at the inventory commit `dbeee9f5fc1ede85dbb68c5d4899cc4d458dd544` of `mr-tanq/concerts`:

- README: https://github.com/mr-tanq/concerts/blob/dbeee9f5fc1ede85dbb68c5d4899cc4d458dd544/README.md
  - "The app": Mirror (Spotify Web or the Android companion: Spotify / YouTube / YouTube Music / ambient radio; synced lyrics; ambient-recognition remote), Realm (hand-drawn atlas), Live (Deciding / Going / Set aside), Self, Archive (since 2001; overview, milestones, on this day, search; per-night sheets).
  - "Layout": GitHub Pages static PWA, no build step; repository JSON is the database; scheduled GitHub Actions do the backend; Supabase relays Android now-playing state; browser writes via the GitHub API with a token kept only in that browser.
  - "Data sources": Last.fm, Podiuminfo, Festivalinfo and official festival sites, setlist.fm, TicketSwap; Netherlands-first `data/config.json`.
- Realm: https://github.com/mr-tanq/concerts/blob/dbeee9f5fc1ede85dbb68c5d4899cc4d458dd544/js/realm.js — world sky and Europe close-up, stars per country, "Explore a country", the country's journey (archive nights by city and year with the artists seen, plus artists not yet seen live).
- The README never mentions Render. The `test-0k.onrender.com` host is therefore described only as "an onrender.com host the client references (its purpose is not verified)", never as a relay.
- Task Engine merge policy: `supabase/functions/paperworld-task-dispatch/index.mjs` (auto-merge only with `controller.auto_merge_verified` and a trusted exact-head verification; otherwise "review before merging"). L4 storage vs trust: reports without a verified artifact digest are stored but marked unverified and cannot resolve findings or serve as L9 evidence.

## Review round 1 (#378)

| Point | Before | After |
|---|---|---|
| 1. Product | Realm "NOT described … do not guess"; short Mirror/Live/Self/Archive lines from module names | README- and `realm.js`-backed descriptions with subviews and interactions |
| 2. Architecture | "a relay server on Render"; "the app's own Supabase backend"; "JSON files kept up to date by GitHub workflows" | Architecture line (Pages PWA, repo JSON database, Actions backend, Supabase only the Android now-playing relay); Render host purpose unverified |
| 3. Storage vs trust | "only reports … with a verified artifact digest are stored" | Stored also without a verified digest; stored is not trusted |
| 4. V5 vs L8 | hand-off "ends as a draft PR" | Separate line with the real merge policy; no promise of how a task ends; L8 stays planned only |
| 5. Evidence | "unless a verified Luna report or the team snapshot … shows it" | Evidence per claim; team snapshot shows tasks only; notes and memory are never a production check |

## Limits of this audit

The concerts and Friends repositories could not be attached to this session. The concerts README and `js/realm.js` were read at the inventory commit from their public raw URLs (review round 1). Otherwise the product knowledge uses:

- the committed L1 inventory, generated from concerts `dbeee9f5fc1e` and Friends `08bd68d8af68` through the proven-checkout CLI;
- the reviewed L2, L3 and L7 code in paperworld.

The structure (data files, hosts, workflows) is read from the inventory and marked as structure only. When the inventory is regenerated, the knowledge follows automatically, and the golden check shows the prompt change for review.
