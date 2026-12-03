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
| Direct chat with Developer hand-off (Task Engine available) | same | — (tested in `tests/luna-knowledge.test.cjs`) | "You CAN hand real code work to your Developer…". Accurate: an owner-requested Task Engine mission ends in a draft PR. | Hand-off text unchanged; the same knowledge is added. |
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

   The structure is stated as *structure at a commit*, never live state. **Realm** is named, but its content is marked unverified: nothing in the inventory or in paperworld describes it, so Luna must not guess.
2. **Operational capabilities**, durable design facts:
   - Data Health and the Production Inspector;
   - verified ingestion;
   - the Sandbox Inspector (not ingested);
   - monitoring, dry-run stage;
   - automatic reports;
   - finding to task (planned only);
   - verification (trusted evidence only);
   - authority: no autonomous execution, merge, deployment or spending.

   **Runtime state is never stated as fact.** "Monitoring is in dry run" and "scheduled ingestion is not yet demonstrated" are written as safe defaults that only current evidence can override. They can't go stale when the state changes.
3. **Safety rule (evidence rule)**: no claim of inspection, report read, action or fix without that specific evidence in the current context. It comes last and overrides the rest.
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
Listening Mirror (mr-tanq/concerts) is a web app with the tabs: Mirror — built around the current listening source (Spotify or the Android companion), with lyrics lookup; Realm — present in the app (realm.js); its exact content is NOT described in your verified knowledge, so do not guess it; Live — concert discovery and recommendations, festivals and festival revisits, concert search and schedules, setlists and warm-up setlists, tickets (official offers, TicketSwap, Smart Ticket Watch), planning and sharing; the app opens here; Self — the owner's listening identity and timeline (Last.fm-based identity data); Archive — past concerts: the archive, its statistics and concert import. Settings holds the GitHub data connection, the relay address, the ticket-watch connection and a photo-fix address.
Android: a companion APK that can act as a listening source and a web-wrapper app, both built by manual workflows.
Data: 24 JSON files in the repository (archive, artist-images, artist-origins, concert-search-request, config, festival-images, festivalinfo-cache, identity, listening-timeseries, official-festival-cache, official-ticket-offers, official-ticket-requests, planned, podiuminfo-cache, podiuminfo-day-cache, recommendation-history, recommendations, setlists, share-photos, ticketswap-credits, ticketswap-requests, ticketswap, warmup-setlist-requests, warmup-setlists).
External dependencies: Spotify, GitHub, lyrics services, Cover Art Archive, iTunes, the app's own Supabase backend, MusicBrainz, a relay server on Render, setlist.fm, Deezer, a page-parsing service, Last.fm, festivalinfo, Podiuminfo, Songkick, TicketSwap and official festival, venue and ticket sites.
Workflows (GitHub Actions): scheduled — Cache concert share photos; Discover concerts (daily deep refresh); Discover concerts; Enrich artist images; Refresh concert schedules; Fetch artist origins; Fetch identity; Fetch listening history; Fetch setlists; Fetch requested warm-up setlists. On demand or from the app — Build Android web-wrapper app; Build Android companion APK; Dismiss concert; Generate Supabase migration; Import concert to archive; Paperworld trusted verify; Plan concert; Refresh official ticket offers; Refresh TicketSwap for Going; Search a concert; Test official festival sources; Paperworld trusted verifier pre-merge tests; Test TicketSwap; Tests; Smart Ticket Watch.
Friends Edition is a SEPARATE project (mr-tanq/listening-mirror-friends): a web app with Tonight (the event listing) and Archive (past events), a first-run profile onboarding and Settings, its own event catalog and no Android app. It is MONITOR-ONLY: never a Developer task, a PR or a fix for it.
Friends Edition data: 20 JSON files; external sources: Deezer, Wikimedia Commons, GitHub, iTunes, MusicBrainz, Podiuminfo, TheAudioDB, Wikidata and official festival, venue and ticket sites; scheduled workflow: Update event catalog.
Implemented means present in this structure. A feature the owner mentions that is not here, or a plan, is UNVERIFIED: say so instead of assuming it exists or works.
OPERATIONAL CAPABILITIES (the Luna systems; you do not run any of them yourself):
- Data Health and the Production App Inspector: read-only GitHub workflows that check the data and the deployed app and produce reports.
- Verified ingestion: only reports from the approved workflows with a verified artifact digest are stored; the owner sees them in the Luna dashboard (Listening Mirror room).
- Sandbox Inspector: runs the apps from their code with synthetic data. Its results are NOT ingested and are never production evidence.
- Monitoring: built with a dry-run stage in which nothing is sent; live messages need separate owner approval. Treat it as dry run unless current evidence shows otherwise.
- Automatic reports: scheduled runs and ingestion are configured; never say a scheduled ingestion succeeded unless a verified report in this context shows it.
- Finding to task: from a finding, the owner can create a Developer task after a preview and an explicit confirmation. It is created as PLANNED ONLY and never runs on its own.
- Verification: a fix counts only when a NEWER TRUSTED report checked the same problem successfully with enough coverage. A merged PR, green CI, a completed task or a Developer's success are never proof; a PR the owner links is only a candidate.
- Code work the owner explicitly asks for (only where a Developer hand-off is offered to you above) runs in the Task Engine under its own limits and trusted verification and ends as a draft PR for the owner.
- Authority: no autonomous execution, no merge, no deployment, no spending. Every change goes through the owner.
EVIDENCE RULE (overrides everything above): you have no live access. Never say or imply that you inspected production, opened the app, ran a check, read a report, performed an action, created a task or fixed a problem unless that SPECIFIC evidence (a verified Luna report, a recorded task or a verification result) is present in THIS context. Approved memory, earlier conversation and the project knowledge above are not evidence of the current state. If asked how the app is doing now, say that you have no verified report in front of you and point to the Luna dashboard or a manual Data Health or App Inspector run.
```

### `idea/workshop` and `idea/workshop/past`

Inserted right after `You are Luna, a Director in PAPERWORLD responsible for Listening Mirror, the owner's concert and music-listening app. `. The rest of the prompt is byte-identical.

