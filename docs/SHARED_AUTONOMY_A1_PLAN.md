# A1 — Shared Authority Contract and incremental Director Registry: implementation plan

Status:
- **The A0 production rollout is verified** (2026-12-04). Investigation mission `0b109f10-…` completed with both
  diagnostics verified and reviewed, and no Developer spec was created.
- **The owner approved A1 and revised its first step**: A1.1 is the shared Capability Registry *and* the versioned
  Authority Contract, together, as one foundational PR. It is **implemented, with no production callers** (see
  "A1.1 — implemented" below). Nothing is applied, deployed or activated.
- The owner also named the next step: **A1.2 — structured intent**. The sequence below is renumbered for it.
- **A1.2 is implemented, with no production callers** (see "A1.2 — implemented" below). The owner's A1.2 review set
  four requirements that must hold before any stage activates contract v2:
  - verified owner, mission and provenance binding;
  - separate retrieval and trigger capabilities;
  - no widening through model output;
  - explicit tests.

  A1.2 implements and tests all four. A1.3 and A1.4 must use them.
- **A1.3 and A1.3.1 are installed in production** (`paperworld_capability_registry_v1.sql`, then
  `paperworld_execution_authority_v2.sql`, applied by the owner). They are inert until a writer emits
  `policy.contract` (A1.4). The owner added a benchmark for activation: contextual authorization of a proposal
  ("Self"), see A1.4.
- **Production status (owner, 2026-12-05): A1.4 and A1.5 are deployed, and both flags are ON**
  (`PAPERWORLD_A1_CONTRACTS=on`, `PAPERWORLD_A1_CONFIRMATIONS=on`). The production read-only Authority Contract v2
  benchmark passed (attestation and diagnostic restrictions). The first Self contextual-confirmation run failed; the
  hotfix (structured proposals, PR #392) is merged and deployed, and **the Self contextual-confirmation benchmark then
  passed**: the proposal was consumed and exactly one attested mission was queued. The runbook below is kept as the
  record of the order that was followed and as the rollback reference.
- **A1.6 (routines write v2) is merged (#393, `1fab627`) and installed by the owner.** Production status (owner,
  2026-12-05): A1.4 contextual confirmation verified, A1.5 deployed, `paperworld-task-dispatch` v17 verified file by
  file against the merged commit (8 files), the 3 A1.6 SQL functions and the 7 mission triggers verified. **The first
  scheduled routine acceptance is still pending** (the next due slot on a coding project).
- **A1.7 (CI initiatives, Luna finding tasks and owner drafts write v2) is implemented in its own PR** (see "A1.7"
  below). Nothing is applied or deployed.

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

## The contract: `policy.contract` v2 (implemented in A1.1, stored from A1.4)

The shape is implemented and tested in `authority-contract.mjs`. It is stored **beside** A0's `policy.authority`
(dual-write), never in its place, until readers switch (A1.8).

```text
{
  v: 2,
  registry:  Capability Registry version it was checked against (2 since A1.2)
  director:  registry Director id ('listening-director', 'pokemon-director', …)
  project, repository:  the Director's engine project, from the registry (never from input)
  mode:      'code_change' | 'maintenance' | 'read_only' | 'conversation'    (unchanged from v1)
  writes:    boolean                                                         (unchanged from v1)
  capabilities: computed: registered AND implemented for the Director, e.g.
             write mission: ['plan','read_repo','write_branch','run_tests','draft_pr']
             read-only investigation: ['read_repo','diagnostics.data_health.read_report','diagnostics.data_health.run', …]
             (A1.2: retrieval and trigger are separate; a trigger only for a read-only owner_message contract)
  subject:   {owner, mission}: authenticated owner and ROOT mission (A1.2); retries and redo keep the root
  provenance: {basis, ref}, one reference shape per basis (ids only, never free text):
             owner_message / director_route {requestId}; routine {routineId, scheduledAt};
             ci_initiative {initiativeKey, run (a run URL of the project's own repository)};
             luna_finding {findingId}; owner_draft {missionId}
  protectedPaths: [...]              (unchanged from A0)
  boundaries: {maxFiles (≤ project max), merge: 'owner_switch' | 'never' (A0 noMerge),
               deploy: 'never', additionalSpendUsd: 0}
  finding?: {...}                    (unchanged from A0; maintenance only)
}
```

Rules:
- **Narrowing only.** `capabilities` ⊆ the Director's registry capabilities that are `implemented`. Planned,
  unavailable, unknown and restricted capabilities are refused. `writes:true` requires a write capability, and a
  read-only contract carries read capabilities only. Restricted actions (merge, deploy, purchase, …) never appear:
  they stay outside the contract, under their existing switches.
- **Computed, never requested.** No caller passes a capability list. The model never grants itself anything.
- **Non-writing bases.** `luna_finding` and `owner_draft` can never carry `writes:true`; a `director_route` writes only
  for a Director whose registry entry says `routeGrantsWrites` (Joey, as in A0).
- **Immutable.** The A0 rule is unchanged: the contract is written with the row's INSERT and never added, changed or
  removed.
- **Inherited, not re-derived.** A retry or redo row carries its parent's authority verbatim. The database checks
  that it is equal to the parent's.
- **v1 stays valid and enforced.** v1 rows (A0) stay readable and enforceable. During dual-write the v1 field is still
  what the dispatcher enforces, and `toV1(contract)` must equal it exactly.
- **Legacy rows drain; they are not backfilled.** The A0 trigger forbids adding a decision to an existing row, and a
  backfill would be inference after the fact. Rows without authority keep today's provenance fallback until none
  is still open. Then the fallback is removed (PR A1.9).

A merge-policy or risk class for standing low-risk auto-merge is **not** part of A1. A3 adds it as a later contract
version, with its own review.

## PR sequence

Dependencies: A1.1 → A1.2 → A1.3 → (A1.4, A1.5, A1.6, A1.7 in any order) → A1.8 → A1.9. The registry-consumer PRs
(A1.R*) depend only on A1.1 and can run alongside the others.

### A1.1 — Capability Registry and Authority Contract v2 (implemented; no production callers)

Owner revision: the registry and the contract module are one PR, because each is only meaningful with the other.
- **Adds:**
  - `supabase/functions/paperworld-task-dispatch/capability-registry.mjs`, the shared, versioned Capability
    Registry (`REGISTRY_VERSION = 1`):
    - every Director of `js/agents.js`, with role, village project, privacy and its engine project;
    - engine projects (repository, allowed paths, test ids, max files) are **read from `projects.mjs`**, the
      dispatcher's trusted registry, so the registry cannot drift from what the Task Engine enforces;
    - a capability catalogue in which each capability has a **status** (`implemented`, `planned`, `unavailable`)
      and an **effect** (`read`, `execute`, `write`, `restricted`). Implemented capabilities name the code that
      enforces them; planned ones name their phase;
    - the deterministic check `check(director, capability)`. Unknown Directors and capabilities, and prototype keys,
      fail closed;
    - interfaces for the future bounded read-only capabilities `github.actions.list_runs`, `read_jobs` and
      `read_logs`: request normalisation and caps only, `executor: null`, never executable.
  - `supabase/functions/paperworld-task-dispatch/authority-contract.mjs`, the versioned Authority Contract v2:
    - `buildContract(decision, {directorId, provenance, diagnostics})` lifts an A0 decision. Capabilities are
      **computed** from the registry and the decision; no caller can pass a capability list;
    - `validateContract`, `authorize`, `inheritContract`, `sameContract`;
    - `toV1` and `dualWrite`: the v1 decision stays the enforced field and the contract must map back to it exactly.
- **Not in A1.1 (moved):** the SQL registry tables move to A1.3, where the SQL guard first needs them. The Director
  literal ratchet moves to the first consumer PR (R1).
- **Tests:** `tests/a1-capability-registry.test.cjs` and `tests/a1-authority-contract.test.cjs`:
  - parity with every source the registry mirrors: `projects.mjs`, `v5-task-spec.cjs`, `github.mjs`,
    `v5-autonomous-policy.cjs` (capabilities and restricted actions), `js/agents.js`, `skill-registry.cjs`, the
    `paperworld_v5_plan_task` literals and A0's routed decision;
  - status and fail-closed behaviour; immutability; read-only interface bounds;
  - dual-write consistency for every A0 decision in English, Greek and Greeklish, including the exact production
    request;
  - more than 50 tampering and widening cases;
  - a v2 object placed in `policy.authority` is refused by the unchanged `taskWritesAllowed` (fail closed);
  - no production file imports either module, and neither does IO.
- **Behaviour change:** none. **Rollout:** none (nothing to apply or deploy). **Rollback:** revert the PR.

### A1.2 — implemented

What was built, and how it differs from the sketch below (which is kept for the record):
- **Two readers, not a regex wrapper.**
  - `intent.mjs` `readIntent()` is the deterministic reader. Action and restrictions come from A0's readers, and A0
    decisions are unchanged for the whole corpus. Typed evidence separates retrieval from trigger.
  - The model reader is a fixed instruction and one strictly parsed line in the reply turn that already exists
    (`proposalInstruction`, `extractProposal`). `reconcile()` keeps the deterministic intent and adds only records:
    agreement, a narrower action, suggestions, owner-required triggers and gaps.
- **Registry version 2.**
  - `diagnostics.<kind>` is split into `.read_report` (read) and `.run` (the new `trigger` effect).
  - `github.actions.rerun` is added as an unavailable trigger.
- **Contract changes.**
  - `buildContract` takes `{intent, subject}` instead of `diagnostics`, and accepts only an issued intent.
  - New field `subject`.
  - New trigger rules: read-only mode, owner_message basis, matching retrieval.
  - `verifyBinding(contract, trusted)` checks server-fetched mission and provenance records.
- **Tests.**
  - `tests/a1-structured-intent.test.cjs`;
  - updated A1.1 tests;
  - 10 mutations of the new safeguards, all caught.
- **Behaviour, prompts and goldens are unchanged.** Nothing imports the modules, and nothing is stored or deployed.
- **Review of commit 5301482.**
  - The intent is bound to its `request` and to the decision's protected paths, noMerge and repository restriction
    (`decisionMismatch`), with negative tests for same-action pairs.
  - `purpose` separates project discovery from bug maintenance (the Reflections benchmark).
  - `narrowDecision` defines how narrowing changes execution once activated, and is inert.
  - Registry additions, both planned: `repository.explore` (A2, with a bounded interface) and `project.coordinate`
    (A3).
- **Activating the model reader is a separate owner decision.** It costs a few output tokens in an existing turn,
  with no new call. It records only: its suggestions are never granted.

### A1.2 — Structured intent (original sketch)

A1.1 gives every decision a typed home. A1.2 makes the *reading* of the owner's message produce a typed intent
instead of loose regex flags, without letting the model grant anything.
- **Adds** `intent.mjs` (pure): `readIntent(message, {directorId})` returns
  `{v:1, action: 'change'|'check'|'investigate'|'converse', targets: [...], restrictions: {repository, paths,
  noMerge, unresolved}, evidence: [capability ids requested, e.g. 'diagnostics.data_health']}`.
  - It is built from the existing A0 readers (`lunaMode`, `requestRestrictions`, `diagnosticKinds`). The first
    version changes no decision: `ownerAuthority()` keeps its result, byte for byte, for the whole A0 corpus.
  - `evidence` names registry capabilities, so a request such as "check the GitHub Actions logs" maps to
    `github.actions.read_logs`. While that capability is `planned`, the intent is recorded and the reply says
    plainly that Luna cannot read logs yet. This replaces asking the owner to fetch logs by hand with an explicit,
    typed gap.
  - An optional model classification may later *propose* an intent, but it is only ever intersected with the
    deterministic reading and the registry. It can narrow, never widen, and it never sets `writes`.
- **Then** `buildContract` takes the intent's `evidence` instead of the separate `diagnostics` list.
- **Tests:** the A0 corpus and the production fixture give identical decisions; every evidence id is a registry id;
  unknown evidence fails closed.

### A1.3 — SQL guard v2 and the registry in SQL (installed in production)

- **Adds** `sql/paperworld_capability_registry_v1.sql`:
  - tables `paperworld_capability_registry_meta_v1`, `paperworld_capabilities_v1`, `paperworld_directors_v1` and
    `paperworld_director_capabilities_v1`, seeded by `scripts/capability-registry-sql.cjs` from the JS registry
    (generated, `--check` in CI, parity-tested);
  - every API role revoked explicitly (service_role included, despite Supabase default grants and BYPASSRLS); SELECT
    granted back to authenticated and service_role; a trigger refuses restricted capabilities and writes for Directors
    without an engine project.
- **Adds** `sql/paperworld_execution_authority_v2.sql`. **Deviation from this plan:** a *second* trigger
  (`paperworld_execution_authority_v2`) instead of replacing the v1 function; A0's file stays byte-identical and runs
  first. It separates:
  - **structure** (`paperworld_execution_contract_structure_v2`): shape, registry, exact grant, row binding. It
    authorizes nothing;
  - **authorization** (`paperworld_execution_contract_attest_v2`, service role only, immutable attestations): routine
    slot, CI-derived id and finding verified in SQL; owner messages recorded as verified by the server session (after
    `verifyBinding`); owner drafts never; retries and redos only by inheritance.
  When `policy.contract` is present it enforces immutability of the contract and of the row's lineage and provenance
  fields; Director, project, repository, capabilities and boundaries as in `validateContract`, plus the exact grant
  recomputed in SQL (read-only: its upper bound); dual-write consistency; exact inheritance; owner and mission binding;
  provenance bound to the row and the owner's records, failing closed on NULL; the trigger rules; attestation before
  any executable status; and engine boundaries.
- **Rollback:** `sql/paperworld_execution_authority_v2_rollback.sql` only. It refuses while any contract mission is
  executable and replaces the guard with a freeze that refuses new or executable contracts, so a deployed v2 writer
  fails closed. Re-applying v2 lifts the freeze.
- **Rollout:** apply the registry file, then the v2 file. Inert until a writer emits `policy.contract` (A1.4).
- **Tests (in CI):** PostgreSQL integration with realistic Supabase grants; JS↔SQL integration (dual-writes,
  attestation, inheritance, CI id parity, service-role limits, rollback refusal); offline parity and shape tests;
  Phase 5 routines with both files; 46 mutations caught in total.

### A1.3.1 — Final authority hardening (installed in production)

- The rollback freeze refuses retries and redos that omit their contract parent's contract (INSERT, or a later
  UPDATE of `retryOf`/`redoOf`), failing closed on malformed references; the full guard does the same for any UUID
  shape.
