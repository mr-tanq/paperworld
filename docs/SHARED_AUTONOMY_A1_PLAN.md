# A1 — Shared Authority Contract and incremental Director Registry: implementation plan

Status: **plan awaiting owner approval. Nothing here is implemented.** Implementation starts only when:
1. the A0 production rollout is verified;
2. this plan is approved.

Roadmap: [`SHARED_AUTONOMY_V1.md`](SHARED_AUTONOMY_V1.md), step 2.

## Why A1

A0 made the owner's decision durable, but only for one path: owner chat and Matt delegation to Luna and Joey,
through `v5-matt-task-intake.cjs`. Every other mission source still relies on provenance fallbacks inside
`taskWritesAllowed()`. A1 makes **every mission carry one versioned authority contract**, so that dispatch, retry,
redo and the database enforce a stored decision and never interpret text again.

The other mission sources are:
- routines (`paperworld_v1_stage_routine_draft`);
- CI initiatives (`paperworld-watch`);
- Luna finding tasks (`paperworld_luna_create_finding_task_v1`);
- owner draft missions and redo (`v5-autonomous-mission-api.cjs`);
- engine retries (`queueRetry`).

A1 also starts the **Director Registry**: one source of truth for Directors, projects and capabilities. Alex-lite
(step 4) and the Director Factory (step 7) need it. Today the same facts are duplicated in four places:
- `v5-autonomous-policy.cjs` `PROJECTS`;
- `v5-task-spec.cjs` `REGISTRY`;
- `github.mjs` `PROJECTS`;
- `paperworld_v5_plan_task` in SQL.

About 70 further files hold hard-coded Director lists.

## Ground rules for every A1 PR

- **Small and independently reviewable.** One concern per PR, about 300 changed lines at most excluding tests. Each
  PR is mergeable on its own and leaves `main` working.
- **No behaviour change unless the PR says so.** Luna and Joey goldens stay byte-identical:
  - `skills-golden` ON and OFF;
  - `luna-behavior-golden`;
  - the existing Joey and Luna suites.
- **Nothing turns on by itself.** There are no new schedules, credentials, permissions, subscriptions or paid
  calls. SQL is applied by the owner, in the order each PR states. Edge Function or Render deploys happen only in
  the owner's rollout.
- **Tests in English, Greek and Greeklish** wherever owner text is involved. SQL behaviour is tested in
  `tests/sql/`, and the full CI runs locally and on GitHub for every PR.
- **The kernel is reviewed.** A1 changes authority code, which will become kernel (step 3). Each A1 PR therefore
  gets an independent review before the owner merges it. None is auto-merged.

## Target contract: `policy.authority` v2

```text
{
  v: 2,
  director:  registry director id ('listening-director', 'pokemon-director', …)
  project:   registry project id ('listening', 'pokemon')
  mode:      'code_change' | 'maintenance' | 'read_only' | 'conversation'    (unchanged from v1)
  writes:    boolean
  basis:     'owner_message' | 'director_route' | 'routine' | 'ci_initiative'
             | 'luna_finding' | 'owner_draft'
  grantRef:  provenance of the grant: request id, routine id + slot, initiative key + run,
             finding id + digest (never free text)
  capabilities: subset of the registry capabilities of `director` (e.g. ['read_repo','write_branch','run_tests','draft_pr'])
  protectedPaths: [...]              (unchanged from A0)
  noMerge?: true                     (unchanged from A0)
  finding?: {...}                    (unchanged from A0)
}
```

Rules:
- **Narrowing only.** `capabilities` ⊆ the registry capabilities of the Director. `writes:true` requires a write
  capability. Restricted actions (merge, deploy, purchase, …) never appear: they stay outside the contract, under
  their existing switches.
- **Immutable.** The A0 rule is unchanged: the contract is written with the row's INSERT and never added, changed or
  removed.
- **Inherited, not re-derived.** A retry or redo row carries its parent's authority verbatim. The database checks
  that it is equal to the parent's.
- **v1 stays valid.** v1 rows (A0) stay readable and enforceable. v2 is a superset written by new rows only.
- **Legacy rows drain; they are not backfilled.** The A0 trigger forbids adding a decision to an existing row, and a
  backfill would be inference after the fact. Rows without authority keep today's provenance fallback until none
  is still open. Then the fallback is removed (PR A1.9).

A merge-policy or risk class for standing low-risk auto-merge is **not** part of A1. A3 adds it as a later contract
version, with its own review.

## PR sequence

Dependencies: A1.1 → A1.2 → A1.3 → (A1.4, A1.5, A1.6, A1.7 in any order) → A1.8 → A1.9. The registry-consumer PRs
(A1.R*) depend only on A1.1 and can run alongside the others.

### A1.1 — Director Registry v1: data and drift ratchet (no consumers)

