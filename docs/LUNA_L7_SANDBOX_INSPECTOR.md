# Luna 2.0, L7 — Sandbox Inspector

Functional tests of **Listening Mirror** (`mr-tanq/concerts`) and **Friends Edition**
(`mr-tanq/listening-mirror-friends`) in an isolated sandbox. The apps run their **real code**
from local checkouts. Their data, GitHub, storage, clock and network are all synthetic or mocked.

No AI calls, no cost, no production tokens, no production writes, no personal data.
The sandbox **never** fixes, files or assigns anything. It only reports.

## Files

| File | What it does |
|---|---|
| `scripts/luna-sandbox.cjs` | Runner and CLI: browser contexts, network routing, attempts, confirmation, report |
| `scripts/luna-sandbox-scenarios.cjs` | The 20 functional scenarios (12 Listening Mirror, 8 Friends Edition) |
| `server/project-knowledge/sandbox-policy.cjs` | Default-deny network policy (pure) |
| `server/project-knowledge/sandbox-fixtures.cjs` | Synthetic fixtures, their self-check and digest |
| `server/project-knowledge/sandbox-github.cjs` | In-memory fake GitHub (Listening Mirror's commit flow) |
| `server/project-knowledge/sandbox-report.cjs` | Verdicts, confirmation, coverage, the strict report contract |
| `tests/luna-sandbox.test.cjs` | Unit tests (no browser) |
| `tests/browser/luna-sandbox.browser.cjs` | Real-browser test against synthetic stub apps (in CI) |
| `.github/workflows/luna-sandbox-inspector.yml` | **Manual-only** workflow (`workflow_dispatch`, no schedule, no secrets) |

## Run it

```sh
npm install --no-save playwright@1.49.1 && npx playwright install chromium
node scripts/luna-sandbox.cjs \
  --concerts <checkout of mr-tanq/concerts> \
  --friends  <checkout of mr-tanq/listening-mirror-friends> \
  --out sandbox.json --evidence-dir sandbox-evidence --summary sandbox.md
# one scenario on one viewport (the "reproduce" line in each result):
node scripts/luna-sandbox.cjs --friends <checkout> --scenario fe.navigation --viewport mobile --out s.json
```

The exit code is `0` even when the apps have failures, because those are findings, not errors.
It is `3` if any `harness_error` happened and `2` for bad arguments.

## Isolation

- **Network: default deny.** Every request a page makes is decided by `sandbox-policy.cjs`.
  It is then answered locally (`route.fulfill`) or aborted. The runner never calls
  `route.continue` or `route.fetch`, and a unit test enforces this.
  - The browser has a second wall, the L3 launch flags: a closed proxy, no DNS, and WebRTC
    only through the proxy.
  - Service workers are blocked. WebSocket and RTCPeerConnection are refused, popups are
    closed and dialogs are dismissed.
  - A request the route never saw makes the attempt a `harness_error`
    (`policy_bypass_detected`). The one exception is mixed content: Chromium refuses plain
    `http://` from the https sandbox page before sending it, so it is counted as denied
    `non_https`.
- **What is served:**
  - `https://apps.sandbox.invalid/<app base>/` serves the app's code files only
    (`index.html`, `manifest.webmanifest`, `js/`, `css/`, `assets/`), resolved inside the
    checkout with no symlink escape.
  - `data/*.json` always comes from fixtures. The checkout's `data/` folder is never read.
  - `api.github.com` goes to the in-memory fake GitHub. It holds only the synthetic
    repository, which accepts only the synthetic token.
  - Listening Mirror reads one file from `raw.githubusercontent.com`; it is served from the
    fake repository.
  - Google Fonts CSS gets an empty stylesheet. Images get a 1×1 PNG.
  - **Everything else is denied** and counted by host and reason: Spotify, Supabase,
    github.com, the Android relay, unknown hosts, plain http, other paths and methods.
- **Storage:** every attempt gets a fresh browser context. Its storage is seeded only with
  synthetic state through `storageState`. Isolation scenarios also open a second, empty
  context.
- **Clock:** fixed at `2027-03-10T11:00:00.000Z`, with timezone `Europe/Amsterdam` and
  locale `en-GB`, so dates, "today" and the calendar are reproducible.
- **Fixtures:** invented names only, URLs only on `*.sandbox.invalid`, and no token-like
  strings. `validateFixtures` checks the shapes the apps require. If it finds a problem,
  every scenario becomes a `fixture_failure` and no browser is started.
  - Listening Mirror asks "did you arrange work?" for planned nights on red or orange days
    of its fixed work rota. The fixtures answer that prompt in advance for their own planned
    nights, so it never covers the scenarios.
  - A night that a scenario plans itself does trigger the prompt. `lm.decide_interested`
    answers it and checks the commit.

## Verdicts

Each scenario is a list of typed steps:

- `fixture` — the sandbox gave the app what it needs;
- `probe` — does the feature exist at all?;
- `act` — a person's action;
- `check` — what the app must show or store.

A verdict is decided in this order:

| Status | Meaning |
|---|---|
| `harness_error` | The sandbox itself failed (navigation, a scenario bug, a timeout, a request the route never saw) |
| `unsupported` | A probe found that the feature does not exist in this version of the app |
| `fixture_failure` | A fixture step failed, or a failing step ran while the app asked for a data file the fixtures don't have |
| `blocked` | A failing step ran while the default-deny policy stopped a request the app needed |
| `app_failure` | An act or check failed **twice**, in two fresh contexts with fresh fixtures, at the **same step with the same code** |
| `not_confirmed` | It failed once but not the same way again. This is reported, never hidden |
| `pass` | Every step passed |

## Evidence and coverage

Every result carries reproducible evidence:

- the app commit (when the checkout is proven: the right origin, clean, HEAD equal to the
  commit) and the fixture digest;
- the clock and a `reproduce` command line;
- request counts by kind, with denied hosts and their reasons;
- the commits written to the fake repository (paths and messages);
- the localStorage key names;
- page-error and console-error counts;
- for failed runs only, a screenshot of the synthetic sandbox page.

Coverage is reported per app, per area (`load`, `navigation`, `filters`, `decisions`,
`calendar`, `settings`, `persistence`, `isolation`) and per viewport.

The report schema is `paperworld-luna-sandbox-v1`. It is validated strictly: unknown keys,
secret-like strings, an unconfirmed `app_failure` or mismatched provenance all fail closed.

## Scenarios

The 12 Listening Mirror scenarios:

- `lm.load_navigation` — the 5 tabs, Back and Forward, the Live views, no horizontal overflow;
- `lm.decide_interested`, `lm.decide_pass`, `lm.decide_later` — deck decisions, the commits
  written to the fake repository, and reloads;
- `lm.decide_requires_connection` — without a GitHub connection, a decision opens Settings
  and writes nothing;
- `lm.set_aside_restore` — "Back" from Set aside;
- `lm.unplan` — "Not going after all" through the sheet menu;
- `lm.going_filters` — tickets / interested / all, with counts and persistence;
- `lm.calendar` — month, today, day agenda, month navigation, layout persistence;
- `lm.archive_filters` — the search palette, a year filter and its chip;
- `lm.settings` — connecting to the synthetic repository, and persistence;
- `lm.isolation` — a second empty browser shares the repository but not the storage, and
  cannot write.

The 8 Friends Edition scenarios:

- `fe.onboarding` — the 4 steps, the Deciding list filled from the catalogue, no onboarding
  after a reload;
- `fe.navigation` — Tonight / Archive by hash, plus Back and Forward;
- `fe.filters` — segment counts, all shows, the city switch, search, the empty state, past
  shows hidden;
- `fe.decide_deck` — Later, Going and Pass in the deck, then a reload;
- `fe.decide_cards` — Pass, Restore and Attended on cards, the archive and its search, a reload;
- `fe.settings` — the "My music taste" dialog, then save and reload;
- `fe.isolation` — a second empty browser starts at onboarding;
- `fe.calendar` — a probe. This version has no calendar, so the result is `unsupported`.

All 20 scenarios run on a phone (Pixel 7) and on a desktop (1280×800), which makes 40 runs.
