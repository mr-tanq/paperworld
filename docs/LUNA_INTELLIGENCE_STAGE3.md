# Luna Intelligence — Stage 3/3: L17 Skills Evolution

Status: built and tested. **Everything is OFF by default. Nothing is deployed or activated.** This work makes no AI
call and changes no deployment, schedule, secret, permission, notification or skill. Stage 2 (#382, SQL v9) is the
base.

## 1. What this adds

Luna joins the existing V2 Skill Evolution pipeline. It does not get a parallel engine. Crow's behaviour is
byte-identical.

| Existing V2 piece | Stage 3 change |
|---|---|
| Signal Analyzer (`server/skills/signal-analyzer.cjs`) | thresholds unchanged. Reasons, hypotheses and surfaces come from a Director profile. `CROW_PROFILE` is the default, so Crow's output is unchanged. |
| Proposal Engine (`proposals/proposal-engine.cjs`) | profile-driven. Luna candidates are checked by `luna-eval` (segment, size, scope, privacy, authority, selection isolation). |
| Proposal Submission (`proposals/proposal-submit.cjs`) | Luna needs its env gate plus the global DB switch plus its own DB Director row. |
| Evaluation Framework (`evals/ab-runner.cjs`) | blind A/B stays Crow-only. It is refused in code and in the DB for every other Director. |
| Version Monitor (`monitoring/monitor-observe.cjs`) | profile-driven. It recognises Luna's manifest (source `luna`). |
| Rollback | the same lifecycle. The v10 SQL recognises Luna's skills in `first_use`, `last_used_sha` and the rollback evidence. |
| Skill Passport / Town Hall (`js/skill-passport.js`) | Luna collection progress and exception report. No rating prompt and no notification. |

New files:
- `server/skills/evolution-registry.cjs`: the reviewed per-Director registry.
- `server/luna/luna-evidence.cjs`: the evidence adapter.
- `server/luna/luna-eval.cjs`: candidate checks, the synthetic dataset and the A/B plan.
- `server/skills/evals/luna-synthetic-v1.json`
- `sql/paperworld_skill_ledger_v10.sql`
- `tests/luna-evolution.test.cjs`
- `tests/integration/luna-evolution-postgres.cjs`

## 2. Per-Director registry (replaces the Crow-only pilot)

`evolution-registry.cjs` builds `PROFILES` and validates them at load time. The build throws in these cases:
- an unknown or private Director (Dave, Mike);
- a skill that is not assigned to a profile;
- a hypothesis that names an unknown reason;
- a missing label.

| | Crow (`studio-director`) | Luna (`listening-director`) |
|---|---|---|
| evidence | Crow ledger runs (as V2) | `paperworld_luna_evolution_facts_v1` through the adapter |
| surfaces | chat, delegation, thursday-song | daily-idea, task-planning, investigation (the production surfaces that select a Luna skill) |
| view gate | always (as V2) | `PAPERWORLD_LUNA_EVOLUTION=on` |
| proposal gate | `PAPERWORLD_SKILL_PROPOSALS` + DB global | the same, **plus** her DB Director row |
| blind A/B | allowed (as V2) | refused (needs separate approval of 8 calls) |

Luna's hypotheses per skill:
- `investigation-diagnosis`: wrong_scope, missed_problem, unverified_claim, insufficient_evidence.
- `developer-task-planning`: unclear_task, wrong_scope, unverified_claim.
- `product-improvement`: unverified_claim, repeated_idea, not_useful.

Ordinary chat is not a Luna evidence surface. In production, chat selects no skill because no explicit task is
given, and the delegation result is Matt's summary. Chat replies are excluded as `noSkillSurface`. The owner may
still rate a chat reply, but that rating never becomes skill evidence.

Reason types:
- owner preference: `not_useful`.
- missing project knowledge: `repeated_idea`.

Dave and Mike are excluded by the registry, by `viewBlocker` and by the DB check constraint and gate function.

## 3. Evidence adapter (`luna-evidence.cjs`)

The adapter reads only trusted L15/L16 records. It keeps the four signals apart:

- **Technical success** means the run completed. It is never a quality pass.
- **Validator findings** are counts per verdict (pass / fail / inconclusive / no_violation_found). They are shown
  beside the evidence and never count as quality. `no_violation_found` is not a pass. A lexical finding alone is never
  a proven skill weakness: validator findings appear in the report as `validator_findings`, not as a weakness.
- **Verified correctness** is counted separately (`verified`). File references alone do not prove semantic
  correctness, so they are not counted as correct.
- **Explicit owner satisfaction** counts only when all of these hold: feedback source `owner`, a verdict of
  `useful` or `needs_work`, and the verdict is on **Luna's own** result (`result_author = 'director'`).

Excluded runs, each counted once:

| Code | Why |
|---|---|
| `notLuna` | another Director's run |
| `noSkillSurface` | ordinary chat: production selects no Luna skill there |
| `mattSummary` | Matt-authored summary. Its satisfaction is never Luna's. |
| `intermediateTurn`, `unknownTurn` | only result turns count: chat→reply, daily-idea→idea, task-planning→task_spec, investigation→investigation_review |
| `ambiguousResultLink` | the result is linked to more than one run (`result_shared > 0`) |
| `operationalFailure`, `notLunaFailure` | Developer, test, budget or infrastructure exceptions are never attributed to Luna |
| `noLunaSkill` | no Luna skill was active for the run |

**Natural feedback** means tentative conversational hints. It is reported as a count only and is never a rating:
`NATURAL_FEEDBACK = {usedForEvolution:false, reason:'semantic_linkage_not_proven'}`. Stage 2 proves that a hint
belongs to Luna's reply by identity and order. It does not prove that the hint is *about* a particular skill
behaviour. Until that semantic linkage is proven, natural feedback cannot influence evolution.

### Objective outcomes vs subjective ratings (autonomy)

The adapter reports two coverage columns per skill. They are never added together:

- **objective**: runs where a trusted verifier set `verified_correctness`. It counts `verified` and `not_verified`.
  Today no Luna path sets it, so the count is shown as 0 and is never inferred. Validator verdicts are never
  objective outcomes: `no_violation_found` is not "verified", and lexical findings are not quality ratings.
- **subjective**: explicit owner ratings.

The thresholds still count only explicit owner ratings, and objective outcomes never lower or replace them
(`OBJECTIVE_BASIS`). The Passport shows both columns: "Αντικειμενικά επαληθευμένα: x από n · Δικές σου
αξιολογήσεις: y από n".

**Future trusted automatic evaluations that could reduce owner involvement.** None is built or enabled. Each needs
its own reviewed design, its attribution rules, and the owner's approval before it may count:
1. **Task specification accepted by the planner.** `parseModelSpec` and the intake accept or reject Luna's spec
   with no model call. Acceptance is an objective structural outcome of her plan, not of the Developer's later work.
2. **Task specification checked against its own acceptance criteria.** The Developer's tests could exercise the
   criteria Luna wrote. This counts only when the test result is attributable to the criteria (not to the
   Developer, test flakiness or budget), so it needs an attribution rule first.
3. **Investigation claims reproduced.** The L7 Sandbox Inspector or the L9 verifier could confirm or refute a
   finding Luna reported. File references alone never count.
4. **Repeated ideas, detected from the proposal history.** This is an objective `repeated_idea` signal, but it
   points to missing knowledge, not to a skill weakness.
5. **The owner's Yes/No on a daily idea.** This is an explicit owner decision that is already recorded. It could
   count as a rating only if the owner agrees that it means "useful".

Until one of these is approved, evolution needs the owner's explicit ratings. They stay optional: the target is
10 ratings and 50% coverage, not a rating for every answer.

## 4. Minimum evidence (unchanged V2 thresholds)

The Signal Analyzer enforces the existing rules, and the Luna tests and integration test assert them:
- at least 20 independent requests;
- at least 10 explicitly evaluated requests and at least 50% coverage;
- 2 distinct Amsterdam weeks;
- a repeated attributed weakness: at least 4 independent requests and at least 30%;
- at least 3 distinct HMAC brief fingerprints. Each fingerprint must stand for a genuinely distinct brief. A daily
  idea has no owner message, so its brief is the approved project memory it answers (`ideaBrief`, order-insensitive),
  never the date. The same memory on another day is the same brief.
- an active version at least 7 days old;
- a comparable skill version/hash, model and surface;
- one proposal per skill per week (checked in the DB and in the engine);
- a 4-week cooldown after a rejection;
- complete evidence, or no proposal. An incomplete period reports `undetermined`.

## 5. Categories

`classify` separates five outcomes:
- `skill_weakness`
- `owner_preference`
- `missing_knowledge`
- `one_off`: fewer than 4 independent requests
- `unknown`

Operational and not-Luna failures never reach classification: the adapter removes them first and lists them
separately. Only `skill_weakness` can become a proposal candidate.

## 6. Proposal, evaluation and rollback

These reuse the V2 lifecycle unchanged:
- One segment per proposal, with at most 5 lines and 800 characters.
- The version must be newer, with the same scope and no privacy or authority change.
- Selection isolation: for every composer selection, the text changes only for the target skill. Crow's text and
  the other Directors' text are unchanged.

`luna-synthetic-v1.json` holds 12 synthetic cases, 4 per skill. They use the production surfaces that select each
skill: investigation review, task planning and daily idea. Chat and delegation cases are refused. The cases are used
only for deterministic rule checks (`compareLunaOutputs`). Every validator that applies to the turn kind is a
required check:
- a new `fail` is a regression;
- a previous `fail` counts as **fixed** only when it becomes an explicit `no_violation_found`;
- `fail` → `inconclusive` is **unresolved**, not fixed;
- any `inconclusive` required check (a missing verdict counts as one) blocks `eligible_for_owner_review`, through the
  `inconclusive_required_checks` and `unresolved_rule_failures` blockers.

`lunaAbPlan` returns a **plan** of exactly 8 calls (4 cases × 2 versions). It never runs. A future Luna A/B needs
both of these:
1. the owner's separate approval of that exact eight-call budget;
2. a reviewed migration that lifts the v10 A/B guard.

Without an approved A/B, the existing apply RPC cannot deploy a Luna version. So no Luna skill can reach production
from this PR.

## 7. Reporting (Passport / Town Hall)

The Passport shows Luna's collection progress against each threshold. It also shows an exception-based report:
- possible skill weakness;
- possible owner preference;
- possible missing knowledge;
- operational and not-Luna failures;
- ambiguous links;
- validator findings.

**Optional feedback on Luna's real results.** Crow's facts view (`paperworld_skill_run_facts_v1`) excludes L15 runs,
so the app gets a Luna lookup: `lunaRunsForResults` reads `paperworld_luna_outcomes_v1` with the owner's token and
returns only `result_author='director'`, linked, finished runs. `js/skill-feedback.js` is Director-specific:
- Luna's own results get a quiet control with her eight reasons and no note: a chat reply, a daily idea (proposal
  card), a task specification (its planned task) and an investigation review (its read-only job);
