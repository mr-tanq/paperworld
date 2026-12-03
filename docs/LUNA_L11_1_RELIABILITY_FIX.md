# Luna 2.0 — L11.1: Reliability Fix

Status: **built, not deployed.** This PR changes:

- the L9 SQL file (re-apply after review);
- the `paperworld-luna-verify` Edge Function (redeploy after review);
- the Luna dashboard text;
- one new read-only diagnosis script.

It does not change:

- schedules, the pipeline window or attempts, the dry run, cron, secrets or permissions;
- the Task Engine or L8;
- AI calls (there are none).

## A. L9 trusted verification: compatibility with the real verifier

### The problem

The L9 verifier looked for a **`pull_request`** run of `paperworld-verify.yml` whose `head_sha` is the PR head. The SQL demanded `event = 'pull_request'` and `runHeadSha = PR head`.

`mr-tanq/concerts`' `paperworld-verify.yml` runs **only by `workflow_dispatch` on `main`**. The V5 Task Engine starts it (`dispatchVerify`) with `commit_sha`, `mission` and `required_tests` as inputs. It finds it again by its title, `paperworld-verify <commit_sha> <mission>` (`findDispatchedRun`), and accepts it only through `getVerifiedRun` + `readTrustedAttestation`.

So no run could ever satisfy L9. Every verification would end as `ci_missing` or `ci_not_exact_head`.

### The fix: the Task Engine's own contract, reused

**Two commits, kept apart:**

| commit | where it comes from | what it is checked for |
|---|---|---|
| **execution** commit | the run's `head_sha` (main) | the pinned workflow blob `5ef7f441…` is read **at this commit** |
| **tested** commit | the run title, confirmed by the attestation's `commit_sha` | must be the PR's exact head |

**The Edge Function** (GET only, `mr-tanq/concerts` only):

1. Lists `paperworld-verify.yml` runs with `event=workflow_dispatch&branch=main`.
2. Keeps only runs that match `findDispatchedRun`: title `paperworld-verify <PR head> <uuid>`, event, branch, path, repository and `run_attempt = 1`.
   - none → `missing`;
   - several → `ambiguous` (never "the latest").
3. Re-reads the run by id. If its identity changed → `ambiguous`.
4. Reads the jobs of that attempt and the workflow blob at the **execution** commit.
5. For a completed, successful run, reads the single `paperworld-result` artifact of that run:
   - the redirect is read manually;
   - only GitHub storage hosts are accepted;
   - the artifact is downloaded **without** the token.
6. Parses the artifact with the Task Engine's **own** `extractTrustedJson` and `validateAttestation`, imported from `../paperworld-task-dispatch/artifact.mjs`, not copied. These check:
   - project `listening`;
   - the exact tested commit;
   - the run's mission;
   - every required test passed and executed.

**The database** (`paperworld_luna_record_verification_v1`, re-applied) decides, in order:

1. `ci_ambiguous`
2. `ci_missing`
3. `ci_untrusted_workflow`
4. `ci_untrusted_run` (not dispatch, or not attempt 1)
5. `ci_not_exact_head`
6. `ci_failed`
7. `ci_pending`
8. `ci_unknown`
9. `ci_unattested`
10. `ci_mission_unknown`

The mission check is the new `paperworld_luna_dispatch_mission_v1`. The mission must be one of the owner's Listening Mirror V5 missions, and its own `requiredTests` must be **exactly** the attested ids (same set, same size).

The ledger keeps a compact CI record of at most 512 bytes: the test count (`testsProven`), never the list.

**What is unchanged:**

- **Nothing is dispatched.** Missing or ambiguous evidence stays `pr_unverified`.
- An owner-linked PR stays a **candidate** (`owner_linked`, `resolved_candidate` at most).
- L8 tasks stay **planned-only**. Attribution (`task_produced`) still requires the task's own succeeded `await_agent` and trusted `verify` steps.
- Green CI or a merge still never resolve anything. Only a newer trusted report can.

### Deployment (after review, by the owner; not done here)

1. Re-apply `sql/paperworld_luna_resolution_v1.sql`. It is idempotent (`create or replace`), and its tables are untouched.
2. Deploy `paperworld-luna-verify` together with `paperworld-task-dispatch/artifact.mjs`, which it imports. Keep `verify_jwt=false`.
3. Order: SQL first. Until both are deployed, a verification fails closed with `luna_evidence_shape`, and nothing is recorded.

## B. Automatic pipeline: why 3 December 2026 ended `late`

### What happened

- The Supabase cron ran.
- All six attempts (06:07–08:37 UTC) found both kinds `not_started`.
- The day ended `late` (`attempts_exhausted`).

### Evidence (GitHub run history, GET only, read on 3 December 2026)

