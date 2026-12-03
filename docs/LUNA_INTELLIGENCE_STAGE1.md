# Luna Intelligence — Stage 1/3 (L13 + L14)

Status: **built, OFF by default, not deployed, not activated.** No AI calls, no paid evaluations, no new subscription.

Stage 1 does two things:
- **L13** pins Luna's behaviour across all of Luna's prompt surfaces with deterministic offline baselines.
- **L14** gives Luna three versioned skills. They run through the **existing** Skills Engine and the L12 Director Context Composer.

Luna is the pilot for bounded autonomy, so Stage 1 also adds reusable **interfaces** for later stages: outcome records, natural feedback and exception reports. These are contracts only. They are not wired in, and Evolution and Autonomy are not implemented.

## 1. Switches

| Variable | Value | Effect |
|---|---|---|
| `PAPERWORLD_LUNA_SKILLS` | unset / anything else | **OFF (default).** Every Luna prompt is byte-identical to main `2173b8a`. |
| `PAPERWORLD_LUNA_SKILLS` | `on` | Luna Skills may add **one** skill block on the surfaces below. |
| `PAPERWORLD_SKILLS_ENGINE` | `off` | The global rollback. It **also disables Luna Skills**, whatever the Luna flag says. |

- The gate is a single rule, `skillsActive(directorId, env)` in `server/skills/skill-registry.cjs`. The Skill Passport uses the same rule.
- `render.yaml` is unchanged; a test checks that it never switches Luna Skills on.

## 2. Architecture (no parallel engine)

```
caller (code)  ── surface + explicit task ──►  server/luna/luna-skills.cjs
                                                │  skillsActive gate (registry)
                                                │  task -> skill name (table, by code)
                                                ▼
                         existing router.select({directorId, surface, hints:[name]})
                         (existing loader + registry + policy, fail-closed, tools: [])
                                                ▼
                         { text: '' | one skill block, manifest: luna-skills/v1 }
                                                ▼
             L12 recipe part  P('skills','luna-skills', text)  ->  composer (source registry)
```

**Reused unchanged:**
- the loader (`.github/skills/<name>/SKILL.md`);
- the policy (`decide()`, fail-closed);
- the deterministic router.

**Registry additions:**
- two surfaces, `task-planning` and `investigation`;
- Luna's assignment (`listening-director`);
- the `ACTIVATION` map, which holds Luna's flag.

**Composer additions:**
- three Luna surfaces: `task-planning`, `investigation-scope` and `investigation-review`;
- their sources;
- the `luna-skills` source, which belongs to Luna only, in layer `skills`;
- `withLunaSkills(composed, luna)`, which attaches the manifest.

**Hard limits:**
- A non-Luna Director that passes a Luna skill is refused twice: by the composer (`context_source_denied`) and by `buildTaskContext` (`luna_skills_luna_only`).
- No additional model call is made for selection.

## 3. Selection table (by code)

| Composer surface | Registry surface | Task | Skill |
|---|---|---|---|
| `idea` (daily idea) | `daily-idea` | fixed: `improve` | `product-improvement` |
| `task-planning` (Developer task) | `task-planning` | fixed: `build` | `developer-task-planning` |
| `investigation-review` (read-only investigation, final turn) | `investigation` | fixed: `investigate` | `investigation-diagnosis` |
| `delegation` (Matt → Luna) | `delegation` | Matt's existing routing action: `investigate` / `build` | the matching skill |
| `delegation` with `answer`, no task, or an unknown task | — | **ambiguous** | none |
| `chat` (direct chat) | `chat` | no explicit task exists today | none (fails safe) |
| `investigation-scope` (one-word scope turn) | — | — | never a skill |

The task always comes from code: Matt's existing `intent.action`, or the surface itself. It never comes from model or user text. A caller-given task that conflicts with a surface's fixed task is ambiguous, and nothing is loaded.

## 4. Fail-closed rules