- a task plan is labelled "Το σχέδιο εργασίας της Luna (όχι η δουλειά του Developer)";
- Matt's summary of her report never gets the control. The database also refuses Luna's reasons on it (v10 §7);
- nothing is mandatory, and there are no prompts, reminders or stored drafts.

The owner is never asked to rate every answer. The report carries `notifications:false` and `published:false`, and
nothing is sent or published automatically. With the Evolution gate OFF, the Passport shows a quiet `luna_off`
state.

## 8. SQL v10 (`sql/paperworld_skill_ledger_v10.sql`)

The migration is additive and safe to re-run. Install it after v9. Its header describes it in full:
- the per-Director gate table, with RLS read-only for authenticated users and `listening-director` seeded OFF;
- the gate function;
- the proposal and analysis gate triggers;
- the A/B guard;
- Luna surfaces in analysis snapshots;
- `paperworld_skill_source_ok`, and the v8 functions recreated with Luna source recognition (Crow is identical);
- the facts view `paperworld_luna_evolution_facts_v1` (security_invoker and RLS);
- the per-Director gate **inside** the RPCs `paperworld_skill_observe_active_v1`, `paperworld_skill_rollback_propose_v1`
  and `paperworld_skill_proposal_submit_v1`. They return `director_disabled`, read inside the call, so closing the
  gate while a request is in flight stops it at the database. The handlers map this to 403. Crow always passes. The
  owner's rollback *decision* is deliberately not Director-gated: it only records a choice in the safe direction;