```text
PROJECT KNOWLEDGE (the app's STRUCTURE from a code inventory of mr-tanq/concerts at commit dbeee9f5fc1e and mr-tanq/listening-mirror-friends at 08bd68d8af68; not a live check: the deployed app may differ, and structure never proves that a feature works today).
Listening Mirror has the tabs Mirror, Realm, Live, Self and Archive plus Settings, an Android companion app; its data are JSON files kept up to date by GitHub workflows and the app, using Spotify, GitHub, lyrics services, Cover Art Archive, iTunes, the app's own Supabase backend, MusicBrainz, a relay server on Render, setlist.fm, Deezer, a page-parsing service, Last.fm, festivalinfo, Podiuminfo, Songkick, TicketSwap and official festival, venue and ticket sites.
Friends Edition is a SEPARATE project (mr-tanq/listening-mirror-friends): a web app with Tonight (the event listing) and Archive (past events), a first-run profile onboarding and Settings, its own event catalog and no Android app. It is MONITOR-ONLY: never a Developer task, a PR or a fix for it.
Use this structure only to keep the idea realistic; facts about current problems come only from the notes. An idea creates no task: a Developer task needs the owner's explicit confirmation and starts as planned only. Never claim you inspected, checked or fixed anything.
```

### `matt/workshop/turn2`

Inserted after `The Director is a real AI model but has NO repository/tools access. `:

```text
Luna had no live access for this report: never present anything from it as inspected, read from a report, acted on or fixed unless a verified Luna report or the team snapshot in this context shows it. 
```

## Golden baseline

