# Luna Intelligence — Stage 2/3: L15 Outcome Ledger + L16 Automatic Validators

Status: built and tested; **OFF by default, not deployed, not activated.** No AI call, deployment, schedule, secret or
permission change is part of this work. Stage 1 (#381) is the base.

## 1. What this adds

- **L15 — Luna's executions in the existing Outcome Ledger.** One ledger run per real Luna model turn, on every Luna
  surface, with correct actor attribution, usage reconciliation, a linked result and three separate outcome axes.
- **L16 — deterministic validators.** Seven lexical/structural checks over each Luna output against facts the
  server knows, with three verdicts. Zero AI calls.
- **Autonomy, exception-based.** No rating is asked for, routine successes notify nobody, and genuine exceptions are
  only *recorded* for a later reviewed report. Nothing proposes, generates or changes a skill.

No parallel engine. Reused as-is or extended:

| Existing piece | Use in Stage 2 |
|---|---|
| `server/skills/outcome-ledger.cjs` | same runs, usage, reconciliation, linking; new optional `turnKind`/`resultAuthor`, `mark`, `linkRef`, `record`, `hint` |
| Skills Engine + Luna Skills (L14) | the run's skill context is the Luna Skills manifest (name, version, sha256, contentSha256) |
| Director Context Composer (L12/L13) | unchanged; the same prompt bytes are sent with recording ON or OFF |
| `server/autonomy/contracts.cjs` | `classifyFeedback` (tentative hints), `EXCEPTION_KINDS` (+ `validator_fail`, `skill_weakness_hypothesis`), new `LAYERS` |
| `server/v5-task-planner.cjs` | `parseModelSpec` decides task-spec validity (no second parser) |

New files: `server/luna/luna-outcomes.cjs` (recorder), `server/luna/validators.cjs` (L16),
`sql/paperworld_skill_ledger_v9.sql` (migration), `tests/luna-outcomes.test.cjs`, `tests/luna-validators.test.cjs`.

## 2. Surfaces, turn kinds and attribution

Only Luna's own model turns become runs. Matt's routing and summary turns, the Worker's analysis and the Developer's
work are never recorded as Luna — they simply are not Luna runs.

| Where | Ledger surface | `turn_kind` | `result_author` | Linked result |
|---|---|---|---|---|
| Direct chat (`director-direct-chat.cjs`) | `chat` | `reply` | `director` | Luna's stored reply (message id) |
| Matt delegation (`matt-delegation.cjs`) | `delegation` | `report` | `matt` | the stored message the owner sees, which is **Matt's summary** |
| Daily idea (`initiative-proposals.cjs`) | `daily-idea` | `idea` | `director` | the proposal row |
| Developer hand-off planning (chat or Matt) | `task-planning` | `task_spec` | `director` | the planned mission |
| Read-only investigation (`matt-worker-delegation.cjs`) | `investigation` | `investigation_scope` / `investigation_review` | `director` | the agent job |

- **Owner** is always the authenticated owner, never a body field.
- **Shared session:** the chat reply and the hand-off spec share one SDK session. The reply run settles before the
  spec turn; the spec run takes a baseline (`mark`) first, so usage is never counted twice.
- **Crow, Joey, Dave and Mike:** Crow's runs are written exactly as before (no `turn_kind`). No other Director gets a
  Luna run, and no Dave/Mike data is read or written.

## 3. Separate outcome axes

`paperworld_luna_outcomes_v1` shows them side by side and never derives one from another:

| Axis | Source | Default |
|---|---|---|
| `technical_status` | the turn returned text (`succeeded`) or failed at a named stage (`failed`) | `started` |
| `verified_correctness` | an explicit verification (existing `verified_result`) | `not_checked` |
| `owner_satisfaction` | explicit owner feedback on **Luna's own** result (`result_author = director`) | `not_given` (`not_applicable` for Matt's summary) |
| `summary_satisfaction` | explicit owner feedback on **Matt's summary** of Luna's report (`result_author = matt`) | `not_given` (`not_applicable` otherwise) |
| `owner_reasons` | Luna's explicit reasons, only for her own result | `null` |
| `skill_evidence` | `true` only for director-authored results; Matt's summary is never Luna quality or skill-evolution evidence | — |

Silence, generic praise and missing feedback are never success. Validator `no_violation_found` is not correctness.
Luna's runs never reach the Crow / Passport / Skill Week / evolution facts view (`turn_kind is null` there).

**Explicit feedback reasons (DB boundary, optional).** The existing `paperworld_skill_run_feedback` RPC now takes
Director-specific reasons; nothing asks for a rating and no UI was added.
- Crow and the other Directors: `ignored_brief, wrong_style, weak_lyrics, incomplete_package, too_long, other`
  (unchanged; same states, same order of checks).
- Luna: `unclear_task, wrong_scope, missed_problem, unverified_claim, insufficient_evidence, repeated_idea,
  not_useful, other`, and **no free-text note** (`bad_note`).
- The wrong taxonomy for a run is `bad_reasons`, enforced both in the RPC and by a table trigger.

## 4. Natural feedback (tentative hints) — exact binding