- feedback on Matt's summary of a Luna report: a verdict only, never Luna's reasons (`skill_feedback_summary_reasons`).

## 9. Independent controls (all OFF by default)

| Control | Effect |
|---|---|
| `PAPERWORLD_LUNA_SKILLS` (L14) | Luna's skills in prompts. When OFF, every Luna skill reads `disabled`, so no candidate can form. |
| `PAPERWORLD_LUNA_OUTCOMES` (L15) | records Luna's outcomes |
| `PAPERWORLD_LUNA_EVOLUTION` (L17, new) | read-only Luna evolution view and report |
| `PAPERWORLD_SKILL_PROPOSALS` + DB global `proposals_enabled` | existing V2 switches (Crow unchanged) |
| DB `paperworld_skill_evolution_directors_v1.proposals_enabled` (new) | Luna's own proposal switch, false by default |
| `PAPERWORLD_SKILLS_ENGINE=off` | global rollback. It also disables Luna evolution. |

The three Luna gates are independent: any one can be ON while the others are OFF.

## 10. Activation sequence (owner only, later — not part of this PR)

1. Apply `sql/paperworld_skill_ledger_v10.sql` in Supabase, after v9. Nothing changes in behaviour.
   If `PAPERWORLD_LUNA_OUTCOMES` was ever ON before this version is deployed, the daily-idea runs recorded then were
   fingerprinted by date. Leave them out of any decision by starting the evidence after the deploy date.