- Attestations are bound to the goal (SHA-256), thread, project and source request, checked by one function
  (`paperworld_contract_attested_v2`) everywhere. The goal of a contract row is immutable; retries and redos keep the
  parent's goal and thread. Unbound (pre-A1.3.1) or mismatching attestations authorize nothing.
- Engine and spec are set once on contract rows; inert statuses skip re-validation only when engine and spec are
  unchanged; any engine or spec needs a bound attestation and a complete spec inside the contract.
- Compatible with the existing writers: the retry and redo writers copy the goal and thread, and `plan_task` sets
  engine and spec once (tested against PostgreSQL with their exact policy shapes).
- Tests: adversarial PostgreSQL cases, the writer shapes in the JS↔SQL test, offline shape tests, 45 mutations caught.
- Rollout: done. The owner applied the registry file, then v2 (with the A1.3.1 binding columns), in production.
  No writer emits `policy.contract` yet, so no row is affected until A1.4 is activated.

### A1.4 — Owner-message writers emit v2 (Luna and Joey via chat and Matt)

**Status: implemented behind flags (A1.4 PR).** `server/authority/a1-contracts.cjs` (decision, dual-write, binding,
attestation) and `server/authority/owner-proposals.cjs` (server-issued proposals) are used by
`v5-matt-task-intake.cjs`, `director-direct-chat.cjs` and `matt-delegation.cjs`. Off unless
`PAPERWORLD_A1_CONTRACTS=on` (and `PAPERWORLD_A1_CONFIRMATIONS=on` with `sql/paperworld_owner_proposals_v1.sql`
applied for confirmations). The Self benchmark passes in `tests/integration/director-integration-postgres.cjs`;
semantic activation stays off. Review of #390: proposals armed only after their exact reply is stored, next-message
semantics enforced by the database on every Matt and Director path, confirmed missions bound to the consumed proposal,
exact-contract replays, diagnostic read versus run at the execution boundary, retries/redo/CI initiatives compatible.
Final review of #390: the notice "if you answer yes…" is shown only when the proposal is published, its reply is
saved and the database armed it (publication fails: no notice; save fails: withdrawn, no notice; arming refused:
withdrawn and a correction is shown and stored); the confirmation trigger and the diagnostic permission fail closed on
SQL NULL. Rollout: see the runbook below (done: the retry/redo gate was met with A1.5, and both flags are on).

#### A1.4 deployment and activation runbook (owner only; completed by the owner: A1.4 and A1.5 deployed, both flags on)

**Gate.** Every flag stays off until retry/redo compatibility for contract missions is verified. A1.5 provides it:
the automatic retry (`paperworld-task-dispatch` `queueRetry`), the owner redo (Render mission API) and the CI
initiative (`paperworld-watch`) are tested against PostgreSQL with the production trigger set
(`tests/integration/retry-redo-postgres.cjs`). The gate is met only when A1.5 is **merged and deployed** (steps 2–3
below, with the A1.5 code) and the post-deploy check in step 4 passes. Steps 1–3 change nothing visible with the flags
off; steps 5–6 only after the gate.

**Prerequisites already in production** (check, do not re-apply):

| Object | From | Check (returns non-null) |
|---|---|---|
| `paperworld_autonomous_missions_v5`, `paperworld_agent_messages` | V5, chat | `select to_regclass('public.paperworld_agent_messages')` |
| A0 guard `paperworld_execution_authority_v1` | A0 | `select to_regprocedure('public.paperworld_execution_authority_v1()')` |
| Registry, guard v2, bound attestations | A1.3, A1.3.1 (installed) | `select to_regprocedure('public.paperworld_contract_attested_v2(uuid,uuid,uuid,text,text,jsonb)')` |
| Luna diagnostic claim v1 | `sql/paperworld_luna_execution_v1.sql` | `select to_regprocedure('public.paperworld_luna_diagnostic_claim_v1(uuid,text)')` |

`sha256()` and `gen_random_uuid()` are PostgreSQL built-ins (no extension needed).

**Order** (each step depends on the ones before it):

1. **SQL, in this order:** `sql/paperworld_owner_proposals_v1.sql` (needs `paperworld_agent_messages`, the missions
   table and guard v2), then `sql/paperworld_diagnostic_capability_v1.sql` (needs guard v2 and
   `paperworld_luna_diagnostic_claim_v1`). Both are re-runnable. Effect with the flags off: the confirmation trigger
   only acts on rows carrying `policy.confirmation` or created by a request that consumed a proposal (none exist), so
   every current writer, retry and redo is unchanged; the new tables stay empty.
2. **Edge Functions (flags off):** `paperworld-watch` (a CI initiative never copies an owner's contract or
   confirmation; required before contracts are on, or the v2 guard refuses the initiative), then
   `paperworld-luna-health` (accepts the optional `missionId` and calls `paperworld_luna_diagnostic_permission_v1` /
   `claim_v2`; required before contracts are on, because the server then sends `missionId`, which the deployed
   version rejects as `invalid_action`). Then `paperworld-task-dispatch` (A1.5: the retry inherits through
   `inheritPolicy` and resumes only on its own row; required before contracts are on). The A1.5 `paperworld-watch`
   also drops `redoOf` from a CI initiative (required: a CI initiative copied from a redo of a contract mission is
   otherwise refused by the v2 guard).
3. **Render (flags off):** deploy the server (`v5-matt-task-intake.cjs`, `director-direct-chat.cjs`,
   `matt-delegation.cjs`, `server/authority/*`, and the A1.5 `v5-autonomous-mission-api.cjs` redo). With the flags
   off it behaves exactly as before (v1 and legacy retries and redos keep their exact policy shape).
4. **Gate (post-deploy check, read-only):** the deployed `paperworld-task-dispatch`, `paperworld-watch` and Render
   are the A1.5 commit or later; the database functions are unchanged from the reviewed files (the A1.5 check on
   2026-12-05 found the production bodies of A0, guard v2, inheritance, attestation, `plan_task`, `queue_task` and
   the Luna guards byte-identical to the repository: compare
   `select p.proname, md5(p.prosrc) from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'
   and p.proname like 'paperworld_%'` with a synthetic database built from `tests/sql/paperworld-a1-5-retry-redo.sql`);
   and the five mission triggers are exactly A0, v2, v2 inheritance and the two Luna guards, plus the A1.4
   confirmation trigger after step 1. Do not continue otherwise.
5. **Contracts:** set `PAPERWORLD_A1_CONTRACTS=on` on Render first, then on `paperworld-luna-health`. Never the other
   way round: `paperworld-luna-health` with the flag on refuses a diagnostic request without `missionId`
   (`mission_required`), which a Render server with the flag off does not send.
6. **Confirmations:** only after step 5 works, set `PAPERWORLD_A1_CONFIRMATIONS=on` on Render (it has no effect
   without `PAPERWORLD_A1_CONTRACTS=on`; it needs `paperworld_owner_proposals_v1.sql`).

Semantic activation (the model intent reader, `SEMANTIC_ACTIVATION=false` in `server/authority/a1-contracts.cjs`) stays off throughout; it is not a flag.

**Rollback** (in reverse order): unset `PAPERWORLD_A1_CONFIRMATIONS`, then `PAPERWORLD_A1_CONTRACTS` on
`paperworld-luna-health`, then on Render. With the flags off no new proposal, confirmation or contract is written;
existing contract missions keep their attested contract (guard v2 still applies to them). The SQL may stay installed
(inert); removing it is described at the top of each file and is not needed for a rollback.

- **Changes:**
  - `v5-matt-task-intake.cjs` writes `policy.contract` with `dualWrite(authority, {directorId, provenance:
    {basis, ref:{requestId}}, subject:{owner, mission}, intent: readIntent(request, {directorId})})` next to the
    unchanged `policy.authority`;
  - every reader that will later enforce the contract first calls `verifyBinding` with the mission row and the
    provenance record it fetched itself (A1.2 requirement);
  - read-only investigations (`investigate()`) write their read-only contract too;
  - `taskWritesAllowed` is unchanged: it still enforces `policy.authority` (readers switch in A1.8).
