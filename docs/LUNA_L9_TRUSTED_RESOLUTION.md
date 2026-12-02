# Luna 2.0 — L9: Trusted Verification & Finding Resolution

Status: **built, NOT applied, NOT deployed.** Merge → apply `sql/paperworld_luna_resolution_v1.sql` →
(separately approved) deploy `paperworld-luna-verify` → publish the app.

## The chain

```
finding (L4, trusted report)
  → V5 mission (L8, planned only — never executable)
  → pull request in mr-tanq/concerts (owner links it by number)
  → merged into main, CI green on the EXACT head commit
  → a NEWER trusted Luna report inspected a commit that CONTAINS the merge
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

## 2. Verification ledger (append-only)

The ledger is `paperworld_luna_finding_verifications_v1`. It is owner-readable. Nobody can insert into it directly; updates and truncation are refused.

The verifier makes two service-role calls:

1. `paperworld_luna_begin_verification_v1(owner, finding)`, **before GitHub**. It does three things:
   - applies a rate limit (1 per 20 s, 30 per hour);
   - checks that the finding is the owner's, is Listening Mirror only (Friends Edition: `luna_friends_monitor_only`), and has an L8 task that is not cancelled;
   - lists the reports that may serve as production evidence, with the commit **the database itself** knows each one inspected:
     - app: `inspectedSha` with `deployment.concerts` = `pass`;
     - data: the proven concerts checkout.
2. `paperworld_luna_record_verification_v1(owner, finding, evidence)`.
   - Evidence keys must be exact.
   - Reports must be ones the database offered, with the same commit; otherwise `luna_evidence_stale`.
   - It records one stage. It **never** changes the finding or the task.

| stage | meaning |
|---|---|
| `pr_unverified` | not merged; not into main; merged before the problem was first seen; CI on the exact head missing, failed or pending |
| `merged_verified` | merged into main with green CI on the exact head, but no newer trusted report proves a commit containing it |
| `deployed_verified` | a newer trusted report inspected a commit containing the merge, but the problem is not proven fixed (`still_failing_after_deploy` / `awaiting_trusted_check`) |
| `resolved_verified` | resolved by a newer trusted report whose inspected commit contains the merge |
| `resolved_unattributed` | resolved, but not provably by this PR (`resolved_before_merge` / `resolving_report_not_proven`) |
| `regressed` | the problem was seen again after the merge |

History is never rewritten: an earlier `resolved_verified` followed by a regression stays in the ledger.

`paperworld_luna_finding_chain_v1(finding)` gives the owner a read-only view of the chain: the finding, its tasks, the last 20 verifications and transitions, and the last 10 refusals.

## 3. Verifier Edge Function — `supabase/functions/paperworld-luna-verify` (not deployed)

- **Owner only.** `PAPERWORLD_OWNER_ID` must match the verified session. The trigger secret is refused and never sent anywhere. The CORS allow-list contains only `https://mr-tanq.github.io`.
- **GitHub: GET only, `mr-tanq/concerts` only, no redirects followed.**
  - the PR: its base repository, merged flag, base ref, **exact head**, merge commit and merge time;
  - the check runs of the exact head. A run of another commit, an incomplete list, or anything not completed is never success;
  - `compare/<merge>...<inspected commit>`. Only `identical` or `ahead`, with the merge as base and merge base, means "contains".
- At most 8 GitHub requests and one 25-second deadline. Responses carry codes only.
- It never merges, deploys, assigns, notifies, uses AI or writes to GitHub.

## 4. Dashboard

- Finding cards with a Developer task get **«Επαλήθευση διόρθωσης»**. It shows:
  - the chain steps, from the LATEST verification;
  - the latest stage, with a plain reason;
  - the verification history and the refused closings;
  - a call-out when the problem came back after a verified fix.
- A field for the PR number and the button «Επαλήθευση».
- The card always says: green CI or a completed task do not close the finding; only a newer trusted Luna report does.
- The pipeline's kill switch is now **«Διακοπή έκτακτης ανάγκης»**.
  - A red-bordered box shows a warning before it is pressed: it stops ALL automatic checks and syncs at once, and turning them back on needs separate approval.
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
- Mutation-checked: 13 mutations of the guard and ledger are all caught.
- `tests/sql/paperworld-luna-health.sql -v with_l9=1`: L4 is unchanged with L9 installed.
- `tests/luna-verify.test.cjs`: the Edge Function with a synthetic GitHub and database.
- `tests/luna-dashboard.test.cjs`: chain and verify models, the emergency-stop wording, and the client functions.
- `tests/browser/luna-dashboard.browser.cjs`:
  - scenario 7c: emergency-stop name, warning and two presses;
  - scenario 11: the chain on mobile and desktop.
