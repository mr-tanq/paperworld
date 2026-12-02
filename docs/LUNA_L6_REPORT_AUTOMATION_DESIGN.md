# Luna L6.1 — automatic report pipeline (BUILT, NOT ACTIVATED)

Status: **implemented in the L6.1 PR, every part OFF**. Merging and deploying it changes nothing that
runs: no schedule job runs, no cron job exists, no owner is enabled. Activation is a separate step
with its own approval (below).

## Why this exists

L6 monitoring (`paperworld-luna-monitor`) only **reads findings that already exist** in L4. New
findings appear only when the L2 (`luna-data-health.yml`) and L3 (`luna-app-inspector.yml`) workflows
run and their verified reports are ingested. Before L6.1 both steps were manual. L6.1 makes them
daily and automatic, with every safety proof unchanged. L6's 48-hour freshness guard still applies:
if the pipeline stops, the monitor falls back to `stale_reports` and judges nothing.

## What it does once activated

| Time (UTC) | What | Where |
| --- | --- | --- |
| 05:17 | L2 data health runs (scheduled) | GitHub Actions |
| 05:47 | L3 app inspector runs (scheduled) | GitHub Actions |
| :07 and :37, 06:00–10:59 | wake-up first finalizes days that can no longer finish, then checks in SQL whether an attempt is due; only then one HTTP call | pg_cron → `paperworld_luna_pipeline_wakeup()` |
| on a due attempt | claim → ask GitHub whether **today's scheduled runs have completed** → ingest the successful ones through the unchanged verified L4 path → re-read what L4 really stored → record the outcome per kind | `paperworld-luna-health` scheduled entry |

GitHub may start scheduled runs late. That is why ingestion looks at the real state of each run
(`not_started`, `running`, `succeeded`, `skipped`, `failed`) instead of assuming a fixed time, and
retries the kinds that are not finished yet.

### Rules enforced by the database (`sql/paperworld_luna_pipeline_v1.sql`)

- Every owner starts `off`. Only the owner, signed in, can `enable` (that is the approval; the app
  never offers it). `disable`, `kill` and `clear_kill` are always allowed; `clear_kill` returns to `off`.
- An attempt is due only when: enabled, not killed, between 06:05 and 10:00 UTC, the day is not
  finished, fewer than 6 attempts today, and at least 25 minutes since the last one.
