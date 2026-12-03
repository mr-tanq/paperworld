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
   - The list counts as evidence only when it is **complete**: `total_count` equals what the single page returned, at most 100.
   - Otherwise → `incomplete`. A single match on the first page of a longer list never proves uniqueness (review #379).
2. Keeps only runs that match `findDispatchedRun`: title `paperworld-verify <PR head> <uuid>`, event, branch, path, repository and `run_attempt = 1`.
   - none → `missing`;
   - several → `ambiguous` (never "the latest").
3. Re-reads the run by id. If its identity changed → `ambiguous`.
4. Reads the jobs of that attempt and the workflow blob at the **execution** commit.
5. For a completed, successful run, reads the single `paperworld-result` artifact of that run:
   - the artifact list must also be complete (`total_count` = returned ≤ 100), otherwise `unavailable`;
   - the redirect is read manually;
   - only GitHub storage hosts are accepted;
   - the artifact is downloaded **without** the token;
   - the download is read **as a stream** and cancelled as soon as it passes 1 MiB. A declared `Content-Length` over 1 MiB is refused before reading. The body is never buffered whole with `arrayBuffer()`.
6. Parses the artifact with the Task Engine's **own** `extractTrustedJson` and `validateAttestation`, imported from `../paperworld-task-dispatch/artifact.mjs`, not copied. These check:
   - project `listening`;
   - the exact tested commit;
   - the run's mission;
   - every required test passed and executed.

**The database** (`paperworld_luna_record_verification_v1`, re-applied) decides, in order:

1. `ci_incomplete` (review #379)
2. `ci_ambiguous`
3. `ci_missing`
4. `ci_untrusted_workflow`
5. `ci_untrusted_run` (not dispatch, or not attempt 1)
6. `ci_not_exact_head`
7. `ci_failed`
8. `ci_pending`
9. `ci_unknown`
10. `ci_unattested`
11. `ci_mission_unknown`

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

## B. Automatic pipeline: what 3 December 2026 `late` does and does not prove

### What happened

- The Supabase cron ran.
- All six attempts (06:07–08:37 UTC) found both kinds `not_started`.
- The day ended `late` (`attempts_exhausted`).

**What that proves:** no matching scheduled run was **observed** during those ingestion attempts. Nothing more (review #379). It does **not** prove that GitHub never created a run later in the day.

### Evidence (GitHub run history, GET only, public, observed 2026‑12‑03 18:13 UTC)

`node scripts/luna-schedule-diagnose.cjs 2026-12-03`. Run it with `GITHUB_TOKEN` unset if this environment's token is refused; a refused request is reported as incomplete evidence, never as "no run".

| workflow | cron (committed) | complete list at 18:13 UTC | verdict |
|---|---|---|---|
| `luna-data-health.yml` | `17 5 * * *` | `total_count 0` | `absent_at_observation` (day not over: `whole_day_observed: false`) |
| `luna-app-inspector.yml` | `47 5 * * *` | `total_count 0` | `absent_at_observation` (day not over) |
| `paperworld-v5-unattended.yml` (control) | `17 */6 * * *` | 1 run, 07:46, 89 min after the 06:17 slot | `created` (3 slots without a run) |

Further facts:

- **Each Luna workflow's whole listed history** is one `workflow_dispatch` run (2 December 00:25). No scheduled run is listed, not even a skipped one.
- **The control workflow** has listed about 1–2 runs a day for weeks, often an hour or more after its slot.
- **Timing:** the Luna schedules reached `main` with L6.1 (2 December, about 16:40 UTC). 3 December was the first day they could fire.

### Assessment (what the evidence supports, and what it does not)

**Supported:** during the ingestion window, and up to 18:13 UTC, GitHub had not created (listed) a scheduled run for either Luna workflow. In the same repository, the control schedule was delayed and lost most slots that day. This is consistent with GitHub's best-effort `schedule` event (delays, dropped events).

**Not proven:**

- that GitHub never created the runs later that day;
- *why* GitHub did not fire them.

A later diagnosis run will show `created_after_window` if a delayed run appears, or `absent_at_observation` with `whole_day_observed: true` once the day is over.

### Ruled out as the reason the attempts saw nothing

| candidate | why |
|---|---|
| `LUNA_SCHEDULED_REPORTS` | It **cannot be read from this session**. A value other than `on` gives a *created, skipped* run, and no run at all was listed. The owner should still confirm it is `on` (Settings → Secrets and variables → Actions → Variables). |
| Workflow schedules | Both crons are valid and committed on `main`, and both workflows are `active`. |
| Report discovery filters | The run history lists no scheduled run at all, so no filter could have found one (pinned by a test). |
| Supabase cron / retry window | The cron ran six times inside 06:05–10:00. **Not extended.** |
| Dry run / monitoring | Unrelated; **not touched.** |

### What this PR changes for B

1. **Dashboard wording (exact).**
   - A day that ended `late` with a kind still `not_started` shows: "in none of today's sync attempts was a scheduled run found. This does not prove that GitHub did not create it later."
   - It points to the diagnosis script and the manual run.
   - The day table shows that kind as `not_observed` ("no run observed in the attempts").
   - It never claims GitHub did not create the run, and never blames or clears the variable.
2. **`scripts/luna-schedule-diagnose.cjs`** (read-only, GET only). Per workflow and day it reports:
   - `incomplete_evidence`: the answer failed, was refused, or was not complete (`total_count` ≠ the page, or more than one page). Nothing is concluded.
   - `absent_at_observation`: a complete answer listed no scheduled run at `observed_at`, with `whole_day_observed`.
   - `created_after_window`: a run exists but was created after the 10:00 UTC ingestion window (delayed).
   - `created_skipped`: the variable is not `on`.
   - `created`: the job ran inside the window.
3. **Regression tests** (`tests/luna-schedule-diagnose.test.cjs` and dashboard tests). They cover:
   - each verdict, including paginated or refused answers;
   - that the pipeline reports such a day as `not_started`;
   - that the 06:05–10:00 window, the 6 attempts and the cron `7,37 6-10 * * *` are **unchanged**.

### Options that need the owner's approval (proposed, NOT implemented)

1. **A second cron slot per workflow inside the existing window** (for example L2 `17 5` and `17 7`, L3 `47 5` and `47 7`). This is a schedule change, so it needs separate approval.
2. **Keep the schedules** and use the manual runs on days the dashboard shows `not_observed`.
3. **Not recommended:** Supabase dispatching the workflows (a new write path; `workflow_dispatch` runs would change what the pipeline trusts).

## Tests

| suite | result |
|---|---|
| `tests/luna-verify.test.cjs` | 13/13: dispatch discovery, incomplete or paginated lists, execution vs tested commit, attestation through `artifact.mjs`, streaming size cap, no dispatch |
| `tests/sql/paperworld-luna-resolution.sql` (PostgreSQL) | pass: new reasons, mission identity, strict shape, 512-byte ledger record |
| `tests/luna-dashboard.test.cjs` | 39/39: new reason labels, the `not_observed` wording |
| `tests/luna-schedule-diagnose.test.cjs` | 6/6 |
| All Luna SQL tests (L4, L4 with L9, monitor, pipeline, finding tasks, resolution) | pass |

The full CI unit list and `npm test` are in the PR description.
