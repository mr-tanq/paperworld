# Luna 2.0, L8 — Finding to Developer Task

The owner can turn **one verified, active Luna finding** into **one Developer task** in the
existing **V5 Task Engine**. The flow is: a button on the finding's card, a preview, and an
explicit confirmation.

The task is created and **planned**, and stops there. It is never queued, so nothing is assigned,
no issue is opened, no agent starts, no AI is called, nothing is merged and nothing is deployed.
Starting the task is a separate, later decision of the owner, outside L8.

## Files

| File | What it does |
|---|---|
| `sql/paperworld_luna_finding_tasks_v1.sql` | Additive migration: the link table, the deterministic spec, eligibility, preview and create |
| `tests/sql/paperworld-luna-finding-tasks.sql` | Synthetic PostgreSQL test, run in CI |
| `js/cloud.js`, `js/cloud-ui.js` | `lunaFindingTasks`, `lunaTaskPreview`, `lunaCreateTask` (owner-bound, never retried) |
| `js/luna-dashboard.js`, `workspace.css` | The "Δημιουργία εργασίας" button, the preview and the confirmation |
| `tests/luna-dashboard.test.cjs`, `tests/browser/luna-dashboard.browser.cjs` | Unit tests and a real-browser test (phone and desktop) |

## One task engine

L8 does **not** add a task engine. It writes into the V5 tables and uses the engine's own
validator:

1. It inserts a `draft` row in `paperworld_autonomous_missions_v5`:
   - project `listening`;
   - the owner's oldest `listening-director` thread;
   - the policy says `source: luna_finding`, the finding id, fingerprint, spec digest and
     inspection id, `maxAiCalls 0`, `additionalSpendUsd 0`, `noAutoMerge`, `noAutoDeploy` and
     `noAutoAssign`.
2. It calls `paperworld_v5_plan_task`, the same validator Matt, routines and retries use. The
   mission becomes `planned` with `engine='v1'`, and the engine writes its usual `task_planned`
   event.
3. It **never** calls `paperworld_v5_queue_task`. Queueing is what creates the steps
   (create_issue, start_agent, …) that would assign the work. No code path in L8 can reach it:
   - the functions don't call it;
   - the owner has no grant on it;
   - no sweeper picks up `planned` missions — the retry sweeper only looks at `needs_you` and
     `failed`, and the other callers queue only missions they created themselves.
4. A row in `paperworld_luna_finding_tasks_v1` links the finding to the mission.

## Who may create a task, and for what

Every rule is enforced in SQL. The dashboard only mirrors them.

- **Owner only.** `auth.uid()`, and only for the owner's own findings. Another owner gets
  `luna_finding_not_found`, and an anonymous caller gets `luna_not_signed_in`. `anon` has no
  grant at all.
- **Active.** Status must be `open`, `acknowledged`, `in_progress` or `regressed`. A `resolved`
  finding is refused.
- **Verified.** The finding must be the current cause of its check, and its provenance must
  still be on file:
  - the inspection that last saw it was applied;
  - it came from an approved workflow (`luna-data-health.yml` or `luna-app-inspector.yml` in
    `mr-tanq/paperworld`);
  - its artifact digest was verified;
  - that inspection's check row was allowed to open findings (`finding_use = open_or_resolve`);
  - and the check row shows the same state and reason as the finding.
  If any of this is missing (an unverified artifact, a check that may not open findings, a report
  removed by retention), the result is `provenance_unverified`.
- **Listening Mirror only.** Repo `concerts`.
  - **Friends Edition stays monitor-only.** Its findings get `friends_monitor_only`, and the card
    says so instead of offering a button. Changing this needs a separate approval to widen
    Friends Edition's permissions.
  - Findings for every repo (`*`) are not task-shaped (`repo_not_task_shaped`).
- **A Director to own it.** Without a `listening-director` thread the result is
  `no_director_thread`.

## The specification (deterministic, codes only)

`paperworld_luna_finding_task_spec_v1` builds the spec from the finding row alone, so the same
finding gives the same spec, byte for byte. It has exactly the keys the engine and
`server/v5-task-spec.cjs` accept:

- **title:** `Luna: <check id> — <reason>`, at most 120 characters;
- **summary:** at most 800 characters, in three parts:
  - *Evidence:* kind, check id, area, state, reason, the number of times seen, first and last
    seen (UTC), the inspection id and a short fingerprint;
  - *Scope:* `mr-tanq/concerts` only, the allowed paths, at most 6 files, never `.github/`,
    `data/` or `assets/`, no merge and no deploy;
  - *Reproduce:* run the Luna workflow (`luna-data-health.yml` or `luna-app-inspector.yml`) by
    hand, open its report, find the check, and see the state and reason;
- **acceptance:** 5 criteria:
  - the cause is fixed with the smallest safe change inside the allowed paths;
  - a test covers the fix;
  - the next manual Luna run reports the check as ok, so the finding resolves only through
    verified ingestion;
  - a cause outside the allowed paths is explained in the pull request, not changed;
  - the owner reviews the pull request;
- **requiredTests:** the 4 Listening Mirror tests;
- **allowedPaths:** `js/ css/ scripts/ tests/ workers/ server/`;
- **maxFiles:** 6, with `noAutoMerge` and `noAutoDeploy` set.