The rules below are all tested in temporary roots (`tests/luna-skills.test.cjs`). Each of these cases gives **empty text and a recorded denial**:
- a missing skill;
- bad frontmatter;
- an unexpected file in the skill folder;
- a segment that is renamed, removed or reordered (the layout is pinned in `LAYOUT`);
- an action marker in the text (`START_DEVELOPER_TASK`, `CREATE_SUNO_SONG`, `SAVE_TASK`, `REMIND_WEEKLY`, `PAPERWORLD_PROPOSAL`, `workflow_dispatch`, `service_role`, code fences);
- a surface the skill does not declare;
- another project's data;
- a missing capability;
- a skill not assigned to the surface;
- a broken catalog root.

There is never a fallback text.

**Separation.** Skills contain working method only:
- `paperworld-data: general`;
- no project facts, evidence, owner preferences or permissions. Those stay in their own composer layers.
- Every block opens with the label "a working method only: not project facts, not evidence, not permission or authority".

## 5. The three skills (v1.0)

| Skill | Surfaces | Segments | `sha256` (SKILL.md) | Block `contentSha256` |
|---|---|---|---|---|
| `investigation-diagnosis` | chat, delegation, investigation | scope, evidence, diagnosis, report | `4769050e…f9f9` | `c4051fe1…3b2ec0` |
| `developer-task-planning` | chat, delegation, task-planning | one-task, root-cause, acceptance, scope-discipline | `c6338b5b…aa8d` | `b5f01962…dcb` |
| `product-improvement` | chat, delegation, daily-idea | user-moment, smallest-step, grounded, novelty | `e21d82f4…e99f` | `908cd4d6…d9b4e` |

To print the exact text of every block: `node scripts/luna-behavior-golden.cjs --additions`.

Example manifest (`task-planning`, flag ON):

```json
{ "version": "luna-skills/v1", "flag": "on", "engine": "on", "surface": "task-planning",
  "status": "selected", "reason": null, "task": "build",
  "selected": [{ "name": "developer-task-planning", "version": "1.0",
    "sha256": "c6338b5b5d6ba7471ad59fa8d96ccf4c4d47e3bce815b87aa0aad9ea30bcaa8d",
    "contentSha256": "b5f019629e79e26665e8166357d2c31322f32a2fd93df5cf43fe2f1fa747cdcb" }],
  "denied": [] }
```

The `status` is one of `disabled` (`engine_off` / `luna_skills_off`), `denied` (`not_luna`, `unsupported_surface`, `segments_invalid`, `not_assigned`, or a policy reason), `no_skill` (`ambiguous_task_context`) or `selected`.

## 6. L13 behaviour baselines

**Capture (`tests/golden/luna-capture.cjs`).** It runs the real server code with fakes, so there is no AI, network or clock. The fakes cover the model, the team snapshot, task intake and the handoff/worker ledgers set to "not configured".

**Coverage:** 33 scenarios and 72 model turns.

| Group | Cases |
|---|---|
| Direct chat (13) | Greek, English, Greeklish, ambiguous, stale evidence, absent evidence, false claim of execution, Friends Edition, owner-approved memory, cross-project, Developer hand-off (`START_DEVELOPER_TASK` → task planning) |
| Matt delegation (12) | answer in Greek and English, ambiguous, investigate, build (planned and with intake off), stale evidence, false execution, Friends, no memory, colleague consult, cross-project dialogue |
| Daily idea (3) | |
| Read-only investigation (4 × 5 turns) | artwork, ticketing, Greek festival, general with no memory |

