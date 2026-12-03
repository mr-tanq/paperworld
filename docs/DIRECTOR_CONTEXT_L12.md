# L12 — Director Context Architecture

Status: **built, not deployed.** This is a behaviour-preserving refactor. No prompt text changes.

## What changed

Before L12, each prompt builder built its prompt as one long string, with branches such as `agentId==='listening-director'?lunaKnowledge('chat'):''`. These were spread over three files:

- `server/director-direct-chat.cjs`
- `server/matt-delegation.cjs`
- `server/initiative-proposals.cjs`

L12 adds one shared module, `server/director-context/`, in two files:

| file | role |
|---|---|
| `composer.cjs` | Concatenates the parts of a prompt. Checks every part against a source registry. Emits a manifest. |
| `recipes.cjs` | One recipe per prompt surface. Each recipe lists its parts in the **exact pre-L12 order** and names the layer of each part. |

The builders keep all their loading code where it was: memory, history, calendar, portfolio, team snapshot, Crow's skills. They now pass the loaded values to a recipe and send the text it returns.

## The 7 layers

Every part of every prompt belongs to exactly one layer:

| layer | sources (registry names) |
|---|---|
| `identity` | `director-identity`, `language-policy`, `matt-identity` |
| `project_knowledge` | `luna-knowledge`, `dave-guide`, `james-guide`, `mike-guide`, `crow-reference-dossier` |
| `approved_memory` | `approved-memory`, `colleague-notes` |
| `trusted_evidence` | `dave-calendar`, `mike-portfolio`, `team-snapshot` |
| `skills` | `crow-context`, `crow-brief-check` |
| `permissions` | `director-permissions`, `director-actions`, `matt-rules` |
| `conversation` | `reply-language`, `task-instructions`, `thread-history`, `own-earlier-work`, `current-request`, `director-report`, `research-request` |

**Order is unchanged.** A layer's parts are not moved together. The old prompts interleave layers; for example, the reply-language line sits between the permissions and Crow's skills. The recipe keeps that order, and the layer is a label on each part. Logical separation without any prompt change.

## Surfaces

| surface | builder | recipe |
|---|---|---|
| `chat` | direct chat, all 6 Directors | `directChat` |
| `delegation` | Matt → Director analysis | `delegation` |
| `matt_summary` | Matt's report to the owner | `mattSummary` |
| `idea` | daily idea (Luna, Joey, Crow) | `idea` |
| `thursday-song` | Crow's Thursday song | `thursdaySong` |
| `weekly-shop` | James' weekly ideas | `weeklyShop` |
| `daily-research` | James' daily research note | `dailyResearch` |

**Not changed:**

- Matt's router (`server/matt-semantic-router.cjs`, golden `matt/*/turn0`).
- The Developer task prompt (`buildTaskPrompt`, still given the plain approved memory).
- Worker, Matt live chat and planner prompts. They are not Director context.

## Enforcement

The composer refuses, before any AI call, with `context_source_denied`:

- a part whose source is not registered for that Director;
- a part whose source is not registered for that surface.

Examples:

- Luna's knowledge in Crow's or Joey's prompt;
- Crow's skills anywhere but Crow;
- Dave's calendar in Mike's chat;
- colleague notes for Dave.

A part whose stated layer differs from its source's layer is refused with `context_layer_mismatch`.

**Matt** is not a Director. He may carry a Director's material only in the summary of that Director's own report (`about`). Today that is only Luna's `matt_summary` evidence rule.

**Private projects (Dave, Mike).** These sources are registered for their own Director and the `chat` surface only:

- `dave-calendar` and `mike-portfolio`;
- `mike-guide`.

`dave-guide` also reaches Dave's delegation, exactly as before (consented Wellbeing route). None of them is registered for Matt or for another Director.

**Colleague notes** are limited to Luna, Crow and Joey. This is the same rule as `loadConsult`.

**Memory isolation** is unchanged and stays in the builders. Examples: the `cross_project_memory_denied` check, and "same project only" dialogue.

## Trusted evidence

The layer exists and holds only the reads that already existed. All are owner-authenticated and private:

- Dave's calendar;
- Mike's portfolio;
- Matt's team snapshot.

**No new retrieval is activated.** The composer has no network, filesystem, clock or AI. Luna's L9 evidence is **not** wired into any prompt; Luna has no evidence part on any surface (tested).

Wiring a new evidence source is a later step, behind its own review.

## Skills

Crow's skills are still selected only by `server/crow/crow-context.cjs`. It is unchanged, along with:

- the router;
- the policy;
- the fail-closed fallback;
- `PAPERWORLD_SKILLS_ENGINE=off`.

The composer does not import the Skills Engine.

A recipe receives the `crow` object the builder already computed. It places `crow.text` and copies Crow's manifest (name, version, content sha, source; engine on/off) into the context manifest. The Outcome Ledger gets the same `crow` object and the same prompt as before (tested on the live chat path).

## Manifest (internal testing)

`composeContext()` returns `{text, manifest}`. The manifest is deterministic and contains:

- `version`, `directorId`, `surface`, `project`, total `bytes`;
- per layer: its part count and bytes;
- per part (prompt order): layer, source, bytes, `private`;
- `sha256`, for public parts only (committed code text);
- Crow's skill manifest, when present.

**Private parts** carry their length only, never a hash or any text. These are:

- memory and colleague notes;
- history, the request and the Director report;
- own earlier work and the research request;
- the dossier, calendar, portfolio and team snapshot.

The manifest is not sent anywhere and not stored. The builders use only `.text`.

## How "byte-identical" is proven

1. **Golden:** `node scripts/skills-golden.cjs --check` passes with the engine on and off. The 24 post-L11 cases are unchanged.
   - The fixture was **not** refreshed. Its file sha256 is pinned in `tests/director-context.test.cjs`.
2. **Oracle:** `tests/golden/pre-l12-prompts.cjs` is the pre-L12 builder code, copied by script from `origin/main` (1c7c878).
   - The test compares the recipes with it over hundreds of input combinations, with the engine on and off.
   - This includes paths the golden cases never reach: delegation-capable chat, English replies, colleague notes, every calendar state, empty and full portfolios, empty histories, long notes (truncation).
3. **Source-location tests:** the existing tests that pinned where a prompt piece lived (Crow, Dave, James) now point at `recipes.cjs`. They keep the same guarantees.

## Untouched

L8 guards, L9.1 verification, Friends monitor-only, the pipeline and the dry run. None of their files is changed, and the composer references none of them (tested).

There is no SQL change, Edge Function change, schedule, secret or AI call.

## Files

**New:**

- `server/director-context/composer.cjs`
- `server/director-context/recipes.cjs`
- `tests/director-context.test.cjs`
- `tests/golden/pre-l12-prompts.cjs`
- this document

**Changed:**

- the three builders;
- `server/mike-markets-guide.cjs` (`guideBlock()` split out, `forMike()` the same bytes);
- 4 source-location tests;
- the CI workflow list.
