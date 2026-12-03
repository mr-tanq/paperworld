# Luna 2.0 — L9: Trusted Verification & Finding Resolution

Status: **built, NOT applied, NOT deployed.** Merge → apply `sql/paperworld_luna_resolution_v1.sql` →
(separately approved) deploy `paperworld-luna-verify` → publish the app.

## The chain

```
finding (L4, trusted report)
  → V5 mission (L8, planned only — never executable)
  → pull request in mr-tanq/concerts
      owner-linked (the owner typed its number) = a CANDIDATE only
      task-produced (the task's own steps recorded it and verified its head) = attributed
  → merged into main; the TRUSTED verifier (pinned paperworld-verify.yml) passed on the EXACT head
  → a NEWER trusted Luna report proves a commit that CONTAINS the merge:
      App Inspector: the DEPLOYED commit (deployed_verified)
      Data Health:   a repository CHECKOUT — the source, never production (source_verified)
  → resolution — ONLY by a newer trusted report that checked the SAME problem with enough coverage
```

A Developer's success, a completed mission, a merged PR or green CI **never** resolve a finding.

## 1. Resolution guard (database, every path)

`paperworld_luna_resolution_guard_v1` is a BEFORE INSERT/UPDATE trigger on `paperworld_luna_findings_v1`.