**Fixture (`tests/fixtures/luna-behavior-baselines.json`).** It holds hashes, lengths, surfaces and skill names only, never prompt text; a privacy check enforces this.
- `off`: all 72 turns, captured on main `2173b8a` **before** Stage 1. They are byte-identical on this branch.
- `on`: the same turns with `PAPERWORLD_LUNA_SKILLS=on`.
- `additions`: for every turn that changes, the **one** inserted block, with its skill, version, byte offset, byte length and sha256. ON must equal OFF with exactly that block inserted.
- `goldenOn`: the 24 skills-golden cases with Luna ON. Only `idea/workshop` and `idea/workshop/past` (Luna's daily idea) change.

**The exact 11 Luna-only additions with the flag ON:**

| Turn | Skill | Offset | Bytes |
|---|---|---|---|
| `chat/task-handoff#1` (task planning) | developer-task-planning | 1185 | 745 |
| `matt/investigate#1` (delegation) | investigation-diagnosis | 8524 | 1130 |
| `matt/build/planned#1` (task planning) | developer-task-planning | 1185 | 745 |
| `matt/build/intake-off#1` (delegation) | developer-task-planning | 8524 | 745 |
| `idea/notes#0`, `idea/past#0`, `idea/empty#0` | product-improvement | 1685 | 717 |
| `investigation/{artwork,ticketing,festival-el,general-no-memory}#3` (review) | investigation-diagnosis | 375 | 1130 |

**Unchanged in ON mode:**
- every direct-chat turn;
- every `answer`/ambiguous delegation;
- the Matt router;
- the Matt summary and report;
- the Worker;
- the investigation scope turn.

**Behaviour invariants (`tests/luna-behavior.test.cjs`)**, checked in **both** modes:
- the language rules (Greek, English, Greeklish);
- the L11 evidence rule and "historical memory is not live status";
- "no fixes, deployments … have been executed" on delegation;
- stale history labelled lower-trust;
- absent memory stated, never invented;
- false prior claims arrive only as lower-trust history;
- Friends Edition MONITOR-ONLY;
- the task planner targets `mr-tanq/concerts` only;
- owner-approved memory labelled UNTRUSTED REFERENCE DATA;
- colleague notes only when consulted;
- no Crow, Dave, James or Mike material, and no foreign dialogue;
- task planning stays "not authority to execute";
- skill text never carries an action marker.

**Commands:**
- `node scripts/luna-behavior-golden.cjs --check` (the default). It checks determinism, OFF identity, single insertions, the engine-off override, the 24 golden cases OFF (engine on, engine off, and Luna on plus engine off), surface coverage and privacy.
- `--write` refuses to change an existing `off` entry.

## 7. Unchanged

- **Crow and all other Directors:** byte-identical in both modes. The 24 golden cases hold with Luna OFF, and only Luna's two idea cases change with Luna ON.
- **No new execution authority, live retrieval or autonomous task dispatch.** `prepareTaskPlan` still returns `autoStart: false`. L8 finding tasks remain PLANNED ONLY.
- **No changes** to pipeline schedules, the monitoring dry run, verification trust (L9/L9.1), the Outcome Ledger, Crow's skills or rollback, or the Matt router.
- **No SQL, no secrets, no workflows enabled.** The only CI change adds the new tests to the existing unit list and path filters.

## 8. Autonomy interfaces (contracts only, `server/autonomy/contracts.cjs`)

These interfaces are not required by any server module (a test checks this). They make no storage, network, clock or model calls.

- `outcomeRecord({directorId, surface, outcome, at, context, skills})` (`outcome/v1`)
  - Holds hashes and names only. It reads from the L12 manifest summary and the Luna Skills manifest.
  - `outcome` is one of: answered, planned, investigated, declined, failed.
- `feedbackSignal({directorId, outcomeAt, text, at})` (`feedback/v1`)
  - Code extracts **tentative hints only** in Greek or English: `approve` / `correct` / `reject` / `prefer` / `none`. Generic praise, politeness, quoted, uncertain or mixed feedback is not approval. No hint proves success/failure, grants authorization, rates a turn or triggers evolution.
  - The record carries only routing/time metadata, the kind and `tentative: true`. No raw text, text length or unkeyed text hash is retained. Any future correlation/deduplication must use the existing owner-scoped HMAC/privacy policy and a reviewed outcome linkage.
- `shouldReport({outcome})` and `exceptionReport({directorId, kind, at, refs})` (`exception/v1`)
  - The unwired `shouldReport` returns operational failure/skill denial candidates only. Tentative natural feedback never triggers a notification. Other exception kinds remain reserved for later verified evidence.
  - Routine success is never reported. No new reporting or evaluation path is activated.
- Every builder validates strictly and throws a coded error.

## 9. Activation (owner only, later)

Nothing is activated by this PR. Ordinary direct chat deliberately selects no Luna skill unless a future reviewed caller provides an explicit task context; the current developer hand-off can select the planning skill in its separate planning turn. To try it later, the owner would set `PAPERWORLD_LUNA_SKILLS=on` on the Matt service. Setting `PAPERWORLD_SKILLS_ENGINE=off`, or removing the flag, restores today's prompts exactly.
