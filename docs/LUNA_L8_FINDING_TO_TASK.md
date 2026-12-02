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
   (create_issue, start_agent, …) that would assign the work.
4. A row in `paperworld_luna_finding_tasks_v1` links the finding to the mission.

## Not executable: enforced at the V5 execution boundary (PR #376 review, item 1)

Not calling `queue_task` is not enough. `paperworld_v5_queue_task` accepts **any** planned v1
mission and would set `maxAiCalls` to 1. So the migration adds a guard **on the V5 tables
themselves** (`paperworld_luna_task_guard_v1`, `BEFORE` triggers). It holds for every path: the
engine's queue, the simulation queue, the automatic retry, the owner's redo, the Copilot pilot, and
any direct service-role write. For a mission whose policy says `source: luna_finding`:

- the status may only be `draft`, `planned` or `cancelled`. `queued`, `running`, `working`,
  `verifying`, `needs_you`, `completed` and `failed` are refused with `luna_task_not_executable`;
- the `source` can never be removed or changed;
- no mission may be inserted as its retry or redo (`retryOf` / `redoOf`). A copy that keeps the
  source can be planned at most, never queued;
- an existing mission cannot be relabelled as a Luna task after insert;
- no step may be inserted for it, and no existing step may be **moved** onto it (`UPDATE` of
  `mission_id`). Steps are what dispatch, claims and assignment run on.

The redo API (`server/v5-autonomous-mission-api.cjs`) and the automatic retry
(`paperworld-task-dispatch`) also refuse such missions in code, as defence in depth. That code takes
effect only after their normal deploy; the database guard holds on its own.

Other missions are **unchanged**: the guard reads only this one policy marker. The SQL test queues a
normal listening mission end to end (5 steps, `maxAiCalls 1`) with the guard installed.

Executing a Luna task needs a **future, separately approved owner path** that replaces this guard.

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
`server/v5-task-spec.cjs` accept.

### Fix or investigation (PR #376 review, item 3)

A task must never demand a fix while forbidding the files the fix would need.

- **`fix`** is only for an **App Inspector** finding: a defect confirmed twice in the real UI.
  Its cause is app code inside the allowed paths. It asks for the smallest fix plus a test, using
  `js/ css/ scripts/ tests/ workers/ server/` and at most 6 files.
- **`investigate`** is for every **Data Health** finding. Its cause is operational or not yet
  known, and often lives where a task may not write: a workflow schedule or run (`actions.*`),
  a data refresh (`freshness.*`), a quota (`providers_backing_off`, `budget_paused`,
  `credits_exhausted`), a failed producer run, or an external source.
  - The spec is **investigation only**. The summary says whether the likely cause is operational
    or still unknown.
  - The acceptance criteria ask for three things:
    - the cause, with its evidence, written up in the pull request;
    - the **exact owner change**, naming the file, the setting and the proposed value;
    - **no fix**.
  - At most one read-only check may be added, under `tests/` or `scripts/`, with
    `maxFiles 1`.
  - Nothing under `.github/`, `data/`, `assets/` or settings is changed.

The mode is stored in the mission's policy (`taskMode`) and shown in the preview. The client also
refuses an `investigate` preview that is wider than `tests/` + `scripts/` or allows more than 1 file.

The spec has these keys:

- **title:** `Luna fix: …` or `Luna investigate: <check id> — <reason>`, at most 120 characters;
- **summary:** at most 800 characters, in three parts:
  - *Evidence:* kind, check id, area, state, reason, the number of times seen, first and last
    seen (UTC), the inspection id and a short fingerprint;
  - *Scope:* a fix with its paths, or INVESTIGATION ONLY with its likely cause; never `.github/`,
    `data/` or `assets/`, no merge and no deploy;
  - *Reproduce:* run the Luna workflow (`luna-data-health.yml` or `luna-app-inspector.yml`) by
    hand, open its report, find the check, and see the state and reason;
- **acceptance:** 5 criteria. For a fix: the smallest fix, a test, the next manual Luna run shows
  ok, nothing in `.github/`, `data/` or `assets/` changed, and an owner review. For an
  investigation: see above;
- **requiredTests:** the 4 Listening Mirror tests;
- **allowedPaths / maxFiles:** a fix gets the 6 paths and 6 files; an investigation gets
  `tests/ scripts/` and 1 file. `noAutoMerge` and `noAutoDeploy` are always set.

**Privacy.** Evidence *values* (the check's `evidence` JSON) are **never** copied into the task.
They stay in Luna. A task can be published as a GitHub issue later, so it carries only codes,
counts, times and ids. The SQL test plants a private marker in the evidence and checks that it
never appears in the spec.

Some findings, such as `actions.*.schedule`, may have a cause in `.github/workflows`. The task
still forbids that folder, and the Developer must explain the cause in the pull request instead.

## Preview and explicit confirmation

1. The owner presses **«Δημιουργία εργασίας»**.
   `paperworld_luna_finding_task_preview_v1(finding)` is read-only. It returns either:
   - `eligible`, the mode, the spec, and the confirmation digest; or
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
4. **The digest is bound to the finding, not only to the text** (PR #376 review, item 2). It is
   the sha256 of all of these:
   - finding id;
   - full fingerprint;
   - the inspection that last saw it;
   - `updated_at` in microseconds (UTC);
   - the spec.

   Every ingestion and every triage moves `updated_at`. So a preview is stale after **any**
   change, including acknowledged → in_progress → acknowledged, which renders exactly the same
   spec.
5. `paperworld_luna_create_finding_task_v1(finding, digest)`:
   - locks the finding row;
   - re-checks ownership, the dedupe, eligibility and the thread;
   - rebuilds the spec and **refuses a different digest** (`luna_task_preview_stale`). A new
     ingestion or a triage after the preview changes the spec, so the owner must look again;
   - creates the draft and plans it.

## A lost answer is never "not created" (PR #376 review, item 4)

A failed create request does not prove that nothing was created: the database may have committed
before the connection broke.

- Only an **explicit refusal from the database** counts as a definite "not created":
  `luna_task_preview_stale`, `luna_task_refused:*` and the other `luna_*` codes.
- A network error, a timeout, a 5xx or an unreadable answer is **uncertain**
  (`lunaCreateTask` returns `{state:'uncertain'}`).
- The dashboard then **reconciles against the database** before it offers anything else, with an
  **exact lookup for that one finding** (`lunaFindingTaskFor`). This asks the missions table for an
  active mission with `source = luna_finding` and this `findingId`. It never relies on the
  dashboard's bounded task list: a missing row in a truncated list proves nothing (final review).
  The outcome is one of three:
  - **task found:** "Η σύνδεση διακόπηκε, αλλά η εργασία δημιουργήθηκε…", and the task is shown;
  - **no task:** "…η βάση δείχνει ότι δεν δημιουργήθηκε εργασία…", and the button comes back for
    a new preview;
  - **lookup failed or unreadable:** "Δεν είναι γνωστό αν δημιουργήθηκε…". **No new attempt is
    offered** until a later exact lookup settles it ("Ανανέωση προβολής" retries the lookup, never
    the create).
- Nothing is retried automatically.
- Even if a request still in flight commits after the read, a second confirmation cannot
  duplicate. The database dedupes under the finding's row lock and returns `task_exists`.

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