- A finding is never created as `resolved`.
- A `resolved` finding may only move on to `regressed`; nothing can reopen it by hand.
- Every move to `resolved` is re-checked, whoever makes it (L4 ingestion, the service role, any future code). The resolving report (`last_inspection_id`) must meet all of these:
  - same owner and kind, from the approved workflow;
  - a **verified artifact digest**;
  - **applied, and the kind's current watermark** (not an older report);
  - generated **after** the finding was last evaluated, with `resolved_at` and `last_evaluated_at` equal to its time;
  - the **same check** is `ok` with `finding_use = open_or_resolve` (or the database's own derived check is `ok`);
  - for app findings: `deployment.<app>` is `pass`, there is an inspected commit, and the viewport's coverage — **recomputed from the stored checks** — is a superset of the coverage when the problem was last seen;
  - the problem's identity (fingerprint, check) is unchanged.
- When evidence is missing, stale, older, blocked, unknown, unverified, partial or tampered:
  - the finding **stays as it is**;
  - the refusal is kept in `paperworld_luna_resolution_refusals_v1` (owner-readable);
  - the report itself is still stored, and its other checks still count;
  - the guard never raises inside ingestion.
- A `resolved` transition row is kept only if the finding really was resolved by that report at that time. A forged row is dropped; an owner-caused one is refused.

The L4 ingestion is **unchanged**. CI also runs the full L4 test with L9 installed (`psql -v with_l9=1`). It asserts that no legitimate resolution is refused and that every resolved transition is kept.

Read-only production check before building: every stored inspection is digest-verified and applied.

## 2. Verification ledger (append-only, evidence kept by value)

The ledger is `paperworld_luna_finding_verifications_v1`. It is owner-readable. Nobody can insert into it directly; updates and truncation are refused.

**Retention-safe (review #377, point 1).** The ledger has **no foreign key to reports**. It stores the evidence by value:

- `evidence_kind`, `evidence_inspection_id`, `evidence_generated_at`, `evidence_sha`;
- `resolution_inspection_id`, `resolution_generated_at`.

L4 retention runs inside every ingestion. It deletes reports after 120 days or beyond the 1000-report / 48 MiB budget. With the earlier `on delete set null` references, the append-only trigger made that delete fail with `luna_verification_append_only`. This broke the retention and, with it, ingestion; it was reproduced against the old code.

Now:

- reports are deleted freely;
- the ledger keeps the ids, commits and times it recorded;
- ingestion keeps working.

A ledger row goes only with its finding (cascade). L4 deletes resolved findings after 365 days, exactly as it already deletes their transitions.

The verifier makes two service-role calls:

1. `paperworld_luna_begin_verification_v1(owner, finding)`, **before GitHub**. It does three things:
   - applies a rate limit (1 per 20 s, 30 per hour);
   - checks that the finding is the owner's, is Listening Mirror only (Friends Edition: `luna_friends_monitor_only`), and has an L8 task that is not cancelled;
   - lists the reports that may serve as evidence, with the commit **the database itself** knows and **what it proves**:
     - app: `inspectedSha` with `deployment.concerts` = `pass`, as `deployed_commit`;
     - data: the proven concerts checkout, as `source_checkout`. It proves the source, **never** production.
2. `paperworld_luna_record_verification_v1(owner, finding, evidence)`.
   - Evidence keys must be exact.
   - Reports must be ones the database offered, with the same commit; otherwise `luna_evidence_stale`.
   - CI evidence is the trusted verifier's run only (shape since L11.1): `{workflow, discovery, runId, runAttempt, event, status, conclusion, executionSha, workflowBlob, testedSha, missionId, attestation, requiredTests[], jobs{total,success,failed,pending,other}}`. The ledger keeps it without the test list (`testsProven` = their number), at most 512 bytes.
   - **Attribution** is decided here, from the task's own records, never from the caller:
     - `task_produced` only if the V5 mission has a succeeded `await_agent` step with this `prNumber` AND a succeeded `verify` step with `verification='trusted'` and this exact `headSha`;
     - otherwise `owner_linked`. While L8 tasks never run, that is every PR today.
   - It records one stage. It **never** changes the finding or the task.

Required CI (review #377, point 3) is the pinned `paperworld-verify.yml` only. Since **L11.1** it follows the V5 Task Engine's trusted contract (`paperworld-task-dispatch/github.mjs` + `artifact.mjs`): the workflow runs by `workflow_dispatch` on `main`, titled `paperworld-verify <tested sha> <mission>`. The run's `head_sha` is the **execution** commit (main), never the tested commit. The conditions are checked in order:

| reason | when |
|---|---|
| `ci_incomplete` | the run list was incomplete or paginated (`total_count` ≠ the page returned): one match never proves uniqueness |
| `ci_ambiguous` | more than one dispatched run for the tested head, or the run changed when re-read (never "the latest") |
| `ci_missing` | no dispatched run for the tested head (unrelated green check runs are never read and never count; nothing is dispatched) |
| `ci_untrusted_workflow` | the workflow file's blob **at the execution commit** is not the pinned `5ef7f441…` (the same pin as the V5 Task Engine) |
| `ci_untrusted_run` | not `workflow_dispatch`, or not run attempt 1 |
| `ci_not_exact_head` | the tested commit is not the PR's exact head |
| `ci_failed` | failure / cancelled / timed_out / action_required / startup_failure / stale, or any failed job |
| `ci_pending` | the run is not completed, or a job is pending |
| `ci_unknown` | neutral, skipped, null or unknown conclusion; any skipped/neutral/unknown job; or a run with no jobs |
| `ci_unattested` | the run's single `paperworld-result` artifact is missing, unreadable or does not prove this project, the exact tested commit, the run's mission and every required test passed and executed (checked by the Task Engine's own `extractTrustedJson` + `validateAttestation`) |
| `ci_mission_unknown` | the mission is not one of the owner's Listening Mirror V5 missions, or its required test ids are not exactly the attested ones |

| stage | meaning |
|---|---|
| `pr_unverified` | not merged; not into main; merged before the problem was first seen; required CI missing / untrusted / not the exact head / failed / pending / unknown |
| `merged_verified` | merged with trusted CI; no newer trusted report proves a commit containing it (`deploy_not_proven` for app, `source_not_proven` for data) |
| `source_verified` | **Data Health**: a newer report's proven CHECKOUT contains the merge. This is the source, not production; the problem is not proven fixed. |
| `deployed_verified` | **App Inspector only**: a newer report inspected a DEPLOYED commit containing the merge; the problem is not proven fixed (`still_failing_after_merge` / `awaiting_trusted_check`) |
| `resolved_verified` | resolved by a newer trusted report containing the merge, **and** the PR is task-produced |
| `resolved_candidate` | the same resolution, but for an owner-linked PR: a candidate, not proof that the PR addressed it |
| `resolved_unattributed` | resolved, but not provably by this PR (`resolved_before_merge` / `resolving_report_not_proven`) |
| `regressed` | the problem was seen again after the merge |

Table checks also enforce these rules: `deployed_verified` requires `deployed_commit`; `source_verified` requires `source_checkout`; `resolved_verified` requires `task_produced`; and `resolved_candidate` requires `owner_linked`.

History is never rewritten: an earlier `resolved_verified` followed by a regression stays in the ledger.

`paperworld_luna_finding_chain_v1(finding)` gives the owner a read-only view of the chain: the finding, its tasks, the last 20 verifications and transitions, and the last 10 refusals.

## 3. Verifier Edge Function — `supabase/functions/paperworld-luna-verify` (not deployed)

- **Owner only.** `PAPERWORLD_OWNER_ID` must match the verified session. The trigger secret is refused and never sent anywhere. The CORS allow-list contains only `https://mr-tanq.github.io`.
- **GitHub: GET only, `mr-tanq/concerts` only, no redirects followed.**
  - the PR: its base repository, merged flag, base ref, **exact head**, merge commit and merge time;
  - (L11.1) the ONE `workflow_dispatch` run of `.github/workflows/paperworld-verify.yml` on `main`, attempt 1, titled for the exact head and a mission (as the Task Engine's `findDispatchedRun`), re-read by id; the jobs of that attempt; the workflow file's blob **at the execution commit**; and, for a successful run, its `paperworld-result` artifact (complete artifact list only; redirect read manually; GitHub storage hosts only; downloaded without the token, streamed and cut off at 1 MiB) validated by the Task Engine's own `artifact.mjs`. The database pins the blob, checks the mission and judges the run. An incomplete job list or a job of another run never counts;
  - `compare/<merge>...<inspected commit>`. Only `identical` or `ahead`, with the merge as base and merge base, means "contains".
- At most 12 GitHub requests (8 before L11.1) and one 25-second deadline. Responses carry codes only.
- It never merges, deploys, assigns, notifies, uses AI or writes to GitHub.

## 4. Dashboard

- Finding cards with a Developer task get **«Επαλήθευση διόρθωσης»**. It shows:
  - the chain steps, from the LATEST verification;
  - the latest stage, with a plain reason;
  - the verification history and the refused closings;
  - a call-out when the problem came back after a verified fix.
- A field for the PR number and the button «Επαλήθευση».
- The card always says: green CI or a completed task do not close the finding; only a newer trusted Luna report does.
- The chain names the PR's attribution («υποψήφιο: το συνέδεσε ο ιδιοκτήτης» / «το παρήγαγε η εργασία»). The PR step is done only for a task-produced PR.
- For Data Health the step is «Κώδικας (checkout, όχι παραγωγή)», never «Παραγωγή».
- The pipeline's kill switch is now **«Διακοπή έκτακτης ανάγκης»**. Its warning is accurate (review #377, point 4).
  - It stops ONLY the scheduled automatic ingestion: pipeline claims are refused, and an attempt already running records nothing.
  - It does NOT stop:
    - the GitHub scheduled L2/L3 workflows (repo variable `LUNA_SCHEDULED_REPORTS`);
    - the manual «Συγχρονισμός αποτελεσμάτων»;
    - the separate monitoring dry run, which has its own switch.
  - Turning it back on needs separate approval.
  - It needs two presses. The second press asks «Είσαι σίγουρος;».

## Unchanged

- L8 tasks stay planned-only; every execution guard is in place, and the test checks it.
- L7 artifacts are not ingested.
- Friends Edition stays monitor-only.
- Not touched: the running pipeline, the dry run, cron, secrets, the controller, `paperworld-luna-health`.
- No AI calls, no auto-merge, no auto-deploy.

## Tests

- `tests/sql/paperworld-luna-resolution.sql` (synthetic, real ingestion):
  - every refusal path;
  - CI/merge/completed mission never resolve;
  - exact evidence;
  - every ledger stage;
  - regression;
  - append-only ledger;
  - owner isolation;
  - L8 guards and the controller unchanged.
  - trusted CI: missing / edited workflow / other head / push event / failed / pending / neutral / unknown / skipped job / no jobs;
  - attribution: an untrusted verify step, another head, another PR or a failed step never make a PR task-produced;
  - Data Health never reaches `deployed_verified`; the table refuses a checkout stored as a deployment;
  - **real L4 retention** (`paperworld_luna_retain_v1`): 120 days, the storage budget, a direct delete and the 365-day finding cascade. Ledger rows and evidence values stay identical, history stays, and ingestion and verification keep working afterwards.
- Mutation-checked: 13 mutations of the guard and ledger, plus 14 of the review fixes (attribution, blob pin, exact head, jobs, evidence kind, foreign keys, candidate stage, newer-than-merge), are all caught.
- `tests/sql/paperworld-luna-health.sql -v with_l9=1`: L4 is unchanged with L9 installed.
- `tests/luna-verify.test.cjs`: the Edge Function with a synthetic GitHub and database.
- `tests/luna-dashboard.test.cjs`: chain and verify models, the emergency-stop wording, and the client functions.
- `tests/browser/luna-dashboard.browser.cjs`:
  - scenario 7c: emergency-stop name, warning and two presses;
  - scenario 11: the chain on mobile and desktop.
