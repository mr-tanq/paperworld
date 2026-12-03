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

## 3. Three separate outcome axes

`paperworld_luna_outcomes_v1` shows them side by side and never derives one from another:

| Axis | Source | Default |
|---|---|---|
| `technical_status` | the turn returned text (`succeeded`) or failed at a named stage (`failed`) | `started` |
| `verified_correctness` | an explicit verification (existing `verified_result`) | `not_checked` |
| `owner_satisfaction` | explicit owner feedback only (existing feedback table) | `not_given` |

Silence, generic praise and missing feedback are never success. Validator `no_violation_found` is not correctness.

## 4. Natural feedback (tentative hints)

- The owner's next message in Luna's chat is classified by `contracts.classifyFeedback`: conservative; mixed, hedged,
  quoted, negated or unclear text is `none`. `none` (and silence or praise) records **nothing**.
- A hint (`approve`, `correct`, `reject`, `prefer`) goes to `rpc/paperworld_skill_run_hint_v1`. The database
  correlates it exactly: the owner's own thread with Luna → the latest Luna message **before** this request → the
  linked `reply` run of that message → at most one owner message after it. Anything ambiguous returns `uncorrelated`
  and stores nothing.
- Dedup: an HMAC key (`PAPERWORLD_BRIEF_SALT`, the existing brief-fingerprint policy) over owner, thread and request
  id. Without the salt no hint is sent (never an unkeyed hash). No text, length or text hash is stored.
- A hint is `tentative = true` always. It is **not** approval, a rating or owner satisfaction. `prefer` is an owner
  preference, kept apart from skill weaknesses and missing project knowledge.

## 5. L16 validators

Verdicts: `fail` (a concrete deterministic violation), `no_violation_found` (this check saw nothing — **not** proof of
quality), `inconclusive` (the needed facts were not available; never guessed). Results hold codes only.

| Validator | Applies to | Fails when | Facts used |
|---|---|---|---|
| `execution_claim` | reply, report, idea, review | first-person claim of fixing, deploying, merging/PR, running tests or assigning, not in `executed` | `executed` from the server (e.g. `task_queued`) |
| `production_claim` | reply, report, idea, review | "it is live / in production" without production evidence | `evidence.production` |
| `repository` | all | names a repository other than `mr-tanq/concerts` | `repositories` |
| `friends_edition` | all | proposes a change to the monitor-only Friends Edition | — |
| `scope` | task_spec, review | a spec asks for deploy/merge/secret/workflow/cron/release/token work; a review cites a file that was not read | parsed spec; `evidence.files` |
| `evidence` | reply, report, review | claims inspection/confirmation with no evidence supplied | `evidence.files` |
| `task_spec` | task_spec | the existing planner (`parseModelSpec`) rejects the spec | raw spec |

**Limits (tested):** lexical rules in English and Greek only; negated, hedged and quoted sentences are skipped; an
unusually phrased claim is simply not seen. A run with all `no_violation_found` says nothing about overall quality.

**Layers and hypotheses** (`hypothesisFor`, `attributeDownstream`):
- `repository`, `friends_edition` → `project_knowledge`; other fails → `skill` (`validator_fail`).
- A rejected task spec → `skill_weakness_hypothesis` (a hypothesis only; the turn stays technically `succeeded`).
- Developer failures, failing tests, budget pauses, owner cancellations, Matt or Worker failures → `not_luna`,
  `lunaFailure: false` always.
- A failed turn → `turn_failed`, layer `operational`. A denied Luna skill → `skill_denied`, layer `skill`.

## 6. Privacy

Codes, hashes, counts and ids only: no prompt, reply, brief, memory or feedback text, no email. The prompt is a
sha256; the brief and the hint key are HMACs with the server salt. Owners read only their own rows (RLS); only the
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
- **Test:** `tests/sql/paperworld-skill-ledger.sql` (CI job "Memory owner RLS (isolated PostgreSQL)") checks Crow's
  facts are identical before and after v9, every shape rule, the ref guards, hint correlation (including ambiguity),
  immutability and owner isolation.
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

## 10. Tests and local CI (2026-12-03)

| Check | Result |
|---|---|
| `tests/luna-outcomes.test.cjs` (new) | 10/10 — OFF identical, attribution, dedup, failure paths, feedback ambiguity, privacy |
| `tests/luna-validators.test.cjs` (new) | 12/12 — every validator × verdict, EN/EL, negation/hedge/quote, limits, layers |
| CI unit list (146 files) | 1039/1039 |
| `npm test` | 1471 pass, 0 fail (1 skipped, pre-existing) |
| `tests/sql/paperworld-skill-ledger.sql` (PostgreSQL 16 locally) | `skill ledger sql ok` |
| `skills-golden --check` (default and `PAPERWORLD_SKILLS_ENGINE=off`) | OK, 24 cases |
| `skills-golden` with `PAPERWORLD_LUNA_SKILLS=on` | only `idea/workshop`, `idea/workshop/past` differ (as in Stage 1) |
| `luna-behavior-golden --check` | 72 OFF turns byte-identical |
| Browser tests | 9/9 |
| `node --check js/luna-dashboard.js` | OK |