- One claim at a time (row lock on the owner's settings): parallel wake-ups never run twice.
- A finish must carry the attempt it claimed; an older attempt cannot overwrite a newer result.
- **Kill safety.** Every owner control (`enable`, `disable`, `kill`, `clear_kill`) raises the settings
  `revision`. A claim records the revision it was made under and the Edge Function carries it.
  `paperworld_luna_pipeline_active_v1(owner, revision)` is checked before the ingestion gate, before
  each kind's verification and again right before each ingest RPC, and `finish_v1` re-checks it under
  the row lock: if the pipeline was disabled, killed or re-activated since the claim, the attempt stops
  ingesting and its finish is recorded only as `cancelled` (no kind outcome changes).
- Per kind: `stored`, `failed`, `skipped` are final for the day. `running`, `not_started`, `rejected`
  and `error` are retried within the bound. A kind once `stored` stays stored and is not read again.
- **Stored is not usable.** `stored` means L4 really holds exactly this scheduled run attempt
  (`paperworld_luna_pipeline_stored_v1`: same workflow, run, attempt, event `schedule`, and — when just
  ingested — the same artifact and report digests). The ingest answer (`applied`, `duplicate`,
  `stored_not_applied`) is never enough by itself. `usable` (recorded per kind) additionally needs the
  report to be applied as current, digest-verified and generated within 48 hours: what L6 can use.
- Day state: `done` (both stored), `failed` (both final, not both stored), `late`, otherwise `waiting`.
- **Deterministic finalization.** A `waiting` day becomes `late` (with the reason) when it can no
  longer finish, even if the last attempt never reported: all 6 attempts used (`attempts_exhausted`),
  the 10:00 UTC window closed (`window_expired`) or the UTC day ended (`day_ended`). An attempt that may
  still be running gets 5 minutes. Done by every wake-up (including 10:07 and 10:37, which make no HTTP
  call) and by every claim; a finish that arrives afterwards is answered `already_final`.
- Retention: day rows older than 60 days (at most 100 per claim).

### Ingestion changes (`paperworld-luna-health`)

- Accepted run events: `workflow_dispatch` **and** `schedule` (exact case), for the two approved
  workflow files only, on `main`, from `mr-tanq/paperworld`. The run and its exact attempt must have
  the same event. Every other proof is unchanged: attempt record, commit on main, single artifact of
  this attempt, GitHub digest, size caps, shared report contract, generated inside the attempt.
- `push`, `pull_request`, `workflow_run`, `repository_dispatch`, a fork, another branch or another
  workflow file stay rejected (Edge Function **and** SQL `paperworld_luna_ingest_v1`).
- L4 stores the event (`paperworld_luna_inspections_v1.event`, checked to the two values), so the
  dashboard can show automatic successes separately from manual ones.
- New entry: `POST {"action":"ingest","source":"schedule"}` with the **existing** trigger secret
  (`PAPERWORLD_DISPATCH_TRIGGER_SECRET`, compared in constant time). It acts only for
  `PAPERWORLD_OWNER_ID`, never accepts a browser origin, and uses the existing ingestion gate
  (1 per 60 s, 12 per hour) and the GitHub request cap. The owner's session does not work on this
  entry, and the trigger secret is refused on the owner's entry without being forwarded anywhere.
- **Time limits.** The scheduled entry has 38 s for its work (claim, GitHub, downloads, ingestion,
  re-reads) and a separate 7 s reserved for the final `finish_v1` RPC: at most 45 s, inside the
  60 s HTTP timeout of the wake-up's `net.http_post`, so pg_net never cuts an attempt short and the
  outcome is always recorded. A kind that runs out of time is recorded as `error` and retried.
- **Skipped jobs.** GitHub documents that a job skipped by its `if:` condition can make the run report
  `success`. So when a successful scheduled run has no artifact of its attempt, the function reads the
  jobs of that exact attempt (`/actions/runs/{id}/attempts/{n}/jobs`): all jobs `skipped` → `skipped`
  (the variable is off); a failed/cancelled/timed-out job → `failed`; anything else → `rejected`.

### Deployment: `verify_jwt=false` (required)

The Supabase gateway can only verify Supabase JWTs; it would refuse the custom trigger secret before
the function runs. So `paperworld-luna-health` must be deployed with **`verify_jwt=false`**, and the
function authenticates every request itself, fail closed, before any GitHub, storage or ingestion call:

- **Manual entry** (`{"action":"ingest"}`): unchanged and mandatory — the Bearer token is verified online
  with Supabase Auth `/auth/v1/user`, and the user must equal `PAPERWORLD_OWNER_ID` (else 401/403).
  The trigger secret presented here is refused without being forwarded.
- **Scheduled entry** (`{"action":"ingest","source":"schedule"}`): only the trigger secret; no browser
  origin; the env off switch is checked first.

This is the same pattern already used and documented for other PAPERWORLD functions that perform
their own `/auth/v1/user` verification (`docs/WORKER-BRIDGE.md`) or a trigger secret
(`docs/V5_DISPATCH_CREDENTIAL_RECOVERY.md`).
- No new secret, no AI, no notification, no Developer assignment, no GitHub write.

## Independent off switches (any one is enough)

| # | Switch | Effect | Who |
| --- | --- | --- | --- |
| 1 | GitHub repository variable `LUNA_SCHEDULED_REPORTS` not `on` (default: unset) | scheduled L2/L3 jobs are skipped (no runner minutes); manual dispatch still works | owner, GitHub settings |
| 2 | Edge env `PAPERWORLD_LUNA_INGEST_CRON_OFF` set (any value) | the scheduled entry refuses first, contacts nothing | owner, Supabase secrets |
| 3 | `paperworld_luna_pipeline_control_v1('kill')` or `('disable')` | nothing is due; the wake-up makes no HTTP call | owner (kill also in the dashboard, two presses) |
| 4 | `select cron.unschedule('paperworld-luna-pipeline');` | nothing wakes up | owner, SQL |

## Activation (separate approval; NOT part of the L6.1 merge)

1. Re-apply `sql/paperworld_luna_health_v1.sql` (idempotent: adds `event`, accepts `schedule`) and
   apply `sql/paperworld_luna_pipeline_v1.sql`.
2. Deploy `paperworld-luna-health` with `verify_jwt=false` (see Deployment above; leave
   `PAPERWORLD_LUNA_INGEST_CRON_OFF` unset only when ready).
3. Set the GitHub repository variable `LUNA_SCHEDULED_REPORTS=on`.
4. As the owner, signed in: `select public.paperworld_luna_pipeline_control_v1('enable');`
5. Apply `sql/paperworld_luna_pipeline_schedule_v1.ACTIVATION.sql` (the only cron job).

L6 monitoring keeps its own approvals (dry run, then live) and is not touched by any of this.

## Dashboard ("Αυτόματοι έλεγχοι")

- Last successful automatic report per kind (L4 rows with `event='schedule'` that are applied and
  digest-verified).
- Next scheduled run per kind (only while on; otherwise "ανενεργό"), with the note that GitHub may
  start it late.
- Delays: day `late` (with its reason), a kind `failed` / `skipped` / `rejected`, a kind stored today
  but not usable, no attempt by 10:00 UTC, or no automatic success for 26 hours (only while on, and
  not on the day it was enabled).
- Kill switch (two presses). Enabling is never offered in the app.

## Free-plan budget (checked)

Measured in production (read-only) on 2026-12-02: database 23 MB of 500 MB; `cron.job_run_details`
3.7 MB, about 1.8k cron runs a day from the 6 existing jobs; GitHub REST rate limit 15,000 requests
per hour for the token in use; last L2 run about 23 s and last L3 run about 61 s of runtime.

Supabase free plan (official docs, read through the Supabase docs search): 500,000 Edge Function
invocations a month, 500 MB database (read-only above it), 5 GB egress, at most 8 cron jobs running
at the same time, each at most 10 minutes; free projects pause after a week of low activity.
`cron.job_run_details` is never pruned automatically.

| Item | Per day | Per month | Limit |
| --- | --- | --- | --- |
| Cron wake-ups (SQL only) | 10 | ~300 | concurrency 8; each finishes in milliseconds |
| Edge invocations | ≤6 (normally 1–2) | ≤180 | 500,000 |
| GitHub API requests | ≤12 per attempt (hard cap 50) | — | 15,000 per hour |
| GitHub Actions runs | 2 (~1.5 min real runtime) | ~60 | public repository |
| New DB rows | ~2 inspections + checks, 1 day row | — | L4 keeps 120 days; day rows 60 days |
| `cron.job_run_details` | +10 rows | +300 rows | tiny next to the existing ~1.8k a day |

Not verified online: `docs.github.com` was not reachable from the build environment. The review
cites GitHub's documentation that a skipped job can report `success` (handled above). From GitHub's
documentation as known, not re-checked here: scheduled workflows can start late at busy times;
in a public repository scheduled workflows are disabled automatically after 60 days without
repository activity; standard GitHub-hosted runners are free for public repositories. The owner
should confirm these in the GitHub docs before activation.

## Tests (synthetic only, no real AI, GitHub or Supabase)

- `tests/luna-health-ingest.test.cjs`: schedule accepted with all proofs; push / pull_request /
  workflow_run / repository_dispatch / wrong case rejected; attempt event must match; scheduled
  entry auth, origin, env off switch, owner; not due = no GitHub; run states; today only; newest run;
  dedupe of stored kinds and stored attempts; rate limit, rejection and GitHub errors recorded.
  Review fixes: forged/absent tokens never pass the online owner check and the secret is never
  forwarded; time limits agree with the SQL timeout and finish is sent after a slow attempt;
  duplicate / stored_not_applied without the real stored record, other event / attempt / digests →
  rejected, stored-but-not-usable kept apart; disable/kill mid-attempt stops ingestion and the claimed
  revision is carried; skipped vs failed vs rejected from the attempt's real job conclusions.
- `tests/sql/paperworld-luna-pipeline.sql`: off by default, controls + kill, window, spacing, ≤6
  attempts, late, stale finish, final outcomes, stored stays stored, retention, row lock, grants, RLS,
  wake-up without HTTP, and the hand-off to L6 freshness; revisions (disable, kill, re-activation and a
  forged revision never record), stored_v1 facts and usable rules, and finalization of exhausted
  attempts, expired windows and ended days (also by the wake-up), with the 5-minute grace.
- `tests/sql/paperworld-luna-health.sql`: `schedule` stored as such; other events rejected.
- `tests/luna-pipeline-e2e.test.cjs`: real PostgreSQL + real Edge code + synthetic GitHub, from off →
  enable → attempt 1 (L3 still running) → attempt 2 disabled mid-attempt (nothing recorded) →
  re-enable → attempt 3 (done, usable) → L6 fresh → dashboard model → kill switches.
- Workflow tests: one schedule each, manual dispatch kept, job gated by the variable, read-only.
- Dashboard unit + browser tests (phone and desktop): off/on, last success, next run, delays, kill.