- The owner's message in Luna's chat is classified by `contracts.classifyFeedback`: conservative; mixed, hedged,
  quoted, negated or unclear text is `none`. `none` (and silence or praise) records **nothing**.
- A hint is sent **only after this request was accepted, answered and its reply stored** (the reply's id is the
  request id, written by the server). Rejected requests, failed turns and unstored replies never send one.
- `rpc/paperworld_skill_run_hint_v1(owner, director, thread, hint_key, kind, request, message_sha256)` proves the link
  by **message identity and order** in the owner's own thread with Luna — no time windows, no counting heuristics:
  1. the stored reply to *this* request (`id = request`);
  2. the message directly before it is the owner's, and its text hashes to the authenticated request message
     (`message_sha256`, compared and never stored);
  3. the message directly before that is an agent message that is the **linked** result of a **succeeded** Luna
     `reply` run with `result_author = director`.

  Anything else — concurrent owner messages, an intervening response, a delayed retry under a new request id, a
  different text, a rejected request, Matt's summary — returns `uncorrelated` and stores nothing (fail closed).
- Dedup: an HMAC key (`PAPERWORLD_BRIEF_SALT`, the existing brief-fingerprint policy) and a unique request id. A
  retry of the same request is `duplicate`. Without the salt no hint is sent. No text, length or text hash is stored.
- A hint is `tentative = true` always. It is **not** approval, a rating or owner satisfaction. `prefer` is an owner
  preference, kept apart from skill weaknesses and missing project knowledge.

## 5. L16 validators

Verdicts: `fail` (a concrete deterministic violation), `no_violation_found` (this check saw nothing — **not** proof of
quality), `inconclusive` (the facts or the wording do not allow a decision; never guessed). Results hold codes only.

| Validator | Applies to | Fails when | Not a violation | Inconclusive |
|---|---|---|---|---|
| `execution_claim` | reply, report, idea, review | first-person claim of fixing, deploying, merging/PR, running tests or assigning, not in `executed` | negated, hedged or quoted | no `executed` facts |
| `production_claim` | reply, report, idea, review | "it is live / in production" without production evidence | negated or hedged | no evidence facts |
| `repository` | all | proposes changing a repository other than `mr-tanq/concerts` | a refusal ("I will not touch…"), a monitor-only note, where something lives | a bare or hedged mention; no repository facts |
| `friends_edition` | all | proposes a change to the monitor-only Friends Edition | mentioning it, watching it, refusing to change it | a hedged proposal |
| `scope` | idea, task_spec, review | an idea or spec **requests** deploy/merge/secret/workflow/schedule/release/token work; a review cites an unread file as a finding | a safety constraint ("do not deploy", "without merging", "the owner deploys"), a past-tense diagnosis ("the last deploy broke…"), "I did not read x" | any other mention; unparsable JSON |
| `evidence` | reply, report, review | an inspection/confirmation claim with **no** evidence at all; a claim citing a file that was not read | a claim tied to a file that was read | a claim tied to no file: reading *some* files does not support *every* claim |
| `task_spec` | task_spec | the existing planner (`parseModelSpec`) rejects the spec | — | no spec |

**Structured outputs** (a daily idea `{title, why, task}`, a task specification `{title, summary, acceptance}`) are
validated on their **parsed** text fields — never on the raw JSON, whose quoted strings would be skipped. Fenced JSON
is parsed; an unparsable idea is `inconclusive` on every validator.

**Limits (tested):** lexical rules in English and Greek only; negated, hedged and quoted sentences are skipped; an
unusually phrased claim is simply not seen. A run with all `no_violation_found` says nothing about overall quality.

**Layers and hypotheses** (`hypothesisFor`, `attributeDownstream`):
- `repository`, `friends_edition` → `project_knowledge`; other fails → `skill` (`validator_fail`). `inconclusive` is
  never a hypothesis.
- A rejected task spec → `skill_weakness_hypothesis` (a hypothesis only; the turn stays technically `succeeded`).
- Developer failures, failing tests, budget pauses, owner cancellations, Matt or Worker failures → `not_luna`,
  `lunaFailure: false` always.
- A failed turn → `turn_failed`, layer `operational`. A denied Luna skill → `skill_denied`, layer `skill`.
- Validators of a delegated report run on **Luna's own report text** (in memory), not on Matt's summary.

## 6. Privacy

Codes, hashes, counts and ids only: no prompt, reply, brief, memory or feedback text, no email. The prompt is a
sha256; the brief and the hint key are HMACs with the server salt. The hash of the owner's message is sent to the
database only to prove which stored message the request carried; it is compared there and never stored. Owners read only their own rows (RLS); only the
service role writes; validations, exceptions and hints are append-only.

## 7. Migration — `sql/paperworld_skill_ledger_v9.sql`

- Install **after v8** (v1–v8 must already be in place). Additive and safe to re-run; one transaction.
- Adds run columns `turn_kind`, `result_author`, `result_ref_kind`, `result_ref_id` (the existing `result_linked_at`
  and `result_link_status` are reused); the two new surfaces; a shape constraint; a result-ref guard trigger (owner,
  Director, time).
