# PAPERWORLD

PAPERWORLD is a human-first, mobile-friendly papercraft village for working with a personal team of AI collaborators. The owner speaks to Matt (the coordinator), works with project Directors in their rooms, and reviews scoped tasks, proposals and verified outcomes. The village is the interface; credentials, repositories and execution infrastructure stay behind it.

**Application:** [PAPERWORLD on GitHub Pages](https://mr-tanq.github.io/paperworld/). The canonical frontend starts at [index.html](index.html). The original offline [Prototype 002](archive/prototype-002/index.html) is retained for reference, not the current development entrypoint.

## What is in this repository

| Area | Entry points |
| --- | --- |
| Village, Messenger and project workspaces | [index.html](index.html), [js/app.js](js/app.js) and browser modules under `js/` |
| Authenticated Matt/Director conversations, memory and task APIs | [server/render-matt.cjs](server/render-matt.cjs) and server modules under `server/` |
| Durable mission engine, approvals, authority contracts and integrations | [sql/](sql), [supabase/](supabase), server modules |
| Optional backend hosting configuration | [render.yaml](render.yaml); automatic deployment is off in this blueprint |
| Offline regression tests and workflow checks | [tests/](tests), [.github/workflows/private-agent-chat-tests.yml](.github/workflows/private-agent-chat-tests.yml) |

Parts of the system are implemented, tested or deployed at different stages. Repository code, a passing test, a merged PR and an activated production feature are **different states**. Do not infer live capabilities or working credentials from any one of them.

## Development and verification

Use Node.js 22 (see [package.json](package.json)). To run the same offline Node suite used by CI:

```sh
npm install --omit=dev --no-audit --no-fund --ignore-scripts
npm test
npm run check
```

These tests do not require live AI/model calls or production database access. To inspect the frontend locally, serve the repository from its root:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open `http://127.0.0.1:8000/`. A static preview is not a live-service acceptance test. Do not sign in, initiate jobs or connect external services during an offline check.

The [PR validation workflow](.github/workflows/private-agent-chat-tests.yml) covers active source directories, existing and new tests, and key configuration files. It runs offline Node tests, mobile browser checks and isolated synthetic PostgreSQL tests, without deploying or applying production SQL. Real-device and live-integration acceptance are separate.

Scheduled [V5 watch](.github/workflows/paperworld-v5-unattended.yml), [Luna app inspector](.github/workflows/luna-app-inspector.yml) and [Luna data health](.github/workflows/luna-data-health.yml) workflows provide operational signals; they are not substitutes for PR CI or evidence that every Director/Worker is live.

## Status and next steps

See the [Shared Autonomy roadmap](docs/SHARED_AUTONOMY_V1.md) and [A1 implementation and rollout plan](docs/SHARED_AUTONOMY_A1_PLAN.md) for the latest recorded status, dependencies, tests and rollback instructions. As of the documentation reconciliation on 19 December 2026:

- The root application and offline CI are present; GitHub records a successful Pages deployment and all three CI jobs for PR #405.
- The roadmap records A0 production acceptance, A1.1–A1.7 installation/deployment and pending live acceptance of A1.6/A1.7. A1.8 is recorded as installed but **inactive** by design. A1.9 is planned.
- Registry migrations A1.R1–R7 have their recorded rollout status in the A1 plan; R8 is merged (#404), last recorded as not applied. Merge does not authorize cut-over or another migration.
- Older [open pull requests](https://github.com/mr-tanq/paperworld/pulls) may have been partly or fully superseded. Review and compare them against current main rather than assuming they should be merged.

These are repository and historical rollout records, not a fresh production database, account, budget or deployment audit.

## Safety and change control

- Keep personal memory, conversations, credentials and elevated keys out of GitHub. Authentication and owner-scoped access are enforced by the trusted backend and database policies, not the visual village or an AI response.
- Owner approvals, grants, capabilities, budgets and verified results remain distinct. A Director's registry membership is not permission to execute a task.
- Review small PRs independently; run relevant tests before merge and keep rollback explicit.
- Applying SQL, changing deployment/configuration, enabling authority cut-over, running external integrations or spending credits requires its own approved rollout and verification. Do not run these operations merely to validate documentation.

## Further reading

- [PROJECT_NOTES.md](PROJECT_NOTES.md) — chronological development notes and decisions (older entries are historical).
- [Main application promotion](docs/MAIN-APPLICATION-PROMOTION.md) — how the active frontend replaced the old prototype.
- [Release readiness report (19 November 2026)](docs/RELEASE_READINESS_V1.md) — historical audit and rollout baseline, not a current health report.
- [Shared Autonomy roadmap](docs/SHARED_AUTONOMY_V1.md) and [A1 plan](docs/SHARED_AUTONOMY_A1_PLAN.md) — current architecture roadmap and staged acceptance.