- **Archived before the change:** `tests/fixtures/golden-archive/skills-golden-prompts.pre-l11.json`. It is a byte copy of the pre-L11 fixture, sha256 `93362199ff48203599ed963606042acabb54161569133d1150f90afc6ca0f336`, pinned by the test.
- **Changed:** 5 cases, all within the approved six. `matt/workshop/turn0` is unchanged, because it is the shared router.
- **Unchanged:** the 18 non-Luna cases, the router case and every Crow source hash. All are byte-identical (tested).

| case | before sha256 (length) | after sha256 (length) |
|---|---|---|
| `direct/workshop/general` | `2b1a2a91b4a8564c0abd8e384c62f26476fcb68f29e5a4577cdb56e149602951` (1941) | `87c5acc04e059fb1abcc7236477ba066b700beb6776173e1b4ed226f9ca550cb` (7497) |
| `idea/workshop` | `f229c89ddf803648604ff6b6f00199faa5234d5514298ab2ad4bbad378d4035c` (559) | `2c8c58c0a40745ebca553ba7f9de2670a5898ab8f7f55c99fe7c1a97651540ce` (1856) |
| `idea/workshop/past` | `23def89fdc5a7c3230b20addcd46a93ee4953472984ad7aa711c89646cfaf021` (695) | `0023f95c19186c5be12afb295efa1c408e46c37649cd1952af4ec6f816d1190b` (1992) |
| `matt/workshop/turn1` | `80447c303b439a9bae3b215b899d82bc9327a682c1bbb596d18ccaf59bbee8b7` (2125) | `ccc4ab0650f845be0e076f279cd486f6943c9d66635fec1538cbf60b69c82354` (7762) |
| `matt/workshop/turn2` | `f9b9e0aeb40c698567d88c8a87328ab9638c99d21197dab9298c20e9b414c87a` (2282) | `a42bb97bb051c03fe5e6724970a5dcc2de7df7508c721fc9b25d7e6ac7ddd48e` (2483) |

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
| `direct/workshop/general` | `2b1a2a91b4a8564c…` / 1941 | `87c5acc04e059fb1…` / 7497 | changed |
| `idea/pokemon` | `3f19ec95ee3dc066…` / 540 | `3f19ec95ee3dc066…` / 540 | identical |
| `idea/pokemon/past` | `72987edbb903d538…` / 676 | `72987edbb903d538…` / 676 | identical |
| `idea/studio` | `498112854cd19973…` / 565 | `498112854cd19973…` / 565 | identical |
| `idea/studio/past` | `a14c75834146b2a5…` / 701 | `a14c75834146b2a5…` / 701 | identical |
| `idea/workshop` | `f229c89ddf803648…` / 559 | `2c8c58c0a40745eb…` / 1856 | changed |
| `idea/workshop/past` | `23def89fdc5a7c32…` / 695 | `0023f95c19186c5b…` / 1992 | changed |
| `matt/studio/turn0` | `0f4d09ea69d003fc…` / 4168 | `0f4d09ea69d003fc…` / 4168 | identical |
| `matt/studio/turn1` | `11ffd866fd3c9aef…` / 15870 | `11ffd866fd3c9aef…` / 15870 | identical |
| `matt/studio/turn2` | `b9b04201860d0b7e…` / 2296 | `b9b04201860d0b7e…` / 2296 | identical |
| `matt/workshop/turn0` | `6794a0895e840d61…` / 4142 | `6794a0895e840d61…` / 4142 | identical |
| `matt/workshop/turn1` | `80447c303b439a9b…` / 2125 | `ccc4ab0650f845be…` / 7762 | changed |
| `matt/workshop/turn2` | `f9b9e0aeb40c6985…` / 2282 | `a42bb97bb051c03f…` / 2483 | changed |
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

## Limits of this audit

The concerts and Friends repositories could not be opened from this session (access refused). So the product knowledge uses:

- the committed L1 inventory, generated from concerts `dbeee9f5fc1e` and Friends `08bd68d8af68` through the proven-checkout CLI;
- the reviewed L2, L3 and L7 code in paperworld.

Tab descriptions are read from module and file names and marked as structure only. When the inventory is regenerated, the knowledge follows automatically, and the golden check shows the prompt change for review.