2. `PAPERWORLD_LUNA_OUTCOMES=on` (if not already on) to collect evidence.
3. `PAPERWORLD_LUNA_SKILLS=on`, so her skills are active and versioned.
4. `PAPERWORLD_LUNA_EVOLUTION=on` to show collection progress and exceptions in the Passport. This is read-only.
5. Wait for the thresholds: 20 requests, 2 weeks, and the active version 7+ days old.
6. Only after a separate owner decision: `PAPERWORLD_SKILL_PROPOSALS=on`, the DB global `proposals_enabled`, and
   `update public.paperworld_skill_evolution_directors_v1 set proposals_enabled=true where director_id='listening-director'`.
   A proposal is then only **presented** for review.
7. Any Luna A/B or deployment needs the separate eight-call approval and a reviewed migration (§6).

## 11. Rollback

Fastest to slowest:
1. Close Luna's proposals with no deploy: `update public.paperworld_skill_evolution_directors_v1 set proposals_enabled=false where director_id='listening-director';`
2. Remove `PAPERWORLD_LUNA_EVOLUTION`. The view and report disappear.
3. Set `PAPERWORLD_SKILLS_ENGINE=off` for the global rollback (Crow and Luna).
4. Run the SQL rollback in the v10 header. It keeps every row and restores the v8 functions.

Crow's settings and the global rollback behave exactly as before.

## 12. Unchanged

These are unchanged:
- L8 planned-only task guards, the monitoring dry run, privacy, and execution restrictions;
- Crow's behaviour, rows, thresholds and A/B;
- prompt bytes (OFF goldens), Luna's replies, and Stage 2 recording;
- pipelines, schedules, secrets, permissions and workflow triggers.

Dave and Mike remain excluded. No skill is modified automatically.

## 13. Review fixes (#383)

| Review point | Fix |
|---|---|
| 1. real feedback availability | `lunaRunsForResults` (Luna outcomes view, Luna's own results only). Director-specific `skill-feedback.js` with Luna's reasons and no note. Controls on her chat replies, ideas, task plans and investigations; never on Matt's summary (also refused in the DB). Optional and quiet |
| 2. realistic evidence tests | the PostgreSQL integration test now creates evidence only through the real handlers (direct-chat hand-off, worker investigation, Matt delegation, daily-idea recorder) with Luna Skills ON. The owner rates through the real app client and RPC. Chat is shown to select no skill. Evidence surfaces are now daily-idea / task-planning / investigation |
| 3. autonomy | objective verified outcomes and subjective ratings are separate coverage columns in the adapter and the Passport. Thresholds are unchanged and validators are never outcomes. Future trusted evaluations are listed in §3 |
| 4. DB gate integrity | the gate sits inside the observation, rollback-proposal and submission RPCs. It is tested on PostgreSQL by closing it while submit and observe requests are in flight; Crow is unchanged |
| 5. evaluation integrity | fail → inconclusive is unresolved, not fixed. Inconclusive required checks block release review. Eval cases are on production surfaces only |
| 6. daily-idea fingerprints | the brief is the approved memory (order-insensitive hash, never stored as text), not the date. Proven on PostgreSQL: same memory on two days gives one fingerprint, different memory gives two |

## 14. Tests and local CI (2026-12-03)

| Check | Result |
|---|---|
| `tests/luna-evolution.test.cjs` | 14/14: registry, Crow identity, adapter, thresholds, categories, report, view, Passport, candidate checks, dataset/A-B plan, engine, submit/monitor gates, inertness |
| `tests/sql/paperworld-skill-ledger.sql` with v10 | `skill ledger sql ok`: gates, triggers, A/B guard, source_ok, facts view and RLS, Crow unchanged |
| `tests/integration/luna-evolution-postgres.cjs` (real PostgreSQL) | pass: gates, candidate, exclusions, RLS, full submit flow (404 → disabled → director disabled → presented → 422 second), DB A/B refusal |
| `tests/integration/luna-ledger-postgres.cjs` | pass (Stage 2 unchanged) |
| CI unit list | 1054/1054 |
| `npm test` | 1486 pass, 0 fail (1 skipped, pre-existing) |
| `skills-golden --check` (default and `PAPERWORLD_SKILLS_ENGINE=off`) | OK |
| `skills-golden` with `PAPERWORLD_LUNA_SKILLS=on` | only `idea/workshop`, `idea/workshop/past` differ (as in Stage 1) |
| `luna-behavior-golden --check` | OK |
| Browser tests | 9/9 |
