# Paperworld Shared Autonomy V1

Status: roadmap approved and extended (owner decision, December 2026).
- **A0** is implemented and merged (PR #384, hotfix PR #385). Its production rollout is **verified** (2026-12-04): see
  "A0 production acceptance" below.
- **A1** is approved, with a PR-by-PR plan in [`SHARED_AUTONOMY_A1_PLAN.md`](SHARED_AUTONOMY_A1_PLAN.md). Current
  production status (December 2026): A1.1–A1.7 are installed or deployed (live acceptance of A1.6 and A1.7 pending);
  **A1.8** (authority cut-over) is **installed and inactive** (activation is a separate owner decision once the A1.8 activation prerequisites hold, including a review of the open
  legacy missions (`paperworld_authority_legacy_open_v1`); it does not wait for them to drain); registry consumers **A1.R1** (deployed) and **A1.R2** (**installed and verified in production**) are done.
  **A1.9** (remove the legacy fallback) is planned; it requires the legacy drain or the owner's explicit cancellation
  of the remaining legacy rows. The stage table below has the details.
- Every later stage is design only.

**Goal.** Shared autonomy across every Director, Worker, project and feature. The owner talks to Matt, describes
outcomes and receives verified results. Work the owner has already authorised runs without special phrases or
repeated confirmations. Every write stays bounded, verified and reversible.

**Ultimate acceptance milestone.** The owner asks Matt to create a new Director or to improve Paperworld. The
system then performs all authorised development, testing and execution internally, and the owner never has to
coordinate Claude Code, Codex or ChatGPT by hand.

**One engine.** Everything reuses the existing infrastructure. No stage adds a parallel execution engine.
- The V5 Mission Engine:
  - missions, steps, effects and leases (`paperworld_autonomous_*_v5`);
  - `paperworld_v5_plan_task` and `paperworld_v5_queue_task`;
  - the `paperworld-task-dispatch` Edge Function;
  - the trusted verification workflow;
  - the existing budgets and the sha-guarded merge rules.
- The Skills infrastructure.
- The Outcome Ledger.

**Continuous improvement** is an architectural property, not a stage or an engine. Directors (Alex included) find
weaknesses through A2 discovery. They fix them through the A3 loop, under the same authority, verification, budgets
and kernel rules as any other work.

## Architectural principle: Shared Infrastructure, Specialized Directors (owner decision, December 2026)

Every Director runs on the **same** infrastructure; what makes a Director special is its registry entry, capabilities,
skills, knowledge and project, never a private engine. A Director-specific need is met by extending a shared component,
not by adding a parallel one. Planning only: nothing in this section is implemented yet, and it changes no security
boundary, cut-over prerequisite, budget or permission.

### 1. Universal Autonomous Project Engine (A3)

- **One reusable project engine** for all current and future Directors, for coding and non-coding projects alike.
- **What it supports:** durable roadmaps, milestones, backlogs and dependencies; bounded standing authorisation;
  autonomous selection of the next task; delegation to Workers; trusted verification; recovery (the existing retry,
  redo and `needs_you`).
- **The owner approves the roadmap and its boundaries, not every task.** Each approved roadmap stage carries its own
  Authority Contract (capabilities, paths, budgets, merge and deploy rules). Tasks inside it run under that standing
  authorisation; anything outside it (a wider path, a new capability, more budget, a kernel change) goes back to the
  owner. A later stage never widens what the owner approved for an earlier one.
- **Built from what exists, no second engine:**
  - the V5 Mission Engine (missions, steps, effects, leases, `paperworld_v5_plan_task` / `paperworld_v5_queue_task`,
    the dispatcher, the trusted verification workflow, budgets, sha-guarded merge rules) executes every task;
  - Authority Contracts v2 and the A1.8 cut-over decide and enforce what each task may do;
  - the Capability Registry (A1.1, SQL A1.3, consumers A1.R*) says which Director may do what on which project;
  - Director Memory and the Skills infrastructure supply context and method.
  The new part is a thin, durable project layer (roadmap, milestones, backlog, dependencies, progress) that creates
  ordinary missions; it never runs work itself.
- **Acceptance benchmarks, not special cases:**
  - **Pokémon Echoes full-game development** (Joey): a multi-milestone coding project carried through many verified
    PRs;
  - **Listening Mirror Reflections** (Luna): discovery → design → phased implementation with owner checkpoints (see
    the Reflections benchmarks under A2 and A3).
  Both must pass on the same generic engine. No code path may branch on these projects or their Directors; project
  facts come from the registry.

### 2. Universal Skills & Evolution (requirement, gradual)

- The existing Skills Engine, Outcome Ledger, Skill Passport and Evolution Engine (Luna Intelligence L13–L17, Crow's
  Skills V1/V1.1) are extended **gradually** to every Director.
- **Shared and specialised skills:** a shared skill (for example planning, evidence citation, report writing) is
  written once and selected by any Director; a specialised skill belongs to one Director or project.
- **Preserved as they are:** deterministic skill selection, deterministic validators and evaluation, owner approval
  gates for every skill change (no automatic skill modification), and privacy boundaries (Dave's and Mike's private
  data never enter shared skills, evaluations or the public repository).
- **Not a prerequisite for A3.** The project engine works with the skills each Director has today; adoption proceeds
  Director by Director, each behind its own owner decision.

### 3. Keep implementation focused

Order of work:
1. **Complete the Authority System and the Registry prerequisites:** A1.R2 is done (installed and verified in
   production); remaining:
   - the owner's A1.8 activation, once its prerequisites hold (`paperworld_authority_cutover_prerequisites_v1()` returns
     `{}`, contracts flag verified, A1.7 live acceptance passed, the open legacy missions reviewed, the behaviour change
     accepted; see `SHARED_AUTONOMY_A1_PLAN.md`, *A1.8 activation prerequisites*);
   - A1.9, after the legacy drain or the owner's explicit cancellation of the remaining legacy rows;
   - the remaining A1.R* consumers needed by the steps below.
2. **Protected Kernel (K) and Alex-lite (AL).**
3. **A2 Evidence Discovery and the A3 Autonomous Project Engine**, proven end to end on the two benchmarks.

Rules:
- **Real end-to-end autonomous project development comes before more infrastructure.** A component is built when a
  benchmark step needs it, not in advance.
- **Deferred until needed:** advanced dashboards, the Director Factory (F), the Creative Studio, and full Skills and
  Evolution adoption across all Directors.
- **Avoid overengineering:** no duplicate engines, no abstractions without a second real consumer; prefer extending
  an existing component (Mission Engine, contracts, registry, memory, skills) over adding a new one.