- **Tests:**
  - every existing A0 test passes unchanged;
  - new assertions for the v2 fields;
  - Joey through Matt and Luna maintenance (finding plus regression criterion) still plan and queue;
  - goldens byte-identical.
- **Behaviour change:** none visible. Stored rows gain `policy.contract`.
- **Rollout:** A1.3 is installed in production; follow the A1.4 deployment and activation runbook above.
- **Authorization flow (from A1.3):** insert the contract mission as a draft, run `verifyBinding` with the
  authenticated owner id, call `paperworld_execution_contract_attest_v2`, and only then plan or queue. Retries and
  redos inherit the parent's attestation.
- **Activation benchmark (Self, owner 2026-12-04):** a short owner confirmation ("yes") must authorize exactly the
  proposal Luna just made, without repeating the instruction: a server-issued proposal id bound to owner, thread,
  Director, source request and the exact decision, with an expiry, consumed once, never wider than the proposal. It
  becomes the provenance of a new request. Without a live proposal, "yes" stays conversation. Structured Intent is not
  activated before this holds.
- **Production acceptance (2026-12-05) and hotfix.** The read-only Authority Contract v2 checks passed (attestation and
  diagnostic restrictions). The Self benchmark failed: for "Παρατήρησα ότι η καρτέλα Self δεν ενημερώνεται
  καθημερινά… Μπορείς να μου προτείνεις μια συγκεκριμένη εργασία για τον Developer…" Luna wrote the task as statements
  and said the owner must create it manually; the owner turn was recorded and zero proposals. Root causes: proposals
  depended on a question-shaped regex (`detectOffer`), and the Director prompt did not separate immediate execution
  authority (none in a conversation turn) from the server's ability to prepare a pending proposal. Fix: a structured
  offer line in the existing turn (`offerLinePrompt` / `readOfferLine` / `mayPropose` in
  server/authority/owner-proposals.cjs, wired into direct chat and Matt delegation); the model supplies only the task
  description, the server owns the decision and authorization. Regression tests: the exact production request, the
  production-shaped reply (no line: still zero proposals, nothing guessed), the structured reply (proposal → "ναι" →
  exactly that task, once), Matt delegation, and adversarial lines (position, duplicates, extra keys, bounds, markers,
  bidi, widening text, restricted and discovery requests). Review of #392: the task bound is the installed offer
  constraint (300 characters), and reply + notice are fitted to the real persistence limit (Director replies 2000
  characters; Matt's envelope 5500/6000): the notice and proposal are never cut; a longer reply is shortened at a word
  boundary with a visible marker, and if even that cannot fit no proposal is issued. Both flags are already on, so
  the hotfix takes effect when Render is deployed (owner); then re-run the Self benchmark.

### A1.5 — Retry and redo inherit the contract

**Status: merged (PR #391) and deployed; no flag of its own.** With the A1.4 flags on in production, retries and
redos of contract missions inherit the parent's contract and attestation; v1 and legacy retries and redos keep their
exact previous policy shape.

- **Audit (actual paths):**
  - automatic retry: `queueRetry` in `paperworld-task-dispatch/index.mjs`, reached from `fail()`, the trusted
    verification, the merge-conflict path, the missing-PR path and `sweepRetries` (two retries per original,
    `retryDepth`, deterministic id `paperworld-retry:<parent>`);
  - owner redo: `redo` in `server/v5-autonomous-mission-api.cjs` (stopped `needs_you`/`failed` v1 coding missions of
    the owner's own thread, deterministic id `paperworld-owner-redo:<orig>`);
  - CI initiative: `paperworld-watch` copies the project's latest mission policy (not a retry or redo, but it copied
    `redoOf`; fixed);
  - no other writer copies `retryOf`/`redoOf` (village, proof and resident views only read them).
- **Changes:**
  - one shared helper in `authority-contract.mjs`: `inheritPolicy(parentPolicy, {drop, lineage})` copies the
    parent's policy and carries `authority`, `contract` (through `inheritContract`: validated, copied, never rebuilt)
    and `confirmation` verbatim. Lineage can neither drop nor override them; a parent with an invalid contract, or a
    v1 decision that disagrees with its contract, is not retried or redone (`not_retried`, `redo_authority_invalid`);
  - `queueRetry` and `redo` use it; neither builds or names a contract;
  - interrupted or concurrent requests: an existing row at the deterministic id counts as this retry/redo only if it
    is exactly the row the writer would write (`sameMissionRow`: owner, thread, project, goal, identical policy),
    checked BEFORE it is reported as already started (`already_queued`, `already:true`), also when the row is found
    by the concurrent-insert recovery; otherwise `retry_conflict` / `redo_conflict`;
  - an existing row is resumed only with exactly the expected execution scope (`resumableMission`): a draft with no
    engine and no spec, or a planned row with engine `v1` and exactly the bounded spec the writer plans (allowed
    paths, file limit, required tests, acceptance, summary); any difference is a conflict and nothing is queued.
    Consequence: a resume whose deterministic spec text differs (another stop reason or PR number) is refused rather
    than queued; the owner can redo the stopped task;
  - `paperworld-watch` drops `redoOf` (lineage) from a CI initiative, like `retryOf`, contract and confirmation;
  - unchanged: retry limits (two per original, the last one narrowed to three files), budgets, protected paths,
    the Luna-finding refusal, the `ci_repair` mapping, trusted verification. A redo keeps the original's `retryDepth`.
- **Tests:** `tests/a1-retry-redo.test.cjs` (offline) and `tests/integration/retry-redo-postgres.cjs` against
  PostgreSQL with the production trigger set (`tests/sql/paperworld-a1-5-retry-redo.sql` adds the L8 guard):
  multi-generation retries with inherited attestations and the retry limit; redo after `needs_you`, redo of a redo
  and retry of a redo; a confirmed (A1.4) mission through retry and redo; v1 and legacy rows with their exact
  previous shapes; tampering (widened, dropped, added or moved authorization, another goal, thread or project,
  immutable after insert, forged or invalid parents, an unattested parent left inert); concurrent retries and redo
  taps (one mission, one run); interrupted requests (resume on the same row, refuse a foreign row); the real
  `paperworld-watch` from a redo of a contract mission. Final review: a foreign running row at the retry/redo id is
  never reported as already started (direct and concurrent-recovery paths); a planned row with a changed spec (wider
  paths, more files, other tests or summary, an extra key), no engine or no spec, or a draft that already carries a
  scope, is never resumed. Writer mutations: all caught; the new tests fail on the previous commit.
- **Production schema (read-only check, 2026-12-05):** A0, guard v2, inheritance, attestation, `plan_task`,
  `queue_task` and the Luna guards are byte-identical to the repository; no row has a contract, confirmation or
  attestation; 7 retries and 1 redo exist (all legacy, `retryDepth` ≤ 1).
- **Rollout:** deploy `paperworld-task-dispatch`, `paperworld-watch` and Render (flags off), as in the A1.4 runbook.
  **Rollback:** redeploy the previous versions (the database enforces exact inheritance either way).
- **Resolved in A1.7:** a CI initiative no longer copies the latest mission's policy; it writes its own budget and
  contract (see A1.7).

### A1.6 — Routines write v2

**Status: merged (#393) and installed; first scheduled routine acceptance pending.** Planned as: a new SQL file replaces
`paperworld_v1_stage_routine_draft`; `basis: routine`, `provenance {basis: routine, ref: {routineId, scheduledAt}}`;
capabilities from the registry; `writes` per the existing `routines_start_work` switch (the standing decision is not asked
again); `trustedRoutine()` keeps accepting pre-A1 rows. Implemented exactly so.

**Production audit before the change (read-only, 2026-12-05).** The installed `routine_task_spec`,
`review_due_routines` and `unified_tick` match the repository byte for byte (md5); the installed
`stage_routine_draft` is the Phase 5 writer (same logic, comments stripped). Registry version 2 (Listening and Pokémon
Directors, `max_files` 10; Studio, Wellbeing, Shop and Markets have no project). Controller: `routines_start_work` on,
engine v1, dispatch on. 6 routines (1 enabled, 1 on a coding project), 5 slots, 6 routine missions, none with a
contract and none active. The routines table has only its schedule trigger.

**The routine lifecycle, after A1.6** (one writer: `paperworld_v1_stage_routine_draft`, called only by the five-minute
tick `paperworld_v1_review_due_routines`, which holds an advisory lock):

1. The routine row is locked `FOR UPDATE` and must be enabled, zero-budget, due exactly at this slot, and the slot a
   genuine local occurrence of its schedule (unchanged). **A paused, disabled or deleted routine stages nothing.**
2. The standing decision is read once from the controller (`routines_start_work`, engine v1, `dispatch_enabled`).
3. `paperworld_v1_routine_contract` (security definer, `service_role` only) computes the contract **from trusted records
   only**: the locked routine (owner, project, id), the slot, the new mission id and the SQL Capability Registry. It
   never reads the goal text. Writes → `code_change` and exactly the registry's engine set (`plan, read_repo,
   write_branch, run_tests, draft_pr`); no writes → `conversation`, no capabilities. `protectedPaths []`;
   `maxFiles` = the routine spec's 6, never above the registry; `merge: owner_switch` (unchanged behaviour: the
   owner's merge switch decides, and `noAutoMerge` stays on), `deploy: never`, spend 0. The result passes the guard's
   own structure check or is not stored (then nothing starts: review-only draft, fail closed).
4. Mission (draft) → slot row → `paperworld_execution_contract_attest_v2` (must return `database_record`: the enabled
   routine of this owner, project and thread, and its slot for exactly this time and mission) → `plan_task` →
   `queue_task`, **in one transaction**. Any failure rolls the attestation, plan and queue back together and leaves the
   review-only draft; the slot is never lost and the owner gets the "waits for you" message.
5. One mission per routine and slot (slot primary key, row lock, `next_review_at` check, tick advisory lock). A second
   mission claiming the same slot can never be attested (its slot belongs to another mission), so it never executes.

**The standing decision at every later execution boundary (review of #393).** Trigger
`paperworld_routine_standing_v1` (BEFORE INSERT OR UPDATE on missions, security definer): a routine mission, with or
without a contract, becomes executable Developer work (engine v1: draft → planned, planned → queued, or inserted as
planned/queued) only while its routine is enabled for the same owner **and** the controller has `routines_start_work`,
engine v1 and `dispatch_enabled`, checked in the transition's own transaction:
- queued: the controller row is locked `FOR UPDATE` (the order `queue_task` already uses), so a switch-off either
  commits first (refused) or waits until this mission is queued (in flight);
- the routine row is locked `FOR SHARE NOWAIT`: a pause either commits first (refused), waits until this mission is
  queued, or is in progress (refused as `routine_standing_busy`, fail closed; the dispatch sweep tries again and then
  sees the pause). It never waits, so it cannot deadlock with the tick (routine → controller).

It covers the routine writer, every automatic retry (also a retry of a redo) and a review-only draft left by a failed
staging: such a draft can never start while the standing decision is revoked, even if attested. Unchanged on purpose:
the owner's explicit redo (stored lineage `redoOf` without `retryOf`, of a mission of the same owner and routine) and
in-flight transitions (queued, running, budget pauses and resumes). Routine lineage (`source`, `routineId`,
`scheduledAt`, `retryOf`, `redoOf`) is immutable, so no row can change its class.

**Dispatch (`paperworld-task-dispatch`).** `trustedRoutine()` accepts a routine row with a contract only when the contract
grants writes and its project, routine id and slot are exactly the row's; rows without a contract read as before.
`queueRetry` answers early: it retries a routine mission only while its routine is **enabled now** for the same owner
**and** `routines_start_work` (engine v1, dispatch on) holds; a failed lookup is `retry_failed`, never "on". The
database check above decides; this read only avoids work. Retries and redos inherit the routine contract and its
attestation verbatim (A1.5; `verified_by: inherited`). The owner's redo stays an explicit owner action, also after a
pause or a switch-off.

**Known, unchanged behaviour.** A routine mission already queued or running when the owner pauses the routine or turns
`routines_start_work` off continues to its end (as before A1.6); only new slots and automatic retries stop. Studio and
Wellbeing routines are unchanged (no contract; review-only or reminder).

**Tests.** `tests/sql/paperworld-a1-6-routine-contracts.sql` (exact contracts, attestation, switch off, queue failure,
paused and deleted routines, the tick, forged missions and contracts, immutability, API roles, builder edge cases; it
fails against the Phase 5 writer); `tests/integration/routine-contracts-postgres.cjs` (the real writer through the tick
and the PostgREST emulator, the JS contract checks against the database's contract, 8 concurrent stage calls and 6
concurrent ticks on one slot, a rolled-back and a killed staging transaction, two retry generations and an owner
redo, paused, deleted and unreadable routines on retry, legacy rows staged by the Phase 5 writer, unauthorized
inserts, edits and roles); `tests/a1-routine-contracts.test.cjs`. The A1.4 and A1.5 PostgreSQL integrations now run
on the real routine tables and writers, and pass unchanged; the Phase 5 and routine-loop SQL integrations pass.

**Rollout (owner, in this order).**
1. Deploy `paperworld-task-dispatch` (the `trustedRoutine` contract check and the enabled-routine retry check; it works
   with and without the SQL).
2. Apply `sql/paperworld_routine_contracts_v1.sql` (re-runnable; it replaces one function and adds one function and
   one trigger).
3. Check, read-only, after the next due routine slot: the new routine mission has `policy.contract` with
   `provenance.basis = 'routine'`, an attestation with `verified_by = 'database_record'`, and either status `queued`
   (switch on) or `draft` (switch off).

**Rollback.** Apply `sql/paperworld_routine_contracts_v1_rollback.sql`: it restores the pre-A1.6 writer (byte for byte
the Phase 5 function), removes the A1.6 builder and standing trigger, and **never changes the controller** (the owner's
`routines_start_work`, engine and dispatch settings stay as they are). Do not re-apply
`paperworld_phase5_routines_do_work.sql` for this: it turns `routines_start_work` on. Routine contract missions already
stored stay guarded by the v2 trigger and keep working; the dispatch change needs no rollback.

### A1.7 — CI initiatives, Luna finding tasks and owner drafts write v2

**Status: merged (#394) and deployed; live acceptance pending.** Every automatic or owner-visible source now writes its
**own** contract. No row is ever authorized by copying another row's authorization.

**Production audit before the change (read-only, 2026-12-05).** The installed A0 and v2 guards, `attest_v2`,
`inherit_v2`, `structure_v2`, the Luna finding writer and guard, the A1.6 routine trigger, `plan_task`, `queue_task` and
`queue_mission` match the repository (md5). 7 mission triggers. Controller: engine v1, dispatch on,
`initiatives_paused` false, `routines_start_work` on, live adapter `copilot_agent`. 7 past CI initiatives (all
Listening, none with `authority`; they carried copied keys such as `retryOf`/`retryReason`); 4 Luna finding tasks (all
`planned`, no contract); 0 owner drafts.

**What each writer does now.**

| Source | Writer | Contract | Executable |
|---|---|---|---|
| CI initiative | `paperworld-watch` | `ci_initiative`, `ref {initiativeKey, run}`, writes, registry engine set, `protectedPaths ['.github/']`, `maxFiles` from the brief (≤ registry), `merge: owner_switch`, `deploy: never`, spend 0 | yes, after the database attests it |
| Luna finding task | `paperworld_luna_create_finding_task_v1` (SQL) | `luna_finding`, `ref {findingId}`, `writes:false`, no capabilities, `merge: never` | **never** (stays `planned`) |
| Owner draft (Listening, Pokémon) | mission API `create` (Render) | `owner_draft`, `ref {missionId}`, `writes:false`, no capabilities, `merge: never` | **never** |
| Owner draft (Studio, Wellbeing) | mission API `create` | none (no repository) | never, as before |

1. **CI initiatives (`paperworld-watch`).**
   - The latest mission of the project is read for **the owner and the Matt thread only** (`select=owner_id,thread_id`).
     Its policy is never read: no authority, contract, confirmation, routine metadata, retry/redo lineage or owner
     restriction is inherited, whatever the latest mission is.
   - The policy is the initiative's own: the intake budget (`maxSteps 5`, `maxAiCalls 0`, `maxAttempts 2`, spend 0,
     `noAutoMerge`, `noAutoDeploy`, no permissions), the initiative keys and the contract (`initiativePolicy`).
     `queue_task` then sets `maxAiCalls 1` and `executionMode task_v1`, exactly as for every task.
   - Order: build the contract (`buildInitiativeContract`) → `verifyBinding` (the run belongs to the project's
     repository, the key and the owner) → insert the draft at the deterministic id → `attest_v2` (the database derives
     the id from the key and checks run and workflow: `database_record`) → `plan_task` → `queue_task`. **Nothing is
     planned before the attestation.**
   - Duplicate prevention is unchanged (deterministic id, daily limits, 7-day per-workflow cooldown). A row already at
     the id is resumed only if it is exactly the row this writer writes (`sameMissionRow`, also in its queued form);
     a planned row only with exactly the expected engine and spec (`resumableMission`). Anything else is
     `initiative_conflict`, untouched.
   - The owner's notice ("… gave it to the Developer") is sent only once the work is really queued.
2. **The initiatives switch at the execution boundary.** New trigger `paperworld_initiative_standing_v1` (BEFORE INSERT
   OR UPDATE, security definer): an initiative row (`policy.initiative = true`, with or without a contract, also every
   automatic retry of one) becomes executable (planned or queued) only while `initiatives_paused` is false, engine v1 and
   dispatch on, read in the transition's own transaction. Queueing locks the controller row `FOR UPDATE`, so the owner's
   pause and a queue serialise: a pause that commits first refuses the queue; a queue waits for a pause in progress and
   is then refused. In-flight transitions (budget pauses and resumes, running, stops) are unchanged, as in A1.6. The
   initiative lineage (`initiative`, `initiativeKey`, `initiativeWorkflow`, `initiativeRun`, `retryOf`, `redoOf`) is
   immutable also on legacy rows. `queueRetry` answers early (`not_retried` while paused); the database decides.
3. **Luna finding tasks.** The SQL writer is the L8 writer byte for byte plus one builder call
   (`paperworld_v1_finding_contract`, ids only, structure-checked, `service_role`/definer only) and one policy key.
   The task stays `planned`, as the UI expects. The v2 guard has one A1.7 rule: a `luna_finding` contract is allowed
   only on a `source = luna_finding` row in `draft`, `planned` or `cancelled`, with the V5 planner's engine v1 and an
   object spec. It is **never queued or running, even with an attestation**; the Luna task guard stays in place, so
   steps, retries, redo, the Copilot pilot and the simulation queue are refused as before. The contract is immutable.
4. **Owner drafts.** A mission API draft of a coding project carries a non-executable `owner_draft` contract. The
   attestations table never accepts `owner_draft`, so the database refuses to plan or queue it. `simulate` and `pilot`
   refuse every contract mission before any call (`owner_draft_not_executable`, `contract_mission_not_executable`).
   **Real work is always a separate mission created by the normal planning intake** (Matt or the Director chat), with
   its own `owner_message` contract and attestation; a draft is never mutated into a writing contract (its contract
   is immutable).
5. **Dispatch.** `taskWritesAllowed` trusts a CI initiative with a contract only when it grants writes and names exactly
   this row's key, run and project (`trustedInitiativeContract`); rows without a contract read as before. Protected
   paths and the merge boundary are read from the owner authority or, when there is none, from the row's own contract
   (`ownerScope`): CI work can never touch `.github/`.

**Unchanged on purpose.** Budgets, repository boundaries, the Listening safety rule (Luna opens no CI initiatives),
duplicate prevention, the owner's merge switch, and every existing row: legacy initiatives, finding tasks and drafts
keep their reading. Initiatives already queued or running when the owner pauses continue to their end.

**Tests.** `tests/sql/paperworld-a1-7-source-contracts.sql` (exact finding contract; the real writer as the signed-in
owner; never queued even attested or with the Luna guard disabled; immutability; forged findings; owner drafts never
attested, planned, queued, simulated or piloted; CI provenance forgeries (id, run, owner, marker, copied authority);
`.github/` and `maxFiles`; the switch at plan and queue; in-flight parity; legacy lineage; both rollbacks, including
the v2 rollback with planned finding tasks). `tests/integration/source-contracts-postgres.cjs` (the real watcher with
GitHub stubbed: nothing copied from a rich latest mission, attest before plan, three concurrent runs → one mission and
one notice, a pre-existing foreign row, the pause before planning and a concurrent pause at the queue, a concurrent
pause against a direct queue, initiative retries with a stale reader, tampered contracts, finding tasks and owner drafts
through the real API, the intake creating a separate mission). `tests/a1-source-contracts.test.cjs`, and the A1.3–A1.6
suites updated where they asserted the old behaviour. Mutation checks: removing the `FOR UPDATE`, the switch read, the
in-flight exemption, the lineage rule, the v2 finding rule, the dispatch contract check, the retry switch check,
`ownerScope`, the simulate/pilot refusal, the attestation, the no-copy rule, the row check or the queued-only notice
each fails a test.

**Rollout (owner, in this order).**
1. Apply `sql/paperworld_execution_authority_v2.sql` again (re-runnable; it adds the `luna_finding` rule).
2. Apply `sql/paperworld_source_contracts_v1.sql` (re-runnable; it replaces the finding writer and adds one builder and
   one trigger; no table, controller or switch change).
3. Deploy `paperworld-task-dispatch` (it reads the new contracts; it works with and without the SQL).
4. Deploy `paperworld-watch`, then Render (the mission API).
5. Check, read-only: the next CI initiative has `policy.contract.provenance.basis = 'ci_initiative'`, no `authority`,
   an attestation `database_record`; a new finding task is `planned` with a `luna_finding` contract; a new owner draft
   has an `owner_draft` contract and stays `draft`.

**Rollback.**
- Functions: redeploy the pre-A1.7 `paperworld-watch`, `paperworld-task-dispatch` and Render **first** (the old watcher
  writes no contract, which every guard accepts).
- SQL: apply `sql/paperworld_source_contracts_v1_rollback.sql`. It restores the L8 finding writer byte for byte,
  removes the builder and the initiative trigger, and **never changes the controller** or a mission row. The v2 guard
  (with its `luna_finding` rule) and the Luna task guard stay: rows written under A1.7 stay guarded (a finding task is
  still never queued).
- The v2 rollback (`paperworld_execution_authority_v2_rollback.sql`) is not blocked by planned finding tasks; it is
  still blocked by any executable contract mission.

#### A1.7 review: interrupted initiative recovery

Before this fix a CI initiative interrupted between its steps (insert → attest → plan → queue → notice) was never
finished: the watcher's daily limit and its handled-workflow cooldown already counted the stored row, so the resume
code after them was never reached. Now `paperworld-watch` runs a **bounded reconciliation before discovery**:

- **Scope:** at most 4 rows a run (`RECONCILE_LIMIT`), created in the last 24 hours, `initiative=true`, status
  `draft`, `planned` or in flight (`queued`, `running`, `paused_budget`), only in the initiative projects, oldest first.
  It runs after the owner's pause check (a paused switch advances nothing).
- **Exact identity:** the key must be `ci:<workflow>:<40-hex sha>`, the stored run URL must belong to the project's
  repository and workflow, and the row id must equal the id derived from the key. GitHub must still confirm that exact
  run (same workflow, same commit, same URL, still failing). The owner must be the project's current owner (latest
  engine-v1 mission). The watcher then rebuilds the expected row (goal, budget, v2 contract, provenance) and requires
  an exact match (`sameMissionRow`, or its queued form). Anything else is `initiative_conflict` and the row is left
  untouched. A row without a contract is reported as `reconcile_legacy` and never advanced.
- **Authorization and budgets:** the same attest → plan → queue path as new work. The database re-checks the
  initiatives switch, engine and dispatch at the queue (`paperworld_initiative_standing_v1`), and the queue uses the
  row's own stored budget. Reconciliation **never inserts**, so the daily limit and cooldown still govern new work, and
  nothing is re-created after the window.
- **Truthful, idempotent notices:** the owner hears "gave it to the Developer" only when the work is really queued or
  in flight. The message id is derived from the mission (`resolution=ignore-duplicates`), so a lost notice is sent
  once on a later run and never twice.
- **Tests (real PostgreSQL):** a crash after the insert, after the attestation, after the plan and after the queue
  (lost notice), each followed by a fresh watcher run (finishes exactly that row, no new discovery, one notice) and an
  idempotent third run; pause and resume; a tampered goal, contract, budget or plan; another commit or a passing run on
  GitHub; a row older than the window; a legacy row; a project now owned by someone else. Mutation checks (skip
  reconciliation, the exact-row check, the GitHub check, the owner check, the window bound, the legacy check, the
  notices) are all caught.

### A1.8 — Authority cut-over (installed in production, inactive; activation is a separate owner step)

**What it does.** After the owner activates the cut-over, every new mission row must carry `policy.contract` (v2), and
every execution boundary reads a mission through one reader, `executionDecision()` in
`supabase/functions/paperworld-task-dispatch/execution-authority.mjs`. Installation changes no behaviour: until
activation every row is classified `legacy` exactly as before.

- **Trusted, database-controlled era** (`sql/paperworld_authority_cutover_v1.sql`):
  - two new columns on `paperworld_autonomous_missions_v5`: `authority_inserted_at` and `authority_era`
    (`legacy` | `contract`), `NOT NULL`, **no default** after installation. Existing rows get the install time and
    `legacy` (fast default, then dropped).
  - the trigger `paperworld_authority_cutover_v1` (BEFORE INSERT OR UPDATE; by name it runs before every other mission
    trigger) sets both on INSERT from `clock_timestamp()` and the switch. Whatever a writer sends (a backdated
    `created_at`, a forged era or time) is replaced. `created_at` is never read.
  - the switch is a singleton settings row (`paperworld_authority_cutover_v1`). The guard reads it `FOR SHARE`, and
    activation locks it `FOR UPDATE`, so an insert and an activation are serialized: an insert that began before
    activation commits as `legacy`, every insert after it is `contract`. A missing settings row refuses every insert
    (`authority_cutover_unavailable`): fail closed.
  - UPDATE can never change either column (`authority_cutover_immutable`), and a `contract`-era row can never lose or
    lack its contract (`authority_contract_required`), even with the v2 guard disabled.
  - the settings table refuses DELETE and any UPDATE outside the activation functions. Every change is recorded in the
    append-only `paperworld_authority_cutover_events_v1`. Both tables have RLS on and no API role has any right.
- **Private contracts instead of exemptions.** Studio and Wellbeing drafts (mission API) and their routine reminders
  (routine writer) now carry a v2 contract with `repository:null`, `mode:"conversation"`, `writes:false`, no
  capabilities, `maxFiles:0`, merge and deploy `never`, basis `owner_draft` or `routine`. The v2 guard accepts it only on
  an inert row (no engine, no spec), refuses to attest or queue it, and `authorize()` grants nothing. There is no
  exemption list.
- **Readers.** `executionDecision(mission,{capability})`:
  - a row **with** a contract: `validateContract`, `authorize()` for the exact capability of the boundary (dispatch
    steps map through `STEP_CAPABILITY`: issue→`plan`, agent→`write_branch`, verify→`run_tests`, report→`draft_pr`),
    writes granted, owner and project bound, basis bound (owner bases: the stored v1 view equals the contract's; routine
    and CI: their trusted records), the spec inside the protected paths and file limit;
  - a row **without** a contract: the A0 rules, only when the database classified it `legacy`; a missing, unknown or
    `contract` era refuses (`contract_required`).
  - Used by the dispatch claim of every step, recovery, the sweep, automatic retries, the owner's redo, intake replays
    and the mission list (`server/luna/execution.cjs` re-exports it).
- **No new legacy descendants.** An automatic retry or owner redo of a contract-less row is allowed only when
  `paperworld_v5_authority_cutover_state()` answers exactly `{"active":false,"cutoverAt":null}`. Active, an error or
  any other shape refuses (`legacy_after_cutover`, `409 legacy_redo_after_cutover`). The database also refuses that
  insert on its own. Existing legacy rows still run, can still be cancelled and still complete.
- **Fail closed when a guard is missing (A1.8 review).** While active, the cut-over guard does not rely on the other
  guards. At every INSERT and every execution boundary (an UPDATE that sets or changes the engine or spec, or moves a
  row into an executable status) it:
  - refuses with `authority_guards_unavailable:<items>` unless `paperworld_authority_guards_intact_v1()` is empty:
    every authority trigger (cut-over, v1, v2, inherit, initiative and routine standing, Luna task guard, attestation
    immutability) exists, is enabled and runs exactly its own function, the v2 guard is not frozen, and every guard
    function (and each helper it calls: structure, attestation, inert status, lineage keys, goal hash, initiative id)
    still has the digest recorded when the cut-over file was applied (a replaced or altered function is a missing
    guard);
  - re-checks a contract's structure itself (`authority_contract_invalid:<reason>`) and its attestation for exactly
    this row (`authority_contract_unverified`; an executable row at INSERT only through an attested parent bound to it).
  The v2 guard checks the cut-over guard in turn: once the cut-over is installed, no INSERT and no execution boundary
  passes while the cut-over trigger is disabled, dropped or rebound (otherwise a writer could send its own era and
  time). Cancelling, failing or completing a mission stays possible (not a boundary).
- **Initiative standing by contract provenance (A1.8 review).** `paperworld_initiative_standing_v1` now treats a row
  as initiative work when `policy.initiative` is set **or** its immutable, attested contract's provenance is
  `ci_initiative`. Only the owner's explicit redo itself is exempt (stored lineage `redoOf` without `retryOf`, of the
  same owner's mission in the same project and thread with exactly this contract). An automatic retry of that redo
  carries `retryOf` and needs `initiatives_paused=false`, engine v1 and dispatch on, at plan and at queue; the
  dispatcher's early answer reads the same provenance. Before, such a retry carried no initiative flag and was not held
  to the switch. The lineage and contract of every such row are immutable.
- **Monitoring.** The read-only view `paperworld_authority_legacy_open_v1` (service role only) counts open legacy
  rows by project and status, with the oldest and newest insertion times. The owner reviews it before activation
  (activation prerequisite 4); A1.9 waits for it to reach 0, or for the owner to cancel the remaining legacy rows.

**Tests.** `tests/sql/paperworld-a1-8-authority-cutover.sql` (bypass attempts as every role, a disabled or missing guard
or settings row, timestamp forgery and mutation, private contracts, the view, activation, deactivation, rollback and
reinstall; after activation: forged contracts, executable inserts without an attested parent, every guard disabled,
dropped, rebound or replaced in turn, the initiative redo/retry lineage); `tests/integration/authority-cutover-postgres.cjs`
(concurrent cut-over in both lock orders, the real dispatcher, retry, redo, mission API and intake with the switch
inactive, active and unreadable; the real owner redo of a CI initiative and the real retry of it while paused, also with
a stale controller read; forged contracts through the service-role API, guards disabled and a helper replaced after
activation);
`tests/a1-authority-cutover.test.cjs` (the reader, descendants, private contracts, the SQL source, and the **writer
registry**: it scans `server/`, `supabase/`, `js/`, `scripts/` and `sql/` for every insert shape and fails when a writer
is added, removed or moved without being registered here).

#### A1.8 writer inventory (every path that inserts into `paperworld_autonomous_missions_v5`)

The browser cannot write the table (RLS: `authenticated` has `select` only), so every writer runs with the service role.
No other path creates rows: the Copilot pilot and simulation, `paperworld-copilot-dispatch`, `mike-watch`,
`system-health` and `js/cloud.js` only read or queue existing rows. `tests/a1-authority-cutover.test.cjs` enforces
this table.

| # | Writer (file) | Projects | Contract after A1.8 | Executable |
|---|---|---|---|---|
| 1 | Matt task intake, submit (`v5-matt-task-intake.cjs`) | listening, pokemon | `owner_message` / `director_route` (flag `PAPERWORLD_A1_CONTRACTS` **must be on**) | yes, after attest |
| 2 | Matt intake, investigate (same file) | listening | `owner_message` diagnostic (same flag) | diagnostics only |
| 3 | Mission API create (`v5-autonomous-mission-api.cjs`) | listening, pokemon | `owner_draft` | never |
| 3b | Mission API create | studio, wellbeing | **private** `owner_draft` (A1.8) | never |
| 4 | Mission API redo (same file) | all | inherited verbatim; a legacy original only while inactive | as the original |
| 5 | Dispatcher automatic retry (`paperworld-task-dispatch/index.mjs`) | listening, pokemon | inherited verbatim; a legacy parent only while inactive | as the original |
| 6 | Routine writer `paperworld_v1_stage_routine_draft` (`paperworld_authority_cutover_v1.sql`; superseded versions: `paperworld_routine_contracts_v1.sql`, `paperworld_routine_loop_release_v1.sql`, `paperworld_phase5_routines_do_work.sql`) | listening, pokemon | `routine` | while the routine is enabled |
| 6b | Same routine writer | studio, wellbeing | **private** `routine` (A1.8) | never |
| 7 | CI initiatives (`paperworld-watch/index.mjs`) | listening, pokemon | `ci_initiative` | while initiatives are on |
| 8 | Luna finding task (`paperworld_source_contracts_v1.sql`; superseded: `paperworld_luna_finding_tasks_v1.sql`) | listening | `luna_finding` | never queued |
| — | Rollback files (`*_rollback.sql`) | — | restore older writers | — |

Superseded files are never re-applied after their replacements. A writer rollback (A1.6, A1.7) must never be applied
while the cut-over is active: deactivate first.

#### A1.8 installation (owner; nothing activates)

1. Re-apply `sql/paperworld_execution_authority_v2.sql` (adds the private-contract rule; re-runnable).
2. Apply `sql/paperworld_authority_cutover_v1.sql` (re-runnable). It must come **before** step 3: the new readers
   select `authority_era`.
3. Deploy `paperworld-task-dispatch`, then `paperworld-watch`, then Render on the merged commit.
4. Read-only check: `select public.paperworld_v5_authority_cutover_state()` → `{"active":false,"cutoverAt":null}`;
   `select count(*) from paperworld_autonomous_missions_v5 where authority_era<>'legacy'` → 0; new missions keep
   working exactly as before.

#### A1.8 activation prerequisites (all required; a separate owner decision after installation)

1. Installation steps 1–4 done, and the A1.7 live acceptance of the new source paths passed.
2. `PAPERWORLD_A1_CONTRACTS=on` on Render and on `paperworld-luna-health`, verified: the latest owner-message missions
   carry `policy.contract` (otherwise rows 1–2 are refused after activation).
3. `select public.paperworld_authority_cutover_prerequisites_v1()` (SQL editor, owner) returns `{}`. It checks: the
   cut-over, v1, v2, inherit, initiative, routine and Luna-task triggers enabled; the settings protection; the v2 guard
   not frozen; the trusted columns `NOT NULL` without default; the private contracts for Studio and Wellbeing; the v2
   private rule; the routine and finding writers emit contracts. It includes `paperworld_authority_guards_intact_v1()` (see "Fail closed when a guard
   is missing").
4. Review `select * from public.paperworld_authority_legacy_open_v1`. Those rows keep running, but after activation
   they get no automatic retry and no redo (the owner starts a new request instead).
5. Accept the behaviour change: new Studio and Wellbeing drafts cannot be piloted or simulated (they were never
   executable), and legacy retries and redos stop.

**Activate:** `select public.paperworld_authority_cutover_activate_v1();` (owner only; it refuses with
`authority_cutover_prerequisites:<items>` if anything is missing; idempotent). Verify with the state function and one
new owner message (its row has `authority_era='contract'`).

#### A1.8 rollback (safe order)

- **Turn off** (the normal rollback): `select public.paperworld_authority_cutover_deactivate_v1();`. New rows are
  `legacy` again at once. Rows written while active keep the `contract` era (and their contracts).
- **Uninstall:** first redeploy the pre-A1.8 `paperworld-task-dispatch` and Render, then apply
  `sql/paperworld_authority_cutover_v1_rollback.sql`. It deactivates, removes the guard, state, view, prerequisites
  and activation functions, restores the A1.6 routine writer byte for byte, and keeps the columns (with defaults again)
  and both tables. It never changes a mission row.
- Never roll back the v2 guard, A1.6 or A1.7 while the cut-over is active: deactivate first.
- **Re-applying a guard file** (v2, A1.6, A1.7) after the cut-over file changes the recorded guard functions: re-apply
  `sql/paperworld_authority_cutover_v1.sql` right after it, in the installation order. While active, executable work is
  refused (`authority_guards_unavailable:function:…`) until it is re-applied; nothing unsafe runs in between.
- The uninstall restores the A1.7 initiative standing guard byte for byte as well and removes the integrity check and
  its digests.

### A1.9 — Remove the legacy fallback (after the legacy drain or explicit cancellation)

- **Precondition:** `paperworld_authority_legacy_open_v1` returns 0, or the owner has cancelled the remaining legacy
  rows.
- **Changes:** `taskWritesAllowed` enforces the stored contract only. The legacy reading of goal text is deleted, and
  so is the L18 re-read.
- **Tests:** the legacy-fallback tests are rewritten as "refused without a contract".
- **This completes A1 acceptance:** no caller re-derives authority from text after intake.

### A1.R* — Registry consumers (incremental, in parallel, a few consumers per PR)

Each PR moves one group to the registry. It keeps behaviour with parity tests and lowers the ratchet baseline. R1 adds
the ratchet: a test that counts Director-id literals outside the registry in `server/`, `js/`, `supabase/`, `scripts/`
and `sql/`, and fails if the count grows. Order:

1. **R1 — Engine project lists** (a prerequisite for Alex-lite). **Merged (#396) and deployed** (dispatcher, watcher and Render).
   - `v5-autonomous-policy.cjs` `PROJECTS`, `v5-task-spec.cjs` `REGISTRY` and `github.mjs` `PROJECTS`;
   - the mission API redo allowlist `['listening','pokemon']`.

   What R1 did:
   - `capability-registry.mjs` now derives the engine lists once (`ENGINE_VIEWS`: `engineProjectIds`, `engineProjects`,
     `policyProjects`, `restricted`, `repositories`) and exposes `isEngineProject()` / `engineProject()`. `build()` is
     pure and checks the engine project shape (repository, paths, test ids, file limit, test paths inside the allowed
     paths). `projects.mjs` gained `testPaths`, so it is the only place a repository, path or test id is written.
   - Consumers that now read the views: `v5-autonomous-policy.cjs` (`PROJECTS`, `RESTRICTED`), `v5-task-spec.cjs`
     (`REGISTRY`, and `MAX_FILES`, capped at the old 10), `github.mjs` (`PROJECTS`, and the linked-issue repository
     pattern), the mission API (redo allowlist and both draft Director maps), and also the dispatcher's failed-task sweep
     and the routine reading (`trustedRoutine`), which held the same `['listening','pokemon']` list.
   - Each consumer imports only `ENGINE_VIEWS` and/or `isEngineProject` (a test enforces it), never `check()` or a
     capability, so the migration cannot grant or widen any authority.
   - Behaviour is unchanged: `tests/a1-r1-registry-consumers.test.cjs` compares every list with a snapshot from main
     3516478 (exact JSON, key order included; `github.mjs` key order is the only difference and nothing iterates it), and
     runs the old `v5-autonomous-policy.cjs` and `v5-task-spec.cjs` (kept verbatim as fixtures) side by side with the new
     ones over a matrix of projects, actions, budgets and specs, including prototype keys and unknown projects.
   - **Ratchet** (`scripts/director-literal-ratchet.cjs`, baseline `tests/fixtures/a1-r1-director-literals.json`):
     quoted Director-id literals per file outside the registry sources. Baseline **814 literals in 117 files** (main
     3516478 had 824; R1 removed the 10 in the mission API, the policy and the task spec). A rise or a new file fails; a
     fall also fails until the baseline is lowered with `--write`, in the same PR. The ratchet runs in the existing
     workflow, which a PR touching only `js/`, `scripts/` or `sql/` does not trigger today; widening those paths is an
     owner decision (more CI runs).
   - **Alex-lite readiness:** `deriveEngineViews()` validates a proposed Director and engine project and returns the
     derived lists without registering anything. A test shows a synthetic `paperworld` project reaching every list and
     malformed proposals failing closed; the live registry still has exactly two engine projects. Registering Alex also
     needs R2 (the SQL plan check still has literals) and the AL steps in `SHARED_AUTONOMY_V1.md`.
   - Not in R1: `paperworld-watch` `INITIATIVE_PROJECTS` (`['pokemon']`) is an owner policy choice, not the engine
     list; the Copilot pilot reply names its one fixed pilot repository.
2. **R2 — SQL plan check:** `paperworld_v5_plan_task` reads paths, tests and repository from
   `paperworld_directors_v1` (A1.3) instead of literals. This touches a critical function, so it is a separate PR with its
   own SQL tests. **Merged (#397), installed and verified in production.**

   What R2 did (`sql/paperworld_v5_plan_task_registry_v1.sql`, rollback `…_rollback.sql`):
   - New table `paperworld_engine_projects_v1` (project → allowed path roots, test ids, test paths), GENERATED from the
     JS registry by `scripts/capability-registry-sql.cjs` (`--check` covers both SQL files). Its project must be a
     Director's `project_id`; constraints check every list (size, no NULL, no duplicate, syntax, test paths inside the
     roots, no `assets/`, `addons/`, `node_modules/` root). Read-only for `authenticated` and `service_role`; nobody writes
     it through the API. `paperworld_directors_v1` is not altered (the A1.8 guards read it with `%rowtype`).
   - `paperworld_v5_plan_task` takes the Director, repository and file limit from `paperworld_directors_v1` and the roots
     and test ids from the new table. Everything else is unchanged (shape and sizes, draft only, Director and repository
     binding, noAutoMerge/noAutoDeploy, path syntax, forbidden roots, the event row, security invoker, search_path,
     grants). The file limit is capped at the old 10. Roots are literal prefixes (`starts_with`), never LIKE patterns.
   - Fail closed: an unknown project, a missing table or row, a registry row that fails the same shape checks (re-checked
     inside the function), or a caller without read access refuses. Every refusal condition is `(…) is not false`.
   - **Hardening (a behaviour change for malformed specs only):** the literal function accepted a spec with no
     `projectId`, no `maxFiles` or `maxFiles: null`, or a `null` element in `allowedPaths`, `requiredTests` or
     `acceptance` (a NULL comparison let it through). These are refused now. The JS validators never send such a spec.
   - **Rollback** restores the exact function production ran: the migration saves `pg_get_functiondef` of the
     pre-R2 function (owner-only table) once; the rollback re-creates it, checks the body digest, and drops only what R2
     added. Without a valid saved definition it stops and changes nothing.
   - **A1.8 compatibility:** `plan_task` is not one of the recorded guard functions; installing, re-applying and rolling
     back leave `paperworld_authority_guards_intact_v1()` and `paperworld_authority_cutover_prerequisites_v1()` empty and
     the cut-over inactive. No mission row, setting or schedule changes.
   - **Tests:** `tests/sql/paperworld-a1-r2-plan-task-registry.sql` (side-by-side with the literal function: 832 cases,
     54 accepted, 0 differences besides the hardening; registry-driven answers; fail closed; constraints and grants;
     rollback, including refused rollbacks), `tests/integration/plan-task-registry-postgres.cjs` (Matt intake, owner
     redo, dispatcher retry, with the cut-over off and on), the A1.4–A1.8 integration suites run with R2 installed, and
     `tests/a1-r2-plan-task-registry.test.cjs` (offline).
   - **Ratchet:** unchanged at 814 (R2 adds no Director-id literal: the new function and the rollback hold none). The old
     literals stay in the historical `sql/paperworld_v5_task_engine_v1.sql`, which is no longer the live definition.
   - **Install order (owner, when chosen):** `sql/paperworld_capability_registry_v1.sql` is already current; apply
     `sql/paperworld_v5_plan_task_registry_v1.sql`. No function or server deploy is needed. Re-applying
     `paperworld_v5_task_engine_v1.sql` later would put the literal function back; re-apply R2 after it.
   - **Alex-lite:** a `paperworld` Director and scope row would be accepted by the registry tables, but nothing can run:
     the mission table still allows only the four existing projects (`CHECK (project_id in …)`, R5 work) and Alex is
     not registered. `generateEngine(deriveEngineViews(…))` shows the scope row such a proposal would produce.
3. **R3 — Server chat and delegation lists:** merged (#399) and deployed (Render on 8654843).
   - Explicit chat surface declarations in the Capability Registry derive direct profiles, memory project binding, Matt targets, auto/consult membership, Worker mappings and team snapshot scope. Registration alone enables none of these surfaces.
   - Existing manual wellbeing consent, private redaction, authority, project-specific actions and routing prompt wording are preserved by design. Alex is synthetic only; no new Director is registered.
   - Parity and fail-closed tests cover existing profiles, router prompt/parser, private data and team snapshots; literal ratchet 814 → 770.
4. **R4 — Browser lists:** merged (#400) and deployed (Render on ee07a04). Each list keeps its current members. Character and
   workshop data stay separate and optional.
   - **Browser view:** the registry derives `BROWSER_VIEWS` (a display roster with each Director's id, display name, UI
     project and private flag; the direct-chat, Matt-target, Matt-consent, Matt-reply, Matt-notification, weekly-ideas
     and skills-week lists). The browser cannot import the
     registry module, so `scripts/browser-director-registry.cjs` generates `js/director-registry.js`
     (`window.PaperworldDirectorRegistry`), loaded before every consumer; a test keeps it identical to the registry. It
     carries no capability, engine project, repository, path, contract, Matt profile, route line, alias, Worker or
     consent wording, and grants nothing: the server and RLS stay the authority.
   - **Lists (every one an explicit opt-in):** the A1.R3 chat surfaces give direct chat (also the conversation-store
     threads and the app's chat peers), Matt targets, the wellbeing consent rule and the relayed Matt replies; the
     `browser` opt-ins give weekly ideas (`proposals`), Matt notifications (`mattNotifications`; never for a Director
     whose replies Matt relays) and the public skills week (`skillsWeek`; never for a private Director), each on the
     Directors that had it. Registration alone adds a Director to the display roster only; no consumer reads the
     roster as a surface.
   - **Consumers migrated:** `js/cloud.js` (weekly ideas, direct chat, Matt targets and consent), `js/agents.js` (Matt's
     delegation list), `js/agent-conversation-store.js`, `js/matt-history.js`, `js/skill-week.js`, `js/app.js` (chat
     peers, Matt's journey) and `js/world-dialogue.js` (direct chat, Matt's relayed replies). Not migrated on purpose:
     character, artwork and workshop configuration (portraits, sprites, positions, room maps, greetings) and
     single-Director features (Crow's studio, Luna's and Dave's dashboards).
   - **Fail closed:** every consumer carries the same membership check (verbatim; a test compares them): a list counts
     only if it is an array of distinct ids from a well-formed roster; a missing, malformed, unknown, duplicate or
     throwing entry empties that list. Without a valid view, direct chat, Matt delegation, Director threads, relayed
     replies, notifications, weekly ideas and skills-week candidates are refused; Matt keeps his own thread.
     `js/cloud.js` validates Matt's targets and the consent rule together: every private target must require consent,
     every consent entry must be a private target, and a missing, malformed, empty-while-needed or inconsistent consent
     list refuses all Matt delegation.
   - **Caching:** every migrated script has a new `?v=` in `index.html`, so no browser mixes old and new copies.
   - **Tests:** `tests/a1-r4-browser-registry.test.cjs` (behaviour parity with the code of main 8654843, saved in
     `tests/fixtures/a1-r4-legacy/` and `tests/fixtures/a1-r4-browser-lists.json`, through Node and through the browser
     script path; privacy; adversarial registries against every consumer, including the page-level statements of
     `js/app.js` and `js/world-dialogue.js`; malformed opt-ins; bare and opted-in synthetic Alex run through the actual
     consumers via `deriveBrowserViews()`, without registering). Literal ratchet 770 → 703.
   - **Deploy (owner, when chosen):** the page picks it up with the merged `index.html`; the Render server (which reads
     `js/agents.js` and `js/matt-history.js`) on its next normal deploy. No SQL, settings, secrets or function deploy.
5. **R5+ — SQL `CHECK (director_id in …)` constraints:** one table per PR, each replaced by a foreign key to
   `paperworld_directors_v1`, with a migration test on a copy of the current data. Table 1 (`paperworld_skill_runs_v1`)
   is merged (#401, 9d9f8d4) and installed in production (41 rows kept, both keys validated, permissions unchanged,
   A1.8 integrity and prerequisites clear). Table 2 (`paperworld_skill_analysis_v1`, A1.R6) is merged (#402, d0a2905)
   and installed and verified in production. Table 3 (`paperworld_skill_proposals_v1`, A1.R7) is merged (#403,
   f48e12b) and installed and verified in production. Table 4 (`paperworld_skill_evolution_v1`, A1.R8) is merged (#404),
   last recorded as not applied.
   - **Audit (production schema, read-only, main ee07a04):** 15 CHECK constraints name a Director id, recorded in
     `tests/fixtures/a1-r5-director-checks.json` (schema only, no rows). They differ in kind:
     - *membership lists of Directors only:* `paperworld_skill_runs_v1` (exactly the six registered Directors),
       `paperworld_skill_analysis_v1`, `paperworld_skill_proposals_v1`, `paperworld_skill_evolution_v1`,
       `paperworld_skill_rollbacks_v1` (listening, pokemon, studio, shop), `paperworld_proposals_v1` (five, no
       markets), `paperworld_agent_jobs` (listening only);
     - *agent lists that also hold Matt or a Worker:* `paperworld_agent_threads`, `paperworld_agent_job_events`
       (a Director foreign key cannot cover `matt` or `listening-developer`; they need an agents table or a split
       check);
     - *permission-bearing:* `paperworld_skill_evolution_directors_v1` (the owner-gated evolution enablement) and
       `paperworld_owner_proposals_v1` (the A1.4 authority path);
     - *composite project/Director/Worker tuples:* `paperworld_team_handoffs_v5`, `paperworld_worker_runs_v5`, and the
       mission engine role list `paperworld_autonomous_steps_v5_role_id_check` (A1.8 area);
     - *behaviour, not membership:* `paperworld_skill_runs_v9_shape` (Luna-only turn kinds) stays a CHECK.
     The mission table's `project_id` check is a project check, not a Director check, and is not part of this list.
   - **Safest order** (the `order` field of the fixture): 1 `skill_runs` (exact registry match, one server writer, no
     browser write, no authority role); 2–5 the four skill evolution ledgers (same four-Director list, written by the
     Luna evolution server code); 6 `proposals_v1`; 7 `agent_threads` and 9 `agent_job_events` once non-Director agents
     have a home; 8 `agent_jobs`; 10 the evolution enablement and 11 owner proposals (permission-bearing: owner review
     of each list); 12–14 the composite and mission-engine checks last, after A1.9.
   - **Design (table 1):** two foreign keys replace the CHECK, both `ON UPDATE/DELETE RESTRICT`: `director_id` →
     `paperworld_directors_v1(id)` (only a registered Director) and `director_id` →
     `paperworld_skill_runs_directors_v1(director_id)`, the table's own list. The list is generated by
     `scripts/capability-registry-sql.cjs` from an explicit opt-in in the registry (`tables:['paperworld_skill_runs_v1']`
     on each of the six Directors); registering a Director adds it to no table. The list table and the saved pre-R5
     CHECK have RLS on and no grant to any API role (foreign-key checks run as the table owner). RLS, policies, grants,
     triggers, the v9 shape rule and every other constraint of the ledger are unchanged. The migration refuses
     (`a1_r5_unlisted_rows`) and changes nothing if any existing row's Director is not listed. Production today: 41
     runs, 2 distinct Directors, 0 unlisted.
   - **Preflight (review hardening):** before changing anything, the migration and the rollback verify every existing
     object they would reuse or remove by its catalog definition, never by name: the two keys (single-column
     `director_id`, the expected table and column, MATCH SIMPLE, ON UPDATE/DELETE RESTRICT, validated, not deferrable;
     no other key from the ledger to the registry or the list), the list table (exactly `director_id text`, its primary
     key and one validated RESTRICT key to the registry), the saved copy (exact columns, one row, digest, name and shape)
     and any CHECK under the original name (a validated CHECK equal to the saved definition). Anything else is refused
     with `a1_r5_unexpected_*` / `a1_r5_saved_definition_inconsistent` (rollback: `a1_r5_rollback_*`) and the
     transaction changes nothing. The migration re-checks the keys by definition before dropping the CHECK
     (`a1_r5_postcondition_failed`); the rollback re-checks the restored CHECK before dropping the keys
     (`a1_r5_rollback_check_not_restored`).
   - **Rollback:** `sql/paperworld_skill_runs_director_registry_v1_rollback.sql` restores the saved CHECK (exact
     definition and name, md5-checked, shape-checked; it copies no Director id), then drops the keys, the list and the
     saved table. It refuses if the saved definition is missing or altered, or a row would violate the restored CHECK.
     Roll back R5 before the Capability Registry: the registry's Directors table cannot be dropped while the keys
     reference it.
   - **Tests:** `tests/sql/paperworld-a1-r5-skill-runs-registry.sql` (on 42 representative runs: rows, policies, grants,
     RLS, triggers, other constraints and A1.8 guard digests unchanged; A1.8 prerequisites and cut-over unchanged;
     accept/refuse parity over 19 candidate ids; service_role writes for all six; no API role reads the lists;
     owner-only reads; Alex-lite registered-but-unlisted refused, listed accepted; unlisting, renaming or deleting a
     Director with runs refused; dropping the registry refused; rollback, refused rollbacks and re-apply), the real
     Luna ledger and evolution writers on PostgreSQL with R5 installed, and `tests/a1-r5-db-registry.test.cjs`
     (offline: audit, generated list current, malformed opt-ins fail, Alex-lite through `deriveTableMembers()`,
     migration and rollback shape, CI wiring).
   - **Ratchet:** unchanged at 703. The generated list (6 literals) is a registry-generated source like
     `js/director-registry.js` and is now counted; the old CHECK literals stay in the historical
     `sql/paperworld_skill_ledger_v1.sql`, which is no longer the live definition (re-applying it never re-creates the
     CHECK: the table is created with `if not exists`).
   - **Install order (owner):** **done** — `sql/paperworld_skill_runs_director_registry_v1.sql` applied after the
     current registry. No function, server or settings change. The A1.8 cut-over stays inactive.
6. **R6 — table 2, `paperworld_skill_analysis_v1` (skill analysis snapshots):** merged (#402) and installed and verified
   in production.
   - **Production (read-only):** 0 rows; the CHECK holds exactly Luna, Joey, Crow and James (validated); nothing
     references the table; A1.R5 is installed.
   - **Design:** the hardened A1.R5 pattern, verbatim apart from the names and the error prefix (`a1_r6_`; a unit test
     compares the two files). Two RESTRICT foreign keys, to `paperworld_directors_v1(id)` and to the table's own list
     `paperworld_skill_analysis_directors_v1`, generated from the registry opt-in
     `tables:[…,'paperworld_skill_analysis_v1']` on the same four Directors. Dave and Mike stay skill-ledger members
     only: joining one table never joins another, and registration alone joins none. RLS, the owner-read policy,
     grants, the Skills/Evolution triggers (per-Director gate, linked-snapshot guards), the submission RPC and every
     other constraint are unchanged; the new tables have RLS on and no grant to any API role.
   - **Skills/Evolution behaviour:** the per-Director evolution gate still decides first (a BEFORE trigger); an explicit
     table listing never opens it. The real insert path gives byte-identical answers before and after for 19 candidate
     ids, and the real Luna ledger and evolution writers (the submission RPC included) pass with A1.R5 and A1.R6
     installed.
   - **Tests:** `tests/sql/paperworld-a1-r6-skill-analysis-registry.sql` (built on A1.R5, as in production: 24
     representative snapshots for the four Directors and two owners; installation leaves rows, constraints, policies,
     grants, triggers, Skills functions, evolution gates, A1.R5, A1.8 digests and prerequisites unchanged; membership
     parity at the table rule and on the real path; service role, owner and anon rights; Alex-lite; fail closed;
     rollback with refusals; every A1.R5 hardening case for this table, with exact codes) and
     `tests/a1-r6-skill-analysis-registry.test.cjs` (offline).
   - **Ratchet:** unchanged at 703 (the generated list is a counted registry source; the historical literals stay in
     `sql/paperworld_skill_ledger_v4.sql`).
   - **Install order (owner):** **done** — `sql/paperworld_skill_analysis_director_registry_v1.sql` applied. Rollback:
     `sql/paperworld_skill_analysis_director_registry_v1_rollback.sql`, before any registry rollback.
7. **R7 — table 3, `paperworld_skill_proposals_v1` (skill improvement proposals):** merged (#403, f48e12b) and
   installed and verified in production.
   - **Production (read-only):** 0 proposals; the CHECK holds exactly Luna, Joey, Crow and James (validated); five tables
     reference proposals by id only (details, evaluations, history, public texts, rollbacks), never by Director; A1.R5
     and A1.R6 keys validated; the global Evolution switch and Luna's gate are off.
   - **Design:** the hardened A1.R5/A1.R6 pattern, verbatim apart from the names and `a1_r7_` codes (a unit test compares
     the files). Two RESTRICT foreign keys, to the registry and to `paperworld_skill_proposals_directors_v1`, generated
     from the opt-in `tables:[…,'paperworld_skill_proposals_v1']` on the same four Directors.
   - **Membership is not authority:** the list says only which Directors a proposal row may name. Writing a proposal
     still needs the global switch and the per-Director evolution gate (a BEFORE trigger, and the submission RPC);
     every decision goes through the owner-only RPCs (owner match, expected revision, server-verified evidence);
     approval never applies anything. No function, server or browser code reads any membership list, a listing adds no
     capability, and the evolution gate table cannot be opened for a listed Director (its own CHECK, table 10 of the
     audit, is untouched). Tests prove all of it with a Director listed in every migrated table.
   - **Tests:** `tests/sql/paperworld-a1-r7-skill-proposals-registry.sql` (built on A1.R5 and A1.R6, as in
     production: 24 representative proposals in every lifecycle status; installation leaves rows, constraints,
     policies, grants, triggers, Skills functions, evolution gates, A1.R5, A1.R6 and A1.8 unchanged; membership parity
     at the table rule and on the real path; the owner lifecycle through the real RPCs — submit, foreign and stale
     decisions, approve, reject, withdraw, cooldown, history, nothing applied — identical before, after, after rollback
     and after re-apply, for 19 candidate ids; Alex-lite and membership-is-not-authority; fail closed; rollback with
     refusals; every hardening case with exact codes), the real ledger and evolution writers with A1.R5–A1.R7 installed,
     and `tests/a1-r7-skill-proposals-registry.test.cjs` (offline).
   - **Ratchet:** unchanged at 703 (historical literals stay in `sql/paperworld_skill_ledger_v4.sql`).
   - **Install order (owner, when chosen):** apply `sql/paperworld_skill_proposals_director_registry_v1.sql` (the
     registry, A1.R5 and A1.R6 are already current). Rollback:
     `sql/paperworld_skill_proposals_director_registry_v1_rollback.sql`, before any registry rollback. The A1.8
     cut-over stays inactive.
8. **R8 — table 4, `paperworld_skill_evolution_v1` (the append-only skill evolution history):** merged (#404),
   last recorded as not applied.
   - **Production (read-only):** 0 rows; the CHECK holds exactly Luna, Joey, Crow and James (validated); the only
     trigger is the append-only guard; nothing references the table; 16 owner-only or service-role RPCs write it
     (proposal submit/decide, public text, apply approval, A/B steps, observe-active, rollback propose/decide); A1.R5–R7
     keys validated; the global Evolution switch and Luna's gate are off.
   - **Design:** the hardened A1.R5 pattern, verbatim apart from the names and `a1_r8_` codes (a unit test compares the
     files). Two RESTRICT foreign keys, to the registry and to `paperworld_skill_evolution_history_directors_v1`,
     generated from the opt-in `tables:[…,'paperworld_skill_evolution_v1']` on the same four Directors. The list is
     named `…_evolution_history_directors_v1` because `paperworld_skill_evolution_directors_v1` already exists: it is
     the per-Director evolution **gate** (table 10 of the audit), which R8 never reads, writes or references.
   - **Membership is not skill modification or execution authority:** the list says only which Directors a history
     row may name. Every history row is still written by the unchanged writers behind the global switch, the
     per-Director gate, the owner approval, the approved public text and a finished, accepted evaluation; nothing is
     applied, deployed or rolled back by a listing; the history stays append-only and its event and version rules are
     unchanged. No function, server or browser code reads any membership list.
   - **Tests:** `tests/sql/paperworld-a1-r8-skill-evolution-registry.sql` (built on A1.R5–A1.R7, as in production: 92
     representative rows, every event of the v8 rule; installation leaves rows, constraints, policies, grants, the
     append-only trigger, Skills functions, the evolution gate table and gates, A1.R5–R7 and A1.8 unchanged; membership
     parity; a lifecycle trace through the real writers — submit, foreign and stale decisions, approve, apply refusals
     without public text and without a verified evaluation, public text approval, baseline, loaded, deployed,
     rollback proposal with bad and good evidence, foreign and owner rollback decisions, rolled back, append-only,
     reject, cooldown, withdraw, and the recorded versions — identical before, after, after rollback and after
     re-apply for 19 candidate ids; Alex-lite: listed in all four tables, no writer records anything, no apply, no
     rollback, no gate, no capability; fail closed; rollback; every hardening case with exact codes), the real ledger
     and evolution writers with A1.R5–A1.R8 installed over the ledger suite's full history (deployments and rollbacks
     kept byte for byte), and `tests/a1-r8-skill-evolution-registry.test.cjs` (offline).
   - **Ratchet:** unchanged at 703 (historical literals stay in `sql/paperworld_skill_ledger_v4.sql`).
   - **Install order (owner, when chosen):** apply `sql/paperworld_skill_evolution_director_registry_v1.sql` (the
     registry and A1.R5–R7 are already current). Rollback:
     `sql/paperworld_skill_evolution_director_registry_v1_rollback.sql`, before any registry rollback. The A1.8
     cut-over stays inactive.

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
| Before A1.1 | Confirm the A0 rollout is verified. Approve this plan. **Done (2026-12-04)** |
| A1.1 | Review and merge only. Nothing to apply or deploy |
| A1.2 | Review and merge only. Nothing to apply or deploy. Turning on the model reader later is a separate decision (a few output tokens per reply, no new call) |
| A1.3, A1.3.1 | **Done:** merged, and `paperworld_capability_registry_v1.sql`, then `paperworld_execution_authority_v2.sql`, installed in production (inert until A1.4 is activated). Rollback only with `paperworld_execution_authority_v2_rollback.sql` |
| A1.6 | **Done (merged #393, installed).** Pending: the read-only acceptance after the first scheduled routine slot. Rollback: `sql/paperworld_routine_contracts_v1_rollback.sql` (keeps the controller) |
| A1.7 | Re-apply `sql/paperworld_execution_authority_v2.sql`, apply `sql/paperworld_source_contracts_v1.sql`, deploy `paperworld-task-dispatch`, `paperworld-watch`, then Render; read-only check (see "A1.7", Rollout). Rollback: functions first, then `sql/paperworld_source_contracts_v1_rollback.sql` (keeps the controller) |
| A1.8, R2, R5+ | Apply the SQL file that the PR names, in order |
| A1.4 | **Done (deployed, both flags on).** Followed "A1.4 deployment and activation runbook": apply `paperworld_owner_proposals_v1.sql`, then `paperworld_diagnostic_capability_v1.sql`; deploy `paperworld-watch`, `paperworld-luna-health` (and optionally `paperworld-task-dispatch`), then Render, all with flags off; **only after retry/redo compatibility is verified**, set `PAPERWORLD_A1_CONTRACTS=on` (Render, then `paperworld-luna-health`), then `PAPERWORLD_A1_CONFIRMATIONS=on` (Render) |
| A1.5 | **Done (deployed).** Deployed `paperworld-task-dispatch`, `paperworld-watch` and Render with the flags off (A1.4 runbook steps 2–3), then run the post-deploy check (step 4). This meets the retry/redo gate |
| A1.4 hotfix (PR #392) | **Done (deployed).** The Self contextual-confirmation benchmark passed: the proposal was consumed and exactly one attested mission was queued |
| R1, R3 | Deploy Render, `paperworld-task-dispatch` or `paperworld-watch` as the PR states |
| A1.8 | Install (A1.8 installation), then, separately, activate after the prerequisites (A1.8 activation prerequisites). Rollback: deactivate |
| A1.9 | Confirm the legacy count is 0, or cancel the remaining legacy rows |
| Each PR | Merge after the independent review. A1 PRs are never auto-merged |

## Risks

| Risk | Mitigation |
|---|---|
| The registry diverges from the existing sources during migration | Parity tests in A1.1 against every source (engine projects are read from `projects.mjs`, not copied), and each R-PR removes one source |
| Model output widens authority | The model reader has no input for decision fields; only issued deterministic intents reach `buildContract`; unknown or non-evidence ids reject the whole proposal; tests and mutations in A1.2 |
| A contract is replayed on another owner or mission | `subject` plus `verifyBinding` against server-fetched records (A1.2); the A1.3 SQL guard checks `subject`, provenance and inheritance against the row (implemented) |
| A planned capability is treated as available | Status is part of the registry; `check()` and `validateContract()` refuse anything not `implemented`; the read-only interfaces have no executor. Making one executable needs its implementation, tests and a reviewed status change |
| The cut-over trigger blocks an unexpected writer | Every known writer carries a contract (private ones for Studio and Wellbeing). The writer-registry test fails on a new `INSERT` path. Rollback: deactivate |
| Changes to the SQL plan check (R2) break Joey or Luna planning | Separate PR, full SQL integrations, rollback to the literal version |
| Contract fields leak private data into the public repo | Contracts live only in Supabase. Tests use synthetic ids. provenance references are ids only, never free text |
| A short confirmation ("yes") is detached from the proposal, or authorizes something else | Self benchmark: proposal-bound, expiring, single-use confirmation before Structured Intent activates (A1.4) |
| Scope creep into kernel or Alex work | Out of scope for A1. Steps 3 and 4 have their own plans |