- **Adds:**
  - `supabase/functions/_shared/director-registry.mjs`: frozen data for each Director: id, role name, kind
    (`coding` or `private`), project, repository, allowed paths, test ids, test paths and capabilities. The
    values are taken from the four current sources, with no changes.
  - `server/directors/registry.cjs`: a re-export for Node.
  - `sql/paperworld_director_registry_v1.sql`:
    - tables `paperworld_directors_v1` and `paperworld_director_capabilities_v1`, seeded with the same data;
    - RLS: authenticated users can read, nobody can write except migrations.
- **Tests:**
  - `tests/director-registry.test.cjs`: the JS registry equals each of the four existing sources (parity);
  - `tests/sql/paperworld-director-registry.sql`: the SQL seed equals the JS data (generated fixture);
  - a **ratchet test** that scans `server/`, `js/`, `supabase/`, `scripts/` and `sql/` for Director-id literals
    outside the registry, and fails if the count grows above today's baseline. The count can only go down.
- **Behaviour change:** none, because nothing reads the registry yet.
- **Rollout:** apply the SQL (inert). **Rollback:** drop the two tables.

### A1.2 — Authority contract module (pure, no callers)

- **Adds** `supabase/functions/paperworld-task-dispatch/authority-contract.mjs`:
  - `buildAuthority(decision, {director, basis, grantRef})`, which turns an A0 decision into v2;
  - `validAuthority(a, registry)`, which checks v1 and v2;
  - `inheritAuthority(parent)`;
  - `narrows(a, registry)`.

  It reuses `ownerAuthority`, `protectablePath` and `pathCovers` from A0. No logic is copied.
- **Tests:**
  - property-style tests: inheritance is exact; capabilities can never exceed the registry; an unknown Director or
    capability is invalid; `writes` without a write capability is invalid; v1 objects remain valid;
  - owner-message cases in English, Greek and Greeklish give the same v2 decision as A0's v1.
- **Behaviour change:** none.

### A1.3 — SQL trigger v2 (accepts v1 and v2)

- **Changes** `sql/paperworld_execution_authority_v2.sql`, a new file. It replaces the function of
  `paperworld_execution_authority_v1` while keeping the trigger name. It keeps every v1 check, plus:
  - for v2:
    - `director` and `project` exist in the registry and match the row's `project_id`;
    - `basis` is in the enum, and `grantRef` matches the shape required for that basis;
    - `capabilities` ⊆ the Director's registry capabilities;
  - for a row with `policy.retryOf` or `policy.redoOf`: its authority must **equal** the parent's. The rule is
    enforced for v1 and v2 rows alike, from now on.
- **Tests:** extend `tests/sql/paperworld-phase5-routines-integration.sql` (or a new `tests/sql` file listed in CI)
  with:
  - valid and invalid v2 rows;
  - inheritance equal, changed, dropped or added;
  - unknown Director, capability or basis;
  - all existing A0 assertions unchanged.
- **Rollout:** apply after A1.1. Backward compatible, because no writer emits v2 yet. **Rollback:** re-apply the v1
  SQL file.

### A1.4 — Owner-message writers emit v2 (Luna and Joey via chat and Matt)

- **Changes:**
  - `v5-matt-task-intake.cjs`: build v2 with `buildAuthority`, using `basis: owner_message` or `director_route` and
    `grantRef: requestId`;
  - `taskWritesAllowed` reads v1 and v2 through `validAuthority`.
- **Tests:**
  - every existing A0 test passes unchanged;
  - new assertions for the v2 fields;
  - Joey through Matt and Luna maintenance (finding plus regression criterion) still plan and queue;
  - goldens byte-identical.
- **Behaviour change:** none visible. Stored rows gain the v2 fields.
- **Rollout:** deploy Render/Messenger after A1.3 is applied.

### A1.5 — Retry and redo inherit the contract

- **Changes:**
  - `queueRetry` in `paperworld-task-dispatch/index.mjs` and `redo` in `v5-autonomous-mission-api.cjs` copy
    `policy.authority` verbatim with `inheritAuthority`. They never rebuild it.
  - The Luna-finding refusal and the `ci_repair` mapping stay as they are.
- **Tests:**
  - a retry chain;
  - redo after `needs_you`;
  - redo of a v1 row;
  - redo of a legacy row without authority (still governed by the fallback);
  - tampering with an inherited authority is refused in SQL.
- **Rollout:** deploy the dispatcher and Render.

### A1.6 — Routines write v2

- **Changes:** `paperworld_v1_stage_routine_draft`, in a new SQL file that replaces the function. It writes v2 with:
  - `basis: routine`;
  - `grantRef: {routine, slot}`;
  - capabilities from the registry;
  - `writes` per the existing `routines_start_work` switch, so an existing standing decision is not asked again.

  `trustedRoutine()` still accepts pre-A1 routine rows.
- **Tests:** the phase 5 and routine-loop SQL integrations pass, plus new assertions on the v2 contract.
- **Rollout:** apply the SQL. Routines keep running with no new confirmation.

### A1.7 — CI initiatives, Luna finding tasks and owner drafts write v2

