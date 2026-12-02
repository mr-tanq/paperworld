# Luna L6 — automatic report generation and ingestion (DESIGN ONLY, not implemented)

Status: **proposal**. Nothing in this document is built, scheduled or enabled. It needs its own
review, its own PR and the owner's separate approval. It is not part of PR #373.

## Why this exists

L6 monitoring (`paperworld-luna-monitor`) only **reads findings that already exist** in L4. It
inspects nothing by itself. New findings appear only when:

1. the L2 workflow `luna-data-health.yml` runs (today: `workflow_dispatch` only, manual);
2. the L3 workflow `luna-app-inspector.yml` runs (today: `workflow_dispatch` only, manual);
3. the owner presses "Συγχρονισμός αποτελεσμάτων", so `paperworld-luna-health` ingests the
   verified reports (owner session required, manual).

So L6 is **not an autonomous inspection**. The freshness guard makes this explicit: if either
current report is older than 48 hours or not applied + digest-verified, every monitor run ends
`stale_reports` and judges nothing. A valid dry run also needs new verified reports (≥3 per kind,
on ≥3 distinct days), so during the dry run the owner must run L2/L3 and sync by hand, or approve
the automation below first.

## Proposed activation (three separate approvals, in this order)

### Step A — scheduled L2/L3 runs (GitHub only, no Supabase change)

- Add `schedule:` to both workflows, once a day at an off-peak minute, e.g. L2 `17 5 * * *` and
  L3 `47 5 * * *` UTC (before 08:00 Amsterdam, so a fresh report is ready for the day).
- Keep everything else unchanged: read-only `contents: read` token, no secrets of their own, no AI,
  concurrency group with `cancel-in-progress: false`, same artifact contract.
- Cost: GitHub Actions minutes on a public repository (free). About 10 + 15 runner minutes a day.
- Kill switch: disable the workflow in GitHub (Actions → workflow → Disable), or remove `schedule:`.

### Step B — accept scheduled runs in ingestion (Edge Function + SQL contract)

- Today ingestion accepts only runs with `event == workflow_dispatch`
  (`paperworld-luna-health` + `paperworld_luna_ingest_v1`). A scheduled run has `event == schedule`
  and is rejected. Step B would widen the allowed set to `{workflow_dispatch, schedule}` for these
  two approved workflow files only, on `main`, from `mr-tanq/paperworld`, with every other proof
  unchanged (attempt, artifact digest, contract, generated-inside-attempt, commit on main).
- Regression tests: a `schedule` run of the approved file is accepted; `push`, `pull_request`,
  `workflow_run`, a fork, another branch or another workflow file stay rejected.

### Step C — server-side ingestion trigger (no owner session)

- Today ingestion needs the owner's own Supabase session. Step C would add a second, narrow entry:
  a pg_cron job (e.g. `37 6 * * *` UTC, after both workflows) calls `paperworld-luna-health` with
  the existing trigger secret (`paperworld_v5_dispatch_trigger` in Vault, as other PAPERWORLD
  wake-ups already do) and `{"action":"ingest","source":"cron"}`. The function then acts only for
  the configured `PAPERWORLD_OWNER_ID`. No new secret.
- The same database gate applies (1 per 60 s, 12 per hour), plus the existing GitHub request cap.
- Kill switch: `select cron.unschedule('paperworld-luna-ingest');` (and the env flag below).
- Add env `PAPERWORLD_LUNA_INGEST_CRON_OFF=1` as an independent off switch checked first.

### What stays the same

- No AI calls, no Developer missions, no assignment, no new subscription, no paid service.
- L6 monitoring keeps its own approvals (dry run, then live) and its 48-hour freshness guard; Steps
  A–C only make fresh reports exist. If any of A–C stops, monitoring falls back to `stale_reports`.
- Live L6 output stays a Matt chat message (`chat_notice`), not a phone push.

## Free-plan budget (estimate)

| Item | Per day | Notes |
| --- | --- | --- |
| GitHub Actions | 2 runs, ~25 min | public repo: free |
| Ingestion Edge calls | 1 | plus bounded GitHub GETs |
| Monitor Edge calls | 12 | every 2 h (L6 activation file) |
| New DB rows | ~2 inspections + their checks | L4 retention already 120 days |

## Tests required before approval

- Workflow files: schedule present, permissions unchanged, no secrets referenced.
- Ingestion: event allow-list as above; cron entry refuses without the trigger secret, without
  `PAPERWORLD_OWNER_ID`, or with `PAPERWORLD_LUNA_INGEST_CRON_OFF=1`.
- End to end (synthetic): a scheduled report → ingested → L6 run is no longer `stale_reports`.