| Step | Stage | Name | Depends on | Status |
|---|---|---|---|---|
| 1 | A0 | Stabilisation and hardening of PR #384 | #383, L18 | merged; rollout verified |
| 2 | A1 | Shared Authority Contract and incremental Director Registry | A0 rollout verified | A1.1–A1.3.1 applied; A1.4 and A1.5 deployed, both A1 flags on, production read-only benchmark passed; Self structured-proposal hotfix (#392) deployed and the Self benchmark passed; A1.6 (routines write v2) merged (#393) and installed, first scheduled routine acceptance pending; A1.7 (CI initiatives, Luna finding tasks, owner drafts write v2) merged (#394) and deployed, live acceptance pending; A1.8 (authority cut-over) installed in production and inactive by design, activation pending its prerequisites (including a review of the open legacy missions) and the owner's decision; A1.9 planned (after the legacy drain or explicit cancellation); registry consumers: A1.R1 (engine project lists) merged (#396) and deployed, A1.R2 (SQL plan check) merged (#397), installed and verified in production; A1.R3 (server chat/delegation registry views) merged (#399) and deployed; A1.R4 (browser Director lists) merged (#400) and deployed; A1.R5 (SQL Director CHECKs to registry foreign keys, one table per PR) table 1 (`paperworld_skill_runs_v1`) merged (#401) and installed; A1.R6 table 2 (`paperworld_skill_analysis_v1`) merged (#402) and installed; A1.R7 table 3 (`paperworld_skill_proposals_v1`) merged (#403) and installed; A1.R8 table 4 (`paperworld_skill_evolution_v1`) merged (#404), last recorded as not applied |
| 3 | K | Protected Kernel and independent trusted verification | A1 | design only |
| 4 | AL | Alex-lite: Paperworld as the third V5 coding project, PR-only at first | A1, K | design only |
| 5 | A2+A3 | Bounded Evidence Discovery and the Universal Autonomous Project Engine (benchmarks: Pokémon Echoes full game, Listening Mirror Reflections) | A1, K (AL as consumer) | design only |
| 6 | D | Trusted deployment, health checks and rollback | K, A3 | design only |
| 7 | F | Director Factory and village-wide capability integration (formerly A4) | A1 registry, A3, D | design only |

### Owner decisions on the extended vision

1. **Alex-lite comes early.** It starts right after the shared authority contract (A1) and the protected kernel (K)
   are in place. Alex is introduced as a capability first: Paperworld becomes a V5 coding project. The character and
   workshop come later and never block function.
2. **Manual merge is a starting point, not a permanent limit.**
   - Alex-lite starts with the owner approving every merge.
   - Low-risk work that is independently verified and within standing authorisation may later merge under the
     owner's standing policy (A3), as it can for Luna and Joey today with the auto-merge switch.
3. **Kernel changes always need independent review and explicit owner approval.** This includes changes Alex
   proposes. No standing policy ever covers them.
4. **The Director Factory does not replace capability integration.** Crow, Dave, James and Mike still get their
   real capabilities (Suno, training, shop, markets) as separate, owner-authorised integration work.
5. **The Director registry is migrated step by step.**
   - Hard-coded Director lists are about 70 files across `server/`, `js/`, `supabase/`, `scripts/` and 17 SQL
     files.
   - They move to the registry a few consumers per PR, never in one large refactor.
   - A ratchet test stops new hard-coded lists from appearing.
6. **Existing behaviour is preserved.** Joey's and Luna's behaviour is kept byte-for-byte where goldens exist. The
   V5 engine, Skills and Outcome Ledger are reused.
7. **No new subscriptions and no unapproved spending.**
8. **External platform features are verified before they are relied on.** This covers GitHub rulesets,
   environments, credentials and the Copilot plan. See *Verified platform facts* below.
9. **Characters and workshops stay part of Paperworld's identity,** but creating them is optional and asynchronous
   to creating a Director.

### Verified platform facts (read-only checks, December 2026)

| Fact | Evidence | Consequence |
|---|---|---|
| `mr-tanq/paperworld` is **public** | `GET /repos` | Rulesets and environments are available on the free plan. Issues, PRs and specs Alex writes are public, so private data and evaluations stay in Supabase only |
| `main` has **no branch protection, no rulesets, no CODEOWNERS** | `GET …/branches/main/protection` → 404, `GET …/rulesets` → `[]`, CODEOWNERS 404 | The kernel (K) cannot rely on GitHub enforcement until the owner creates it |
| Environments, Actions permissions, secrets and collaborators are **not readable from this session** | proxy 403 | The owner checks them in Settings before K and D |
| **One user token** (`GITHUB_COPILOT_USER_TOKEN`) both assigns Copilot and merges verified PRs | `paperworld-task-dispatch/github.mjs` | GitHub cannot tell the owner from the automation. K must resolve this (see K) |
| The Copilot plan and its premium-request allowance are **not visible via API here** | — | Every budget assumption uses the existing DB caps. Overage must stay disabled in the owner's Copilot settings |
| There is **no deployment automation**; Render is `autoDeployTrigger: 'off'` on the free plan | `render.yaml`; Edge Functions are deployed by hand | D needs one owner-provided deploy credential in a protected environment |

## Security invariants (all stages)

1. **Only the owner grants write authority.** The grant comes from the authenticated owner's current message, or
   from a standing owner decision with server-side provenance: a configured routine, or a verified CI initiative.
   None of the following ever grants writes:
   - model output or a task marker;
   - a historical message;
   - a spec, or a Worker's report.
2. **Interpret once, enforce everywhere.** Natural language is interpreted once, at intake. The decision is stored
   on the mission (`policy.authority`) and cannot be changed afterwards. Dispatch, recovery, retries, redo and the
   database enforce that stored decision. They do not interpret the goal text again.
3. **Restrictions win.** A restriction on the whole repository makes the request read-only. A restriction on one
   area protects that area. Any other constraint is passed to the Developer as a requirement. When a restriction
   cannot be mapped safely, the system fails closed.
4. **Read-only stays read-only.** A read-only mission never enters an execution engine. Its mode cannot be changed
   (L18 trigger).
5. **Provenance is not correctness.** A quoted source line, an artifact digest or a verified report proves where
   evidence came from. It does not prove that a diagnosis is right. Correctness comes from reproducing tests and
   trusted verification. Luna's analysis never sets `verified_correctness` from provenance.
6. **Existing limits are unchanged.** Budgets, Copilot session caps, per-project path policy, project isolation,
   `noAutoMerge`/`noAutoDeploy`, the sha-guarded merge and the auto-merge switch all stay as they are.
7. **Skills and evolution are untouched.** This covers Crow and Luna Skills, the Outcome Ledger, evolution
   thresholds, proposal gates and A/B locks.
8. **Nothing turns on by itself.** No stage turns on schedules, cron, monitoring, new credentials, paid calls or
   permissions. Each activation is a separate owner decision.

---

## A0 — Stabilisation and hardening of PR #384 (implemented)

A0 keeps the valuable parts of L18:
- immutable read-only missions and verified diagnostic receipts;
- Data Health and App Inspector reconciliation;
- accurate Messenger acknowledgements;
- protection against the unsafe legacy mission `e952a859…`.

It fixes the eight merge blockers from the architecture audit.

### What changed

| # | Audit counterexample | Fix |
|---|---|---|
| 1 | "Fix the Archive tab, but leave the repository exactly as it is" allowed code changes | Restrictions are parsed with their object. "Leave the repository/code/files as it is" (also "άφησε το repository ακριβώς όπως είναι", "afise to repository akrivws opws einai") is a whole-repository restriction, so the request is read-only. |
| 2 | "Fix the Archive tab without touching the CI configuration" became fully read-only | A restriction on a recognised area becomes a **protected path**. CI → `.github/`. The other areas are tests, css, server, workers, scripts, scenes and js. Intake removes the protected area from the writable scope and writes "Owner restriction: do not modify …" into the brief. The DB trigger refuses any plan whose scope contains a protected path. Constraints that do not name an area ("without changing the layout") are product requirements, not repository restrictions. |
| 3 | "Can you get the Archive tab working again?" became conversation | Requests to restore something count as repair requests: "get/make … working again", "να δουλεύει ξανά", "na douleuei ksana", "bring … back", "επανέφερε". An explicit prefix such as "Authorize code changes:" is still honoured, but never required. |
| 4 | Joey's "Investigate why the battle scene freezes and fix it" was blocked | A repair verb after "and/και/kai" counts as a repair request. Joey's hand-off is removed only by a whole-repository restriction or a diagnostic request, not by the word "investigate". Matt's route plans Joey's explicit repairs even when the router chose `investigate`. Joey's brief may carry earlier owner context, but authority comes from the current message only (`request`). |
| 5 | Owner-authorised Listening Mirror routines queued, then the dispatcher denied them | `paperworld_v5_queue_task` rewrites `executionMode` to `task_v1`, and the routine goal ("Έλεγξε…") never read as a code change. Routine missions are now accepted on their **provenance**: `source='routine'`, a routine UUID, the scheduled slot and a coding project. Their wording is never read. |
| 6 | Maintenance depended on a three-file reader with 2,000-character excerpts | The reader is now optional planning context, not a gate. Luna can hand off maintenance without it. A finding may name a fault anywhere inside the project's allowed paths. Better discovery is A2. |
| 7 | A matching quoted line was treated as diagnostic correctness | A citation is optional. When present it must match the fetched blob (`source_line_match`); a fabricated citation refuses the whole finding. The decision records `finding.diagnosis='unverified'`. The task gains the acceptance criterion "An automated test reproduces the reported fault and passes after the fix" and a "Reported fault (unverified)" brief. Correctness is decided by the Developer's test and trusted verification. |
| 8 | Dispatch re-interpreted natural-language goals | `ownerAuthority()` runs once at intake. Its result `{v:1,mode,writes,basis,protectedPaths[,finding]}` is stored in `policy.authority`. `taskWritesAllowed()` reads only stored decisions and provenance: authority, routine, CI initiative, read-only/finding/legacy blocks. `sql/paperworld_execution_authority_v1.sql` makes the decision well-formed, immutable, and binding on `engine='v1'`. Rows created before A0 get one conservative reading with the same intake rules; this is documented as the only legacy fallback. |

### Owner restrictions (final A0 review)

`requestRestrictions()` handles restrictions by structure, not by a list of fixed phrases. It recognises three
kinds of restriction:
- a negated write verb: touch, change, modify, edit, write, delete, rename, commit or push, and their Greek and
  Greeklish forms;
- a "no changes / χωρίς αλλαγές / xoris allages" noun;
- "leave/keep X as it is / άφησε X όπως είναι / afise X opws einai".

For each restriction it:
1. Takes the **whole object**, up to the end of the sentence or the start of a new instruction. In "… and fix the
   tab", "…, just fix the bug" and "… και φτιάξε" the new instruction is never part of the object.
2. Splits the object into list items: `,`, and, or, nor, και, ή, ούτε, kai, oute.
3. Classifies **every** item:

| Item | Effect |
|---|---|
| The whole repository: code, files, anything, κώδικας, αρχεία, τίποτα, kodikas, arxeia, tipota | Read-only |
| An unclear object ("it", "αυτό", "to") | Read-only. The scope cannot be established |
| A known area: CI, tests, css, server, workers, scripts, scenes, js | That area becomes a protected path |
| An exact path the owner named (`js/archive.js`, `package.json`, `js/vendor/`), stored in lowercase | That exact path becomes a protected path |
| A product requirement or minimal-change wording: layout, behaviour, "how X works", "anything else", "τίποτα άλλο" | Goes into the brief only. Writes stay authorised |
| Something the engine already guarantees: main, production, secrets, deploy | Nothing to add |
| Anything else, or an absolute or `..` path | **Fails closed** (read-only) and is recorded in `unresolved` |

The protection is enforced at three levels:
- Intake removes from the writable scope every entry that lies inside a protected directory or equals a protected
  file.
- The SQL trigger refuses such a plan.
- The dispatcher refuses a pull request that changes a protected file or directory (case-insensitive), even when it
  sits inside a writable directory. The issue brief and the retry brief list the protected paths.

"Do not merge" is stored as `noMerge:true`. It outranks the global auto-merge switch without removing write
authority. Tests: `tests/shared-autonomy-a0-restrictions.test.cjs`. It covers every combination of 1–3 areas
joined with and/or, in English, Greek and Greeklish; separate clauses; explicit write prohibitions; unknown and
unsafe targets; exact paths and the PR file check; preserved autonomy; and `noMerge`.

**Protected path matching (one rule everywhere).** A protected path covers itself and everything beneath it, whether
or not the owner wrote a trailing slash. `js/vendor` is treated as both a file and a directory, so it covers
`js/vendor` and `js/vendor/a/b.js`; `js/vendor.js` is a sibling and stays writable. The same rule (`pathCovers`)
applies at every enforcement point:
- intake (`protectSpec`);
- the stored-authority check (`taskWritesAllowed`);
- the SQL trigger (`rtrim(...,'/')` comparison);
- the pull request's changed files (`assertScopedChanges`).

**Regression-test criterion for maintenance fixes.**
- The planner is asked for at most 4 acceptance criteria, and the server always adds the regression-test criterion
  in the fifth slot.
- If the planner still returns five, adjacent owner criteria are folded (shortest pair first, joined with "; ")
  so that none is lost.
- If they cannot be folded within 240 characters, the plan is refused and the request stays a read-only
  investigation.
- The SQL trigger refuses to plan a mission whose authority carries a `finding` without that criterion
  (`execution_authority_regression_test`).

### Production hotfix: diagnostics request classified as conversation (2026-12-04)

**What happened.** The real acceptance request asked Luna to investigate *χρησιμοποιώντας* Data Health and App
Inspector, and said *«Μην κάνεις αλλαγές στον κώδικα και μην ξεκινήσεις Developer task»*. It was classified as
ordinary conversation, so no investigation mission was created. Luna then asked the owner to run the workflows,
although fresh, digest-verified reports were already stored.

**What the hotfix changes.** All changes are in `luna-mode.mjs`:
- Diagnostics requests also recognise «χρησιμοποιώντας», «μέσω», «εξέτασε», "using", "via", "examine", and the
  Greeklish forms. «Κάνε» counts only as an imperative, so the question «Τι κάνει το App Inspector;» no longer
  triggers a workflow.
- "A negated make + a change noun" is a restriction: «μην κάνεις αλλαγές», «να μην γίνει καμία αλλαγή»,
  «min kaneis allages». Its object is classified structurally, like every other restriction.
- «Μην ξεκινήσεις Developer task» and "do not start a developer task" mean the whole request is read-only.
- A negation after "and/και" starts a new restriction. Restriction objects are captured in a lookahead, so a
  later restriction is never swallowed by an earlier one.

**Review fix (PR #385).**
- The request and denial verbs are built from **one list per language**, so every verb that can request a diagnostic
  can also be denied: «Μην εξετάσεις το Data Health», "Do not inspect the App Inspector", «Min xrhsimopoiiseis…».
- Informational questions ask *about* a diagnostic and never request a run: "How do I use Data Health?",
  «Τι είναι…», «Pws douleuei…». Requests phrased as questions still run: "Can you run…", «Μπορείς να τρέξεις…»,
  «Τι δείχνει το τελευταίο…».

**Boundaries.** No boundary was relaxed: every new form can only make a request *more* restricted, or ask for a
read-only diagnostic. The exact production request is pinned in `tests/luna-diagnostics-intent.test.cjs`. That file
also runs it end to end through the real intake and the real Luna Health service. Neither the tests nor the change
make an AI call or a network call.

### A0 production acceptance (2026-12-04, verified)

After the owner deployed `paperworld-task-dispatch` v14 and Render from `main` 0efc4bd, the original request was sent
again.
- **Passed.** Investigation mission `0b109f10-…` completed. Both diagnostics (Data Health and App Inspector) were
  verified and reviewed. No Developer spec was created.
- **Gap: Luna still asked the owner to inspect GitHub logs.** No capability lets a Director read GitHub Actions runs,
  jobs or logs, so the only truthful answer was to ask. A1.1 makes the gap explicit: `github.actions.list_runs`,
  `read_jobs` and `read_logs` are registered as **planned** read-only capabilities with bounded interfaces, and are
  refused (`capability_planned`). A1.2 maps such requests to these ids, and A2 implements them.
- **Not a defect: the Outcome Ledger surface.** The ledger recorded `surface = 'investigation'` where the acceptance
  check expected `'investigation-review'`. This is by design:
  - `investigation-review` is the *composer* surface (context composer, Luna Skills and the eval harness);
  - `server/luna/luna-outcomes.cjs` stores it as ledger surface `investigation` with
    `turn_kind = 'investigation_review'` (`investigation-scope` uses `turn_kind = 'investigation_scope'`);
  - the SQL v9 constraint on `paperworld_skill_runs_v1.surface` only allows `investigation`.

  The production run matches the design: `surface = 'investigation'`, `turn_kind = 'investigation_review'`,
  `technical_status = 'succeeded'`, linked to the stored Director reply, one Luna skill. The acceptance query in the
  PR #385 description was wrong: it named the composer surface. The targeted fix is a separate, test-only PR:
  - correct the documented acceptance check to `surface = 'investigation' and turn_kind = 'investigation_review'`;
  - pin the composer-to-ledger mapping (`SURFACE` and `TURN` in `luna-outcomes.cjs`) with a test that names both
    columns, so the two vocabularies cannot be confused again.

  No ledger data or schema change is needed.
- **Separate work, not in A1:** Messenger shows the source paragraph twice, although the database stores it once
  (client-side rendering). Mike's notification can be routed to Luna's thread (`mike-watch` and `paperworld-watch`
  thread selection). Both stay separate fixes.

### Request modes

`lunaMode()` is shared by Luna and Joey. It is deterministic and makes no AI call.

| Mode | Meaning | Luna | Joey |
|---|---|---|---|
| `read_only` | Restriction on the whole repository, or an explicit Data Health / App Inspector request | Durable read-only investigation (L18) | Analysis only |
| `code_change` | The owner asked for a change or repair (fix / repair / restore / build / "get it working again" / "investigate … and fix it") | Developer task | Developer task (marker or route) |
| `maintenance` | A check of a reported problem ("TicketSwap is broken, can you check it?") | Developer task only if her planner names a concrete fault; otherwise read-only investigation | Standing hand-off as before L18 (marker or route) |
| `conversation` | No work requested (opinions, open suggestions, complaints without a request) | Chat | Chat, unless Joey's Director or Matt's router hands it off |

### Acceptance criteria (met)

- Every audit counterexample has a regression test in English, Greek and Greeklish:
  - `tests/shared-autonomy-a0.test.cjs`;
  - Joey through Matt: `tests/v5-matt-task-messenger.test.cjs`;
  - the real dispatcher: `tests/v5-task-dispatcher.test.cjs`;
  - PostgreSQL: `tests/sql/paperworld-phase5-routines-integration.sql`.
- Stored decisions are enforced in both directions:
  - a write decision dispatches, whatever its goal says;
  - a read-only decision never does, whatever its goal says.
  - Protected paths, malformed and unknown-version decisions, read-only modes, finding tasks and the audited legacy
    mission (including its retries and redos) are always refused.
- Real `plan_task`/`queue_task` on PostgreSQL. A write decision survives the queue's policy merge byte for byte. A
  read-only decision cannot enter `engine='v1'`. A protected path cannot be planned. The decision cannot be changed,
  removed, or added to an older row.
- All L18 tests still pass:
  - immutable read-only missions and diagnostic receipts;
  - reconciliation;
  - acknowledgements;
  - the legacy block.
- No change to Crow or Luna goldens, skills, the Outcome Ledger, evolution or proposal gates.

### Rollout (owner only, after review)

1. Pause v1 dispatch (`dispatch_enabled=false`). Assess any external agent that has already started.
2. Apply the L18 SQL as documented in PROJECT_NOTES (L18 section). Then apply
   `sql/paperworld_execution_authority_v1.sql` after the V5 Task Engine and L18 SQL.
3. Deploy `paperworld-task-dispatch` (it includes `luna-mode.mjs`), then Render/Messenger.
4. Re-enable v1 dispatch. Routines keep running under `routines_start_work`.

No flag is added. A0 tightens and fixes existing paths only.

### Rollback

- **Code.** Revert the PR commits for `luna-mode.mjs`, intake, chat and delegation. Missions that already store
  `policy.authority` remain valid data.
- **Database.** Drop the trigger with `drop trigger if exists paperworld_execution_authority_v1 on
  public.paperworld_autonomous_missions_v5; drop function if exists public.paperworld_execution_authority_v1();`.
  Disable A0 intake first, so no write decision is planned without its database guard.
- **Fast stop.** Set `dispatch_enabled=false`, as for any Task Engine issue.

---

## A1 — Shared Authority Contract and incremental Director Registry (planned)

The detailed, PR-by-PR plan is in [`SHARED_AUTONOMY_A1_PLAN.md`](SHARED_AUTONOMY_A1_PLAN.md). It supersedes the scope
and rollout below where they differ. In particular, legacy rows are **drained, not backfilled**, because the A0
trigger forbids adding a decision to an existing row.

### A1.1 — Capability Registry and Authority Contract v2 (implemented; no production callers)

**Capability Registry** (`supabase/functions/paperworld-task-dispatch/capability-registry.mjs`, version 1). One
reviewed source of truth for which Director may hold which capability on which project.
- **Derived, not invented.**
  - Engine projects are read from `projects.mjs`.
  - Directors mirror `js/agents.js`, and privacy mirrors the skill registry.
  - Legacy capabilities and restricted actions mirror `v5-autonomous-policy.cjs`.
  - Parity tests also cover `v5-task-spec.cjs`, `github.mjs` and the `paperworld_v5_plan_task` literals.
- **Status and effect per capability.**

| Capability | Status | Effect | Directors |
|---|---|---|---|
| `plan`, `read_repo` | implemented | read | Luna, Joey |
| `run_tests` | implemented | execute (trusted workflow, no repository change) | Luna, Joey |
| `write_branch`, `draft_pr` | implemented | write | Luna, Joey |
| `diagnostics.<kind>.read_report` (A1.2; `data_health`, `app_inspection`) | implemented | read (existing report) | Luna |
| `diagnostics.<kind>.run` (A1.2) | implemented | **trigger** (new run of the trusted workflow) | Luna |
| `github.actions.list_runs`, `read_jobs`, `read_logs` | **planned** (A2) | read | Luna, Joey |
| `github.actions.rerun` (A1.2) | unavailable (needs its own owner decision) | trigger | Luna, Joey |
| `draft_lyrics`, `draft_brief`, `draft_plan`, `research_public` | unavailable (no autonomous executor; F) | read | Crow, Dave |
| `merge`, `deploy`, `publish`, `purchase`, `paid_suno`, … | never in a contract | restricted | — |

  - James and Mike are listed with no capabilities.
  - Engine capabilities need a Task Engine project, so Crow's legacy `plan` is refused
    (`capability_unavailable_for_director`).
- **Fail closed.** `check(director, capability)` refuses every unknown Director or capability, prototype keys
  included, and every capability that is planned, unavailable, restricted or registered to another Director.

**Authority Contract v2** (`authority-contract.mjs`). It carries explicit:
- project scope (Director, project, repository);
- capabilities;
- provenance (`basis` plus an id-only `ref` per basis);
- execution mode and `writes`;
- protected paths;
- boundaries: max files, merge `owner_switch` or `never`, deploy `never`, additional spend 0.

The full shape and rules are in the A1 plan.
- **The model never grants itself permissions.**
  - Capabilities are computed from the registry and the A0 decision. No caller can pass a capability list.
  - Decisions with any extra field are refused.
  - Owner text that asks for more power changes nothing.
- **Narrowing only.** Only capabilities that are registered and implemented are accepted. `writes` needs a write
  capability and a write mode. A read-only contract holds read capabilities only. Luna findings and owner drafts
  never write.
- **A0 preserved.** `toV1(contract)` equals the A0 decision for every case. `taskWritesAllowed` is unchanged and
  refuses a v2 object in `policy.authority` (A1.3 added the SQL guard for `policy.contract`; A1.8 switches the readers).
- **Dual-write rollout.**
  1. `dualWrite()` returns the unchanged v1 decision plus the contract.
  2. A1.4 stores the contract as `policy.contract`, beside `policy.authority`, only after A1.3's SQL guard makes it
     validated and immutable.
  3. A1.8 switches readers. A1.9 removes the fallback.

  Storing an unguarded field earlier would leave it mutable, so dual-write persistence does not start in A1.1.

(A1.2 changed the registry to version 2: the diagnostic capabilities were split into retrieval and trigger, and the
`trigger` effect was added. See A1.2 below.)

### A1.2 — Structured intent (implemented; no production callers)

**Why not a structured wrapper around the regex.** A typed object filled by the same regular expressions would only
move the A0 gaps into a new shape. A1.2 has two readers with different powers:

1. **Deterministic reader** (`intent.mjs`, `readIntent`). It is the only reader that can reach an authority decision.
   - Action and restrictions come from A0's readers, so the A0 decision is unchanged, byte for byte.
   - It adds a typed `evidence` list of registry capability ids, keeping **retrieval of existing evidence** apart
     from **triggering a new run**:
     - "What does the latest Data Health say?" → `diagnostics.data_health.read_report` only;
     - "Run Data Health" or the production request → `read_report` plus `run`, which mirrors the pipeline: read
       first, run only when no fresh report exists;
     - "Check the GitHub Actions logs" → `list_runs`, `read_jobs`, `read_logs`;
     - "Rerun the CI workflow" → `github.actions.rerun`.
   - Evidence the Director cannot use now becomes a typed **gap** (`capability_planned`, phase A2). `gapNotice()`
     words it in Greek on the server. Luna can then say plainly that she cannot read the logs yet, instead of asking
     the owner to fetch them, which is what happened in the A0 acceptance run.
2. **Model reader, in the existing reply turn.** There is no new call, model or key.
   - `proposalInstruction(director)` is a short, fixed instruction with no owner text. It lists only that
     Director's evidence ids.
   - The reply ends with one line, `PAPERWORLD_INTENT {"action":…,"evidence":[…]}`. `extractProposal()` always
     strips it, so it is never shown, stored or validated as the Director's words.
   - The line is parsed strictly and fails closed: wrong position, a second line, size, JSON, extra fields, unknown
     action or malformed evidence.
   - `reconcile(intent, proposal)` returns the deterministic intent **unchanged** and adds only records:
     agreement, `narrowedAction` (narrower only; a wider proposal is a recorded disagreement), `suggested` (retrieval
     the owner did not ask for), `ownerRequired` (a trigger the owner did not ask for) and gaps.
   - An unknown, restricted, foreign or non-evidence id rejects the whole proposal.

**What reaches a contract.** `buildContract(decision, {directorId, provenance, subject, intent})` takes the
deterministic intent instead of the former `diagnostics` list.
- It accepts only an intent issued by `readIntent` in the same process (`isIssued`). A reconciled view, a copy or a
  hand-made object is refused (`intent_not_issued`).
- The intent must match the Director and the A0 decision.
- A read-only contract holds `read_repo` plus the intent's evidence that is registered and implemented. A trigger is
  held only when the owner's message asked for a run. Planned evidence stays a gap.

**Requirements before any later stage activates contract v2** (owner, A1.2 review). Each one is now enforced and
tested:
- **Verified binding, not id shapes.**
  - The contract carries `subject: {owner, mission}`, where `mission` is the root mission that retries and redo keep.
  - `verifyBinding(contract, trusted)` compares it with records the server fetched itself: the mission row (owner,
    root, Director, project) and one provenance record per basis:
    - an authenticated owner request (id, owner, Director);
    - a routine (id, owner, schedule, enabled);
    - a CI run (key, run URL, repository);
    - a finding or a draft (id, owner).
  - Every id must be equal and every record must belong to the contract's owner.
- **Separate capabilities for retrieving evidence and triggering workflows.**
  - Trigger capabilities need a read-only mode, the owner's own message as basis, and the matching retrieval
    capability.
  - A Luna finding or an owner draft can retrieve but never trigger.
  - `github.actions.rerun` is unavailable.
- **No widening through model output.** The model reader has no input for writes, mode, scope, provenance,
  restrictions or boundaries. Its evidence is never granted.
- **Explicit tests.**
  - `tests/a1-structured-intent.test.cjs` (11 tests);
  - updated A1.1 tests;
  - 10 mutations of the new safeguards, each caught.

**Review of commit 5301482: the intent is bound to its request and restrictions.**
- The same action is not enough. The intent carries the `request` id it was read from. `decisionMismatch()` refuses
  the pair unless:
  - the protected paths are equal;
  - `noMerge` is equal;
  - a repository-wide restriction goes only with a non-writing read-only or conversation decision;
  - a discovery intent goes only with a non-writing decision.
- `buildContract` also requires `intent.request` to equal the provenance `requestId`.
- Negative tests use pairs of requests with the same action and different restrictions, in English, Greek and
  Greeklish, both ways, plus the same message read for another request.
- A repository-wide restriction and a diagnostics request produce **identical** v1 decisions. Only the request
  identity tells them apart, and it is tested.

**Purpose: project discovery is not bug maintenance.** The intent has a `purpose`:
- `discovery`: explore, assess feasibility, design or plan; no reported fault; "no code yet" or no A0 code-change
  reading;
- `maintenance`: a reported fault;
- also `change`, `diagnostics`, `investigation` and `conversation`.

A fault named only inside a "no …" or "without …" constraint is a requirement, not a reported fault. Discovery needs
`repository.explore` (planned, A2) and, when the owner hands over a project in phases, `project.coordinate`
(planned, A3). Both are typed gaps until those stages exist.

**How narrowing changes execution once activated** (`narrowDecision`, inert and tested). The stored and enforced
decision is the A0 decision narrowed in two places:
1. **Before the reply turn, by the deterministic intent.** A discovery request that A0 read as code_change or
   maintenance becomes `read_only` with no writes. Luna then gets no Developer hand-off, no maintenance prompt and no
   task-planning turn: a read-only discovery mission runs instead, with `repository.explore` once A2 implements it.
2. **After the reply turn, before any hand-off, by the reconciled model proposal.** A narrower action replaces the
   mode and removes writes. `converse` becomes conversation, and `investigate`, or the `discovery` purpose, becomes
   read_only. The planning turn and the task are then never started, which also saves that AI turn. A wider or
   rejected proposal changes nothing.
3. **What the owner sees.**
   - Gaps are added as the server-worded `gapNotice`.
   - `suggested` retrievals and `ownerRequired` triggers become explicit offers. Acting on one needs a new owner
     message, which is a new request with its own decision.
4. **What is stored.** The contract is built from the narrowed decision. `decisionMismatch` accepts a narrower mode
   only for the decision that `narrowDecision` produced from that same intent in the same process; a copy or another
   request's read-only decision is refused. Writes can only turn false. Protected paths, noMerge and the basis are
   kept.

**Inactive.**
- No production file imports the registry, the contract or the intent (tested), and nothing is stored.
- The reply prompt is unchanged: no server path emits or reads the intent line (tested), and the golden baselines
  are byte-identical.
- The contract becomes active only after the A1.3 SQL guard, the A1.4 writers with `verifyBinding`, and the
  execution boundaries.
- Turning the model reader on costs a few output tokens in an existing turn. It is a separate owner decision.

**Integration path.**
- **A2 — evidence discovery.** The registry's read-only interfaces fix the shape and bounds of the three GitHub
  Actions reads:
  - GET on `api.github.com` only;
  - the repository comes from the registry, never from input;
  - positive integer ids only, with caps on runs, jobs, bytes and lines;
  - redaction required for logs;
  - results are untrusted evidence.

  A2 adds the executors and their tests. Only then does a reviewed PR change the status to `implemented`, and
  `buildContract` grants them to read-only investigations that ask for them.
  - `list_runs` and `read_jobs` work without a token on the public repositories.
  - Job logs require an authenticated request. Reusing an existing server-side token read-only, or leaving logs out,
    is an explicit owner decision in A2. No new key or subscription is added.


**Purpose.** Lift the A0 decision into one versioned contract that every Director and Worker uses. Today the
intake decides for Luna and Joey only.

**Scope.**
- A `paperworld_execution_authority_v1` record per mission, or a policy schema. Each record carries:
  - the decision;
  - its basis: owner message, routine, CI initiative or owner-approved proposal;
  - protected paths;
  - the grant's project and capability.
- Shared helpers in one module, used by intake, the dispatcher, the mission API, routines and initiatives.
- A capability map per Director: code, read-only, owner actions and spend, built from the existing
  `v5-autonomous-policy` registry.

**Depends on.** A0.

**Acceptance criteria.**
- Each mission source writes the same contract: owner chat, Matt, routines, CI initiatives, redo and retry.
- No caller re-derives authority from text after intake.
- Backfilling historical rows is an explicit, reviewed SQL step, not inference at dispatch time.

**Security invariants.**
- Invariants 1–3 and 6 above.
- The contract can only narrow what the existing project policy allows.

**Rollout.**
1. Write the contract alongside A0's `policy.authority` (dual-write).
2. Switch readers to it.
3. Remove the A0 legacy fallback after the backfill is reviewed.

**Rollback.** Readers fall back to A0's `policy.authority`. The contract tables stay inert.

### A1.3 — Database Authority Protection (installed in production)

**Guiding principle (owner, 2026-12-04).** The owner defines objectives. Directors own execution, investigation,
coordination and verification. The database guard exists so that this division can grow safely: whatever a Director,
a writer or a model does, a stored contract can never hold more than the owner's decision and the registry allow.

**What it adds** (two SQL files, installed in production by the owner with A1.3.1; nothing in production writes a
contract yet):
- `sql/paperworld_capability_registry_v1.sql`: the Capability Registry in SQL (capabilities, Directors, grants,
  registry version). The seed is generated from the reviewed JS registry by `scripts/capability-registry-sql.cjs`
  and parity-tested; nobody edits it by hand. Authenticated users can read it; nobody can write it through the API; a
  trigger refuses restricted capabilities and writes for Directors without an engine project.
- `sql/paperworld_execution_authority_v2.sql`: a **second** trigger, `paperworld_execution_authority_v2`, on the
  missions table, plus two separate functions:
  - **structure** (`paperworld_execution_contract_structure_v2`): is the contract well formed, inside the SQL registry
    and bound to its row? A structurally valid contract **authorizes nothing**;
  - **authorization** (`paperworld_execution_contract_attest_v2`, service role only): a trusted verifier confirms the
    provenance and writes an immutable attestation (`paperworld_contract_attestations_v2`, which no API role can
    write, change or delete). Routine (enabled routine of the owner, project and thread, plus its slot for this exact
    mission and time), CI initiative (the row id is the one its key derives; workflow and run are the row's own) and
    Luna finding (owner's) are verified against database records. An owner message cannot be verified by SQL: the
    owner's session is a JWT checked by the server, so the attestation records `server_owner_session` and the server
    must have run `verifyBinding` with the authenticated owner id first. Owner drafts are never authorized.

  When `policy.contract` is present the trigger enforces:
  - **authorization before execution**: a contract mission can only be inserted as a draft and can only become
    executable (any status other than draft, completed, failed, cancelled) with an attestation of exactly its
    contract. A retry or redo inherits the attestation of an attested parent, and is never attested on its own;
  - **immutable contracts**: written only with the row's INSERT, never added, changed or removed later;
  - **immutable lineage and provenance**: the row's id, owner, thread and project, and `retryOf`, `redoOf`,
    `retryDepth`, `retryReason`, `initiative`, `initiativeKey`, `initiativeWorkflow`, `initiativeRun`, `routineId`,
    `scheduledAt` and `source` never change after INSERT;
  - **owner and mission binding**: `subject.owner` is the row's owner; on an original row `subject.mission` is the
    row's id;
  - **provenance bound to the owner's own records**, failing closed: every comparison is written so that a missing
    field (SQL NULL) refuses. Missing routine or CI fields, a disabled routine, another project's routine, a run or
    workflow that differs from the row's, or a row id the CI key does not derive are refused;
  - **project scope**: Director, project and repository from the SQL registry, and the row's own project;
  - **capabilities**: registered for the Director, implemented, never restricted, and exactly the grant SQL recomputes
    per mode (a write mission holds the engine set; other non-read modes nothing). Planned and unavailable
    capabilities are refused. A registry change can only narrow existing contracts; cancelling stays possible (tested);
  - **retrieval apart from trigger**: a trigger only in a read-only owner_message contract, beside its retrieval;
  - **protected paths and execution boundaries**: A0's path rule (verbatim); maxFiles within the project limit; merge
    `owner_switch` or `never`; deploy `never`; additional spend 0; once planned, the engine spec stays inside them;
    non-writing contracts are never planned;
  - **v1/v2 consistency**: for owner bases `policy.authority` must equal the contract's v1 view exactly; standing and
    non-writing bases carry no v1 decision;
  - **exact inheritance**: a retry (`retryOf`) or redo (`redoOf`) carries its parent's contract unchanged, with the
    same owner and project. A retry can neither drop, change nor add a contract; a missing, malformed or null parent
    of a contract row is refused.

**Grants.** Supabase grants ALL on new public tables to anon, authenticated and service_role, and service_role
bypasses RLS. Every new table therefore revokes every API role explicitly, service_role included, and grants back only
SELECT on the registry. The test reproduces these defaults (and even CREATE on the schema) and checks that
service_role cannot insert, update, delete or truncate the registry, forge or delete an attestation, replace the
validator, or disable or drop the guard.

**Design decision: a separate trigger.** The A1 plan said "replace the trigger function". A1.3 adds a second trigger
instead, so A0's file is byte-identical (tested by hash) and every A0 safeguard runs first (PostgreSQL fires same-event
triggers in name order). All guard functions are `SECURITY DEFINER` with an empty `search_path`, so the guard never
depends on, or widens, the writer's grants.

**Known limit, documented and tested.** SQL cannot read the owner's message. For read-only contracts it enforces the
upper bound (read_repo plus the Director's implemented diagnostics). Which evidence a mission actually holds inside that
bound is computed from the deterministic intent in JS (`buildContract`), never requested by a writer or the model.

**Tests.**
- `tests/sql/paperworld-execution-authority-v2.sql` (PostgreSQL, realistic Supabase grants): every structure reason,
  every guard refusal, NULL and JSON-null fields, authorization for all bases (including a slot of another mission, a
  disabled routine, a cancelled mission, another owner), lineage tampering, valid contracts for all six bases, A0 rows
  unchanged, access per role, rollback blocked then freeze, files applied twice.
- `tests/integration/authority-contract-postgres.cjs`: every JS dual-write and its inherited retry and redo are stored;
  JS refusals are SQL refusals; grant widening refused; a JS contract runs only after the service role attests it; the
  service role cannot widen the registry or forge an attestation; SQL derives exactly the CI mission id that
  paperworld-watch derives; rollback refused while contract missions are executable.
- `tests/a1-sql-authority.test.cjs`: registry parity, A0 file unchanged, structure vs authorization, fail-closed form,
  lineage list parity between guard and freeze, rollback shape, path-rule parity, error-name coverage, inertness.
- The Phase 5 routine integration also applies both files: routine missions without contracts are unchanged.
- Mutations: 21 of the first guard and 25 of the review safeguards, all caught.

**Rollout (done).** The owner applied `paperworld_capability_registry_v1.sql`, then
`paperworld_execution_authority_v2.sql` (with A1.3.1), in production. Nothing changes until A1.4 writers emit `policy.contract`. A1.4 writers insert
contract missions as drafts, run `verifyBinding`, call `paperworld_execution_contract_attest_v2` (routines after their
slot exists), and only then plan or queue.

**Rollback.** Never a bare `drop trigger`. Apply `sql/paperworld_execution_authority_v2_rollback.sql`. In one
transaction it locks the missions table, **refuses** (`execution_contract_rollback_blocked`) while any contract mission
is executable, and replaces the guard with a **freeze** that refuses every new contract, every change of a contract,
its lineage or provenance fields, and every move of a contract row out of draft, completed, failed or cancelled. A
still-deployed v2 writer therefore fails closed. Cancelling stays possible; A0 keeps enforcing `policy.authority`.
Re-applying the v2 file lifts the freeze. Removing the freeze is a separate reviewed decision once no writer emits
contracts.

**Self benchmark: contextual authorization (owner, 2026-12-04).** In production, Luna proposed a task and the owner
replied "yes". Luna did not connect that "yes" to the proposal she had just made, so the owner had to repeat the
instruction. Before Structured Intent is activated, a confirmation must be safe *and* contextual:
- every proposal the server shows gets a server-issued proposal id, bound to the owner, thread, Director, the mission or
  request it came from, the exact decision it would create (mode, writes, restrictions) and an expiry;
- a short follow-up ("yes", "ναι", "ok, go ahead") authorizes **only** that pending proposal: consumed once, refused
  after expiry, after a newer proposal, or from another owner or thread;
- the confirmation becomes the provenance of the new request (a new request id with a reference to the proposal), so
  the contract's binding and inheritance rules apply unchanged; it never widens the proposal;
- without a live proposal, "yes" stays conversation.
This is an acceptance benchmark for the activation stage (A1.4+), not part of A1.3.

### A1.3.1 — Final authority hardening (implemented; SQL not applied)

Closes three gaps found before A1.3 goes to production. Same files, still inert (no writer emits contracts), A0
byte-identical, rows without a contract unchanged.
- **No freeze bypass by dropping the contract.** After the rollback, the freeze also refuses a retry or redo that
  omits `policy.contract` while its `retryOf`/`redoOf` points at a contract mission (any UUID shape; a malformed or
  NULL reference fails closed), and an UPDATE that later points a row without a contract at a contract parent. The
  full guard refuses the same, also for parents whose id is a UUID of any version.
- **Attestations bound to the authorized mission.** `paperworld_contract_attestations_v2` also stores the goal's
  SHA-256, thread, project and source request (`contract.provenance`). One SECURITY DEFINER check
  (`paperworld_contract_attested_v2`) is used by the executable gate, inheritance, the inherit trigger and the attest
  function. The goal of a contract row can never change (`execution_contract_goal_immutable`); a retry or redo must
  keep the parent's goal and thread; an attestation recorded without the binding, or for another goal, authorizes
  nothing and cannot be renewed (`attestation_mismatch`). An empty goal is never attested.
- **Execution scope set once.** On contract rows, engine and spec are set once (planning, as `plan_task` already does)
  and never replaced, widened or cleared (`execution_contract_scope_immutable`).
- **Inert statuses are not an escape.** Moving between draft, completed, failed and cancelled skips re-validation only
  when engine and spec do not change. Setting an engine or spec in any status needs a bound attestation, and the spec
  must be complete and inside the contract: a positive numeric `maxFiles` no larger than the contract's, a non-empty
  list of non-empty paths, no protected path. Cancelling or finishing with the scope unchanged always works.
- **Tests.** New adversarial PostgreSQL cases (goal replaced before and after attestation, while cancelling, or while
  the guard was off; legacy attestations; engines and specs set while draft, completed, failed or cancelled; scope
  replaced after planning; retries with another goal or thread; contractless retries and redos under the guard and
  the freeze; non-v4 retry ids), the real retry and redo writer shapes against PostgreSQL, and 45 guard mutations, all
  caught.

### A1.4 — Director integration (deployed; `PAPERWORLD_A1_CONTRACTS` and `PAPERWORLD_A1_CONFIRMATIONS` on)

- **Writers.** Luna and Joey owner messages through direct chat and Matt delegation, and Luna's read-only
  investigations, dual-write `policy.authority` (v1, still the enforced field) and `policy.contract` (v2). Flow: draft
  insert, `verifyBinding` against the row the server read back and the authenticated owner request, the database
  attestation, then `plan_task` / `queue_task`. Any refusal leaves an inert draft.
- **Narrowing, never widening.** The A0 decision is narrowed by the deterministic intent: project discovery
  (Reflections) never writes; a maintenance check whose planner names no fault is a read-only investigation. Model
  output (specs, replies, offers) never changes the decision.
- **Contextual confirmation (Self benchmark).** A proposal is issued by the server only when a Director's reply offers
  a code change and no work started; its decision is computed from the source request (code change on the Director's
  project, exactly the request's protected paths and no-merge). No proposal for repository-wide or unresolved
  restrictions or discovery. It is bound to owner, thread, Director and source request, expires after 30 minutes, is
  superseded by a newer one, and is consumed once by a pure confirmation as the very next message. The confirming
  request is the new provenance; `policy.confirmation` records the proposal. Through Matt, a confirmation goes to the
  proposing Director with no routing turn.
- **Structured proposals (hotfix after the production Self benchmark, 2026-12-05).** Production: the owner asked Luna
  to propose a Developer task for the Self tab; Luna wrote a detailed task but told the owner to create it manually
  (no question), so the question-shaped `detectOffer` saw nothing and zero proposals were stored. Her prompt said only
  what she cannot execute. Now, when no work can start in the turn but the server could issue a proposal for the
  request (`mayPropose`: confirmations on, Luna/Joey, a non-null server decision), the SAME turn is told that it cannot
  execute but the server can prepare a pending proposal, and may end with one line
  `PAPERWORLD_OFFER {"task":"…"}`. The server strips every such line, accepts only exactly one final line with exactly
  one bounded `task` string (12–300 chars: the installed offer constraint; no control or bidi characters, no markers), uses it only as the description
  (quoted in the server's notice and in the goal) and computes the decision, restrictions, binding, persistence,
  expiry, single use and next-message semantics exactly as before. A question-shaped offer still works as before. Not
  the dormant A1.2 intent line (`PAPERWORLD_INTENT`), which stays unwired. Reply + notice are fitted to the real
  persistence limit (Director 2000; Matt envelope 5500/6000): the notice is never cut; a longer reply is shortened at a
  word boundary with a visible marker, otherwise no proposal. No extra model call; with the flags off the prompts stay
  byte-identical. **Deployed by the owner (PR #392); the production Self benchmark then passed:** the proposal was
  consumed and exactly one attested mission was queued.
- **Flags.** `PAPERWORLD_A1_CONTRACTS=on`; `PAPERWORLD_A1_CONFIRMATIONS=on` (needs contracts and
  `sql/paperworld_owner_proposals_v1.sql`). Off: byte-identical behaviour. Semantic activation stays off.
- **Unchanged until their stages.** Routines, retries, redo, legacy execution, budgets.
- **Review of #390.** A proposal is confirmable only after its exact reply is stored (SHA-256 bound, armed by the
  database), and only by the very next owner turn of its thread: every Matt and Director path records its turn first,
  and the database refuses a confirmation after any other turn, agent message or owner message (concurrency and
  delayed issuance included). Confirmed missions are bound by a trigger to the consumed proposal and its goal; replays
  must match the exact stored contract. Diagnostic report retrieval and workflow runs are separate permissions,
  enforced in `paperworld-luna-health` and `sql/paperworld_diagnostic_capability_v1.sql`. Retries, redo and CI
  initiatives are tested with contract missions.
- **Final review of #390.** The owner is never told that "yes" starts work unless it does: the notice is added only
  after the proposal bound to exactly that reply is published; a failed save withdraws it and the reply carries no
  notice; if the database refuses to arm it after the save, it is withdrawn and a correction is shown and stored as the
  next message of the thread (stable id derived from the request id). The confirmation trigger and the diagnostic
  permission fail closed on SQL NULL (empty, null, partial or mistyped records; missing or JSON-null fields).
- **Deployment and activation.** Exact dependencies and order: "A1.4 deployment and activation runbook" in
  `SHARED_AUTONOMY_A1_PLAN.md`. Completed by the owner (2026-12-05): A1.4 and A1.5 deployed, both flags on, the
  production read-only Authority Contract v2 benchmark passed.

### A1.5 — Retry and redo authority inheritance (deployed)

- The automatic retry (`paperworld-task-dispatch` `queueRetry`) and the owner redo (Render mission API) build the
  child's policy with one shared helper, `inheritPolicy` (`authority-contract.mjs`): the parent's `authority`,
  `contract` (through `inheritContract`) and `confirmation` are carried verbatim, never rebuilt or widened; a parent
  with an invalid contract or a v1/v2 disagreement is not retried or redone. The database enforces the same (exact
  inheritance, inherited attestation, the parent's confirmation).
- Interrupted or concurrent requests resume only on exactly the row they would have written (`sameMissionRow`, also
  before reporting "already started"), and a planned row only with exactly the expected engine and bounded spec
  (`resumableMission`); anything else is refused (`retry_conflict`, `redo_conflict`). One mission and one run per stop.
- `paperworld-watch` no longer copies `redoOf` into a CI initiative (an A1.4 activation blocker: the v2 guard refused
  an initiative copied from a redo of a contract mission).
- Retry limits, budgets, protected paths and verification are unchanged; v1 and legacy rows keep their exact shapes.
- Tested against PostgreSQL with the production trigger set (checked read-only against production on 2026-12-05:
  the function bodies are byte-identical to the repository). Gate for the A1.4 flags: A1.5 merged, deployed and the
  post-deploy check in the A1.4 runbook (`SHARED_AUTONOMY_A1_PLAN.md`).

### A1.6 — Routines write Authority Contract v2 (merged #393, installed)

- `sql/paperworld_routine_contracts_v1.sql` replaces the only routine writer, `paperworld_v1_stage_routine_draft`.
  Every Listening and Pokémon routine mission now stores a v2 contract computed from trusted records only (the locked
  routine, the slot, the mission id and the SQL registry; never the goal text): `provenance {basis: routine, ref:
  {routineId, scheduledAt}}`, `writes` per the existing `routines_start_work` standing decision (asked once, never
  again, never widened), the registry's engine set, `maxFiles` 6, `merge: owner_switch`, `deploy: never`, spend 0.
- The contract is attested by the database (`database_record`: enabled routine + its own slot) **before** the plan and
  queue, in the same transaction; any failure leaves only the review-only draft. Paused, disabled and deleted routines
  stage nothing and are not retried automatically; one mission per routine and slot, as before.
- The database re-checks the standing decision (routine enabled **and** `routines_start_work`) at every later
  execution boundary of a routine mission (`paperworld_routine_standing_v1`), in the same transaction and serialized
  with a concurrent pause or switch-off: automatic retries and drafts left by a failed staging never start under
  revoked standing. The owner's explicit redo is unchanged.
- Legacy routine rows are read as before; retries and redos inherit the routine contract and attestation (A1.5).
- A mission already queued or running when its routine is paused or the switch is turned off still finishes
  (unchanged, documented).
- Rollback: `sql/paperworld_routine_contracts_v1_rollback.sql` (keeps the owner's controller settings).
- Rollout, check and rollback: "A1.6 — Routines write v2" in `SHARED_AUTONOMY_A1_PLAN.md`.

### A1.7 — CI initiatives, Luna finding tasks and owner drafts write their own v2 contract (merged #394, deployed)

- **CI initiatives** (`paperworld-watch`) write their own budget and a `ci_initiative` contract (`ref {initiativeKey,
  run}`, registry engine set, `.github/` protected, `merge: owner_switch`, `deploy: never`, spend 0). The latest
  mission is read for the owner and thread only: no authority, contract, confirmation, routine metadata, retry/redo
  lineage or restriction is ever copied. The database attests the CI provenance **before** the plan.
- The owner's initiatives switch (`initiatives_paused`, engine v1, dispatch on) is re-checked by the database at every
  transition into executable work of an initiative or its retry (`paperworld_initiative_standing_v1`), serialized with
  a concurrent pause; in-flight missions are unchanged.
- **Luna finding tasks** store an immutable `luna_finding` contract with `writes:false`; they stay `planned` and are
  never queued, even with an attestation.
- **Owner drafts** (mission API, Listening and Pokémon) store an `owner_draft` contract with `writes:false`; they are
  never attested, planned, queued, simulated or piloted. Real work is a separate mission from the normal planning
  intake, never a mutated draft.
- The dispatch trusts a CI contract only when it names exactly the row's run, and reads protected paths and the merge
  boundary from the row's own contract when there is no owner authority.
- Rollout, check and rollback: "A1.7" in `SHARED_AUTONOMY_A1_PLAN.md`.

### A1.8 — Authority cut-over (installed in production, inactive; activation is a separate owner step)

- Each mission row gets a **trusted era** from the database: `authority_inserted_at` (`clock_timestamp()`) and
  `authority_era` (`legacy` before the cut-over, `contract` after it), set by a trigger, immutable, never chosen by a
  writer. `created_at` is never trusted. A missing switch refuses every insert (fail closed).
- After activation, every new row needs `policy.contract`. Studio and Wellbeing drafts and reminders carry a private,
  never-executable contract (no exemptions).
- One reader, `executionDecision()`, decides at every execution boundary (dispatch steps, recovery, retry, redo,
  intake, list): contracts through `authorize()` for the boundary's capability; the A0 rules only for `legacy` rows.
- Existing legacy rows keep running; after activation they get no automatic retry and no redo. The read-only view
  `paperworld_authority_legacy_open_v1` lists them: the owner reviews it before activation (no drain is required to
  activate), and A1.9 waits for it to reach 0 or for the owner to cancel the remaining legacy rows.
- While active, the guard re-checks contract structure and attestation itself and refuses new executable work whenever
  any authority guard is missing, disabled, rebound or replaced; the v2 guard checks the cut-over guard in turn.
- Initiative standing follows the `ci_initiative` contract provenance: the owner's redo stays explicit, its automatic
  retries need the initiatives switch.
- Installation and activation are separate. Prerequisites, activation, rollback and the writer inventory: "A1.8" in
  `SHARED_AUTONOMY_A1_PLAN.md`.

## A2 — Bounded Evidence Discovery (not implemented)

**Purpose.** Replace fixed per-category reader samples with bounded, auditable discovery over the whole allowed
project scope. This finishes what A0 #6 started.

**Scope.** Discovery reads only, with token-free GETs on allowlisted repositories. It covers the repository tree, a
search within allowed paths, and the history of the cited file. Every packet records its blob SHA and is capped in
files, bytes and calls. Discovery reuses the L18 investigation missions and the L4/L6.1 verified ingestion. There is
no shell, checkout or write.

**Reflections benchmark (owner, 2026-12-04; long-term acceptance).** The owner asked Luna to own Reflections, a
listening-recap feature: project discovery, data feasibility, visual design and a phased roadmap, explicitly with no
code yet. Production produced:
- four read-only missions: two completed and two failed (`investigation_unavailable`);
- the completed ones read only `README.md`, `package.json` and `js/warmup-setlist-model.js`, the fixed sample;
- three unnecessary task-planning turns, because A0 read the English request as maintenance with writes;
- no meaningful discovery.

A2 must make this request yield relevant, bounded exploration. A1.2 registers `repository.explore` as planned, with a
bounded interface:
- `tree`, `read` and `search` modes;
- at most 40 files, 20 KB per file, 200 KB in total and 2,000 tree entries;
- reads inside the project's allowed paths plus `README.md`, `package.json`, `index.html` and `docs/`;
- no `.github/`, no traversal, no input repository, no executor.

Acceptance: for the Reflections request, discovery cites the data sources (listening history, Archive concerts), the
UI entry points and the existing statistics code, with blob SHAs, and states what data is missing, without inventing
statistics.

**Depends on.** A0 for the decisions; A1 for a capability that marks a mission as read-only discovery. A1.1 already
registers `github.actions.list_runs`, `read_jobs` and `read_logs` as planned, with bounded request interfaces (see
A1.1 above); A2 implements their executors.

**Acceptance criteria.**
- Faults outside the old three-file samples are found in synthetic repositories.
- The caps and the allowlist are enforced and tested.
- Evidence stays marked untrusted, and provenance never sets correctness.

**Security invariants.**
- Read-only (invariant 4); no credentials in packets; no user-supplied URLs or branches.
- Bounded cost: there are no AI calls at discovery time.

**Rollout.** Ship OFF behind a server flag, used only for read-only investigations. Then let it supply context to
maintenance plans.

**Rollback.** Turn the flag OFF. The A0 reader context still works, and maintenance never depended on it.

## A3 — Universal Autonomous Project Engine (not implemented)

A3 is the shared project engine described under *Architectural principle* above: one engine for every Director,
coding and non-coding, with durable roadmaps, milestones, backlogs, dependencies, bounded standing authorisation,
autonomous task selection, delegation, verification and recovery. Pokémon Echoes full-game development and Listening
Mirror Reflections are its acceptance benchmarks. Its first increment is the execution loop below, for the two coding
Directors; non-coding Directors join through the same engine with their own capabilities (F), not through a separate
one.

**First increment: the execution loop.** Close the loop for both coding Directors on the existing Mission Engine:
1. a finding or request;
2. a bounded plan;
3. the Developer's fix;
4. trusted verification, with the regression test required by A0 #7;
5. a report;
6. at most the existing retry, then `needs_you`.

**Scope.**
- Reuse the dispatcher retry and redo, the L9 verifier, the auto-merge switch and Matt's report.
- Add trusted verification evidence that the reproducing test exists and passes.
- Provide a Director-neutral acknowledgement and report.

**Depends on.** A1 for the contract and A2 for the evidence.

**Reflections benchmark: durable multi-stage project coordination** (`project.coordinate`, planned in A1.2). A
project the owner hands over in phases is one durable record, not a series of unrelated chat requests:
- stages (discovery → design → implementation PRs → reviews), each with its own decision and contract;
- owner checkpoints between stages, for example approving the roadmap before any code;
- project memory and actual progress, reported from server records.

A later stage never widens what the owner approved for it. Moving into an implementation stage needs the owner's
explicit go-ahead, which is a new owner-message basis.

**Acceptance criteria.**
- Each step has an end-to-end synthetic run on PostgreSQL for both projects.
- Reflections: phase 1 (discovery) ends in a verified report and a proposed roadmap with no code. Phase 2 starts only
  after the owner approves, as manageable PRs.
- No path skips verification.
- A failed or zero-change agent run is never reported as fixed.
- Budgets are unchanged.

**Security invariants.** Invariants 1–6. Merge still requires the owner's auto-merge switch and a verified exact
head.

**Project-engine acceptance (after the first increment).**
- **Pokémon Echoes:** the owner approves a full-game roadmap (milestones and their boundaries) once; Joey then selects,
  delegates and verifies the tasks of each approved milestone without per-task approval, reports progress from server
  records, and returns to the owner only at milestone boundaries, on a boundary change or on `needs_you`.
- **Reflections:** the same engine carries discovery, the approved design and the phased implementation PRs.
- Neither benchmark has project-specific code in the engine.

**Rollout.**
1. Joey first: pokemon routines and explicit requests.
2. Luna after one clean week.
3. An owner switch for each Director.

**Rollback.** Turn the owner switch off per Director. Missions fall back to `needs_you`.

## F (formerly A4) — Village-wide integration: Crow, Dave, James, Mike (not implemented)

This is now part of step 7, together with the Director Factory. The design below still applies to the capability
integration of the existing Directors.

**Purpose.** Give non-coding Directors the same contract, with their own capabilities:
- Crow: songs and Suno links;
- Dave: wellbeing reminders, private data only;
- James: shop, within his own budgets;
- Mike: markets, read-only portfolio.

**Scope.** Capabilities come from the A1 map. Owner actions still run in the owner's own app session. There are no
new external writes, spending or trading.

**Depends on.** A1 and A3.

**Acceptance criteria.**
- Each Director's authority is decided once and enforced durably.
- Private data (Dave, Mike) never enters shared missions or the public repository.
- Crow's golden cases and skills are byte-identical.

**Security invariants.**
- Invariants 1–8.
- No financial action without an explicit owner decision.
- Wellbeing data stays owner-only.

**Rollout.** One Director at a time, each behind its own owner switch.

**Rollback.** Turn that Director's switch off. A3 coding autonomy is unaffected.

---

## K — Protected Kernel and independent trusted verification (design only)

**Purpose.** Separate three roles, so that no Director (Alex included) can widen its own authority or weaken the
checks on itself:
- the one who **builds** (Copilot);
- the one who **verifies** (a trusted workflow run from `main` as it was before the change);
- the one who **authorises** (the owner, or a stored standing decision).

**Kernel.** A versioned list in the repository, which itself belongs to the kernel. It covers:
- authority (`luna-mode.mjs`, `server/luna/execution.cjs`, the future authority-contract module);
- the dispatcher and its GitHub adapter;
- the mission API;
- the SQL triggers, RLS, budgets and registry constraints;
- `.github/` (workflows, CODEOWNERS);
- the trusted verification workflow;
- the tests that guard all of these.

**Enforcement in depth.**
1. A mission spec can never include kernel paths. The rule is enforced in JS and in the SQL plan check, in the same
   way as A0 protected paths.
2. The dispatcher refuses any PR whose changed files touch the kernel. This is the same check as
   `assertScopedChanges`.
3. GitHub refuses a kernel change unless the owner approves it explicitly. The mechanism must be verified first.

**Hard limitation to solve first.**
- Today one owner user token assigns Copilot and merges PRs. Anything that token can do (approve, label, merge),
  GitHub sees as the owner.
- Candidate fix, to be verified in Settings before it is relied on:
  - move verification and merge to a free GitHub App identity;
  - reduce the user token to the minimum Copilot assignment needs, on the project repositories only;
  - protect `main` with a ruleset with no automation bypass;
  - add a required `kernel-guard` status check from `main` that fails any PR touching kernel paths unless the owner
    has approved it.
- If GitHub cannot express this with one personal account, the kernel stays protected by (1) and (2) plus an
  owner-only merge. That limit is recorded rather than hidden.

**Independent review.** Every kernel change needs a review by a reviewer independent of the author (a separate
model session or a human), plus explicit owner approval. No standing policy covers kernel changes.

**Rollout.** Owner-created GitHub settings, then a docs PR with the kernel list, then the guard check in report-only
mode, then enforced.

**Rollback.** Disable the ruleset. Checks (1) and (2) stay in code.

## AL — Alex-lite: Paperworld as the third V5 coding project (design only)

**Purpose.** Alex maintains Paperworld through the existing engine. He does not run a separate engine and does not
deploy.

**Scope.**
- Add `paperworld` to the Director registry and the project policy: repository, allowed paths outside the kernel,
  test ids and test paths.
- Every project allowlist that A1 moved to the registry picks it up: the dispatcher, the SQL plan check and the
  mission API.
- A1.R1 is in place: the engine project lists (policy, task spec, `github.mjs`, mission API redo and draft maps,
  dispatcher sweep, routine reading) derive from the registry, so adding `paperworld` to `projects.mjs` and a
  `paperworld-director` to the registry reaches all of them. `deriveEngineViews()` checks such a proposal offline
  (tests/a1-r1-registry-consumers.test.cjs). A1.R2 (installed and verified in production) makes the SQL plan check
  read the registry too (`paperworld_engine_projects_v1`). Still needed first: the mission table's project check (R5), the UI
  Director entry, and the owner's decision to register.
- `paperworld-verify.yml` runs the existing CI from `main` on the PR head.
- A `copilot-setup-steps.yml` provides the local PostgreSQL that the SQL tests need.

**Merge.**
- Owner approval for every PR at first.
- After a measured clean record, low-risk non-kernel work may merge under the owner's standing policy (A3).

**Success measures.**
- First-attempt verified-pass rate.
- Premium requests used per merged change.
- Owner interventions per change.

**Rollback.** Remove `paperworld` from the registry project list. Its missions fall to `needs_you`.

## D — Trusted deployment, health checks and rollback (design only)

**Purpose.** Verified changes reach production without the owner doing the deployment by hand.

**Scope.**
- One deploy workflow, run from `main`, in a GitHub environment with the owner as required reviewer at first. The
  workflow:
  - deploys Edge Functions and applies reviewed SQL;
  - runs post-deploy health checks that reuse `system-health`;
  - on failure, opens an automatic revert PR and stops dispatch.
- One owner-provided deploy credential, stored only in that environment. Paperworld's runtime never holds DB-owner
  credentials.

**Rollback.** The environment can be turned off. Deployment returns to the owner's manual process.

## F — Director Factory (design only; step 7)

*Deferred until needed* (see *Keep implementation focused*): built only after the A3 benchmarks run end to end.

**Purpose.** "I need a Director for procurement" becomes a configuration PR, not a custom project.

**The Factory produces a PR, never a runtime change.** The PR contains:
- a registry entry (identity, project, capabilities, budget, schedule);
- persona and knowledge files;
- `SKILL.md` skills;
- Director Memory scope;
- routines;
- tests that verify the integration.

New capabilities that need permissions, credentials, subscriptions or spending are created **disabled**. The owner
enables each one separately. Characters and workshops are generated as a separate optional task.

**Limits.** New external integrations (APIs, accounts, payments) and new data schemas or UI panels are capability
integration work. The Factory cannot configure them.

### Creative Studio (future, within the Director Factory; not designed in detail, not implemented)

*Deferred until needed*, together with the Factory.

**Purpose.** Directors and their worlds look like one Paperworld. The Creative Studio is the Factory's visual workshop:
it produces and maintains the assets a Director needs (character, workshop, icons, scene pieces) from one shared
identity, instead of each Director inventing its own style.
- **Shared visual identity.** One versioned style guide in the repository: palette, line and paper texture, proportions,
  lighting, typography, sprite sizes and naming. Every asset request names the version it follows.
- **Reference assets.** A small, owner-approved reference set (existing village characters and buildings) that every
  new asset is compared against. References are added or replaced only by the owner.
- **Autonomous asset generation.** Given a Director's registry entry and persona, the Studio plans the asset list and
  generates drafts with the tools the owner has already approved. It uses **no paid image or model API** unless the
  owner has enabled that capability with an explicit budget; by default it uses procedural/SVG generation and the
  existing repository assets. Any new paid capability is created disabled (as for every Factory capability).
- **Validation.** Deterministic checks before anything is proposed: sizes, formats, file weight, palette distance from
  the style guide, transparent edges, naming, no text or likeness that is not the owner's, licence of every source.
  A visual comparison against the references is recorded as evidence; the owner approves the final look.
- **Integration.** The approved assets enter the village only through the Factory's PR (registry entry, persona,
  assets, tests); never a runtime change, never a deployment by the Studio itself.
- **Authority.** The Studio is a capability under the same Authority Contract: writes are limited to asset paths,
  spending is 0 unless the owner sets a budget, merge and deploy stay with the owner.