- **Changes:**
  - `paperworld-watch` writes `basis: ci_initiative`, with `grantRef: {initiativeKey, workflow, run}`;
  - `paperworld_luna_create_finding_task_v1` writes `basis: luna_finding` with `writes:false`, so these tasks stay
    non-executable as today;
  - the mission API create path writes `basis: owner_draft` with `writes:false`. A draft gains writes only through
    the normal planning intake.
- **Tests:** the existing suites for each path, plus v2 assertions. A finding task can still never be queued.
- **Rollout:** apply the SQL, then deploy `paperworld-watch` and Render.

### A1.8 — Cut-over: every new row must carry a contract

- **Changes:**
  - the SQL trigger refuses an `INSERT` without authority **when `created_at` is after the cut-over timestamp**
    stored in a settings row;
  - `taskWritesAllowed` applies its fallbacks only to rows created before the cut-over;
  - a read-only SQL view `paperworld_authority_legacy_open_v1` counts legacy rows that are still open.
- **Tests:**
  - a row without authority after cut-over is refused;
  - a pre-cut-over row still follows the A0 fallback;
  - the view counts correctly.
- **Rollout:** the owner sets the cut-over timestamp when applying the SQL. **Rollback:** clear the timestamp.

### A1.9 — Remove the legacy fallback (after drain)

- **Precondition:** `paperworld_authority_legacy_open_v1` returns 0, or the owner has cancelled the remaining legacy
  rows.
- **Changes:** `taskWritesAllowed` enforces the stored contract only. The legacy reading of goal text is deleted, and
  so is the L18 re-read.
- **Tests:** the legacy-fallback tests are rewritten as "refused without a contract".
- **This completes A1 acceptance:** no caller re-derives authority from text after intake.

### A1.R* — Registry consumers (incremental, in parallel, a few consumers per PR)

Each PR moves one group to the registry. It keeps behaviour with parity tests and lowers the ratchet baseline. Order:

1. **R1 — Engine project lists** (a prerequisite for Alex-lite):
   - `v5-autonomous-policy.cjs` `PROJECTS`, `v5-task-spec.cjs` `REGISTRY` and `github.mjs` `PROJECTS`;
   - the mission API redo allowlist `['listening','pokemon']`.
2. **R2 — SQL plan check:** `paperworld_v5_plan_task` reads paths, tests and repository from
   `paperworld_directors_v1` instead of literals. This touches a critical function, so it is a separate PR with its
   own SQL tests.
3. **R3 — Server chat and delegation lists:** `director-direct-chat`, `matt-semantic-router`, `matt-delegation` and
   `matt-team-snapshot`.
4. **R4 — Browser lists:** `js/cloud.js` and the related UI. Each list keeps its current members. Character and
   workshop data stay separate and optional.
5. **R5+ — SQL `CHECK (director_id in …)` constraints:** one table per PR, each replaced by a foreign key to
   `paperworld_directors_v1`, with a migration test on a copy of the current data.

Crow, Dave, James and Mike are only *listed* in the registry (kind `private`, their current capabilities). Their real
capability integration is step 7 work and is not part of A1.

## Acceptance criteria for A1

- Every mission source writes the same v2 contract:
  - owner chat;
  - Matt;
  - routines;
  - CI initiatives;
  - Luna finding tasks;
  - owner drafts;
  - retry and redo.
- The database refuses a malformed, widened, altered or non-inherited contract.
- After A1.9, no caller interprets goal text after intake.
- Authorised work needs no new confirmations: routines, retries and redo carry their standing decision.
- Joey's and Luna's behaviour is unchanged: goldens byte-identical, and existing suites green.
- The Director Registry exists. The engine project lists (R1, R2) read it. The ratchet baseline is lower than at the
  start.
- The full local suite and the 3 GitHub checks pass for every PR.

## Owner actions during A1

| When | Action |
|---|---|
| Before A1.1 | Confirm the A0 rollout is verified. Approve this plan |
| A1.1, A1.3, A1.6, A1.7, A1.8, R2, R5+ | Apply the SQL file that the PR names, in order |
| A1.4, A1.5, A1.7, R1, R3 | Deploy Render, `paperworld-task-dispatch` or `paperworld-watch` as the PR states |
| A1.8 | Set the cut-over timestamp |
| A1.9 | Confirm the legacy count is 0, or cancel the remaining legacy rows |
| Each PR | Merge after the independent review. A1 PRs are never auto-merged |

## Risks

| Risk | Mitigation |
|---|---|
| The registry diverges from the four existing sources during migration | Parity tests in A1.1, and each R-PR removes one source |
| The cut-over trigger blocks an unexpected writer | A1.7 covers every known writer. A1.8 rolls back by clearing the timestamp. A grep-based test lists every `INSERT` path |
| Changes to the SQL plan check (R2) break Joey or Luna planning | Separate PR, full SQL integrations, rollback to the literal version |
| Contract fields leak private data into the public repo | Contracts live only in Supabase. Tests use synthetic ids. `grantRef` never contains free text |
| Scope creep into kernel or Alex work | Out of scope for A1. Steps 3 and 4 have their own plans |