**Privacy.** Evidence *values* (the check's `evidence` JSON) are **never** copied into the task.
They stay in Luna. A task can be published as a GitHub issue later, so it carries only codes,
counts, times and ids. The SQL test plants a private marker in the evidence and checks that it
never appears in the spec.

Some findings, such as `actions.*.schedule`, may have a cause in `.github/workflows`. The task
still forbids that folder, and the Developer must explain the cause in the pull request instead.

## Preview and explicit confirmation

1. The owner presses **«Δημιουργία εργασίας»**.
   `paperworld_luna_finding_task_preview_v1(finding)` is read-only. It returns either:
   - `eligible`, the spec, and `digest = sha256(spec)`; or
   - a refusal code. `task_exists` also returns the active task.
2. The dashboard shows:
   - the title, evidence, scope and reproduction steps;
   - the acceptance criteria;
   - the repository, paths, file limit and tests;
   - the line *"Χωρίς αυτόματο merge, χωρίς deploy. Η εργασία μένει «Σχεδιασμένη»: καμία ανάθεση
     και καμία κλήση AI."*

   The client accepts only an engine-shaped spec with `noAutoMerge` and `noAutoDeploy`, the
   `mr-tanq/concerts` repository and a valid digest. Anything else is shown as invalid and offers
   no confirmation.
3. **«Επιβεβαίωση δημιουργίας»** stays disabled until the owner ticks *"Το είδα και επιβεβαιώνω…"*.
   «Άκυρο» creates nothing.
4. `paperworld_luna_create_finding_task_v1(finding, digest)`:
   - locks the finding row;
   - re-checks ownership, the dedupe, eligibility and the thread;
   - rebuilds the spec and **refuses a different digest** (`luna_task_preview_stale`). A new
     ingestion or a triage after the preview changes the spec, so the owner must look again;
   - creates the draft and plans it.

## One active task per finding

A task is active while its mission is not `completed`, `failed` or `cancelled`.

- Create runs under the finding's row lock, so two concurrent confirmations cannot both create a
  task. The second one returns `task_exists` with the first mission.
- The card shows *"Εργασία Developer: Σχεδιασμένη · δεν έχει ανατεθεί"* instead of the button.
- A finished or cancelled task frees the finding for a new one.
- A finding that is resolved after its task was planned keeps showing its task. Only verified
  ingestion resolves findings; creating a task never changes the finding.

## Permissions

- `authenticated` gets:
  - execute on the preview and create functions;
  - select on the link table, own rows only through RLS.
- No insert, update or delete grants on the link table or the missions table.
- The spec and eligibility helpers, `plan_task` and `queue_task` are not granted to
  `authenticated`.
- Both public functions are `SECURITY DEFINER` with an **empty `search_path`**, and every
  reference is fully qualified. The SQL test asserts all of this.

## What L8 does not touch

The Automatic Pipeline (L6.1) and the 7-day dry run (L6) are left alone. Their tables, the
controller, cron, the Edge Functions, the workflows and every secret are unchanged. The SQL test
checks that the controller row is byte-identical after a task is created.

## L7 artifacts are not trusted (proposal only, not implemented)

The Sandbox Inspector's report (`paperworld-luna-sandbox-v1`) is **not** a source of findings.
It is uploaded by a manual workflow and no verified ingestion exists for it, so L8 cannot turn
it into a task.

The smallest safe extension, if the owner wants sandbox results to become findings:

1. Extend the existing L4 ingest Edge Function (`paperworld-luna-health`) with a third kind,
   `sandbox_inspection`, accepted **only** under all of these conditions:
   - from `luna-sandbox-inspector.yml` runs in `mr-tanq/paperworld` on `main`, triggered by
     `workflow_dispatch`, with a successful conclusion;
   - through the same artifact provenance checks: run and attempt identity, artifact times and
     size, an artifact digest verified against GitHub's, and the report digest;
   - re-validated server-side with the strict `sandbox-report.cjs` contract, bundled like the L4
     contracts;
   - only for apps whose checkout was proven: the right origin, clean, and HEAD equal to the
     recorded commit.
2. Only confirmed `app_failure` results open findings. A result `passed` resolves only when the
   same scenario and viewport ran. `not_confirmed`, `fixture_failure`, `blocked`, `unsupported`
   and `harness_error` never open or resolve anything.
3. Store codes only: scenario, viewport, step, code and commit. No screenshots or messages.
4. Friends Edition sandbox findings would still be monitor-only, as above.

This needs its own approval, migration and deployment.

## Run the tests

```sh
createdb l8 && psql -X -v ON_ERROR_STOP=1 -d l8 -f tests/sql/paperworld-luna-finding-tasks.sql
node --test tests/luna-dashboard.test.cjs
node tests/browser/luna-dashboard.browser.cjs   # needs playwright@1.49.1 + chromium
```

## Activation (separate approvals)

1. Merge the PR.
2. Apply `sql/paperworld_luna_finding_tasks_v1.sql`. It is additive and idempotent, and needs
   `paperworld_luna_health_v1.sql` and the V5 Task Engine, which are both already live.
3. Publish the app (GitHub Pages).

Until the migration is applied, the dashboard still works:

- the task list read fails quietly and no task is shown;
- pressing the button shows "Η υπηρεσία δεν είναι διαθέσιμη. Τίποτα δεν δημιουργήθηκε."