| workflow | cron (committed) | runs GitHub created on 2026‑12‑03 |
|---|---|---|
| `luna-data-health.yml` | `17 5 * * *` | **none** (no run of any event that day) |
| `luna-app-inspector.yml` | `47 5 * * *` | **none** |
| `paperworld-v5-unattended.yml` (control) | `17 */6 * * *` (4 slots) | **1**, created 07:46, 89 minutes after the 06:17 slot; 3 slots dropped |

Further facts:

- **Each Luna workflow's whole history** is one `workflow_dispatch` run, on 2 December at 00:25. No scheduled run has ever been created, and no skipped one either.
- **The whole repository on 3 December** has exactly 1 scheduled run (the control). Everything else was pull requests and Pages.
- **The control workflow before that:** it has fired about 1–2 of its 4 daily slots for weeks, often more than an hour late (for example 1 December 02:31 and 2 December 02:58, with no other run on either day).
- **Timing:** the Luna schedules reached `main` with L6.1 (merged 2 December, about 16:40 UTC). 3 December was the **first** day they could fire.

Reproduce with `node scripts/luna-schedule-diagnose.cjs 2026-12-03`. It answers `cause: github_schedule_not_fired_repository_wide`.

### Cause

**GitHub did not create the scheduled runs.** GitHub's `schedule` event is best effort. Under load it delays runs and can drop them. In this repository it dropped most slots, including both Luna slots on their first day. With no run created, there is nothing to ingest. `not_started` is the correct observation.

### Ruled out

| candidate | why it is not the cause |
|---|---|
| `LUNA_SCHEDULED_REPORTS` | It **cannot be read from this session** (the proxy refuses the variables API). It cannot explain the day either. With the variable not `on`, GitHub still **creates** the scheduled run and only skips its job; the pipeline then records `skipped`, which is final. No run existed at all. The owner should still confirm it is `on` (Settings → Secrets and variables → Actions → Variables), because once GitHub does fire, a wrong value gives `skipped`. |
| Workflow schedules | Both crons are valid and committed on `main`, both workflows are `active`, and the control workflow in the same repository fires (sometimes). |
| Report discovery filters | The pipeline asks for the 3 newest `schedule` runs on `main` and keeps that UTC day's. With zero scheduled runs in the whole history, any filter returns nothing. Not a filter bug (pinned by a test). |
| Supabase cron / retry window | The cron ran six times inside 06:05–10:00. A longer window or more attempts cannot help when no run is ever created. **Not extended.** |
| Dry run / monitoring | Unrelated; **not touched.** |

### What this PR changes for B

1. **The dashboard says what happened.**
   - A day that ended `late` with a kind still `not_started` now shows: "the GitHub did not create today's scheduled run (not even a skipped one). It is not the variable LUNA_SCHEDULED_REPORTS; more attempts do not help when there is no run." It also points to the manual run.
   - The day table shows that kind as `not_created`. Nothing else changes: no SQL, no new state in the database.
2. **`scripts/luna-schedule-diagnose.cjs`** (read-only, GET only, public history).
   - It compares the committed cron slots with the scheduled runs GitHub really created, per UTC day, for both Luna workflows and the control workflow.
   - It tells apart:
     - `not_created` (GitHub never fired);
     - `created_skipped` (the variable is not `on`);
     - `created` (the job ran).
3. **Regression tests** (`tests/luna-schedule-diagnose.test.cjs`, plus dashboard tests). They cover:
   - the 3 December history;
   - the other causes;
   - that the discovery reports such a day as `not_started`;
   - that the 06:05–10:00 window, the 6 attempts and the cron `7,37 6-10 * * *` are **unchanged**.

### Options that need the owner's approval (proposed, NOT implemented)

GitHub's own schedule cannot be made reliable from our side. Choices:

1. **A second cron slot per workflow inside the existing window.** For example, L2 `17 5` and `17 7`, L3 `47 5` and `47 7`.
   - This gives GitHub two chances a day.
   - The pipeline already takes the newest scheduled run of the day.
   - It changes the GitHub schedules, so it needs separate approval.
2. **Keep the schedules and rely on the manual runs** (Data Health / App Inspector) on days the dashboard shows `not_created`.
3. **Not recommended:** having Supabase dispatch the workflows.
   - That is a new dispatch path with write access to Actions.
   - The runs would be `workflow_dispatch`, not `schedule`, so they would change what the pipeline trusts.

## Tests

| suite | result |
|---|---|
| `tests/luna-verify.test.cjs` | 11/11: dispatch discovery, execution vs tested commit, attestation through `artifact.mjs`, no dispatch |
| `tests/sql/paperworld-luna-resolution.sql` (PostgreSQL) | pass: new reasons, mission identity, strict shape, 512-byte ledger record |
| `tests/luna-dashboard.test.cjs` | 39/39: new reason labels, the `not_created` diagnosis |
| `tests/luna-schedule-diagnose.test.cjs` | 5/5 |
| All Luna SQL tests (L4, L4 with L9, monitor, pipeline, finding tasks, resolution) | pass |

The full CI unit list and `npm test` are in the PR description.