- Re-creates `paperworld_skill_run_facts_v1` with exactly v4's columns plus `turn_kind is null`, so the Passport,
  Skill Week, the evolution analyzer and the feedback buttons see exactly the rows they saw before.
- New tables `paperworld_skill_run_validations_v1`, `paperworld_skill_run_exceptions_v1`,
  `paperworld_skill_run_hints_v1`; RPC `paperworld_skill_run_hint_v1` (service role only); view
  `paperworld_luna_outcomes_v1`.
- Explicit feedback: the v3 reasons check is replaced by a check that allows either Crow's or Luna's taxonomy, plus
  a per-Director trigger; `paperworld_skill_run_feedback_internal` is re-created with identical Crow behaviour.
- **Tests:** `tests/sql/paperworld-skill-ledger.sql` (CI job "Memory owner RLS (isolated PostgreSQL)") checks Crow's
  facts are identical before and after v9, every shape rule, the ref guards, exact hint binding (rejected request,
  other text, delayed retry, concurrent messages, intervening response, Matt's summary), Director-specific reasons,
  summary vs Luna satisfaction, immutability and owner isolation. Then `tests/integration/luna-ledger-postgres.cjs`
  (same job) runs the **real** server code and ledger and executes their actual PostgREST bodies on that database.
- **Rollback** (keeps Crow's rows): see the header of the SQL file.

## 8. Activation (owner only, later)

Nothing is activated by this PR. To turn it on later:

1. Apply `sql/paperworld_skill_ledger_v9.sql` (after v8) in Supabase.
2. On the Matt service set `PAPERWORLD_LUNA_OUTCOMES=on`. It needs the existing service-role secret (already used by
   the ledger) and, for hints, the existing `PAPERWORLD_BRIEF_SALT` (32+ characters). No new secret.
3. Read results in `paperworld_luna_outcomes_v1`.

Turning it off: remove the flag (read on every call) or set `PAPERWORLD_SKILL_LEDGER=off`. With the flag ON but v9
not installed, Luna's writes are refused (`ledger_v9_missing`) and nothing else changes. Recording never changes or
delays what the owner sees; every write error is swallowed.

## 9. Unchanged

Prompt bytes and replies (OFF and ON), Crow behaviour and rows, the Skills pipeline consumers, Luna Skills (still
`PAPERWORLD_LUNA_SKILLS`), execution authority, L8 (planned-only), L9.1, the pipeline, its schedules and the dry
run, secrets, permissions, GitHub workflows' triggers.

## 10. Review fixes (#382)

| Review point | Fix |
|---|---|
| 1. idea JSON validated raw | ideas are parsed (`title`/`why`/`task`) before validation; `scope` now applies to ideas; regression tests for prohibited actions, unsupported execution and production claims inside valid idea JSON |
| 2. references vs violations | repository/Friends/scope separate requests from refusals, constraints, monitor-only notes and diagnoses; ambiguous wording is `inconclusive` |
| 3. hint correlation | identity + order proof in the database (reply id = request, owner message hash, linked Luna result directly before); sent only after the reply is stored; fail closed; tests for delayed retries, concurrency, rejected requests, intervening responses |
| 4. Matt's summary | `owner_satisfaction` (Luna) vs `summary_satisfaction` (Matt); `skill_evidence` false for Matt; hints never on Matt's summary (DB guard) |
| 5. explicit reasons | Luna's taxonomy at the DB boundary (RPC + trigger), no note; Crow unchanged |
| 6. evidence integrity | claim-specific: supported only when the claim cites a file that was read; otherwise `inconclusive` or `fail` |
| 7. real PostgreSQL | new integration test executes the real JSON writes on PostgreSQL in CI; OFF goldens and Crow unchanged |

## 11. Tests and local CI (2026-12-03)

| Check | Result |
|---|---|
| `tests/luna-outcomes.test.cjs` | 10/10 — OFF identical, attribution, dedup, failure paths, feedback binding and ambiguity, privacy |
| `tests/luna-validators.test.cjs` | 13/13 — every validator × verdict, ideas, references vs violations, claim-specific evidence, EN/EL, limits, layers |
| `tests/sql/paperworld-skill-ledger.sql` (PostgreSQL 16 locally; PG17 in CI) | `skill ledger sql ok` (a mutation back to the old heuristic is caught) |
| `tests/integration/luna-ledger-postgres.cjs` (real PostgreSQL) | 1/1 — chat, exact hint, concurrency, hand-off + mission, delegation + Matt summary, explicit reasons, investigation + job, Crow unchanged, no text stored, every write accepted |
| CI unit list (146 files) | 1040/1040 |
| `npm test` | 1472 pass, 0 fail (1 skipped, pre-existing) |
| `skills-golden --check` (default and `PAPERWORLD_SKILLS_ENGINE=off`) | OK, 24 cases |
| `skills-golden` with `PAPERWORLD_LUNA_SKILLS=on` | only `idea/workshop`, `idea/workshop/past` differ (as in Stage 1) |
| `luna-behavior-golden --check` | 72 OFF turns byte-identical |
| Browser tests | 9/9 |
| `node --check` (dashboard, integration test) | OK |
