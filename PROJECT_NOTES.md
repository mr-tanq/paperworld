# PAPERWORLD — PROJECT NOTES (living source of truth)

## 2026-11-16 — Crow as a true The Lost Wanderer creative collaborator (draft)

Owner explicitly wants Crow to have continuity comparable to working with ChatGPT on The Lost Wanderer — the history, eras, accepted/rejected ideas, song craft, and the workflow of production directions **inside the lyrics**, not merely a generic prompt. The previous direct Director chat and Matt delegation both supplied general capabilities plus owner-approved database memory, but no consistent songwriting template or detailed project history.

Added server-only `crow-project-bible.cjs` (curated owner creative history, preferences, past draft titles, visual identity, rejected concepts, and caution against treating drafts as public releases) and `crow-songwriting-guide.cjs` (complete `TITLE` / `SUNO STYLE PROMPT` ≤1000 characters / `LYRICS` with bracketed instrumentation and performance instructions). Both are injected **only** into Crow's AI prompt, in direct chat and Matt handoff. General queries remain ordinary conversations rather than forcing a song. Matt is asked to preserve Crow's full structured song rather than summarize it as an abstract proposal.

Client Music Studio now parses actual song packages into separate Title, Style and Lyrics fields in the direct Crow flow and the verified Matt handoff, including resuming owner-authenticated saved history. A malformed/incomplete report is not falsely converted into invented lyrics. Unit tests cover project specificity, format and UI integration. The present backend response is bounded (5,500 characters in delegation; 6,000 in direct chat), so Crow is asked for a complete concise song (ideally under 4,500 chars).

**Honest memory boundary:** Curated history and approved Supabase memories do not equal access to the entire ChatGPT conversation archive, and no verbatim unpublished lyrics can be recalled unless present in an authorized source. Crow must not claim access to unretrieved song files, Suno catalog, releases, or credits. Suno MCP early access remains unavailable for this owner account. No merge, deployment or AI calls performed as part of this PR.

## 2026-11-16 — Full Crow song reports and dark Matt notification

Owner screenshot showed a saved Crow song brief ending mid-word ("minimal ar...") and a pale notification header with unreadable light text in the Matt Messenger. The saved Matt envelope previously silently sliced verified responses to 1,700 characters, even though the model output is bounded to 5,500. The codec now retains that full bounded response and the server-side persistence envelope allows up to 6,000 characters. The UI reloads the updated codec via cache version. The compact Matt work notification explicitly overrides the generic light header background. New tests protect long content and alert contrast.

The lost tail of an already-truncated saved reply cannot be reconstructed. This change prevents future silent cuts; it does not regenerate the previous song, spend Suno credits, or automatically deploy. Existing owner-only history access remains enforced.

## 2026-11-16 — Matt → Crow Music Studio handoff (draft)

After Suno explicitly indicated AI-app account linking is unavailable for the owner's account, we stopped repeated OAuth experimentation and focused on a useful no-Suno workflow. Matt's existing owner-consented AI delegation already returns an authenticated, server-owned `directorReport` for Crow. A new one-click "♫ Συνέχεια στο Music Studio" handoff appears only when the latest completed Matt delegation selected `studio-director`. The report is validated, placed into the editable musical-direction field (bounded to 1000 characters), and never mistaken for original song lyrics. The owner can set title and enter lyrics manually, then create an in-tab draft and copy the full request with the existing formatter. No second AI request, external music-tool call, token, Supabase write, or Suno credits are involved in this transfer.

We also replaced the unusable Crow preview form (its default Render gate is disabled) with an honest local in-tab draft workflow. Drafts do not persist across a full page reload; no false "saved in Cloud" claim is made. Existing backend preview APIs remain unchanged for backward compatibility but are no longer invoked by the Studio form. The user's approved Suno scope configuration is unchanged. No merge or deployment; owner reviews GitHub PR first.

## 2026-11-16 — Suno MCP api:v0 scope compatibility fix (draft)

Owner's live diagnostics still show MCP HTTP 401/403 after OAuth reconnect using read and credits scopes. Suno's protected resource metadata reportedly includes `api:v0`, a general MCP API access permission that the Paperworld OAuth allowlist previously omitted. Based on the MCP authorization specification's recommendation to use scope hints and advertised protected-resource scopes, the OAuth request now includes `api:v0` if—and only if—the Suno resource metadata advertises it. Existing owner-approved `credits:spend` and read permissions remain. This is a testable hypothesis, not a verified 401/403 root cause. Existing in-memory tokens must be reauthorized after separately approved backend deployment. No MCP tool execution, songs or credits are consumed by this change.

## 2026-11-16 — Suno OAuth owner-approved credits scope (draft)

Owner explicitly approved use of existing Suno credits and requested a less repetitive UI. OAuth scope selection now includes provider-advertised `credits:spend` along with `profile:read` and `library:read`. The Paperworld link confirmation mentions this once, with final consent still handled by Suno. Routine diagnostic status messages no longer repeat credit warnings. Unrelated scopes (such as write and offline access) are not requested.

This change requests *permission*; it does not make Suno music creation work automatically. The existing backend remains read-only for MCP tools/list, and there is no tools/call generation route. Actual tool calling requires a separate compatible implementation and successful validation of the 401/403 error. No credit usage, merge or deployment occurred in this change. Existing permissions can be revoked at Suno.

## 2026-11-16 — Crow Suno MCP diagnostic cause codes (draft)

The owner supplied a live Crow screenshot showing authorized Suno OAuth but failed MCP tools/list verification. The previous frontend displayed the same generic message for every tool-list failure, and the backend erased the detailed allowlisted reason. This change preserves only a fixed set of safe failure categories (authorization rejection, timeout, HTTP provider error/rate limit, response type, JSON-RPC format, and legacy handshake/session issues). The owner-scoped /auth/suno/diagnose and /auth/suno/inspect-tools responses include reason codes but never provider response bodies, bearer tokens, session IDs, credentials, or raw errors. Crow displays plain-language Greek explanations. No speculative claims are made about the actual live error until the user reruns the read-only probe after a separately approved backend deployment.

No Suno tools/call, generation endpoint, credit consumption, service plan change or automatic deployment is introduced.

## 2026-11-16 — Crow Suno OAuth issuer path discovery fix

Owner-provided live screenshot of the Suno Connection Doctor confirmed the client-registration stage is not verified. Review found a concrete bug: `safeMetadata` reduced every OAuth `authorization_servers` URI to its origin, discarding the issuer path. Suno's MCP endpoint has been observed by third-party probes to advertise a path-qualified issuer like `https://studio-api-prod.suno.com/api/v2/external/oauth` (not independently confirmed by our backend). RFC 8414 discovery requires the issuer path after the well-known OAuth metadata prefix; OIDC discovery requires the issuer path before the OIDC well-known suffix. The owner-scoped client now preserves the full issuer URI, resolves both metadata variants and compares endpoint origins to the issuer's hostname. It still validates issuer equality and HTTPS Suno-owned hosts. Tests cover nested issuers, cross-host rejection and no redirects.

This addresses an actual implementation bug but **does not prove Suno advertises `client_id_metadata_document_supported`**. OAuth remains fail-closed when registration support is not advertised. This PR does not connect the account or enable music generation; it requires a new approved backend deployment after merge and a real owner-initiated diagnosis. No credits or billable services were invoked.

## 2026-11-16 — Crow Suno Connection Doctor (draft)

Owner-triggered Suno Connection Doctor consolidates existing **read-only** resource metadata, OAuth client-registration support, owner-scoped OAuth status and MCP tool listing into a single understandable diagnosis in Crow's Messenger. Server only returns booleans, count and a bounded next-step code. It does not return tokens, client credentials, schemas, lyrics or other private content; and always reports `canGenerate:false`. The doctor does not request OAuth authorization or invoke any music tool. Provider metadata accessibility and registration support do not prove the user's Suno account has been linked. Live Suno compatibility remains unverified until the owner explicitly signs in and tests on the deployed application. Offline tests are not evidence of actual authorization.

## 2026-11-16 — Crow MCP legacy Streamable HTTP fallback (draft)

After PR #144, Suno tooling discovery now attempts the stateless 2026-07-28 `tools/list` call with protocol version, client identity and client capability metadata. On an explicit HTTP 400/404/406 compatibility rejection only (not authentication errors, redirects, or malformed success), it makes a fresh, bounded 2025-era Streamable HTTP `initialize` handshake, posts `notifications/initialized`, then calls `tools/list`. A short-lived `Mcp-Session-Id` is validated and kept server-side for this one operation. Both JSON and finite SSE responses may be parsed. Unsupported responses fail closed. There is still no tools/call, music generation, credits use or deployment. This implementation does not cover the oldest 2024 HTTP+SSE two-endpoint transport and has not been verified with an actual Suno owner login or provider response.

## 2026-11-16 — Crow MCP request-scoped SSE (draft)

The read-only Suno `tools/list` probe now accepts **bounded request-scoped SSE** responses as well as JSON for the modern MCP 2026-07-28 HTTP request style. It handles progress notifications without mistaking them for a final result and rejects repeated responses, mismatched IDs, oversized payloads and incomplete paginated tool lists. Only tool names are retained server-side and only counts/booleans go to the browser; generation remains disabled. Earlier MCP `initialize`, session ID negotiation, older SSE, and the actual Suno OAuth/live tool response remain unverified. No credits, deployment, or real Suno request were made by this PR.

## 2026-11-16 — Crow Suno OAuth discovery (draft, not connected)

After PR #138 was merged, verified Suno's own MCP setup docs: a custom MCP client requires its **own** Suno sign-in and authorization; an existing connection in ChatGPT, Claude or elsewhere cannot be reused as PAPERWORLD OAuth. The official server is `https://api.suno.com/mcp`. A server discovery check is NOT a user authorization.

Draft implementation adds an on-demand, owner-authenticated, read-only discovery path for Crow: fixed `api.suno.com` OAuth protected-resource metadata URLs, no redirects, bounded JSON parsing, safe resource validation and fail-closed browser status. Explicit UI in Crow Messenger reports whether metadata is discoverable, while always reporting `oauthConnected:false` and `canGenerate:false`. It never exposes a Suno generation endpoint and cannot spend Suno credits. Next milestone after reviewing this PR: a compatible OAuth 2.1 MCP client with PKCE, resource/scope binding, owner-specific token management, confirmed provider tool schemas and durable idempotent approvals before enabling any production. No automatic merge/deployment or account connection.

## 2026-11-16 — Crow Suno owner OAuth PKCE implementation (draft)

After Phase 6, Paperworld now has a **server-side draft implementation** of OAuth authorization for the Suno MCP client. It follows the published MCP authorization pattern: first read fixed-host Suno protected-resource metadata, then fetch Suno-hosted authorization server metadata, require explicit `client_id_metadata_document_supported=true` and PKCE `S256`, and use a public HTTPS Client ID Metadata Document with a fixed Render callback. A real owner-initiated **Σύνδεση Suno** button and authenticated owner-only status check were added. Callback uses one-time state + PKCE verifier; token exchange occurs solely on the server. Tokens live only in process memory and cannot be returned to the browser. Unsupported registration metadata causes a clear failure rather than an invented connection. No account was actually linked in development.

**Explicit boundaries:** This flow has not been live-tested against Suno. It supports CIMD only and requires the provider to advertise support; it does not attempt unsafe automated registrations, scrape cookies, store tokens in GitHub or perform music generation. An OAuth token is not evidence that MCP music tools work. All music-generation endpoints remain absent and credits are untouched. The next phase must verify actual Suno authorization and MCP capabilities with owner consent, then design durable, single-use, per-song credit approvals before any execution.

## 2026-11-16 — Crow read-only MCP tool inspection (draft)

With OAuth code merged, the next milestone is an authenticated **read-only** `tools/list` request, initiated by the owner from Crow's Messenger. A narrow Node adapter posts only the MCP JSON-RPC method `tools/list` to the exact Suno MCP endpoint. The bearer token stays server-side; the browser sees only tool count and an explicit `canGenerate:false`. Unsupported transports, unauthenticated sessions, redirects, invalid responses, or OAuth loss fail closed. No `tools/call`, generation, credits, deployment, or spending are enabled.

The probe implements only the stateless MCP 2026-07-28 JSON response path; it does not yet implement legacy 2025-era initialize/session handshakes or request-scoped SSE. A failure therefore means **not verified**, not proof Suno has no tools. No live Suno OAuth / tools response has been observed. Future phases: a standards-compliant transport with negotiated version, provider tool-schema verification and a durable, per-song owner credit approval before any actual creation.

## Locked product vision — 14 November 2026

The user is Chief Human Officer. The Chief of Staff is currently named **Matt** (rename later).

**One chain for every request, with no hardcoded topic-specific routing:**

Human → Matt (actual AI conversation) → appropriate Director → specialized Worker → tested output/report → Director → Matt → Human.

Example requests are only examples; **TicketSwap must not be a built-in demo, preset mission or routing keyword**. A user can instead raise any issue in Listening Mirror, plan a new song for The Lost Wanderer, or request Pokémon Echoes work. Matt understands the intent dynamically, consults project instructions and selects the correct specialists. Workers know their assigned project and have bounded, specific capabilities.

## Visual and interaction decisions

- Papercraft, daylight village; the user moves to Matt or a Director.
- Press M to talk to Matt, T when near another agent. Dark, high-quality Messenger-style chat overlay.
- Single private conversation, not separate scripted demonstrations or stacked beige forms.
- Human can track delegation states and outcomes in-world. Visual agent movement must reflect **real** workflow events, never decorative fake completion.
- Matt is primary contact; user need not separately explain the request to each Worker.
- The system can complete approved safe work asynchronously, but any coding writes are PR drafts only, with human approval before merge/deploy. Credits and paid services require explicit advance approval.

## November 2026 reset

- The old TicketSwap-specific workflow/controller and fixed dialogue are removed from the new branch.
- The old TicketSwap project missions and demo cloud task have been deleted from the PAPERWORLD Supabase tables only. Listening Mirror's own repository is untouched.
- No fabricated Matt/Director replies: until a REAL approved AI gateway exists, the dark Messenger can only retain genuine user messages.
- Existing GitHub Copilot Pro does NOT automatically authenticate an unattended web app. Do not use a server's GitHub login as identity, commit tokens, or claim AI is connected.
- The existing server adapter, private approvals, identity guards and owner-only message storage are available as groundwork; host/OAuth/budget verification and end-to-end worker execution are still missing.
- Supabase Edge Function `worker-bridge` was previously deployed for legacy worker flow; deleting repository source does not automatically disable that deployed function. Must audit and retire with a separately approved change before any live AI activation.

## Build order

1. Remove all preconfigured TicketSwap routing/UI and deactivate orphaned workflow entry points; offline tests.
2. Establish one **real AI conversation** with Matt through user-linked GitHub Copilot OAuth, a secure accessible backend and verified cost/credit limits.
3. Persist agent answers and generic task/hand-off records with statuses; route freely among existing Directors/Workers based on genuine model decisions, with server validation of agent capabilities.
4. Connect one real worker from prompt through approved execution to a verified result and Matt's response. Reuse GitHub via draft PRs, but no unattended changes.
5. Add job-state-based agents' movement, Town Hall meetings and richer interiors.

## Existing user rules

No paid API or surprise credits; review/estimate and explicit yes before credits. No autonomous merge, deployment or edits to `mr-tanq/concerts`; workers can propose fixes for review. Before file mutations or running on the user's devices, explain scope and receive permission. Maintain this notes file with decisions. Show completed work and accurate CI status.

## Render Free hosting experiment (14 November 2026)

User approved preparing **Render Free** for a trial, subject to confirmed no-charge setup. Render docs confirm $0/month Free Web Service, 750 shared instance-hours, idle shutdown after 15 minutes, and potential bandwidth/build overage billing **if payment details are on file**. The proposed `render.yaml` uses Free, manual deploy only, no database; an isolated `server/render-matt.cjs` status-only endpoint returns AI OFF. Do not create, merge, or deploy a paid service. GitHub OAuth, ownership, SDK and human approval must be implemented before any live AI request.

## Village-first UI redesign decision — 14 November 2026

Verified the original Tristen O'Brien video description and seven-step chapter plan: the key product is a navigable village with a following Chief of Staff, house-level Directors, specialized workers, a real connector/job, natural chat, and Town Hall. The source's description is available, but original video frames could not be fetched reliably, so *pixel-perfect visual equivalence is not claimed*.

The user explicitly rejected our permanently displayed beige inspector/sidebar, tab-style task selection, prebuilt missions and calibration/dev clutter as the everyday UI.

Approved interaction: village fills the entire viewport, house taps directly open the corresponding in-world agent Messenger, M talks to Matt, T talks to nearby agents, and a small optional work desk contains Cloud login and secondary project data. Task tabs and technical calibration are hidden from the everyday experience, not removed from storage. No fake agent replies or fake worker status. Keep the current papercraft art until separately approved asset changes.

PR `feature/village-first-game-interface` makes these frontend changes only. It does not deploy, auto-merge, spend credits, change Supabase or enable Copilot. Next: validate on Android tablet; implement real user-authorized GitHub OAuth and protected AI endpoint, then real task-to-worker routing.

Additional game-flow improvement: Matt now visually follows the player's walked path (delayed breadcrumb trail); the nearby T action deliberately selects a Director, while M always contacts Matt. No agent actions or model calls are simulated by this movement.

## GitHub OAuth linking for Matt (14 November 2026)

A user-authorized GitHub OAuth App (not stored host credentials) is the selected path to use an existing Copilot subscription. Render server endpoints POST `/auth/github/start`, GET `/auth/github/callback`, POST `/auth/github/status` use authenticated Supabase owner identity and a 10-minute single-use random state. The callback exchanges the code server-side and checks GitHub `/user`. Tokens remain **in memory only**, lost when Render Free sleeps, never sent to GitHub Pages or stored in public tables. The Web client offers Connect GitHub + Check Connection in the optional Work Desk. No AI calls occur: `/chat/matt` remains HTTP 503. GitHub OAuth App creation and Render environment secrets must be performed by the account owner (never paste secrets into chat); merge/deploy require separate explicit approval. After OAuth, pinned SDK, spending controls and a real approval issuance protocol must precede a first model call.

## Live Matt chat integration proposal — 14 November 2026

A real Copilot SDK endpoint is proposed in `feature/matt-first-real-copilot-chat`: explicit one-turn confirmation, authenticated owner + private thread, per-owner ephemeral GitHub token, runtime quota/model preflight, pinned SDK, model response back to the dark Messenger and no callable worker tools. No hardcoded user-task examples. Build remains on Free Render, but current Render Blueprint must be separately planned/applied after review to install npm dependencies. **Not merged or deployed yet.** Human notes persist in Supabase; Matt's replies and recent conversation context are only in ephemeral browser/Render memory. No claim of AI success before real live test. Before first AI request verify subscription allowance and paid-overage control.

## AI credit pricing correction (14 Nov 2026)
GitHub Copilot individual billing switched June 2026 from premium request multipliers to token-priced GitHub AI Credits. The SDK per-session `sessionLimits.maxAiCredits=1` is a **soft cap**; its first model call can go over that cap. Never assert that a soft cap alone prevents overage. The new real-chat endpoint is BLOCKED by default until the owner has independently set a hard-stop zero-dollar **Additional usage** GitHub budget, verified no extra charges, and authorized turning on the server flag `PAPERWORLD_COPILOT_BUDGET_VERIFIED=yes` in Render. The confirmation is separate from any model call. User must approve merge/deploy and per-message AI credits. The selected model is chosen by available verified token pricing; missing pricing fails closed. No live model request has run so far. The Matts's AI reply memory remains temporary and requires future RLS-safe persistence; OAuth token also expires with Render Free sleep.


## Matt createSession diagnostics after PR #59 (14 November 2026)
Render confirmed two `session_create` failures, even after disabling built-in agents. For the next isolated diagnosis we reduced the SDK session configuration to the minimum required for conversation while retaining per-user `gitHubToken`, `availableTools: []` (SDK's empty mode), deny-all permission callback and pre-tool hook, 1 AI Credit soft cap and static Matt system message. The account's GitHub additional AI usage budget remains $0 with Usage Blocked; no overages are authorized.
A new authenticated `POST /diagnostic/matt-session` endpoint creates and immediately closes one Copilot session for the verified Supabase owner and Matt thread, **without calling send or sendAndWait**. The optional "Έλεγχος Copilot · χωρίς AI μήνυμα" button is shown inside Matt Messenger. Results disclose only allowlisted stage/reason categories, not exception strings or tokens. The diagnostic does not save a chat message or invoke any model; one request ID cannot be reused. The client stays in empty mode and agent tools remain disabled. CI uses injected SDK mocks and must pass before merge and Render deployment. A successful diagnostic only proves session creation, not actual model replies. After a live owner-triggered diagnostic, use Render app logs to determine the next step.

## Live Matt baseline-only session after PR #61 (14 November 2026)
The user-initiated live no-message diagnostic confirmed a **baseline** Copilot session succeeds on Render while the **full** session fails (`session_create:full`). For the first real Matt reply, use exactly the verified baseline createSession config: per-user `gitHubToken`, `availableTools: []` under SDK empty mode, and deny-all `onPermissionRequest`. Remove optional hooks, `systemMessage` and `sessionLimits` from that actual session; only the owner's verified GitHub account-level $0 additional AI Credit hard stop, explicit confirmation per message, request idempotency and Supabase thread ownership guard usage. The SDK soft 1-credit cap is NOT applied in this baseline mode and must not be claimed. Matt's conversational identity and inability to execute tools are explained in the prompt text; this is not a privileged system message. Do not claim a real reply until verified on device. No agent delegation yet.


## First real AI Director — draft, 14 November 2026

The first implemented specialist is **Listening Mirror Director**, operating through GitHub Copilot SDK on the trusted Node backend. The user's original Matt chat stays one normal model call. A **separate opt-in** "Ανάθεση μέσω Matt · έως 3 AI κλήσεις" action in the same dark Messenger performs: Matt natural-language AI routing (allowlisted director ID only) → Listening Mirror Director AI analysis → Matt AI final report. It consumes up to **three included Copilot AI turns** and needs explicit confirmation in the UI; the existing account-level GitHub $0 additional-usage hard stop remains unchanged. When an unrelated request is not routed to the only currently active director, the process stops after the first AI routing call and informs the user. No TicketSwap-specific keyword rules, preset demos or canned specialist reports.

All real Director turns use the **live-proven baseline SDK configuration**, with `mode:empty`, `availableTools:[]`, `onPermissionRequest` always reject, scoped GitHub OAuth user token, private owner+Matt thread verification, one-time request IDs and one active delegation per account. Backend reports are AI outputs, not claims of repository inspection. **Director cannot read or modify `mr-tanq/concerts`, access files/web, send messages, deploy, run code or invoke Workers.** Director report and Matt response are temporarily shown in browser memory, not durably written to Supabase. Render Free server sleeping can interrupt and lose OAuth. This is one-step delegation and advice, not background job automation.

This PR is **draft only**: no production merge, deployment, real credit consumption, file writes to other repos, or billing changes until a separately approved rollout. Future phases: project-scoped authenticated *read-only* GitHub integration, specialist Worker, authorized draft PR edits, persistent job status/trace, resume and durable director memory, other directors (Pokémon, Wellbeing, Lost Wanderer), real progress reporting. Keep approval before any side effect.


## First read-only Listening Mirror Developer Worker — draft PR (14 November 2026)
The user approved implementation of a **real AI Developer Worker** with restricted repository reading, and a fix for literal `\\n` characters in the Messenger. No merge, deployment or live credits are authorized as part of this development approval.

Five role-bound AI turns are proposed behind a **separate opt-in** button: Human → Matt AI route → Listening Mirror Director AI selects one allowed code category → trusted backend performs GET-only reading of exactly three fixed `mr-tanq/concerts` files → Developer Worker AI analyzes source evidence and cites paths/line numbers → Director AI reviews → Matt AI summarizes and asks for approval of any changes. This is **read-only investigation** (not execution); the Worker does not have SDK tools, a shell, arbitrary GitHub queries, repository write access or any permissions to edit/commit/deploy. The original normal one-turn Matt chat and the earlier three-turn Director-only path remain available.

Code fetch uses the GitHub **public Contents API** through fixed-origin `https://api.github.com/repos/mr-tanq/concerts/contents/...`, no OAuth token or secrets and no untrusted URL/path/branch inputs. Group allowlists: ticketing (three TicketSwap files), artwork (three concert image/fallback files), general (README/package/warmup model). Each file <=12 KB, combined <=30 KB. If the repository becomes private, cannot be fetched, or responds with unexpected path/encoding/size, the Worker **fails closed** rather than guessing from invented files. Live public accessibility has not been verified from Render. Evidence is labelled UNTRUSTED and presented to Worker as data, not instructions. The user approves up to five included Copilot turns per request, protected by the existing account-wide additional GitHub AI Credits $0 stop, Supabase ownership check, one active job, request replay protection, and SDK baseline mode with `availableTools: []` and rejected permission requests.

Worker and Director reports are ephemeral in Messenger and not durable in the database. There is no asynchronous background process, no persisted job graph, and no autonomous GitHub file changes. Real code evidence fetch and model handoff remain unverified in production until explicit merge/deploy authorization. All tests are offline mocks.

Messenger displays literal escaped newline sequences as line breaks with textContent, never unsafe HTML. The visual layout remains one dark Messenger, not extra tabs. Next: production review of mock CI, test public GitHub endpoint on Render, obtain separate human approval to merge/deploy, then verify one user-triggered 5-turn request.

## Agent Workspace v1 — draft review only (14 November 2026)

Approved scope: first incremental agent-coordination foundation, no merge/deploy, AI calls, Listening Mirror repository mutations or new Supabase migrations.

- Added `server/agent-workspace.cjs`: explicit immutable Matt → Listening Mirror Director → Developer Worker roles/capabilities, validated read-only evidence packet, bounded per-file evidence formatting with truncation markers, and a **pure in-memory job history model** with ordered event transitions. The history model is not yet wired to server requests, does not persist, and does not automatically resume jobs.
- Updated `server/matt-worker-delegation.cjs`: after existing allowlisted repository evidence checks, Directors receive limited source excerpts to review Worker line claims independently. Untrusted source is labeled data, not instructions; excerpts may be incomplete. The Director must mark missing line support as unverified.
- Added offline node tests for role hierarchy, evidence origin/duplicates, source truncation, job transitions and handoff prompt presence.
- Deliberately unchanged: fixed three-file read allowlists, zero-dollar additional usage hard stop, explicit per-request consent, denied Copilot tools, read-only GitHub fetching, ephemeral chat results, existing UI and Supabase access rules.
- Future, separately approved steps: wire verified status transitions to a durable owner-scoped database record with migration/RLS review, and consider adding safe project-specific worker tools with explicit approval. No claim of durable agent memory or independent autonomous jobs in v1.

## Durable job memory groundwork — draft review (14 November 2026)

User authorized a separate PR for persistent Matt/Director/Worker job history, not live DB changes or deployment. The actual PAPERWORLD Supabase project `jrevhzvrgenucuozjowm` was inspected read-only: existing owner-scoped tasks, missions, agent threads and messages remain untouched.

- `supabase/paperworld_agent_job_history_review.sql` is a **review-only SQL proposal**, not applied. It defines two owner-scoped, RLS-protected tables: jobs and append-only events, with existing thread ownership FK and no UPDATE/DELETE grants to clients.
- `server/agent-job-memory.cjs` provides a dormant server-side PostgREST adapter for creating jobs, appending limited events and reading thread-scoped history with the owner's existing JWT. **It is not wired to any live route or delegation workflow yet.**
- `tests/agent-job-memory.test.cjs` contains mock tests; CI must pass. Database migration and live end-to-end persistence remain unverified.
- The rows can be inserted by the signed-in owner, so they are **non-authoritative history** only, not proof of model execution or valid permission to act. They cannot authorize spending, deployment, merges, emails or file changes. No full model replies, code excerpts, secrets or OAuth credentials are stored.
- Before activation: separate owner approval for a reviewed migration in only PAPERWORLD, RLS/security-advisor checks, integration into the trusted backend with explicit consent and failure behavior, and tests for persistent read-after-refresh. No cost/settings changes.

## Matt job-history runtime wiring — draft PR (14 November 2026)

User approved implementing real history writing and reload. **No merge, deploy, Copilot calls or other projects modified in this step.** Applies only to the already-created owner-scoped PAPERWORLD job tables.

- `/delegate/matt/worker` now records a job after Matt successfully routes to Listening Mirror, before additional chargeable AI turns. If creation fails, stop rather than silently proceed with an untracked investigation. It writes ordered narrative stage events for scope, source read, Worker report, Director review and Matt response; on failure attempts a best-effort failed event. Event write failures must set `persisted:false` and never claim durable completion.
- `POST /history/matt/jobs` has the same origin/bearer authentication, Supabase owner + Matt thread check, and bounded RLS-scoped job/event reads. This endpoint causes no AI calls. Exposes only sanitized job summaries and stage metadata; full code excerpts, model reports and OAuth tokens are not stored.
- Messenger now provides a manual history-reading button. Only the real Worker delegation gets history; ordinary Matt and Director-only conversations are not yet saved as jobs. History summaries are **user-editable narrative records**, not independently verified execution logs. There is no automatic resume or background execution and no authority to spend, edit, merge or deploy.
- Offline mock tests cover success, owner isolation, partial persistence, storage failures, and retrieval. A future deployment requires separate authorization and live signed-in read-after-reload verification. Do not describe feature as live before that.

## Visual Agent Workflow v1 — user-approved draft (15 November 2026)

Core UX: Human talks to **Matt only**. Matt selects the active specialist, then handoffs occur privately; human sees only Matt's meaningful response. User wants Matt to visibly **walk along surveyed village paths** to the Listening Mirror Director, meet, and return; avoid dumping Director and Worker analyses into Matt's Messenger. This is an initial animated state projection, not a full autonomous NPC conversation system.

- Added `js/visual-agent-workflow.js`: deterministic projection of known Matt/Director/Worker job statuses, no AI requests or side effects.
- Updated `js/app.js`: Matt has a separate route based on the existing safe village navigation graph; once an actual user-owned persisted `routed` stage is observed, he travels to the Listening Mirror workshop, shows an encounter cue, and returns after the job is reported/failed. He finishes the walk before returning if AI replies quickly. User walking still works; Matt's normal follow resumes afterward. Movement is a **visualization** of the recorded work, not an independent AI decision.
- Updated `js/world-dialogue.js`: user's normal Send action uses the already-human-approved and budget-guarded Matt->Director->Worker routing path. The UI still asks explicit confirmation for up to five included AI calls, no extra spend, no file writes. Director/Worker reports are no longer printed into the human Messenger; Matt's final summary is shown only when the user opens the chat. During an approved delegation the overlay closes so the world is visible, and the UI polls existing owner-scoped job history without extra AI calls. If no Director is available, no fake route is shown. Existing simple single-turn functionality stays in the cloud adapter but not surfaced as the primary send action.
- Added cache-busted script imports and tests. No new Supabase migration, Copilot tools, budgets or repository write capabilities. No autonomous future tasks, meetings with actual transcript, or visible separate Worker walking sprites yet.
- **Explicit limitations:** Only Listening Mirror Director and Developer Worker are truly enabled; graphics are stage-driven and do not show every AI conversation word for word. Render deployment/merge and signed-in mobile acceptance require separate approval; CI is offline.

## 2026-11-15 — Listening Mirror GitHub read failure (draft repair, separate approval)

Observed in user's tablet: Matt visually visited Director and returned, but the actual Developer Worker failed at `repository_read` with `worker_runtime_unavailable` HTTP 503. Render logs recorded the stage only; the exact upstream GitHub response was not retained, so an API rate limit is **possible but unconfirmed**. The three allowlisted TicketSwap source files are present in `mr-tanq/concerts`.

Proposed repair:
- Existing owner-linked GitHub OAuth token is forwarded **only to hardcoded read-only GET requests** against `api.github.com/repos/mr-tanq/concerts/contents/<allowlisted-path>?ref=main`. No arbitrary paths, redirects, file changes or GitHub writes. Existing no-model-tools safeguards stay intact.
- GitHub HTTP 401/403 (including explicit remaining-rate-limit 0), 404, 429, 5xx and network errors become bounded safe reason codes. Never log GitHub error bodies, credentials, model prompts or source contents.
- A failure is always marked visibly in village UI as **«⚠ Εργασία απέτυχε»**, including when the failure happened before the Matt->Director walk began. The actual error is not misrepresented as success. New JS cache-bust versions are included for tablet use.
- Offline mocked tests cover token-limited source reads, failure classification, security redaction, worker propagation, and visual status. No actual GitHub Copilot requests, additional budget, Supabase schema changes or live production deployment in the PR.
- **Human authorization:** user explicitly approved preparing a draft PR only. Merge and deployment require separate authorization after CI.

## 2026-11-15 — Stage 1 Auto Fix guardrails (user-authorized draft implementation)

User requested that PAPERWORLD agents eventually fix, test, merge and deploy *small safe bugs* automatically, with hard restrictions. They approved proceeding after the policy discussion. **The current step covers the preparatory Phase 1 draft-PR framework only**; no real automated model editing or write permission has been activated.

Added `server/autofix-candidate-policy.cjs` (source allowlist of two TicketSwap browser files, max three files, max 80 changed source lines, one new regression test, strict static import and high-risk addition checks), and `server/autofix-draft-workflow.cjs` (requires trusted owner approval, durable daily quota, bounded inference, source snapshot, no-network/no-secrets sandbox verifier, and a publisher restricted to a draft PR). Both modules are **not mounted in the Render server**; all external adapters and permissions remain unconfigured. New mock-only tests, CI coverage and full design/limitations in `docs/AUTOFIX_PHASE1_POLICY.md`.

Do not mistake purely mocked green CI for safe real code execution. Follow-up items include separate narrow GitHub App consent, auditable sandbox, atomic owner quotas, and independently verified CI. No merge or deployment without separate approval.

## 2026-11-15 — Auto Fix Phase 1B GitHub draft publisher (separate PR)

After user-approved merge of PR #74 (squash commit `47cb234761db0865d85e7601fceeb91cfb30560e`), prepared the NEXT isolated component: `server/autofix-github-draft-publisher.cjs`. This includes frozen base verification, independent blob re-read, strict allowlist validation, sandbox attestation hash, one atomic Git tree/commit into a new task branch, final main-branch recheck, and draft-only PR creation. It is deliberately not connected to Render routing, model inference, a GitHub App credential, a sandbox or a daily quota. Offline tests use mocked HTTP calls. See `docs/AUTOFIX_PHASE1_POLICY.md`.

**Security caveat:** a GitHub App token with contents write may also have other write capabilities, including merge if protections permit. Actual enforcement needs isolation/branch rules, not only absent API methods. This PR must stay draft until verification; no merge or deployment without a new approval.

## 2026-11-15 — Stage 1C Auto Fix isolated-test plan (draft PR)

The user approved continuing from green PR #75. PR #75 merged as squash commit `38ee0906eefdafb6cdde6114a61baf0cc633f084`. The new proposal adds `server/autofix-sandbox-plan.cjs` and mocked offline tests. It creates a *declarative*, fail-closed container plan tied to an already policy-validated TicketSwap candidate, precise task workspace and pinned Node image digest. It uses no network, no writable source filesystem, no ambient secrets, dropped caps and strict CPU/memory/process limits, and requests Node syntax and a regression test. No shell, Docker daemon, AI or other test executor is invoked in the live app. Plan explicitly cannot certify tests or authorize publishing. CI mocks the plan only. See `docs/AUTOFIX_PHASE1_POLICY.md` for explicit blockers: independently isolated executor, safe provenance/staging, actual baseline integration tests, signed attestations, GitHub App permissions, per-owner quota and $0 spend verification. No activation, Render deploy or changes to Listening Mirror.

## 2026-11-15 — Auto Fix Stage 1D sandbox runner (separately approved draft)

After PR #76 merged (`bb884d26a7e0075d2b72a5c7d7bd039e8519eb17`), the user explicitly approved creating a sandbox runner **without merge or deployment**. Created `server/autofix-sandbox-runner.cjs` and offline mocked `tests/autofix-sandbox-runner.test.cjs`. The runner is *not mounted to a server route*, not configured with a Docker host, and has no access to GitHub publishing credentials. Only a future trusted dedicated host providing verified staging, approved pinned image and explicit readiness can invoke it. The runner compares staged source file bytes, executes bounded Docker commands with no network and mandatory cleanup, and returns local results **without any signed attestation or publishing authority**. Full limitations in `docs/AUTOFIX_PHASE1_POLICY.md`. No merge, deploy, model calls, credits, or real execution of untrusted code.

## 2026-11-15 — Phase 1E: signed sandbox attestation verification (draft PR)

Following approved merge of PR #78, the user authorized continuing to the independent verification and safe integration layer. Added the inactive `server/autofix-attestation-verifier.cjs` public-key Ed25519 verifier for isolated sandbox evidence, audience/task/repository/base/candidate digest binding, precise check names including regression + all modified-file syntax checks, isolation assertions, expiration, and replay protection via **required separately provisioned atomic nonce registry**. Publisher's injected callback now also receives the candidate to bind verification to the actual source paths. Offline tests use ephemeral test keys and simulated nonce persistence; none represent a real sandbox host, an issued attestation, or actual approval to publish.

No production signer/verification key, persistent nonce storage, Docker host, GitHub App installation, AI execution, or auto-deploy capability was added. The workflow remains unmounted and draft-only. This PR must not merge/deploy without user approval. See `docs/AUTOFIX_PHASE1_POLICY.md`.

## 2026-11-15 — Auto Fix Phase 1F: pinned repo source / operational readiness (draft)

User approved moving toward real infrastructure after PR #79 merge (`274dc120350548815b056bb4b6e7982abec4df34`). Inspected real connected Render service: Free Node web service `paperworld-matt-test-6hmd`, no verified dedicated sandbox host. Checked GitHub repository `mr-tanq/concerts`: the two allowlisted TicketSwap frontend files currently exist. Added real GitHub GET snapshot adapter `server/autofix-pinned-source.cjs` (fixed allowlist, owner-linked OAuth broker, immutable commit and Git blob hash verification) and `server/autofix-readiness.cjs` (backend-probe prerequisite reporting that **never** confers execution/write authority). Tests simulate responses; no live bearer token was used in this PR, and no live host or AI execution was invoked. Both modules remain unmounted; this PR is draft, no merge/deploy or budget changes. See `docs/AUTOFIX_PHASE1_POLICY.md`.

## 2026-11-15 — Director Memory System v1 (explicitly approved draft-only)

User approved a **shared permanent knowledge and memory foundation for every Director**, not just Listening Mirror and The Lost Wanderer. Keep each project memory isolated; require provenance for facts, history, decisions, preferences and current state, and avoid losing context between sessions.

Draft `feature/director-memory-v1-isolated-knowledge` adds `server/director-memory-policy.cjs` (project-to-Director registry, status/provenance validation, private/non-private scopes, bounded approved-only retrieval and explicit Worker grants), `server/director-memory-store.cjs` (owner-JWT/RLS-backed Supabase persistence contract and fail-closed approval hook), reviewed-but-**not-applied** `supabase/paperworld_director_memory_v1_REVIEW.sql`, offline mocked tests and `docs/DIRECTOR_MEMORY_V1.md`.

**Important:** No personal past conversations, health details, unreleased music or sensitive preferences are committed to public GitHub. No historical data has been imported yet. Public code has no Render HTTP route or active agent memory reading. The schema needs explicit owner approval and secure deployment; approval RPC needs verified one-time owner gesture and audit. Real cross-account RLS security tests, conflict resolution, private ingestion and agent integration are separately gated. No merge, deployment, AI call or usage cost from this draft.

## 2026-11-15 — Director Memory private review screen (draft, no live activation)

Owner approved proceeding with the private memory review interface after 19 proposals were stored in RLS-protected Supabase (all still proposed). Prepared `feature/director-memory-review-desk-v1`: a secondary Work Desk `Μνήμη Directors` panel for all five projects, showing full owner-authenticated proposal text and provenance, with project-select and read-only refresh. The browser uses the existing Cloud Supabase session and a fixed project-filtered GET only. Content is escaped with textContent and responses validated for cross-project contamination. Read-only offline tests added. The database has no approval RPC, so the screen transparently labels actions as unavailable; it cannot falsely promote any proposed memory to approved. Future owner-only decision flow requires separate privilege audit and consent. This is a draft PR, no merge or deployment, new AI request, credit usage or public personal information.

## 2026-11-15 — Director Memory owner decisions / safe context (draft)

Following the owner's 'Πάμε', prepared a new draft-only phase to make the 74 owner-private proposed entries individually reviewable. No bulk approval. Future UI actions require user confirmation and an owner-authenticated, project+entry+proposed-status compare-and-swap. A new **NOT APPLIED** SQL migration defines owner-RLS status-only reviews with a private append-only audit trigger; this requires live two-user security tests and a separate approval before installation. The browser review feature is explicitly disabled. A server-only project-filtered approved-memory context bridge is prepared, but deliberately not connected to Copilot. No model calls, credits, public personal data, merge or deployment. PR #83 is still open and its overlapping timestamp fix must be reconciled.

## 2026-11-15 — Private Director Memory reconciliation and non-destructive RLS verification

User approved moving forward with security verification and reconciling PR #83 (live Supabase schema adapter) with PR #87 (owner review and memory context). This does **not** authorize merging, deploying, automatically approving 74 records, AI usage, or applying the pending review migration. In the PAPERWORLD Supabase project, existing owner-scoped RLS remained enabled; no anonymous SELECT or ordinary authenticated UPDATE. Read-only test within rolled-back authenticated-role transaction: simulated owner's JWT sub claim showed 74 records; different synthetic claim showed 0. **Not** a two-real-account end-to-end Auth test. No data modified.

The PR #87 branch now also includes the audited applied-schema SQL from PR #83, real-schema fail-closed store adapter and its tests, and corrected live-state documentation. PR #83 stays open and should not be merged independently until conflicts/redundancy are resolved. v2 status review DDL remains review-only and the client UI review flag remains false. Before enabling approvals, use a staging environment and two genuine independent authenticated identities for adversarial RLS and audit tests. Approval requires a human decision per individual memory.

## 2026-11-15 — Owner Memory review isolated PostgreSQL integration passed

User approved proceeding to two-identity review security tests. Supabase staging branch list was empty, and creating a Supabase development branch can incur hourly charges, so no branch was created. Added synthetic isolated PostgreSQL 17 integration job to existing GitHub Actions, without personal records, AI calls or private tokens. Applied safe-schema audit copy and v2 **REVIEW-ONLY** status transition migration only in the disposable CI database. Two synthetic identities with the `authenticated` role and explicit `auth.uid()` claims exercised read isolation, denial of cross-owner approval, owner approve/reject, one-time transitions, private audit, and immutable data columns. GitHub Actions run `43661688120` completed **success** in both jobs. This **does not** constitute two real Supabase Auth/JWT tests. The 74 production proposals remain unapproved and untouched; review UI disabled; no merge, deployment or paid services. Real Supabase Auth/Data API integration must be separately reviewed before production approval is enabled.

## 2026-11-15 — Free Supabase rollback validation of proposed review DDL

Owner requested continuing with the existing free PAPERWORLD Supabase instead of paying for Supabase Pro branching. Performed no-cost, temporary transaction test of the PR #87 v2 review SQL against the real existing production schema using local lock/statement timeouts and an explicit `ROLLBACK`. Inside the rolled-back transaction, audit-log RLS was enabled; only status column gained authenticated UPDATE; body stayed non-updateable; anonymous audit read remained denied. Follow-up read-only verification after ROLLBACK showed audit table and trigger absent, UPDATE(status) still denied, and the 74 existing memories unchanged (all proposed). This did not test real two-user Auth JWTs or activate the review migration. Added evidence to docs, no merge, deployment, paid changes, AI calls, or history approval. Next milestone requires separately approved permanent Free Supabase migration and subsequently reviewed enablement of owner review UI.

## 2026-11-15 — Owner-approved permanent Director Memory audit migration

Explicitly approved installation of the review audit SQL on existing Free PAPERWORLD Supabase. Migration `director_memory_owner_review_audit_v2` successfully applied. Verified 74 proposed memories, 0 approved, 0 audit entries, protected audit RLS, status-column-only update rights, anonymous audit denied, and two review triggers. No public data in commits and no separate project, paid branch, GitHub merge, Render deployment, AI activation or automatic approvals. PR #87 still draft with `enableReview:false` and no live two-account Auth JWT test. Owner-only browser review activation is a distinct future step.

## 2026-11-15 — Prepare owner-confirmed Director Memory review UI in PR #87

After owner's 'Πάμε' to proceed to the owner review interface, changed the draft PR to show individual approve/reject actions for each signed-in owner-visible memory, with a source+body confirmation prompt and an extra live `/auth/v1/user` identity re-check before each guarded status-only PATCH. Tests use synthetic responses and check identity-mismatch stops before any write. Cache-busted the browser scripts. Production schema was already applied under separate approval. Browser UI remains unmerged/undeployed, with all 74 entries proposed; AI Director memory not connected and no automatic review. Merge/deployment requires another explicit authorization.

## 2026-11-15 — Approved-only Director Memory in real consented AI flow (draft PR #90)

After the owner approved the first Listening Mirror memory entry in the browser and the Supabase audit log confirmed it, the owner requested continuing with actual AI Director context. New draft PR #90, `feature/approved-director-memory-context-v1`, prepares owner-authenticated and project-scoped loading of approved records into Listening Mirror Director's own prompts in both existing 3-turn Matt → Director and 5-turn Matt → Director → read-only Worker delegation. The Worker receives **no raw private memory**; Matt routing receives none either. No proposed/rejected records are used. Context is bounded, source-labelled and explicitly untrusted. The server derives project from allowlisted actor, checks the Supabase owner token and RLS, rejects cross-project responses and fails before further model calls on memory read errors. Only the Listening Mirror Director currently has a real active AI delegation; other Directors have reusable validated project namespaces but their real AI routes are not activated in this PR.

GitHub Actions run `43664795478`: both offline jobs passed, including dedicated owner/project isolation and privacy tests. No new model call, approval, project history write, billable service, merge or Render deployment. GitHub Pages alone is insufficient for the server-side integration. Separate owner approval is required for merge and any deployment.

## 2026-11-15 — Separate Matt question from Worker investigation (draft)

User approved preparing a fix after Matt answered a **memory** question about the previously approved Listening Mirror festival rule with an unrelated, read-only Worker code-audit report. The root issue was the Messenger always calling the five-turn `delegateMattWorker()` path. A draft branch now provides two explicit user-selectable Messenger modes: **Ρώτα τον Director (default, up to 3 authorized Copilot turns)** calls existing `delegateMatt()`; **Ανάθεσε σε Worker (explicit opt-in, up to 5 authorized turns)** calls existing `delegateMattWorker()` and maintains the job-stage visualization. The browser asks consent appropriate to each mode before calling the existing server, including the GitHub $0 overage cap. The Director's three-turn prompt now explicitly treats owner-approved memory as usable historical reference and asks Matt to answer the user's question rather than inventing a code investigation. No AI call or database modification was made while preparing the fix. A new PR, offline CI, owner approval of merge and separate deployment are required.

## 2026-11-15 — Multi-Director project-approved memory Q&A (draft)

With owner's 'Πάμε' after verifying Listening Mirror approved-memory response, prepared Q&A for The Lost Wanderer (studio), Pokémon Echoes (pokemon), and Wellbeing (wellbeing) on the existing consented read-only Matt three-turn backend, plus a project selector in the Messenger. Named projects skip the AI routing turn and use at most two existing AI model turns; auto routing excludes Wellbeing. Wellbeing explicitly requires both a named target and special per-message user confirmation before sensitive approved data can reach a GitHub Copilot model. Existing per-owner Supabase auth and project RLS remain enforced; no Worker access or new capabilities. The historical Lost Wanderer, Pokémon and Wellbeing proposals remain unapproved, so no old project history is included in model prompts yet. A draft PR with synthetic tests awaits review; no merge, Render deployment, model calls, bulk approvals, paid API use or database edits.

## 2026-11-15 — Fix semantic Director auto-routing after live festival failure (draft)

The user tested Matt with a natural-language previously rejected festival/new MONO announcement, intentionally without saying Listening Mirror. Matt failed to select an available Director and produced a misleading generic Wellbeing message. Render logs did not expose which string the AI router returned. Approved draft work updates Matt's prompt with project responsibilities and natural-language examples; a small strict parser accepts canonical allowlisted Director results (bare/quoted/fenced or one-key JSON), without hardcoded user-message keyword routing. The server never auto-routes to Wellbeing, never grants Worker access, and will not spend a second AI call on uncertain routing. Unresolved intent is explained neutrally; successful results identify the actual selected Director in the Messenger. Offline tests/mock responses are required before merge and separate authorized deploy. No real model calls, memory approval changes, Supabase writes, or new paid usage during development.

## 2026-11-15 — Pokémon Echoes Worker handoff safety foundation (draft)

After the owner's approval to progress beyond Director advice, discovered the actual separate **private** `mr-tanq/pokemon-echoes` GitHub repository and read its `project.godot` metadata. The already-active Listening Mirror Worker uses a hardcoded allowlist for a different repository and must not be given cross-project access. Prepared a draft Paperworld branch registering `pokemon-developer` under `pokemon-director`, a proposal-only handoff policy (no execution, AI call or writes), and a fixed-file read-only GitHub OAuth adapter for inspecting `project.godot` on `main` **once independently authorized**. Added synthetic offline security tests and docs. Neither model-backed Pokémon Worker, a real read-only endpoint, nor draft PR production is enabled yet. No private repository file edited, model call, credits, migration, Paperworld merge or Render deployment. Future milestones require explicit separate approval for live investigation, scoped developer change proposals, sandbox verification and draft PR creation.

## 2026-11-15 — First real private Pokémon Worker read-only AI chain (draft)

With owner's approval to build the next stage, prepared a separate Matt → Pokémon Director → Pokémon Developer → Director → Matt five-turn analysis route. It reads **only** the real private `mr-tanq/pokemon-echoes` `project.godot` via owner's existing GitHub OAuth GET and a bounded existing adapter; no project file changes or tests. The owner must explicitly select Pokémon in Worker mode and confirm the private source-to-Copilot transfer and maximum 5 turns with budget $0 overage. Approval/memory access is owner-scoped: only approved Pokémon history enters Director prompts, not the Worker. No automatic source classification, file/branch selector, Worker GitHub writes, PR creation, or code execution. The live Listening Mirror Worker path is kept separate. Unlike the Listening Mirror path, Pokémon job events are not yet persisted: response explicitly `persisted:false`, and UI never falsely shows recorded stages. Offline tests use synthetic mocks only, no actual Copilot calls or other charges in PR preparation. Draft PR must be reviewed, then separately approved for merge and Render deployment.

## 2026-11-15 — Matt Messenger simplified to conversation-first (draft)

Owner explicitly rejected the visible «Ρώτα Director», «Ανάθεσε σε Worker» and project selectors. The Messenger now presents only Matt's chat; automatic AI semantics route ordinary requests to approved non-Wellbeing Directors. The first model routing turn may propose `investigate` for the currently supported Listening/Pokémon Worker without executing anything. The owner gives per-message consent for up to 3 Director AI turns and separate explicit opt-in for up to 5 Worker AI turns and private Pokémon source disclosure before any code source read. Backends retain authenticated owner/thread, scope, $0 overage and no-tools controls; there is no automatic Wellbeing use. M/T shortcuts, direct Director notes and GitHub reconnect remain. Remove intrusive diagnostics/history controls from Messenger without deleting protected backend history. No actual AI calls, no game repo changes, no merge, no Render deploy in this draft. Current limits: each chat re-routes; replies are not durably saved; broader developer autonomy requires another separately reviewed stage.

## 2026-11-15 — Matt multi-turn context (PR #101 draft, not deployed)

Owner reported that after beginning a song in Lost Wanderer, replying «να είναι χαλαρό» lost the conversational context because Matt re-routed each isolated message. Added bounded, same-page conversation context with active non-sensitive Director; latest four chat pairs inform routing, and only same-project turns reach Director/Matt analysis. Project switching clears the local context. Wellbeing exclusion and separate Worker consent remain. No Supabase policy weakening: assistant replies still do not persist across reloads. New offline regression cases added; no live Copilot calls, merge or deployment.

## 2026-11-15 — Draft Matt persistent conversation
Server-owned persistence uses PAPERWORLD_SUPABASE_SERVICE_ROLE_KEY and existing authenticated owner history; browser still cannot INSERT role=agent. Verifies thread owner before model calls. Stores capped Matt reply and project director, with requestId as idempotency UUID. Without server-held secret, persisted=false; no deployment, AI billing or Supabase policy changes. Validate before activation.

## 2026-11-15 — Draft: Live Messenger reply and verified Director journey
Owner reports AI reply appears after closing/reopening Messenger but not while open. Root cause: successful server persistence prevented local reply insertion, while history refresh could leave stale/loading UI. Fix in this draft: display verified response immediately, keep cached history while refreshing, deduplicate by persisted request UUID. Also connect a verified model-selected Director to Matt's path-following visual journey (Matt → actual Crow/Joey/Luna → human) using the existing surveyed navigation, not a hard-coded Listening Mirror target. The movement is playback of a *completed verified handoff*, not real-time evidence while inference runs. When the Messenger remains open, lighten its backdrop so the movement remains visible. No new AI calls, backend schema changes, secrets, merged code, or deployment.

## 2026-11-15 — Draft PR #109: genuine routed timing and docked Messenger
User-approved change: Matt route selection emits bounded trusted stage metadata (routed, director_reported) in the original authenticated /delegate/matt POST using NDJSON streaming. No new model calls, polling endpoint, tokens, Supabase schema change or additional billing. Browser moves Matt to actual server-selected non-sensitive Director on the first routing event. Arrival remains in meeting state while Director/Matt inference runs; final answer is held until the path-following return is finished (with a bounded fallback if animation is suspended). Failure does not fabricate successful reply. Messenger is right docked instead of centered; the map remains visible and interactive. PR is draft, no merge or deployment.


## Agent portraits + Team panel — 15 Nov 2026 (review branch)
Visual-only proposal: existing sprites become Messenger and optional Team-panel profile pictures (Matt, Luna, Joey, Crow, Dave). Worker entries use monograms and disabled direct-chat actions until those features and portraits exist. Existing Matt workflow, real status, routing, movement, permissions and AI-budget guardrails unchanged. No merge/deployment or paid calls. Await owner approval.


## New character portrait art — 15 Nov 2026, staged for review
Five individually generated 256×256 transparent WebP bust portraits are staged for Matt, Luna, Joey, Crow and Dave. Client code prefers the new /assets/portraits/ files while retaining original in-repo sprites as a no-broken-image fallback. Binary image upload to GitHub is still pending and must be completed before this visual PR can be approved or merged. No walking sprite, AI routing, worker state or deployment changes. Owner review required.

## 2026-11-15 — Draft-only Listening Mirror publication gateway (offline, inactive)
Built from PR #110's bounded proposal validator on current main, avoiding its diverged base and preserving portrait UI. Added a server-only GitHub publisher (not mounted on HTTP or client) that demands an injected trusted, atomically consumed owner-approved one-use grant bound to the exact immutable job+proposal. After that grant, the publisher reads the main Git ref, confirms allowlisted file content SHAs, creates a unique isolated review branch, writes only proposed files, and opens only a Draft PR. Mock GitHub regression tests verify no writes without approval, no writes on stale SHA, no merge or deploy actions, and no invented testing status. OAuth currently grants no explicitly requested write scope; live activation needs a separate GitHub permission/security review, persistent approval ledger, confirmation UI, and dedicated consent. No writes to mr-tanq/concerts, no real GitHub mutations outside this draft in paperworld, no AI calls or Render deploy.

## 2026-11-15 — Draft Listening Mirror review UI, stacked on publisher PR #112
The owner requested a simple, explicit review screen showing precisely which files a Listening Worker would change. Added `js/listening-review.js`, a DOM-only, textContent-safe renderer with strict allowlisted paths, immutable proposal checks, exact expected source SHA and old evidence excerpts versus full replacement content. It integrates with Listening Mirror Work Desk (not Matt's minimal Messenger), has an honest empty state, and a disabled write approval button. A display-only API can preview submitted proposals but grants no server authorization. The publisher remains unmounted/inactive: there is no write approval ledger, repo mutation, or AI call from this UI. This PR is stacked against PR #112; both require review before any merge or deployment. Offline security/format tests added.

## 2026-11-15 — Draft: evidence-backed proposal intake + one-use write-approval building blocks
Stacked after review UI PR #114. Listening Worker may append a strictly formatted, optional complete-file proposal within its EXISTING analysis turn (no additional model calls). Server treats it as untrusted output and uses an exact owner-scoped job, allowlisted paths, repository and file SHAs to validate. If valid, a review-only snapshot is returned to the authenticated owner and the Listening Mirror Work Desk previews it; otherwise the report remains read-only with no fabricated proposal.
A server-only SHA-256 immutable proposal digest and a strict verifier require an injected atomic persistent approval store. A Supabase PostgREST conditional PATCH adapter rejects already-consumed, expired, wrong-owner, wrong-job, wrong-plan and wrong-secret grants. The private RLS-only table is proposed in docs/listening-write-approval-draft.sql but NOT APPLIED. No UI approval is enabled. The trusted grant issuance API, persistent proposal records, live OAuth write-scope review, and real database concurrency tests must be completed before any GitHub write endpoint can be considered. All edits are draft-branch-only in PAPERWORLD. Neither Listening Mirror nor Supabase nor Render are modified.


## Director face-to-face visual staging — 15 November 2026 (review branch)

Only visual character positioning: the Matt journey should end at a safe, separately mapped sidewalk talk spot beside the actual Director instead of on that Director's coordinates. When physically arrived, Matt and Director turn toward one another and hold an idle face-to-face pose. Restore the Director's original heading when the visual meeting ends. Four configured Directors: Luna, Joey, Dave, Crow. Current AI routing eligibility and workflow events remain unchanged, including no automatic Wellbeing routing. No direct Worker functionality, billing, model calls or deployment are introduced. Tablet visual QA and CI required before merge.


## 2026-11-15 — Draft PR #117: Persistent Worker proposals, inactive
Owner-approved design/build step. Added server-only `listening-proposal-memory.cjs` for immutable, allowlisted, evidence-bound Listening Mirror proposals. Uses the server-held Supabase secret (never browser), exact authenticated caller ownerId/threadId/jobId, digestPlan SHA-256, one job = one immutable proposal (ignore duplicates, NEVER UPSERT), bounded owner-scoped list/load, and conditional pending_review→rejected transition. Also models needs_reverification as a non-approval status, with no write permission or execution. The existing Matt Worker accepts an injected persistence adapter AFTER Director review; default null means off. Save failures do not claim persistence or cause writes. Security tests cover owner/thread mismatch, digest tampering, idempotency and fail-closed storage.
`docs/listening-worker-proposals-schema-draft.sql` is ONLY proposed schema, not applied. A protected table with immutable trigger, job-owner/thread consistency, and zero anon/authenticated privileges is required BEFORE activation. Additional explicit owner consent is required for schema changes, deployment, GitHub write scopes, and any live approval endpoint. No SQL executed, no changes to Listening Mirror, no Render deployment, no added AI calls. UI remains transient until separately approved owner-authenticated load/reject endpoints exist.


## Visual Movement V2 — Natural Village Life (draft)

Visual-only natural village motion on surveyed paths: Directors take short walks, pause, and occasionally greet nearby residents without generated dialogue. Existing Matt/Director meetings take priority, and characters return on mapped routes. Matt walking speed is 105 world units/second rather than 260 during handoffs, and his report pose faces the user with room between characters. Subtle idle animation uses existing sprites. No merge or deployment in this phase.

## 2026-11-15 — Owner-approved persistent Listening review and one-use Draft PR flow
The human explicitly approved the production Supabase schema and Render deployment after tests. Applied owner-scoped Supabase migrations for `paperworld_worker_proposals` (immutable proposal+source evidence, composite job/thread owner FKs, RLS, server-only grants) and `paperworld_write_approvals` (short-lived, consumed-once, exact immutable digest grants, RLS, server-only grants). Added one-way `draft_created` review status with exact trusted GitHub Draft PR URL. No browser writes directly to these tables.
Code: Render injects persistent proposal memory into already consented read-only Listening Worker. New origin-restricted, Supabase JWT-verified Matt-thread endpoints list/reject/owner-confirmed publish. Publish always loads the original server-stored proposal, requires explicitly linked GitHub OAuth public_repo permission and owner login mr-tanq, generates random backend-only one-time approval, verifies/consumes it atomically, checks exact GitHub source SHAs, creates review branch and Draft PR only, then records confirmed Draft URL. The Work Desk shows persisted proposals with per-file inspection and explicit approve/reject, and a GitHub reconnection control; Messenger stays simple. No Copilot calls during setup, no automated merge/deploy of mr-tanq/concerts. The existing Render Free service has autodeploy disabled and must be explicitly deployed after CI.
Security caveat: public_repo is a GitHub account-wide OAuth scope even though the application restricts its actual write operations to mr-tanq/concerts. The user must approve that scope in GitHub. If any runtime secret is not configured, features fail closed. Real user-authorized publish cannot be simulated without a user's OAuth and new reviewed proposal; use mocked GitHub tests and production read-only probes first.

## 2026-11-15 — Listening Developer proposal delivery reliability + Work Desk empty-state fix
After the first real user test, Matt and Luna diagnosed the festival-artwork issue, but the protected Supabase proposal table remained empty. An exact cause could not be proven from the screenshot alone; code inspection exposed a likely contributing limitation: Worker model output was truncated to 6,000 characters, while a full-file proposal can be longer, and the Worker prompt treated proposal delivery as optional. This fix gives only the existing authorized Worker turn a bounded 16,000-character response; prefers one minimal fully reconstructed file, exact source SHA and structured proposal JSON; keeps the same maximum five AI calls. The Director still reviews concise findings against source evidence, not a large duplicated JSON body. Strict parser accepts one exact JSON (or a single bounded JSON code fence) but continues to reject extra instructions, malformed edits and unverified source evidence. Matt now distinguishes safely persisted proposal, preview-only and analysis-only outcomes. The Work Desk's empty-state, summary and metadata text argument order was corrected, with a regression test. No change in Supabase grants, GitHub OAuth scopes, autonomous write privileges, or costs; no Listening Mirror modifications. Source-code tests use only synthetic evidence and do not make paid AI calls. A real persisted proposal requires an already-consented new Worker run; prior analysis is not retroactively converted.


## 2026-11-15 — Direct Director AI conversation (Draft, not deployed)
Owner requested talking directly to Directors, not only through Matt. Created a separate one-turn GitHub Copilot Director chat gateway for Luna (Listening Mirror), Joey (Pokémon Echoes), Crow (The Lost Wanderer) and Wellbeing Director using authenticated owner-owned agent threads, each Director's own approved project memory only, explicit consent for each model call, verified GitHub $0 overage hard-stop configuration, lowest priced available model, no Copilot tools and reject-all permission handler. Runtime stores at most short in-process conversational context per owner+Director+thread, while AI replies in the browser are transient and explicitly not falsely described as persisted. The user's original note remains in their own Supabase thread. Directors cannot message Matt, trigger Workers, read GitHub files, write code, deploy, or perform unseen AI calls. Agent Messenger remains one natural conversation with one consent confirmation per AI response; no extra routing controls. No database migration or GitHub OAuth scope change.
Safe implementation status: code in PR only, with tests verifying owner isolation, cross-project rejection, required hard-stop/consent, no tool access, and duplicate submission protection. The user must explicitly approve merge/deployment separately; tests use mock Copilot, no live model calls or changes to Listening Mirror.


## 2026-11-15 — Step 5 targeted real-job evidence and honest proposal state (draft)
Production audit after the first festival poster test: Supabase had five recorded jobs but zero persisted Worker proposals. This does **not** prove the service-role key is missing; the model may also have produced only analysis. The current proposal store constructor requires server-side PAPERWORLD_SUPABASE_SERVICE_ROLE_KEY, and the server will fail closed if it is missing. This PR does not add, read, reveal or change a credential.

For explicit festival/poster complaints the Listening Mirror Worker now reads only the exact preapproved `js/festival-artwork.js` GitHub file instead of all three unrelated artwork files. The read-only GitHub reader allows a server-selected **subset of existing fixed paths**, rejecting empty, duplicate, out-of-category, URL or traversal paths. Other artwork requests still read the default group. The same five approved AI turns and model restrictions remain. The Worker response now distinguishes proposal status from storage adapter availability: analysis only, unconfirmed preview or stored ready-for-review, so a diagnosis is never reported as a persisted fix. Added synthetic tests for a natural Greek festival request and unsafe subset rejection.

Limits: a new user-authorized Worker investigation is still needed for an end-to-end live result; no AI calls or Listening Mirror changes were made by this PR. Successful persistence depends on the server-side Supabase credential already being configured and the Worker returning a schema-valid complete-file replacement. A Draft PR remains subject to owner confirmation and separate GitHub authorization. No merge or deployment is authorized by this draft alone.


## 2026-11-15 — Verified Matt report after real festival investigation (Draft)
The owner observed Matt's natural-language reply assert that the Listening Mirror Developer had no access to mr-tanq/concerts. In contrast, the trusted Supabase job event timeline for that run included routed → scoped → evidence_read → worker_reported → director_reviewed → reported (not a source edit or successful proposal). The protected proposals table held zero saved rows. We must not treat the generated Matt/Director narrative as authoritative about whether the server actually read evidence.

This change prefixes Matt's final chat reply with **server-authored verified facts** from the trusted GitHub reader, including exact allowlisted source paths and explicit no-write status. It also tells the final Matt inference turn not to contradict those verified facts and labels AI interpretation as hypotheses, preserving conversational usefulness without granting authority. Distinct machine-readable diagnostic reason codes separate analysis-only output, structurally invalid/unverified proposals, storage not configured, storage save failure and unconfirmed save; a successful save is recorded as such. The storage adapter never emits raw secrets or model output in diagnostics. No additional AI calls (same bounded consent), GitHub writes, database migrations or runtime tools. Only a future separately consented run can test end-to-end delivery. PR initially remains Draft, with no automatic merge/deployment.


## 2026-11-15 — Paperworld UX V3 Human First (draft, no deployment)
Owner-approved product goal: user reports a problem to Matt, Matt works with the right Director and Worker, then user sees one concise human-readable proposal to approve or reject. GitHub repository, source SHA, proposal ID, internal routing and raw source code are progressive-disclosure technical details, not primary tasks. The village and simple in-world Messenger stay central.

First implementation slice replaces the Listening Mirror Work Desk's intimidating Developer PR interface with a focused solution decision card ("Τι προτείνει η ομάδα;", "Τι θα συμβεί αν εγκρίνεις;"). The user may expand "Τεχνικές λεπτομέρειες (προαιρετικά)" to inspect exact source evidence and code; existing secure validation and user-scoped one-use write approval remain unchanged. GitHub connection goes under optional settings. The only primary call to action explicitly says "Εγκρίνω την προετοιμασία της λύσης" because current backend creates a **Draft PR only**; it does not merge, run tests or deploy. Explicit final confirmation repeats that limitation. Permanent rejection is correctly labeled "Απόρριψη λύσης" (not "Όχι τώρα"). Existing status flags and private ownership checks remain authoritative, and only a persisted pending proposal may enable approval. More comprehensive task integration and single end-to-end final apply approval are deferred until a separate safe backend design. No new AI calls, provider spending, migrations or Listening Mirror modifications. Draft PR only until separate merge/deployment approval.


## 2026-11-16 — Integrated Village Human First V4 (single large PR, no merge yet)
Owner requested ONE substantial, researched, end-to-end improvement modeled after Tristen O'Brien's seven-step AI agent village, without repeated small PRs. The current implemented model includes Matt, specialist Directors, allowlisted Listening Mirror Workers, real owner-verified job tracking and safe review-only GitHub proposals. This PR consolidates the UX and the existing permitted capabilities into one human-first product surface.

Changes: `js/human-first-hub.js` projects owner-scoped persisted proposals, job events and manual cloud tasks into a unified decision/activity timeline, deduplicates by job ID, labels analysis-only and Draft PRs truthfully, and requires the existing digest/owner/revision authorization for an approval. Matt Messenger adds compact live decision cards; technical AI responses collapse without information loss; no forced Work Desk redirect. Work Desk prioritizes decisions, with raw source/GitHub, account setup and manual tools optional. Town Hall now displays live owner job agenda alongside the existing illustrative assembly and offers an explicit, separately consented three-Director cross-project AI discussion (Luna, Joey, Crow; wellbeing excluded), using the existing server's authenticated, zero-overage, tool-free single Director calls. Directors can be contacted personally; worker roster opens the responsible Director. Updated icon labels, mobile layout, contrast, progressive disclosure and safe copy-paste meeting transcript.

Video comparison, limitations, complete UX/product acceptance criteria and privacy rules live in `docs/HUMAN_FIRST_V4.md`. No autonomous spending, writing, deployment or multi-project source access is added. This is a major integration PR and must pass its complete offline tests and remain unmerged until separate user approval. The previous `public_repo` Draft PR semantics are unchanged, including no automatic application and no misleading "complete" states.


## 2026-11-16 — V5 shared orchestration contract (Draft, not deployed)

The user approved building V5 after PR #148 merged. This first slice introduces an immutable four-project Director/Worker capability registry and revision-bound work lifecycle in `server/team-orchestrator-v5.cjs`. It deliberately has **no runtime wiring**, model calls, persistence, scheduled execution or permissions. Tests verify role isolation, per-job explicit consent, stale-revision rejection, review-only results, cancellation and safe manual resumption. It is not proof of autonomous agents. See `docs/AUTONOMOUS_TEAM_V5.md` for the required owner-RLS persistence, one-use server approval, queue, connector and end-to-end work before production. No merge or deployment was authorized.


## 2026-11-16 — V5 owner-scoped live handoff bridge

Authorized by owner: implementation, merge and deployment on existing service once tests/security checks succeed; no new paid plan or usage. The shared V5 policy (#149) is extended with server-recorded Matt→Director handoffs across Listening Mirror/Pokémon Echoes/The Lost Wanderer/Wellbeing, with a separate RLS owner-only Supabase ledger. Matt records one handoff only after a real AI routing+Director report, and the owner reads these through an authenticated `/history/matt/team` endpoint in the Human First hub. This does NOT run a Worker, treat a proposed investigation as completed, schedule AI calls, or grant an action. All existing explicit per-request consent and the $0 extra usage rule remain. Legacy Listening Mirror Worker schema and proposals are unchanged. The SQL migration is separately applied after CI review; client gracefully handles an unavailable ledger. Further universal Worker execution still needs audited one-use, server-enforced approval, durable leases, timeout handling, and connectors. No claim of full autonomous delivery.


## 2026-11-16 — V5 durable real Worker runs (owner-consented, read only)

The first real execution follow-up after V5 integration introduces `paperworld_worker_runs_v5` in isolated owner-RLS Supabase storage and a trusted server-only request journal for the existing Listening Mirror and Pokémon Echoes read-only Developer Workers. After existing owner/thread, explicit five-model-turn consent, active GitHub OAuth and verified $0 additional usage checks, a unique owner+requestId record is claimed BEFORE any Copilot AI inference for that Worker run. A duplicate request from another Render process/restart cannot repeat the same AI job. On verified read-only report, record `reported`; on failure, record `failed`; an unexpected crash may leave `running` and MUST NOT trigger automatic re-execution. Human must start a NEW separately approved request. Each owner's real Worker receipts are included in the existing authenticated Matt team history and shown in the Human First hub without implying any GitHub source file was modified, deployed or tested.

The journal only operates when the existing private server Supabase credential is configured (and the table has been created). Otherwise the legacy Worker behavior remains, and duplicate protection is limited to the existing process. This is not yet a durable job execution scheduler, replayable AI workflow or autonomous source-editing agent. The real integrations remain limited to the two already permitted read-only workers; other projects keep scoped conversational analysis only. No new credentials, paid resources, autonomous calls or writes to other repositories.


## 2026-11-16 — V5 persisted owner-approved Worker handoff continuation

User requested immediate V5 completion, including previously authorized merge and manual deployment, without new charges. The existing Matt Messenger and Human First Work Hub now expose each actually saved pending handoff from Matt to the allowlisted Listening Mirror/Pokémon Developer Worker as an **actionable review** instead of requiring that the user accept a transient browser confirm at routing time. Clicking the handoff refreshes owner-scoped server history, requires no prior Worker receipt for the same exact Matt request ID, and displays the precise private-source scope and up-to-five already-budgeted Copilot model calls before the owner can approve. The new call reuses the original Matt request ID, so the durable Worker journal's unique owner+request key suppresses repeated execution, and the pending card is replaced by the actual Worker receipt. Cancelling approval makes no Worker call. The existing separately consented read-only Worker APIs are reused. Results are shown in Messenger (or Work Desk summary), never characterized as applied code changes.

No automatic AI calls, new paid resources, external write access, repo merges, email sending, or background scheduler are introduced. This makes saved work resumable from the approval stage, but interrupted/billable AI execution stays fail-closed for replay and requires a new owner request and new approval, not an automatic retry. Studio/Wellbeing workers remain bounded advisory policy slots, not autonomous tool operators. Full unattended software-writing agents require a separately audited scoped GitHub writer, one-use server approval for the exact code diff, isolated testing and a durable lease system; they are not implied by this integration.


## 2026-11-16 — V5 verified Worker routing and zero-AI source execution

The current V5 server now independently verifies an existing owner/thread-scoped Matt→Director→Worker handoff against the exact request ID, project, worker, status and original message before any billable AI Worker starts. Stale or altered saved handoffs are rejected. Fresh direct owner-consented Worker jobs still pass through the existing budget and GitHub OAuth gates.

A second **real, zero-model tool** lets an owner explicitly approve a one-off fixed-path source read from the saved handoff: Listening Mirror reads one server-selected allowlisted category; Pokémon Echoes reads only private project.godot. The server requires both configured private Supabase stores, a linked GitHub account, an owned Matt thread, exact persisted handoff and an atomic one-use worker receipt. It returns repository name, path and verified SHA only, with zero model turns and zero code edits. The existing Human First Hub and Matt Messenger show the opt-in action and verified result. Crash/failure cannot silently retry; owner must create a new approved request.

This does not implement model-authored source edits, a general GitHub write permission, unreviewed PR merging, always-on workers or unrestricted studio/wellbeing tool access. Full autonomy still requires a separately scoped source-edit proposal and review flow plus durable queue/leases and stable owner credential handling. No paid service, extra Copilot calls, scheduled execution or new secrets were added.


## 2026-11-16 — V5 actual Pokémon source development and owner-reviewed Draft PRs

Approved by owner to connect needed GitHub permissions, merge and deploy after successful tests without paid plans. Pokémon Developer can now read small, source-pinned sets of actual GDScript files from core/movement, battle, dialogue or maps, rather than only project.godot. Source paths are fixed in server policy; SHA and line labels are checked, and worker scope is disclosed before an AI call.

When a bounded, genuine AI Worker proposes a one-file GDScript change with exact source SHA, the server may validate and persist that patch as owner-private **pending_review**. No AI-generated text authorizes writes. The Human First Work Hub and Matt Messenger show the existing source and entire proposed replacement. Explicit owner confirmation and a single-use database authorization are required to publish a Draft PR into mr-tanq/pokemon-echoes. A second SHA check prevents applying the patch to changed code. No automatic merge, testing claim, deployment, source overwrite on main or cross-project repository write is possible through this route.

GitHub OAuth asks for the 'repo' scope from the GitHub authorization UI to allow privately scoped Pokémon access, but this is a broad GitHub scope, so the owner must deliberately approve it. The backend writer is hardcoded to only mr-tanq/pokemon-echoes and no other repository. The OAuth link is ephemeral and disappears on Render restart; a fresh owner connection is required. Proposals and one-use grants reside in private owner-RLS Supabase, and only the trusted server writes them.

This is a more capable V5, not proof of fully autonomous continuous workers or live tested Pokémon code. It does not grant a recurring scheduler, unlimited AI calls, mail sending, Studio credits or Wellbeing data sharing.


## 2026-11-16 — V5 first genuinely unattended execution (no user presence)

The user clarified the original goal: Matt and Directors must continue work while the browser is closed. Current Free Render stops after idle and GitHub OAuth is ephemeral, so it cannot reliably host a continuous Copilot worker. A new GitHub Actions scheduled task `.github/workflows/paperworld-v5-unattended.yml` executes in the public `mr-tanq/paperworld` repository at minute 17 every six hours, with no interactive user session, paid provider key or Render instance required. Script `scripts/autonomous-nightwatch-v5.cjs` runs the full offline Node regression suite for Paperworld and checks latest public source commits for Paperworld and Listening Mirror. Two stable PUBLIC GitHub Issue threads hold deduplicated Director-labelled reports and next safe steps. Changes/failures are reported without spamming when results stay the same; neither report includes secrets, private Pokémon code, Wellbeing health data or Suno material. No Copilot/AI calls, source writes, GitHub PR, merge, deploy or credits are performed; repository token has only `contents:read` and `issues:write`.

This is the first independent awake/check/report loop, NOT yet autonomy for code-writing Directors and Workers. Further stages require the owner to approve a durable and narrowly scoped identity (GitHub App or supported fine-grained Copilot/GitHub tokens) and a persistent private queue, plus bounded AI budget and trusted worker leases. The current GitHub OAuth link expires on Render restart, so simply enabling an interval on Render would NOT fix the requirement. We deliberately do not schedule billable AI actions or access private repositories using an ambient token.


## 2026-11-16 — Shared Autonomous Engine V5 (all four Directors)

The owner requested a common autonomous team, not another Pokémon-only feature. `server/v5-autonomous-policy.cjs` defines a single deterministic contract for Matt and Luna (Listening Mirror), Joey (Pokémon), Crow (music), and Dave (wellbeing), with project-specific capability allowlists, zero additional spending, zero AI calls by default, and no automatic merge, deployment or publication.

Authenticated `/autonomous/missions/create` and `/autonomous/missions/list` routes create and show owner-private **draft** missions. Work Hub provides simple intake for all four Directors. Browser clients cannot write the autonomous step or event tables directly.

Supabase migration `paperworld_autonomous_shared_core_v5` installs `paperworld_autonomous_missions_v5`, `paperworld_autonomous_steps_v5`, `paperworld_autonomous_events_v5`, and service-only atomic step claim, completion and lease recovery functions. Owner-RLS applies to all three tables. A worker's completion is accepted only with its own live lease. No AI calls or schedulers are installed by this migration.

Remaining before true unattended work: background dispatcher, budget-verified Copilot API user token, project-specific real Worker tools, safe resumable execution and a live offline end-to-end mission. These new drafts must not be represented as autonomous execution.


## 2026-11-16 — V5 unattended *database* controller (no AI execution)

In `sql/paperworld_v5_safe_controller.sql` we installed Supabase pg_cron and scheduled `paperworld-v5-safe-controller` with `*/5 * * * *`. The invoker-rights `paperworld_v5_controller_tick()` calls the audited expiry reclaimer, moves missions with exhausted worker attempts to `needs_you` once, and persists a single last-run/counter record. It uses a PostgreSQL transaction-scoped advisory lock to avoid concurrent maintenance and exposes no execution grant to browser users.

The scheduler was verified in Supabase `cron.job` with active=true, and a direct manual tick safely returned while `aiCalls=0`, `externalActions=0`. Authenticated/anon users cannot call the controller. It does **not** consume GitHub credits, schedule model calls, assign Copilot cloud agents, create branches, publish, deploy, or touch creative/health data.

The full autonomous mission objective is NOT complete: still requires an owner-authorized persistent executor credential with GitHub's supported personal account API, a usage-aware dispatch/step runner, separate project adapters for all four Directors, a verified independent code sandbox, and a phone-off acceptance demonstration. The controller currently monitors and reclaims work; it does not execute queued work autonomously.


## 2026-11-16 — Dispatch v1: safe durable lifecycle and zero-AI proof

The autonomous mission queue now has real, tested deterministic completion rather than only drafts. Migration `paperworld_v5_dispatch_v1_core` added owner-RLS read-only effects/outbox storage, strict per-mission step ordering, atomic budget/call reservation, worker leases and heartbeats, explicit deferral/failure, recovery and completed-mission transitions. Migration `paperworld_v5_dispatch_v1_alignment` fixed source locks, verified-only effect completion and CI-vs-AI session accounting on the live database.

`paperworld_v5_dispatch_v1_simulation` adds a scheduled, self-contained SQL simulation worker called by the existing 5-minute pg_cron controller. For each explicitly queued simulation mission it performs one deterministic step, records an outbox receipt and audit trail, and finishes the mission with `policy.executionMode=simulation` and `performedRealWork=false`. It makes ZERO model/network/GitHub/Suno calls. The Work Hub button clearly labels simulations and cannot authorize paid AI calls. A synthetic owner-scoped simulation mission was queued for the live scheduler solely to verify unattended progress; it is explicitly named as technical testing, not a creative deliverable.

The safety invariant for **real external side effects** is that a step with any effect intent cannot be claimed or retried after a crash: it becomes `needs_you` and is marked uncertain until verified by a separate trusted reconciliation path. This sacrifices automatic recovery for no duplicate Copilot charges. The effects session gate defaults to dispatch_enabled=false, live_adapters empty, sessions/day=1, sessions/month=10 and sessions/mission=1, and requires a fresh usage snapshot even after privileged enablement.

All Director projects share one mission model: Luna, Joey, Crow, Dave. No AI connector is wired by this PR, and simulations MUST NOT be shown as completed real agent work. Next gated work: a secure owner-scoped user token for Copilot Pro issue-assignment, project-specific real execution adapters (especially privacy-isolated Dave), independent code verification, idempotent external reconciliation, and live 3-night phone-off tests. No grandfathered automatic merges, deployment, health-data export, or paid Suno credit consumption.


## 2026-11-17 — Copilot Pro worker connection (real API, gated)

Added `server/v5-copilot-issue-adapter.cjs` and portable `supabase/functions/paperworld-copilot-dispatch` for the officially documented GitHub Issues assignment route (`copilot-swe-agent[bot]`). Unlike the Agent Tasks REST endpoint, the existing-Issue assignment route supports paid individual Copilot plans with user tokens. This implementation is strictly scoped to the existing Pokémon Echoes issue #1. Luna is allowlisted in the adapter but no live Luna dispatch exists; Crow and Dave do not use this adapter.

`paperworld_v5_queue_copilot_pilot` requires an explicitly enabled live adapter and a fresh credit snapshot; `paperworld_v5_begin_effect` atomically reserves a single billable session BEFORE the GitHub assignment; exact effect markers prohibit duplicate issue use. Uncertain network replies cause a blocked `needs_you` state, never a second paid session. Separate `await_pr` polling uses short leases without consuming extra sessions. The GitHub PR's URL is stored as **unverified**; finding a PR does NOT mark a mission as fully verified.

Supabase migrations applied: `paperworld_v5_copilot_budget_where_fix` (fixed an existing production error in live budget SQL); `paperworld_v5_copilot_issue1_pilot`; `paperworld_v5_copilot_edge_cron_gated`; `paperworld_v5_copilot_pr_not_verified_gate`. The private Edge Function `paperworld-copilot-dispatch` is deployed, but the scheduled worker remains `dispatch_enabled=false` and no GitHub user token/trigger secret or fresh credit snapshot has been approved or configured yet. No Copilot session was launched.

Private Pokémon Echoes PR #2 merged, adding checksum-pinned Godot 4.7.2 setup, headless scene smoke test, independent `paperworld-verify.yml` workflow and owner review guidance. Its real headless GitHub Actions check passed. Pokémon issue #1 was narrowed to five exact battle-damage assertions and remains unassigned.

**Owner action needed for any real pilot:** create a repo-scoped GitHub user PAT and two separate Supabase secret entries, confirm account budget $0 extra, and verify fresh credit snapshot. Do NOT request token in chat or activate any recurring live calls prematurely. Setup guide: `docs/COPILOT_PRO_PILOT_V5.md`. Full unattended verification and final mission completion are NOT implemented.


## 2026-11-17 — Independent Copilot PR verification (no credentials/spend)

Complementary private Pokémon PR #3 merged and passed Actions: the trusted `paperworld-verify.yml` now requires **five actual battle-damage assertions** for Copilot-authored pull requests and manually dispatched SHA checks, plus baseline Godot smoke. Skipped checks fail the Paperworld verifier. No new secrets or write permissions.

Paperworld `paperworld_v5_verified_ci_completion` SQL migration and Supabase `paperworld-copilot-dispatch` Edge v3 add a read-only GitHub CI evidence polling path: exact bot-authored Draft PR, matching immutable head SHA and owner issue #1, `paperworld-verify.yml` run from pull_request on that SHA and matching PR number, successful `headless-godot` job AND successful (not skipped) smoke and five-case assertion steps. Only then the service-role SQL `paperworld_v5_finish_verified_copilot` stores the PR+SHA+workflow-run receipt and atomically marks the mission completed once. Failed/unapproved/missing workflows leave the mission at `needs_you`; there is no second Copilot session, auto-merge, auto-deploy or AI charge in this verification path.

The integration suite proves the state machine against real PostgreSQL 17 and tests forged GitHub CI evidence with synthetic API responses. The real Copilot launch remains **disabled**: the personal GitHub user-token, Supabase Edge/Vault trigger, fresh credits snapshot, and explicit owner pilot approval are still required. Also note: default PR-triggered workflows for Copilot may require a human approval in GitHub; this gate is intentionally not bypassed, so a phone-off pilot may stop waiting for CI approval rather than incorrectly report success.

## 2026-11-18 — Human-first Village Autonomy V2 review
- Owner wants one natural conversation with Matt and a general village that works, not TicketSwap-specific/developer control panels.
- Audited `index.html`, Messenger, Cloud UI, team/task panels and current owner-authenticated Task Engine read API.
- Developer map/path/asset/Suno-MCP controls will be off the ordinary screen, kept as visual-only maintenance under `?maintenance=1`.
- Replace manual pilot forms with read-only, accurate multi-project team progress (Luna, Joey, Crow, Dave); show verified results only with safe project-matched links.
- Make Matt respond in short, human language, preserving privacy, budgets, approvals and truthful execution status.
- PR #205 is the implementation; no automatic merge, paid session, database migration, production deployment or additional agent credentials until verification.
- Full source-level decisions and unfinished validation: `docs/VILLAGE_HUMAN_FIRST_AUDIT_V2.md`.

## 2026-11-19 — Release readiness v1: Routine Loop release, shared Worker knowledge, system health
- Full audit (code + read-only live Supabase): V5 heartbeat healthy (single cron `paperworld-v5-safe-controller` → `paperworld_v5_unified_tick`), RLS on all public tables, real Copilot executions recorded; Routine Loop tables/functions absent in production. Details: `docs/RELEASE_READINESS_V1.md`.
- Decision: the never-applied Routine V1/V2 SQL drafts are **replaced** by one owner-applied migration `sql/paperworld_routine_loop_release_v1.sql` — local time + IANA zone (default Europe/Amsterdam, DST via PostgreSQL), DB trigger owns `next_review_at`, exactly-once per slot, idempotent Matt `routine_due` message, missed/invalid slots fast-forward, routine stage **isolated** inside the existing tick (live tick body preserved verbatim; no new cron).
- Decision: routines stay **review-only drafts** (0 AI calls, 0 spend). Auto-queueing paid work from a routine needs a separate per-routine budget/consent design.
- Owner API gains `update` (edit goal/day/time); Matt understands natural local times ("Κάθε Δευτέρα στις 09:00 …", "στις 8 μ.μ.").
- PR #236 (approved non-private knowledge for Workers, per-task grant, no extra AI turn) and PR #247 (PostgreSQL integration; `$`→`$$` fix, rewritten for the release migration) are folded into this release.
- New owner-only, read-only `/health/system` + Settings → Κατάσταση συστήματος (no AI, no secrets, owner-scoped counts).
- Known: `credit_snapshot` never recorded → `credit_stop_at` inert; session caps are the effective budget guard (owner decision pending).
- Owner launch order: apply SQL → merge → deploy Render manually → check system health.

## 2026-11-20 — Autonomous fixes (owner decision)
- Owner: "I tell Matt there is a problem; Luna and the Developer find it, fix it, and Matt tells me what it was. No approvals for each step; credits are not the concern."
- Reported problems now route to the Task Engine (build), not to a consent-gated investigation. "Just look, change nothing" still routes to investigate.
- Owner chose: auto-merge verified fixes (`controller.auto_merge_verified=true`) and a safety cap of 5 Developer sessions/day, 60/month (was 1/10). Applied live 2026-11-20 together with the richer `paperworld_v5_notify_matt` (`sql/paperworld_v6_autonomous_fixes.sql`).
- Merge happens only in the dispatcher's report step: trusted main workflow proved the exact head, GitHub `sha` guard, branch protection respected; refusal → "needs one tap" message, never claimed as merged. Edge Function `paperworld-task-dispatch` v2 deployed 2026-11-20.
- Matt's final message: "Το βρήκαμε και το φτιάξαμε … Τι έφταιγε … Τι αλλάξαμε …" from the Developer's Cause:/Fix: lines.
- Rollback: `update paperworld_autonomous_controller_v5 set auto_merge_verified=false, sessions_per_day=1, sessions_per_month=10;`

## 2026-11-20 — Roadmap to the full vision (owner decisions)
- Order: Phase 1 reliable autonomy (no dead wait, one self-retry, plain failure reasons, 5–10 real tasks) → Phase 2 living village (map/workshops show real work, daily Matt summary) → Phase 3 learning memory + Director-to-Director consults → Phase 4 tools for every resident → Phase 5 initiative (routines do real work, Directors propose improvements).
- Owner: Suno song creation budget = **50 songs/month** (Phase 4; still behind a hard monthly counter, no auto-retry of paid calls).
- Owner: weekly routines **may start Developer work on their own**, inside the shared 5/day–60/month cap (Phase 5).
- Owner wish (after the village reaches 100%, not part of Phases 1–5): a more relaxed "personal assistant" Director that checks email (read-only first, private like Wellbeing).
- Owner idea (some months out): a Director that runs a future 3D printer. Scope later.
- One PR per phase, with tests; enabled live only after it works.

## 2026-11-29 — Paperworld Skills Engine: agreed architecture (owner + ChatGPT review)
Decided after two design rounds (analysis and V1 plan). Nothing below changes production behavior yet; it is built step by step, one PR each, each approved before the next.

**Layers (kept separate):**
- **Personality:** voice, style, role.
- **Memory:** owner/project facts, preferences, decisions. Supabase, private, owner-approved.
- **Project Knowledge:** knowledge of one project, e.g. The Lost Wanderer canon. Not reusable, so it is **not a Skill**.
- **Skills:** reusable know-how without personal data, in the open Agent Skills format under `.github/skills/`.
- **Tools:** deterministic code with effects.
- **Permissions:** code + DB, never in prompts.
- **Workflows:** cron, Task Engine, studio.

**Decisions:**
- **Canonical directory:** `.github/skills/` (the Copilot runtime's own project convention, found in its 1.0.33 schema).
- **Metadata:** follows the spec at agentskills.io (required `name`, `description`; optional `license`, `compatibility`, `metadata`, experimental `allowed-tools`). The restricted YAML parser must reject unsupported syntax and duplicate keys. `allowed-tools` is ignored by our loader and never passed to the SDK.
- **Skill selection in V1 is deterministic**, by surface: chat, daily idea, Thursday song, Matt delegation. No extra AI calls, no tools opened. The router interface accepts AI `hints` later, and hints can only filter, never add.
- **Permissions:** a Skill may *declare* requirements, never *grant* them. Effective permission = Director permissions ∩ Skill requirements ∩ owner approvals ∩ project privacy ∩ budget ∩ tool policy. Assigning a Skill never raises a Director's rights.
- **Native SDK preloading** (`customAgents[].skills`) is a separate spike, **off by default**. Before any real AI call: confirm cost and zero-overage, then get the owner's explicit approval. It passes only if there is no unapproved Skill load, no permission change, no tool execution, no other project's context and no effect on other Directors. If it fails, we keep our own loader.
- **Outcome Ledger:**
  - One run id per AI execution, listing every Skill and version used. Usage is counted once per run, never per Skill. Real model calls are recorded when SDK events allow.
  - Missing usage is `null`/unknown, never 0. Writes are idempotent (retries and duplicate events don't double count).
  - Three separate fields: technical success, verified result, owner acceptance.
- **Integrity:** a Skill's version hash covers every file used at run time (SKILL.md + references). Changing a reference changes the effective version.
- **Privacy:**
  - The personal-pattern validator is a supplementary check, not a guarantee.
  - Golden prompts, fixtures, CI logs and reports must not create new public copies of sensitive content, so we use hashes + synthetic inputs.
  - Private evals and examples stay in Supabase (RLS, per project) and never go through public CI logs.
  - **No new personal data or private example enters the repo.**
- **Rollback:** an env var on Render (`PAPERWORLD_SKILLS_ENGINE=off`) takes effect **after a redeploy**, so it is not an instant runtime switch. Accepted for V1, no new control system. Then `git revert` + deploy.
- **Phases:**
  - V1 Skills Foundation (Crow pilot only).
  - V1.1 Skill Passport, owner feedback, Sunday Town Hall digest.
  - V2 Continuous Skill Improvement (feedback → classification → proposed diff → private evals → owner approval → version → rollback), private evals, migration of the other Directors.
  - V3 Director Factory.
  - Later phases are not built early, but V1 must not block them.
- **Crow pilot:** probably 2 real Skills (songwriting craft, Suno prompting) + 1 Project Knowledge module (The Lost Wanderer canon) + owner defaults (not a Skill). The owner reviews the line-by-line classification before merge.

**Existing personal/private content already in the public repo (kept for parity, to be moved to private storage later):**
- `server/crow-project-bible.cjs`: the owner's creative history, draft titles, accepted/rejected concepts.
- `server/crow-songwriting-guide.cjs`: the owner's songwriting preferences (self-described "owner-established workflow").
- `server/crow-reference-dossier.cjs`: album/era/song catalogue of The Lost Wanderer.
- Checked and general-only: `dave-coaching-guide.cjs` (public sources, no health records), `mike-markets-guide.cjs` (rules only; holdings live in Supabase), `james-shop-guide.cjs`. No e-mail addresses found in tracked text files.

## 2026-11-29 — Skills Engine V1, step 1: golden prompts and baseline tests
- **New `tests/golden/prompt-capture.cjs`:** runs the real server code with fakes and synthetic inputs, and captures the exact prompt of **24 cases**:
  - Crow in direct chat (general, song, era reference, Greek);
  - every other Director in direct chat;
  - Matt delegation to Crow and to Luna (all 3 turns);
  - daily ideas (with and without earlier ideas);
  - Crow's Thursday song;
  - James's weekly prompt.
- **`tests/fixtures/skills-golden-prompts.json`:** stores **sha256 + length only**, plus per-line hashes of Crow's guide (58 lines) and bible (86 lines) for the later split's coverage check. No prompt text is committed.
- **`scripts/skills-golden.cjs`:** `--check`, `--write` (only for an approved prompt change), and `--show <case>`, which is local only and refuses to run when `CI` is set. On a mismatch it prints only case ids.
- **New `tests/skills-golden-prompts.test.cjs`, in CI:**
  - exact parity, coverage of all paths, determinism;
  - synthetic inputs really reach memory, history and notes;
  - line fingerprints;
  - fixture privacy (hashes and numbers only, no e-mail).

  The workflow now runs on any `server/**` change.
- **Found, kept unchanged for parity:**
  - `currentBriefPriority()` emits a literal backslash-n (`\n` as two characters) instead of newlines. It is a pre-existing bug and will be fixed only as a deliberate, owner-approved prompt change.
  - The guide repeats one template line twice (legitimate). The split must keep both.
  - Crow's prompts are large: about 16k characters per chat or delegation turn, about 13k for the Thursday song. That matters for cost and for the Skills design.
- No production behavior change, no AI call, no network, no new service, no merge, no deploy. `npm test`: 986/986.

## 2026-11-29 — Skills Engine V1, step 2: loader, registry, policy and router (not wired in)
- **New `server/skills/` (offline, read-only, no AI, no network):**
  - `frontmatter.cjs`: a restricted, fail-closed SKILL.md frontmatter parser. It accepts only the Agent Skills fields (`name`, `description`, `license`, `compatibility`, `metadata` as one level of string→string, `allowed-tools`). It refuses:
    - duplicate keys and unknown keys;
    - anchors, aliases, tags, flow collections and block scalars;
    - comments, blank lines, tabs, control characters and a BOM;
    - bad indentation, an unquoted `: `, unknown escapes;
    - frontmatter over 8 KB.
  - `skill-loader.cjs`: loads `.github/skills/<name>/`.
    - **Spec rules:** name of 1–64 `[a-z0-9-]` equal to its directory, reserved words refused, description 1–1024 characters, no tags, body 500 lines or fewer.
    - **Our metadata:** `version` is required; `paperworld-requires/data/project/model/surfaces` are validated; an unknown `paperworld-*` key is refused.
    - **Filesystem safety:** no symlinks at all (lstat), realpath containment, only `SKILL.md` + `references/*.md` (V1 runs no scripts), and limits of 64 KB per SKILL.md, 128 KB per reference, 16 references and 512 KB in total.
    - **References:** the body's references must equal the files present (none missing, none unused, no traversal).
    - **Version:** the effective version is a sha256 over every file the skill uses (path + length + bytes), so changing a reference changes it.
    - **Errors:** a broken skill is reported in the catalog and never partially loaded.
  - `skill-registry.cjs`: assignments per Director and per surface (`chat`, `delegation`, `daily-idea`, `thursday-song`, `weekly-shop`), built on the real Director list in `js/agents.js`. Unknown Directors, surfaces, keys or duplicates throw. Wellbeing and Markets are private. **The production `REGISTRY` is empty.**
  - `skill-policy.cjs`: a pure, fail-closed `decide()`.
    - A skill can only *declare* requirements. They must be satisfied by Director capabilities or by trusted context (`ownerApproved === true`, `budgetOk === true`).
    - Project knowledge stays in its project. Private projects take only general skills or their own.
    - `tools` is always empty: `allowed-tools` is recorded, never granted.
    - Anything unknown, missing or throwing is a denial.
  - `skill-router.cjs`: deterministic selection in registry order after the policy. Future AI hints can only **narrow** the assigned list, never add to it. It returns a manifest (name, version, sha256) for the step 4 ledger.
- **New `scripts/validate-skills.cjs`:** runs the same loader, plus a *supplementary* personal-pattern scan (e-mail, phone, IBAN, card numbers). It prints names, codes and line numbers only, never content. The scan is a safety net, not a privacy guarantee.
- **The `skills-golden --check` script now runs exactly the same checks as CI,** through the shared `tests/golden/baseline-check.cjs`: case set, hashes, required cases, determinism, Crow line fingerprints and fixture privacy.
- **New `tests/skills-engine.test.cjs` (24 tests, synthetic skills in temporary directories),** covering:
  - parser attacks;
  - name, metadata and size rules;
  - path traversal, symlinks (directory, file, reference, `references/`), scripts/assets, non-UTF-8 input;
  - hash coverage of references;
  - registry validation;
  - policy (projects, privacy, requirements, fail-closed, no tools);
  - router (hints only narrow, deterministic, manifest);
  - **not wired in** (empty registry, no production file requires `server/skills`).
- **CI:**
  - The workflow also runs for `.github/skills/**`, `server/skills/**`, the new test and the validator.
  - A new step runs the validator and the golden `--check`.
- **No new dependency:** a YAML library would accept far more syntax (anchors, tags, merges) than we want. The ~90-line restricted parser is smaller to review and refuses everything else.
- The 24 golden prompts are unchanged. No production behavior change, no AI call, no charge, no deploy.

## 2026-11-29 — Skills Engine V1, step 2 hardening (after the owner + ChatGPT review of #335)
- **Policy:** an explicit `private_no_delegation`: the private Directors Dave (Wellbeing) and Mike (Markets) take no skill through Matt's delegation, **independent of the registry**. The registry also refuses such an assignment (defense in depth).
- **Policy:** unknown or malformed metadata categories are refused, even on a hand-made skill object that did not come from the loader:
  - `unknown_data_class`
  - `unknown_model_tier`
  - `bad_skill_metadata` (requires/surfaces must be string arrays; project rules)
- **Policy:** an unknown surface is refused (`unknown_surface`).
- **Registry bug fixed:** `assigned(id,'constructor')` returned an inherited function instead of a list. Now only known surfaces and own properties are used; anything else gives `[]`. The router also throws if a registry returns a non-array.
- **Loader:** reference files get the same UTF-8 check as SKILL.md. `loadSkill()` checks the root itself like `loadCatalog()`: a symlinked, missing or non-directory root gives `bad_skills_root`.
- **Validator:** the supplementary privacy scan covers the whole SKILL.md (name, description, license, compatibility, metadata, allowed-tools and body), not only the body and references.
- **Regression tests:** 6 new tests in `tests/skills-engine.test.cjs` (30 in total). No production change; the registry is still empty.

## 2026-11-29 — Skills Engine V1, step 3: Crow migration (behavioral parity, owner review before merge)
- **Crow's two texts are split into layers,** every old line in exactly ONE place and in the original order (`server/crow/prompt-layout.cjs`). There are 37 segments:
  - **Skills (general know-how, no personal data):**
    - `.github/skills/songwriting/SKILL.md`: current brief first, unclear references, the usable song, language, critique without a song.
    - `.github/skills/suno-prompting/SKILL.md`: the private style check, the one-package format, `[End]`, bracketed cues, the Suno word filter.
  - **Project knowledge (not a Skill):** `server/project-knowledge/lost-wanderer.cjs`, The Lost Wanderer canon (universe, discography, eras, songs, visual identity), project `studio` only.
  - **Owner defaults (not a Skill):** `server/owner-defaults/crow.cjs`, the owner's sound and arrangement preferences and creative decisions. The current brief always overrides them.
  - **Safety rules:** `server/crow/safety-rules.cjs`: "no authority / no tools", no imitation, honest memory. Always included; a skill denial never removes them.
- **`server/crow/crow-context.cjs` → `crowContext(surface)`:** replaces `forCrowHistory()+forCrow()` in direct chat (`chat`), Matt delegation (`delegation`) and the Thursday song (`thursday-song`). It recomposes **the same bytes**.
  - The production registry now assigns the two skills to Crow only. Every other Director is untouched (golden).
  - The manifest (name, version, sha256, source) is ready for the step 4 ledger.
- **Legacy fallback, kept below the policy:**
  - A **policy denial** omits the skill, with no fallback.
  - A **technical failure** (folder missing, invalid SKILL.md, broken segments) uses `server/crow/craft-fallback.cjs`, but only after the same `decide()` approves the skill's pinned descriptor for that Director and surface.
  - A test keeps the fallback copy and descriptors identical to the SKILL.md files.
  - Fallbacks are logged with names and codes only.
- **Rollback:** `PAPERWORLD_SKILLS_ENGINE=off` (Render env, after a redeploy) serves the pre-step-3 composition. CI checks the 24 golden prompts in both modes.
- **Legacy modules:** `crow-songwriting-guide.cjs` and `crow-project-bible.cjs` keep their exports (`GUIDE`, `BIBLE`, `forCrow`, `currentBriefPriority`), recomposed byte-identically. `currentBriefPriority()` (with its known literal `\n` bug) and the reference dossier are unchanged for now.
- **Privacy:** the text was **moved, not copied**. Only the general skill text has a second copy (the fallback). A test proves that every line in the new files already existed in the old texts. Already-public personal items stay listed for the later move to private storage, especially the GOLDEN RAY lines (a friend's first name) in project knowledge.
- **The owner reviews the line-by-line classification before merge.** No content change (parity first, quality later).
- **Tests:** new `tests/crow-migration.test.cjs` (13). Updated source-pattern tests in `crow-songwriting-bible` and `director-memory-retrieval`. The "wired in for Crow only" test replaces the step 2 "not wired" test. `npm test` passes.
- No AI call, no charge, no deploy.

## 2026-11-29 — Skills Engine V1, step 3 on main (owner decisions + hardening)
- **Merge fix:** #337 was merged into `skills/v1-step2-hardening` instead of `main`. This PR cherry-picks that exact commit (`d5b8359`) onto `main`, which already has #336, and adds the changes below. Nothing from #336 is repeated or lost.
- **Owner decisions on the classification** (no change to prompt content or order):
  - GUIDE lines 13–14 (unclear references, "silently substitute acoustic folk") → **owner defaults**. A general "unclear reference" rule may become know-how in a later version.
  - GUIDE lines 54–55 (English lyrics by default, keep the owner's words) → **owner defaults**: a personal preference.
  - BIBLE lines 62–65 (GOLDEN RAY) **stay public** in the Lost Wanderer project knowledge: the owner has no problem with it, and it will **not** move to private storage. This replaces the earlier note that flagged it.
  - BIBLE lines 80–86 are split:
    - lines 80–84 (honesty, memory access, no invented verses) stay **safety rules**;
    - lines 85–86 (how to resolve back-catalogue references) → **project knowledge**.
- **Result:**

  | Layer | Segments | Lines |
  | --- | --- | --- |
  | `songwriting` skill (now 1.1, description updated) | 3 | 4 |
  | `suno-prompting` skill | 5 | 26 |
  | Project knowledge | 15 | 81 |
  | Owner defaults | 12 | 26 |
  | Safety rules | 4 | 8 |
- **Hardening:** in `crowContext()` the Director identity/project check now runs **before** the `PAPERWORLD_SKILLS_ENGINE=off` rollback. Legacy mode can never give Crow's context to another Director. Tests cover every other Director (plus unknown ids and inherited names) on every surface, with the engine on, off and OFF, and with a wrong registry.
- **Ledger readiness:**
  - Every manifest entry has a real `contentSha256` of the exact text that reached the model.
  - Legacy fallbacks and `=off` entries record it as both `sha256` and `contentSha256`, never `null`.
  - Skill entries keep `sha256` (the files) and add `contentSha256`. When the texts are equal, the fallback's fingerprint equals the skill's.
- **Render:** `render.yaml` builds from the repository root (no rootDir, no build filter, no `.renderignore`), and `.github/skills/*` is tracked in git, so the skills ship with the build. A test guards this. Even if the folder were missing, the policy-checked fallback gives the same text and logs it. Not checked on a live deploy (no deploy in this step).
- **Verification:** the 24 golden prompts are unchanged with the engine on and off. `tests/crow-migration.test.cjs` has 15 tests. `npm test` passes. No AI call, no deploy.

## 2026-11-29 — Skills Engine V1, step 4: Outcome Ledger & usage tracking
- **SQL for the owner to run:** `sql/paperworld_skill_ledger_v1.sql`, in the Supabase SQL editor. Safe to re-run; rollback is in its header.
  - `paperworld_skill_runs_v1`: one row per Crow AI run (`run_id`) with:
    - the director, surface and engine (on/off);
    - the manifest: every skill with version, file sha256, `contentSha256` and source (skill / legacy-fallback / legacy-off);
    - fallbacks and denials;
    - the requested model;
    - a **prompt fingerprint** (sha256 + length, never the text);
    - three **separate** outcomes: `technical_status` (+ `error_code`), `verified_result` (a deterministic check) and `owner_acceptance`.
  - `paperworld_skill_run_usage_v1`: one row per **real model call** reported by the SDK (`assistant.usage`), keyed by `(run_id, usage_id)`. Retries and duplicate events cannot double count.
  - `paperworld_skill_runs_summary_v1` (security_invoker): computes totals **once per run**. `model_calls`, tokens and `nano_aiu` are **NULL when unknown, never 0**. `ai_credits_status` is complete / partial (subtotal) / unavailable.
  - **RLS:** the owner reads only their own rows and cannot write. Only the owner records acceptance, once, through `paperworld_skill_run_decide(run, accept)`, and only for a finished run. The server writes with the service role.
- **`server/skills/outcome-ledger.cjs`:**
  - **Run ids:** deterministic per owner/director/surface/request, so a retry is the same run.
  - **Writes are idempotent:** inserts ignore duplicates, and `finish` only moves a run out of `started`, once. Usage is deduplicated locally too. Checkpoint replays are ignored. Invalid or missing numbers become NULL.
  - **It never breaks or slows the AI path:** 4 s timeouts, every error swallowed and logged once as a code, nothing awaited in the chat reply path.
  - **It is off** without the service-role secret or with `PAPERWORLD_SKILL_LEDGER=off`.
- **Wired into Crow's three paths only:**
  - direct chat (`chat`);
  - Matt delegation, the Crow analysis turn only (`delegation`);
  - Thursday song (`thursday-song`), with `verified_result` = a complete song package and no Suno-blocked word.
  - Other Directors write nothing (tested).
- **Prompts unchanged:** 24 golden cases, engine on and off.
- **Until the SQL is run,** the inserts get an HTTP error and the ledger logs `[skill-ledger] ledger_http_404` once. Nothing else changes.
- **Tests:**
  - `tests/skill-ledger.test.cjs` (9);
  - `tests/sql/paperworld-skill-ledger.sql` on PostgreSQL in CI: idempotency, once-per-call counting, NULL not 0, partial credits, constraints, RLS between owners, no owner writes, one-time acceptance, anon denied.
- No AI call, no charge, no deploy.

## 2026-11-29 — Skills Engine V1, step 5: native Copilot skills spike (prepared, OFF)
- **New `server/skills/native-spike.cjs`, endpoint `POST /skills/native-spike`.** It answers **404 unless `PAPERWORLD_NATIVE_SKILLS_SPIKE` is set** (not in render.yaml). Two modes:
  - `probe` (`=probe`, consent `NATIVE_SKILLS_PROBE_NO_MODEL_CALL`): creates a native-skills session and reads what the runtime loaded (`session.skills.list`, `session.skills_loaded`, event counts, `usage.getMetrics`). **No send, no model call, 0 AI credits.**
  - `one-call` (`=one-call:YYYY-MM-DD`, valid on that Amsterdam date only; consent `NATIVE_SKILLS_ONE_SYNTHETIC_CALL_OWNER_APPROVED`): **one** `sendAndWait` with a synthetic prompt (a lighthouse-keeper song), at most once per server process, `maxAiCredits:1` soft cap.
- **Gates:** app origin, Supabase identity equal to `PAPERWORLD_OWNER_ID` (owner only), the GitHub $0-overage budget check, the consent string, and a GitHub token.
- **Isolation:**
  - A temporary skills folder holds only the skills that our loader validated and our policy allows for Crow/chat.
  - `disabledSkills` = the 4 builtin skills; `enableConfigDiscovery:false`.
  - `availableTools:[]`, permissions rejected.
  - One custom agent with `tools:[]`, `infer:false` and `skills:[songwriting, suno-prompting]` (eager preload).
  - No project knowledge, owner defaults or memory.
  - No Director path uses it.
- **The report** holds names, counts, booleans and hashes only: reply length and sha256, and whether it has TITLE / SUNO STYLE PROMPT / LYRICS / [End]. It never holds text.
- **Pass criteria (owner):** no unapproved skill (by name **and** by folder), all approved skills visible, no permission change, no tool execution, no other context (instructions, MCP), no model call in probe, no effect on other Directors.
- **Cost:**
  - probe = 0 AI calls, and the report shows `sdkReportedCalls`.
  - one-call = 1 model request with the preferred strong model, about 1 premium request / ≤1 AI credit (soft cap 1, $0-overage hard stop required). Input is about 4 KB of skills plus a short prompt.
  - The real amount is measured in the report (`usage.calls`, `nanoAiu`, `sdkReported*`).
- **Known finding, before any run:** native preloading injects each skill's **whole SKILL.md body** (with our segment markers) into the agent's context, apart from the project knowledge and owner defaults. It **cannot reproduce today's byte-identical, interleaved Crow prompt**. Adopting it would be a prompt change that needs its own evaluation. If the probe or the call is not clearly better, we keep our own loader, which already gives parity, policy, fallback and ledger.
- **Tests:** `tests/native-skills-spike.test.cjs` (6), all with a fake SDK and no AI:
  - off by default for every value;
  - every gate;
  - the probe session config, with no send;
  - unapproved builtin or wrong-folder skills detected;
  - the criteria;
  - one-call happens once and the report has no text;
  - isolation.
- **Next, only with the owner's approval:**
  1. ChatGPT sets `=probe`, redeploys, runs the probe and reads the report. Free, no AI.
  2. If the owner approves the cost, set `=one-call:<date>`, run once, then remove the switch.

## 2026-11-29 — Skills Engine V1 step 4: in production (owner + ChatGPT)
- **SQL installed:** `sql/paperworld_skill_ledger_v1.sql` is installed on PAPERWORLD Supabase. Tables, summary view, the decide function, RLS and grants were checked by the owner/ChatGPT.
- **Deployed:** Render deploy of `aafbbd5ad1f3e6a66112bd939a3493b49599c8a0` (PR #338 + #339). Build, startup and health check passed and the server is LIVE. The Free plan is unchanged, and no extra AI call was made during installation.
- **New roles:** from now on ChatGPT (with Supabase and Render access) runs the approved SQL installs and deploys and verifies production. The Developer (Claude) focuses on code and tests and opens PRs. SQL that is already installed is never edited in place; changes ship as separate, data-preserving migrations.

## 2026-11-29 — Outcome Ledger fixes (review of #339) + migration v2
- **Retry semantics:**
  - Every `start()` is one real execution with a **random** `run_id`. A retry that really calls the model again (another prompt or model) becomes a new run, with its own prompt fingerprint and usage.
  - Runs of one request are grouped by `request_key_sha256` (owner/director/surface/request).
  - Duplicate SDK events stay collapsed by usage id inside a run.
- **Thursday song:** `run.finish()` is no longer awaited, so the song is saved without waiting. Nothing is lost on a restart: pending ledger writes are tracked process-wide, and on Render's `SIGTERM` the server waits up to 3 s (`drainLedgers`) before exiting.
- **Usage write failure:** the run still leaves `started`.
  - The task's `technical_status` and the new `usage_status` (`pending` / `recorded` / `none` / `write_failed`) are separate.
  - The usage insert and the finish PATCH are retried once (idempotent).
  - A run that still cannot be finished shows as `effective_status='stale'` after 30 min in the summary, never as running.
  - Usage totals of a failed or pending write are NULL (unknown), not 0.
- **Usage correctness:**
  - Per-call credits count only when the SDK marks them available (`aiCreditsStatus!=='unavailable'`).
  - Checkpoint replays are ignored.
  - The capture is snapshotted when `finish()` starts, so late duplicates cannot change it.
  - Before each Crow session closes, the ledger reads the SDK's own session totals with `session.usage.getMetrics`. This is a local RPC, not a model call, and is bounded to 1 s. It stores `sdk_reported_calls` / `sdk_reported_nano_aiu` and `usage_reconciliation` = `match` / `mismatch` / `unavailable`, so a lost or extra event is visible.
- **`sql/paperworld_skill_ledger_v2.sql` (to install, additive only):**
  - adds the 5 columns and an index;
  - replaces the summary view with the same columns in the same order, then the new ones appended, plus `effective_status`;
  - drops nothing, and existing rows are summarised exactly as before.
  - The code works before and after it: writes fall back to the v1 columns on HTTP 400, so the order of deploy and migration does not matter.
- **Tests:**
  - 6 new tests in `tests/skill-ledger.test.cjs` (15 in total);
  - `tests/sql/paperworld-skill-ledger.sql` now also runs v2 twice on top of v1 data: rows kept, retries grouped, write failure means unknown, stale runs.
  - 24 golden prompts unchanged, engine on and off.

## 2026-11-29 — Production: ledger v2 + step 5 deploy (owner + ChatGPT)
- **`sql/paperworld_skill_ledger_v2.sql`:** installed and verified on PAPERWORLD Supabase by ChatGPT. It was additive, and the v1 data was kept.
- **#340 and #341:** merged to `main`. The red CI run of #341 (run 46265331495) never started a job: it was created at the moment of the merge, when the PR's merge ref no longer existed, so it failed in 7 s with 0 jobs. This was not a code problem. A `workflow_dispatch` run on `main` `1e12c06` passed both jobs (run 46265720623), and locally `npm test` passed 1053/1053.
- **Render deploy of `1e12c06`:** done by ChatGPT, LIVE. `PAPERWORLD_NATIVE_SKILLS_SPIKE=probe` is set, so the probe is on and the one-call mode stays off.
- **Probe from the phone:** Settings → «Για προχωρημένους» → «Δοκιμή native skills (probe)» → «Εκτέλεση».
  - It uses the signed-in Paperworld session, so no token is copied.
  - The app can only ask for `mode:'probe'`; the one-call mode is not in the client at all.
  - It shows ✅/❌ for each pass criterion, the AI call count from the SDK, and the skills the SDK saw.
  - It needs only the GitHub Pages update (the app), with no Render change.

## 2026-11-29 — Native skills probe: live failure fixed (found by ChatGPT)
- **Bug 1:** `makeNativeSkillsSpike()` built the Supabase identity guard without a `fetcher`, and `createSupabaseGuard` throws without one. So the endpoint failed at its first use in production. The tests had injected a mock guard and never ran the real initialisation. **Fix:** a `fetcher=globalThis.fetch` default, passed to the guard.
- **Bug 2:** the `/skills/native-spike` route answered errors (503, 405, 413) without CORS, so the browser could not read the real error. **Fix:** every answer from the route carries CORS. The route reports a fixed `stage` (`read_body` / `init` / `handle`) and logs `[native-spike] route <stage>`.
- **Safe diagnostics per stage:** every denial or failure returns `{error, stage}` with fixed codes and logs `[native-spike] <stage> <code>` (no tokens, prompts, provider text or stacks). The stages are:
  - `identity`, `owner_check` (new `owner_not_configured` when `PAPERWORLD_OWNER_ID` is missing), `budget`, `github_token`;
  - `skills_catalog`, `client_start`, `model_discovery`, `session_create`, `skills_list`, `metrics`;
  - `unexpected`, as a top-level catch: `handle()` never throws.
  - The SDK error hint can be `session_options_rejected`, `auth_rejected` or `timeout`.
- **The app** shows these codes as short Greek messages.
- **New `tests/native-spike-endpoint.test.cjs` (5):** the real `createRenderMattServer()` with the production factory and the **real** guard, over HTTP. Only the network answer of Supabase auth is faked. It checks:
  - the factory builds without injected deps;
  - the real identity call;
  - the budget gate, then the GitHub-token gate;
  - owner only, missing owner setting, switch off (404), preflight, wrong method;
  - an init failure returns 503 with CORS and a stage;
  - an identity-service failure returns 401 with a stage and no provider text.
  - Every answer carries CORS. No Copilot client is started and no AI call is made.
- The probe still makes zero AI calls, and every security gate is unchanged.

## 2026-11-29 — Native skills probe: session_create investigation (last targeted step)
- **Live result after #343:** identity, owner, budget, skill selection, client start and model discovery all pass. The probe fails at `session_create` (`[native-spike] session_create native_spike_failed`).
- **Comparison with the working config (SDK 1.0.33):** every production path uses exactly the verified baseline: `model`, `gitHubToken`, `availableTools:[]` and a reject-all `onPermissionRequest` (`createSafeSessionConfig({probeMinimal:true})`). The spike added:
  1. `sessionLimits` — **already known to fail `session_create` on Render.** The "full" config with hooks, systemMessage and sessionLimits failed there on 14 Nov 2026, so production never sends it.
  2. the skills group: `enableSkills`, `skillDirectories`, `disabledSkills`, `enableConfigDiscovery`;
  3. `customAgents` (`tools:[]`, `infer:false`, `skills`);
  4. `agent`.
- **What the SDK itself shows:** it only forwards these fields to the runtime's `session.create`; the rejection happens in the runtime. The bundled runtime schema (`SessionOpenOptions`, `additionalProperties:false`) lists `skillDirectories`, `disabledSkills`, `enableSkills` and `sessionLimits`, but **not** `customAgents`, `agent` or `enableConfigDiscovery`. The SDK's `session.create` wire call sends them anyway.
- **Local check:** with the real runtime and a fake token it could not isolate the cause. This sandbox's network refuses the Copilot user-info call, so every config fails at authentication, before options are checked.
- **Change:**
  - `sessionLimits` is removed from the spike in both modes. The $0-overage hard stop still gates every run.
  - `session_create` is now an **option ladder** with no model call. Each step adds one option group: baseline → skills → custom agent → agent selection. Each session is opened and closed at once, and the run stops at the first rejected step.
  - The reply and the app show `failedStep`, a fixed `hint` and the **known** option name the runtime mentions, chosen from a fixed list. It never shows raw runtime text or tokens.
- **Decision rule, agreed with the owner:**
  - If the ladder fails at `custom_agent` or `agent_selected`, or anything other than a clear pass, the native spike is closed as **unconfirmed**. We keep our own Skills Loader (parity, policy, fallback, ledger) and move to V1.1: Skill Passport, owner feedback, Sunday Town Hall.
  - A pass would only show what loads; adopting native preloading would still be a separate, evaluated prompt change.
- **Tests:** a ladder regression for each failing step, covering failed-step naming, every session closed, no send, no raw text and no `sessionLimits`. `npm test` passes 1060/1060, and the 24 golden prompts are unchanged.

## 2026-11-29 — Skills Engine V1, step 5 CLOSED: native compatibility probe passed
- **Live probe (after #344, Render deploy by ChatGPT):** all **4** session configuration steps passed: baseline → + skills → + custom agent → + agent selection. All **7** pass criteria passed:
  - no unapproved skill;
  - the approved skills visible;
  - no permission change;
  - no tool execution;
  - no other context;
  - no model call;
  - no effect on other Directors.
- **What the probe reported:** model `claude-sonnet-5.5`, **AI calls 0**, skills seen by the SDK: `songwriting`, `suno-prompting` (only ours; builtins disabled).
- **Conclusion:** the earlier `session_create` failure came from `sessionLimits`. It is the option already known to break `session_create` on Render, and it was removed in #344. The native options (`enableSkills`, `skillDirectories`, `disabledSkills`, `enableConfigDiscovery`, `customAgents`, `agent`) are accepted by the live runtime.
- **Owner decision:**
  - Step 5 is closed as a **successful compatibility probe**.
  - The `one-call` mode is **not approved**, and there is **no move to the native loader**. Native preloading would inject whole SKILL.md bodies and could not keep today's byte-identical prompt, so it would need its own evaluated change.
  - **Our own Skills Engine stays in production.**
- `PAPERWORLD_NATIVE_SKILLS_SPIKE` can be removed from Render, which returns the endpoint to 404. The code stays, off.
- **Next:** V1.1 (Skill Passport, real Outcome Ledger numbers, owner feedback, skill version/evaluation history, Sunday Town Hall). Crow is the pilot, and the plan comes first.

## 2026-11-29 — Skills Engine V1.1, PR 1: data foundation, result linking, feedback history
- **Owner-approved V1.1 plan** (doc "Paperworld Skills Engine V1.1 — Πλάνο υλοποίησης"):
  - all 6 proposed decisions are approved, including the optional private note of up to 280 characters and changeable feedback with full history;
  - plus 9 extra requirements, all covered below;
  - Crow is the pilot, and the design is generic for every Director.
- **`sql/paperworld_skill_ledger_v3.sql` (additive; ChatGPT installs it):**
  - **Result linking.** A run points to the ONE stored message the owner sees: `result_message_id`, `result_kind`, `result_link_status`, `result_linked_at`. A trigger verifies:
    - the same owner for the run, the message and the thread;
    - the project/thread scope: chat and Thursday go to the Director's own thread, delegation to Matt's thread;
    - `role='agent'`;
    - the message was created **after** the run started, so a retry or an older duplicate (Thursday's ignore-duplicates) is never claimed;
    - the kind matches the surface.
  - **Link rules:**
    - one message, one run (unique index);
    - links are immutable;
    - a deleted message becomes `message_deleted`.
  - **Feedback history.** `paperworld_skill_run_feedback_v1` is append-only: verdict `useful`/`needs_work`, reasons from a fixed list of 6, an optional private note (≤280). It is written only through the RPC `paperworld_skill_run_feedback(run, verdict, reasons, note)`, only for your own finished, linked run, with at most 50 changes.
  - **Single source of truth.** The latest row (`paperworld_skill_run_latest_feedback_v1`) is the truth.
    - Earlier v1/v2 decisions are copied in once as history (`source='ledger_v1_decide'`).
    - `owner_acceptance`/`owner_decided_at` stay as a trigger-kept mirror.
    - `paperworld_skill_run_decide` still works through the same path, and can now change a decision.
  - **Passport facts (generic):**
    - `paperworld_skill_run_facts_v1`: one row per run.
    - `paperworld_skill_run_skill_facts_v1`: one row per run × skill. It exposes `run_model_calls`, `run_nano_aiu` and `usage_shared_with_other_skills`: the **run's** usage, shared and never per skill. It also exposes `associated_run_verdict`: the **run's** feedback, never a skill score.
    - The private note is in no view.
- **Server:**
  - `run.link({messageId, persisted})` links only after a **real** save; otherwise it records `not_persisted`. A database refusal becomes `link_rejected`. It runs once per run, never throws, and is drained on shutdown.
  - **Direct chat:** the stored reply's id is the request id.
  - **Delegation:** for Crow the stored, user-facing message is **Crow's own report** in Matt's thread, not Matt's paraphrase. Any later failure means `not_persisted`.
  - **Thursday:** the link is made after the song message is written; an incomplete or blocked song means `not_persisted`.
- **Independence:**
  - No code reads feedback yet, and no prompt ever will.
  - The approved Director Memory process is untouched.
  - The weekly review stays deterministic.
  - The 24 golden prompts are unchanged (engine on and off). Permissions and cost limits are unchanged, with no AI call.
- **Install order:** v3 before or after the deploy is safe. Before v3 the link writes fail quietly, logged as `[skill-ledger] link_ledger_http_400`, and nothing else changes.
- **Tests:**
  - `tests/skill-ledger-v11.test.cjs` (7);
  - the PostgreSQL test runs v3 twice on v1/v2 data and checks:
    - a foreign-owner, wrong-thread, other-project, human-role, older-message and wrong-kind link are each refused;
    - uniqueness, immutability and a deleted message;
    - feedback history, changes, bad input, owner-only access, no direct writes, the v1 decision kept, the mirror, shared usage per skill, and no note in any view.

## 2026-11-29 — Skills Engine V1.1, PR 2: Skill Passport API
- **New `server/skills/skill-passport.cjs` + route `POST /skills/passport` `{directorId, window:'7d'|'30d'|'all'}`.** It is read-only, makes no AI call, and carries CORS on every answer.
- **Generic for every Director:**
  - Which skills a Director has comes from our loader + registry (code); currently only Crow has any.
  - Directors without skills, including the private Dave and Mike, answer `enabled:false` and their ledger is **not queried**.
  - Prompt layers (lines per layer) come from an optional per-Director provider; Crow has one.
- **RLS, not service role:** it reads `paperworld_skill_run_facts_v1` with the **owner's own token** and the publishable key, so RLS decides what is visible. It selects explicit columns only: no note, no text.
- **Truthful numbers:**
  - Real run counts. Unknown values are `null`, with how many runs were unknown (`runsWithUnknownCalls`, `runsWithoutAmount`). Credits are `complete` / `partial` / `unavailable`.
  - **Director totals count each run once.** Per skill, `sharedRunUsage` is the **whole run's usage**, marked `shared:true` with `runsSharedWithOtherSkills`; it is never added up across skills.
  - Feedback per skill is the run's feedback (`kind:'associated_run_feedback'`), never a skill score.
  - There are no scores, XP, levels or percentages; percentages are for the UI, and only with ≥3 runs.
  - The version history per skill covers each version + content sha: first and last use, runs, and source (skill or legacy fallback).
  - Results are capped at 2000 runs, with a `truncated` flag.
- **Tests:** `tests/skill-passport.test.cjs` (9). They check:
  - shared usage and no double counting;
  - associated feedback;
  - null-not-zero;
  - version history and fallbacks;
  - the generic static skills for all Directors;
  - the real HTTP endpoint with the real guard: the owner token is forwarded and the service role is never used; Directors without skills are never queried; fixed error codes with CORS;
  - that the module is read-only.
- 24 golden prompts unchanged. No SQL, no AI, no deploy (the Render deploy is by ChatGPT after merge).

## 2026-11-29 — Skills Engine V1.1, PR 3: Skill Passport in the app
- **New `js/skill-passport.js`:** a self-contained screen. It has a pure `toView()` that the tests cover, plus a small `mount()` for the DOM.
- **Where it opens:**
  - Settings → «Skills» → «Skill Passport»;
  - every Director's project page, through the «Skills» button.
- **What it shows:** one row of Director portraits (generic for every Director; those without skills say «Δεν έχει ακόμα skills»), a 7 days / 30 days / all toggle, then:
  - **Σύνολο του Director:** each run counts once — runs, technical success, verified results (unchecked counted apart), your useful / needs-work, model calls, AI credits (nano-AIU, «μερικό» when partial), legacy fallbacks.
  - **One card per skill:**
    - description, version, fingerprint, where it is used;
    - the same counts, with «Χρήσιμο» / «Θέλει δουλειά» marked «αφορά όλη την απάντηση»;
    - calls and credits labelled **«κοινές/κοινά του run»**, with how many runs were shared with another skill;
    - the version history (first → last use, runs, «με fallback»).
  - What the prompt is made of: lines per layer.
- **Truthful display:**
  - «—» for unknown, never 0;
  - a percentage only next to its counts and only from 3 runs;
  - no scores, XP or levels;
  - a footnote explains all of this.
- **Read-only:** there are no buttons that change anything; feedback buttons are PR 4.
- **Data source:** it uses the same signed-in session through `cloud.skillPassport()`, which refuses an answer without the `noScores` / `unknownIsNull` rules. A repaint does not reload it while the page stays open.
- **Checked on a phone-size screenshot (Pixel 7) with synthetic data:** no horizontal overflow, no console errors.
- **Tests:** `tests/skill-passport-ui.test.cjs` (4). `npm test` passes 1080/1080, and the 24 golden prompts are unchanged.
- No server, SQL or AI change. After merge GitHub Pages updates it; it needs the PR 2 API already on Render.

## 2026-11-29 — Skills Engine V1.1, PR 4: owner feedback on each result
- **New `js/skill-feedback.js`.** Under every stored agent message that the Outcome Ledger has **linked to a finished run**, the owner sees «👍 Χρήσιμο» / «👎 Θέλει δουλειά». It is generic: the ledger decides which messages qualify, so today only Crow's replies get it, and there is no Crow-only code.
  - «Θέλει δουλειά» offers optional reasons from the same fixed list as the database: δεν ακολούθησε το brief, λάθος ύφος/ήχος, αδύναμοι στίχοι, μη πλήρες πακέτο, πολύ μεγάλο, άλλο.
  - The private note is optional, up to 280 characters, with a counter, and labelled «μόνο εσύ τη βλέπεις».
  - Changing your mind is allowed. The control shows «Αποθηκεύτηκε · N αλλαγές», and the database keeps the full history, with the latest choice as the truth.
- **Writes and reads:**
  - It writes **only** through the RPC `paperworld_skill_run_feedback`, using the signed-in session.
  - It reads only `run_id`, the linked message id, and the latest verdict, reasons and change count from `paperworld_skill_run_facts_v1`. That covers linked, finished runs, at most 50 messages at a time, under RLS. **Notes are never read back.**
  - A brand-new reply is linked a moment after it is stored, so the client looks once more after 4 s.
- **It only records.** The form says «Καταγράφεται μόνο. Δεν αλλάζει αυτόματα τον Director, τις skills ή τη μνήμη». The module never calls a model, never touches Director Memory, and no prompt path or server code reads feedback (tested).
- **Checked in a browser at phone size (Pixel 7)** with a synthetic run:
  - one control appears, only on the message with a linked run;
  - a needs-work with 2 reasons and a note, then a change to useful, sent 2 correct RPC payloads and showed «2 αλλαγές»;
  - no overflow, no errors.
- **Tests:**
  - `tests/skill-feedback-ui.test.cjs` (3);
  - the PR 1 independence test now allows only `js/cloud.js` and `js/skill-feedback.js` to mention feedback;
  - `npm test` passes, and the 24 golden prompts are unchanged.
- No server, SQL or AI change; GitHub Pages updates the app after merge. This needs SQL v3, which is already installed.

## 2026-11-29 — Skills V1.1 hotfix: empty Passport, feedback drafts, real browser test
- **Bug (found by ChatGPT in production): the Skill Passport page was empty.** `renderPassport()` in `js/workspace.js` used an undeclared `ui`, which threw a ReferenceError. The PR 3 checks had only used a separate harness, not the real app. **Fix:** `const ui=cloud();` at the start of `renderPassport()`.
- **Feedback controls (`js/skill-feedback.js` v2):**
  - **Parallel `hydrate()` calls** re-check each message after the network wait, so a message never gets two controls.
  - **A Messenger repaint keeps the draft.** The open state, the chosen verdict, the reasons and the note being typed are kept in memory per run, on this page only (never stored or sent), until Save or Cancel. Focus moves only when the owner opens the form, not on a repaint.
  - The hint text keeps its small size inside the Messenger.
- **New real browser integration test, `tests/browser/skills-v11.browser.cjs`:**
  - **Setup:** it loads the **real `index.html`** with every real script on a **Pixel 7** viewport. All network is blocked except local files, and only the cloud client is replaced by a synthetic one.
  - **Passport:** it opens **Settings → «Skill Passport»** and checks the summary and the skill card, the Dave «no skills» page, the 30-day tab, and that there is no horizontal overflow.
  - **Feedback:** three parallel hydrates give exactly one control, only on the linked message. Typing a note, then a repaint plus another hydrate, keeps the note and the chosen reason. Saving sends the right payload and clears the draft.
  - **Errors:** it checks there are no page errors from the V1.1 code. The only offline page errors are the village canvas `getImageData` taint under `file://`, which does not happen on GitHub Pages.
  - **It catches both bugs:** without the `ui` fix it times out on «Σύνολο του Director»; with the old `skill-feedback.js` it fails on "exactly one control".
  - **CI:** a new job, `skills-v11-browser`, installs Playwright 1.49.1 + Chromium only for this test (no app dependencies, no secrets, no AI) and runs it.
- `npm test` passes 1084/1084, and the 24 golden prompts are unchanged. No prompt, SQL or permission change.

## 2026-11-29 — Skills Engine V1.1, PR 5: Sunday Town Hall
- **One deterministic "skills of the week" line, no AI turn.** One formatter, `skillsWeekText()`, is **byte-identical** in `js/skill-week.js` (the app) and `supabase/functions/paperworld-watch/skill-week.mjs` (the Sunday summary); a test compares the source and the outputs. Example: «Skills της εβδομάδας · Crow: 2 εκτελέσεις (2 πέτυχαν τεχνικά), 1 από 1 επαληθευμένα, αξιολογήσεις σου: 1 χρήσιμη, 0 θέλουν δουλειά, νέα έκδοση: songwriting 1.1.» A Director with skills but no runs gets «καμία εκτέλεση».
  - Real counts only: runs, technical success and failure, checked results, your latest verdicts, legacy fallbacks, and versions **first used this week**.
  - Each run is counted once, even when it used two skills.
  - No percentages, scores or XP.
- **Sunday summary (Edge Function `paperworld-watch`):**
  - `weeklyMeeting()` reads `paperworld_skill_run_facts_v1` with the service role, filtered to the owner and to the Directors that have skills. The query selects named columns only; the view has no note column, so **private feedback text can never appear**.
  - `weekly()` adds the line to Matt's Sunday message (limit 1100 characters).
  - If the ledger is unavailable, the meeting is posted without the line.
  - `SKILL_DIRECTORS` (Crow) equals the registry; a test checks this. Private Directors (Dave, Mike) are never included.
- **Town Hall table (`js/town-hall-interior.js`):**
  - It takes an optional `skills` provider and shows the line under the room, in both portrait and landscape.
  - `js/app.js` passes `PaperworldSkillWeek.load(cloud)`. That uses the read-only Passport API with the owner's session, asking for 7 days and then all time, and only for Directors with skills. Dave and Mike are never asked.
- **Unchanged:** Director Memory, prompts (24 golden), SQL and permissions.
- **Tests:**
  - `tests/skill-week.test.cjs` (5) covers: identical formatter; text rules; Sunday aggregation (week only, new versions by first use, no double counting, private excluded, registry match); the full Sunday meeting with a fake DB (the line appears, the select has no note, the meeting still posts without the ledger); and the Town Hall loader.
  - The real browser test now also opens the Town Hall room with the line on a phone, in **portrait and landscape** (no overflow).
- **Deploy:** the app goes out through GitHub Pages. The **Edge Function `paperworld-watch` must be redeployed** (ChatGPT) so that Sunday's message includes the line. No SQL change is needed.

## 2026-11-30 — Skills Engine V2 (Skill Evolution): plan approved, PR 1 data foundation
- **The owner approved the V2 architecture** (doc "Paperworld Skills Engine V2 — Skill Evolution (πλάνο)") with these settings:
  - thresholds 20 runs / 10 rated / 2 weeks, **plus at least 50% of runs rated**;
  - Developer-authored diffs;
  - no reading of private notes;
  - a synthetic eval set first;
  - human blind A/B with N=4: random order, tie and "both insufficient" allowed, same model/settings/layers, no external tools or Suno, no AI judge;
  - no rollback pin;
  - Dave and Mike excluded.
- **Extra requirements:**
  - Mapping a feedback reason to a skill is a hypothesis, not proof: unknown attribution and insufficient evidence are valid outcomes, and "other" alone never means missing knowledge.
  - A separate, privacy-safe brief fingerprint is needed, because `prompt_sha256` covers the whole prompt; retries are not independent experience.
  - Analyses are split by skill version, content sha, model and surface.
  - Evaluation runs are kept out of production experience.
  - Evolution never touches identity, project knowledge, owner preferences, Director Memory, permissions or safety rules.
  - Every rollback is recorded with its exact content hash.
  - No mandatory weekly proposal.
  - Nothing feedback-derived goes to GitHub unreviewed; a draft PR needs the owner's approval and never implies a merge.
  - No new charges, and no autonomous paid work.
- **Phase 0** (end-to-end V1.1 with real Crow use) must finish, and activation needs a separate approval, before any proposal or AI evaluation runs.
- **PR 1, `sql/paperworld_skill_ledger_v4.sql` (additive, safe to re-run; ChatGPT installs it):**
  - **Runs:**
    - `brief_fingerprint` is an HMAC-SHA256 of the normalised brief, keyed with the server-only `PAPERWORLD_BRIEF_SALT` (≥32 characters, a new Render secret). The normalisation ignores case, accents, punctuation and spacing, and the fingerprint is per Director. With no salt it is NULL, never an unsalted hash. No text is stored.
    - `run_purpose` is `production` (the default) or `evaluation`.
    - The facts views (Passport, Town Hall) now show **production runs only**.
  - **`paperworld_skill_analysis_v1`:** one row per owner × Director × skill × version × content sha × model × surface × week. It holds the readiness numbers (runs, independent requests, rated, weeks, distinct briefs or NULL), the reason counts and the thresholds used. The outcome is `insufficient_evidence` / `no_change_needed` / `unknown_attribution` / `candidate`.
  - **`paperworld_skill_proposals_v1`:**
    - `target_layer` must be `skill`;
    - at most one proposal per owner × Director × skill × week;
    - category includes `unknown`, attribution is `attributed` or `unknown`, and the evidence is aggregate only;
    - status is draft → presented → approved / rejected / withdrawn;
    - a rejection sets a 4-week cooldown.
  - **`paperworld_skill_evaluations_v1` + `paperworld_skill_evaluation_items_v1`:**
    - the model and a settings sha are required for a blind A/B, and the old and new content sha must differ;
    - a case is a synthetic id or a brief fingerprint, never text;
    - **the random order (`a_is_new`) is hidden from the owner** through column grants;
    - the choices are a / b / tie / both_insufficient, once per item;
    - a trigger allows only `evaluation` runs to be linked.
  - **`paperworld_skill_evolution_v1`:** an append-only history (UPDATE is refused; delete happens only by cascade on account deletion). `baseline`, `deployed` and `rolled_back` require the exact content sha, and `deployed`/`rolled_back` also require the previous version and sha.
  - **RLS:** the owner reads only their own rows; only the service role writes.
  - **RPCs:**
    - `paperworld_skill_proposal_decide`: approve **only records** (it never opens or merges a PR); reject sets the 4-week cooldown; recategorize to a non-skill category withdraws the proposal (no other layer is ever changed); each decision is added to the history.
    - `paperworld_skill_ab_choose`.
- **Server:** `outcome-ledger.cjs` computes the brief fingerprint for direct chat and delegation (from the owner's message) and for the Thursday song (its week id). Writes fall back without the v4 column before the migration. Nothing else changes.
- **V2 stays inert:** no code writes proposals, analyses, evaluations or history (tested).
- **Tests:**
  - `tests/skill-evolution-data.test.cjs` (5);
  - the PostgreSQL test runs v4 twice on v1–v3 data and checks production-only facts, uniqueness, private Directors refused, the skill-only layer, eval-run-only links, the hidden blind order, one choice, owner-only decisions and a decision log, the append-only history, rollback hashes, and RLS.
  - `npm test` passes 1095/1095, and the 24 golden prompts are unchanged.

## 2026-11-30 — Skills Engine V2 PR 2: Signal Analyzer + SQL v5 security hardening
- **`sql/paperworld_skill_ledger_v5.sql`** (additive, safe to re-run; ChatGPT installs it after v4). **It must be installed before any blind A/B is activated.**
  - **Fixed search path:**
    - `paperworld_skill_evolution_append_only` gets an empty, fixed `search_path`; this was the Supabase advisor warning `function_search_path_mutable`.
    - Every other v4 function also moves to `search_path=''`. Their bodies already use schema-qualified names.
  - **Evaluation ownership is checked in the database:**
    - An evaluation must belong to its proposal's owner. Its old version must be the proposal's baseline, and its new version the proposal's target once that is known.
    - An item must belong to the owner of its evaluation.
    - Each linked run must exist and belong to the **same owner**. It must be an evaluation run of the proposal's Director, with the evaluation's model when both are known.
    - Sides A and B are different runs. A run is used by at most one item, on one side: an advisory lock plus two unique indexes.
    - The owner, proposal and evaluation of an evaluation or item can never be moved.
  - **`paperworld_skill_ab_choose`** accepts a choice only for a `blind_ab` evaluation in `awaiting_owner`, with both sides linked.
  - **Existing rows:** v5 refuses to install if existing rows break these rules. There are none, because nothing writes these tables yet.
  - **Re-installing:** re-running v4 after v5 undoes the hardening, so always re-run v5 after v4.
- **`server/skills/signal-analyzer.cjs`** (v2.1, revised after ChatGPT's review of #353) is pure and deterministic. It makes no AI calls, uses no network, writes nothing, and is not wired into anything yet.
  - **Input:** production rows of `paperworld_skill_run_facts_v1` (one per run, with the skills manifest), the **active** skill versions with `active_since`, and `now`.
  - **Eligible learning data only.** Each excluded run is counted under **every** reason that applies:
    - `failed` / `stale` / `running`;
    - `engineOff`;
    - `legacyFallback` (any run fallback) and `legacySkill` (the skill was not loaded from its SKILL.md);
    - `resultNotLinked`;
    - `usageMismatch` and `usageIncomplete` (usage not recorded);
    - `noRequestKey`: a run without a request key is **not** assumed to be an independent request;
    - `unknownModel` / `mixedModels` / `modelMismatch`: the **served** model (`models`) decides, it must be exactly one, and it must equal the requested model;
    - `unknownVersion`, `privateDirector`, `evaluationRun`, `badRow`.
  - **Grouping:** one analysis per Director × skill × version × content sha × **served model** × surface.
  - **Independent requests:** retries count once, and a request takes the rating of its latest rated run.
  - **Thresholds:**
    - 20 requests, 10 rated, ≥50% rated (checked on the **exact fraction**; the display value is rounded down and never decides), 2 Amsterdam weeks;
    - a pattern needs **≥4 requests and ≥30%** of the rated ones (the agreed values) and ≥3 distinct briefs.
  - **Outcomes:**
    - `insufficient_evidence` and `no_change_needed` are both valid; no proposal is ever required.
    - `unknown_attribution` gives the reason:
      - shared with other skills, or not explained by this skill;
      - "other" only, or no reason given;
      - **`possible_owner_preference`**: `wrong_style` alone never makes a candidate;
      - briefs unknown, too few distinct briefs, or scattered reasons;
      - `not_active_version`, `active_version_unknown`, `active_less_than_7_days`.
    - `candidate` means: evidence only, and **only for the active version, active for ≥7 days**.
  - **`proposalGate()`** (pure; nothing calls it yet):
    - no candidate, a non-active version or fewer than 7 active days blocks;
    - a **4-week cooldown after a rejection** (`cooldown_until`, per skill) blocks, and an unknown end date counts as still cooling;
    - one proposal per skill per week;
    - no open proposal: draft/presented, or approved for the same version but not yet deployed.
    - Drafting still needs Phase 0 and a separate activation approval.
  - **`REASON_HYPOTHESES`** maps a reason to a skill as a hypothesis:
    - `wrong_style` points to suno-prompting (preference-sensitive);
    - `weak_lyrics` and `too_long` point to songwriting;
    - `ignored_brief` and `incomplete_package` could be either skill;
    - `other` points to nothing.
  - **Output:** aggregates only. `toSnapshotRow` returns the shape of the v4 analysis table, but nothing writes it yet.
  - **Later wiring:** the active versions will come from our loader, and `active_since` from the evolution history (`baseline`/`deployed`).
- **Tests:**
  - `tests/skill-signal-analyzer.test.cjs` (20);
  - a v5 static test in `tests/skill-evolution-data.test.cjs`;
  - the PostgreSQL test runs v5 twice and checks the empty search_path and every ownership refusal, on cross-owner, missing, other-Director, other-model and reused runs. It also checks that an evaluation or item cannot be moved, and that a choice needs both sides linked and an open blind A/B. Decisions still work under the empty search_path.
  - `npm test` passes 1116/1116, and the golden prompts are unchanged.

## 2026-12-01 — Skills Engine V2 PR 3: Evaluation Framework (offline, inert)
- **State before this PR:** ChatGPT merged #353, installed SQL v5, and verified the functions, triggers, indexes and the Security Advisor.
- **What PR 3 adds:** offline evaluation tooling. It makes no AI call, no Suno call and no network request, writes nothing, changes no skill, and is not used by any request path. Evolution stays off.
- **`server/skills/evals/crow-synthetic-v1.json`** is the synthetic Crow eval set: 16 cases written for evaluation, with invented names only, no owner brief, note or feedback, and no project knowledge.
  - **Kinds:** song, revise, instrumental, question, critique, general.
  - **Surfaces:** chat, delegation, Thursday song.
  - **Languages:** English and Greek.
  - **Special cases:** an explicit "submit" request, a fictional reference band whose names must not appear, and the Suno filter word.
  - **Per case:** the requested elements (`mustReflect`), the forbidden names, and whether the Suno action line is allowed.
- **`server/skills/evals/output-validators.cjs`** checks a reply deterministically; there is no AI judge.
  - **Same parsing as production:** it uses the app's own Music Studio parser (`js/crow-studio-draft.js` `parseSong`) and treats `CREATE_SUNO_SONG` like `director-actions`, but never acts on it.
  - **Required checks:**
    - a reply is present; no prompt internals or synthetic memory markers leak; at most 6000 characters;
    - the Suno action line appears only when the owner asked;
    - the Suno word filter and the case's forbidden names (accent- and case-insensitive);
    - for packages: the package imports; a style prompt of at most 1000 characters; TITLE on one line; ends with `[End]`; exactly one package; no surrounding text (for the Thursday song, exactly one Greek sentence first);
    - for lyrics: sung lines, or none for an instrumental; the requested terms present (`brief_terms_present`); the sung language;
    - for a question or critique: no unsolicited package, and an answer of minimum length (`answer_min_length`).
  - **Advisory checks** (reported, never decisive): an ideal size of at most 4500 characters, at least 2 descriptive bracket cues, and no stanza repeated 3 or more times.
  - If the package does not import, the lyric checks are not evaluated, so one break counts once.
- **`server/skills/evals/version-eval.cjs`:**
  - **`checkCandidate({candidateRoot, skill})`** checks a Developer-authored candidate folder against `.github/skills`. Each problem is reported as a code. It checks that:
    - only the target skill changed and the skill set is the same;
    - the version went up;
    - the scope is the same: data class, surfaces, project, requirements, model, tools and compatibility;
    - the segment layout is the same, and there is content change;
    - the privacy scan passes;
    - **no line was copied from project knowledge, owner defaults or safety**;
    - **no authority or other-layer wording was added** (ignore/override rules, owner preferences, project bible, Director Memory, permissions, tools, submitting to Suno);
    - for every Crow surface: no fallback, the same routing, and the **composed prompt differs only in that skill's segments**;
    - other Directors still get no Crow context.
  - **`compareOutputs()`** returns old and new results per case, with regressions (a required check that passed before and fails now), improvements and advisory changes. The verdict is `no_regression` / `regression` / `incomplete`.
  - **`planBlindAB()`** plans N=4 song cases, ordered by an HMAC with a server-side seed of at least 32 characters, so the order is reproducible but cannot be guessed from the repo. `case_ref` fits the v4 regex.
  - **`settingsSha()`** fingerprints the shared settings: same model, surface, dataset and layers; only the skill differs.
  - **`evaluationRow()`** returns the shape of the v4 evaluation table, with `eval_set` = synthetic. Nothing writes it.
- **`scripts/skill-evals.cjs`** is a Developer tool: `--dataset`, `--candidate <folder> <skill>`, `--compare <old.json> <new.json>` (local synthetic replies only, never committed). It prints codes and counts only.
- **Tests:**
  - `tests/skill-evals.test.cjs` has 15 tests. The 16 hand-written synthetic reference replies are in `tests/golden/crow-eval-replies.cjs`; they are not model output.
  - `tests/crow-migration.test.cjs` now allows the offline `version-eval.cjs` as a Crow-context reader. It only composes prompts for comparison and never sends them.
  - `npm test` passes 1131/1131. The 24 golden prompts and both skills are unchanged.
- **Where replies come from** for a real evaluation (AI calls on synthetic cases) is **not** in this PR. It needs Phase 0, a cost estimate, and the owner's separate approval.
- **Review fixes for #354** (ChatGPT; still offline and inert):
  1. **Empty eval set:** an empty (or missing) case list gives verdict `incomplete` and `empty_eval_set`, never `no_regression`. `loadDataset` also refuses an empty set.
  2. **Regression and release are now separate answers:**
     - `verdict` (`no_regression` / `regression` / `incomplete`) only says whether anything got worse;
     - `release.status` is `eligible_for_release` only when there is no regression **and every required check passes for the new version on every case**;
     - a required check that fails with both versions counts as a `persistentFailures` blocker;
     - `releaseGate({candidate, comparison})` combines the candidate checks with the comparison, and its only next step is `owner_blind_ab`; it never releases.
  3. **`settingsFingerprint()` / `currentSettings()`** replace `settingsSha`. They hash, as canonical JSON:
     - the model id **and all model parameters**, and the surface;
     - the dataset id **and the dataset file's content sha256**;
     - the **composition order** (layout segment id@layer);
     - the **content sha256 of every unchanged layer**: frame, project knowledge, owner defaults, safety, and every other skill;
     - the validators' version.
     The target skill is excluded and is the only thing allowed to differ; a fingerprint that includes it is refused.
  4. **Agreed change size** (approved plan: "about 5 lines at a time", one segment): `CHANGE_LIMITS` = 1 segment, at most 5 changed lines (an LCS line diff, so a replaced line counts once) and at most 800 added characters. The codes are `too_many_segments_changed`, `too_many_lines_changed` and `too_much_text_added`, and `checkCandidate` reports `change`.
  5. **Labelled as deterministic checks:** every result carries `basis` = `deterministic_checks`, with "format and rule conformance only" and does-not-prove `creative_quality`, `musical_fit`, `full_brief_compliance`. Each check has `type: 'deterministic'`, and two checks are renamed to say what they check: `brief_terms_present` (was `brief_reflected`) and `answer_min_length` (was `answers`). The quality judgement stays with the owner's blind A/B.
  6. **Tests:** `tests/skill-evals.test.cjs` now has 20 tests. `npm test` passes 1136/1136, and the golden prompts and both skills are unchanged.

## 2026-12-01 — Skills Engine V2 PR 4: Skill Evolution History & Collection Progress in the Passport
- **New endpoint `POST /skills/evolution {directorId}`** (`server/skills/skill-evolution-view.cjs`, route in `render-matt.cjs`). It is read-only: no AI, no proposal, no writes.
  - **Owner-only:** every read is a GET with the **owner's token** (RLS), never the service role.
  - **Who is included:** Crow is the only pilot. Dave and Mike return `private_excluded` and the other Directors `not_in_v2_pilot`, in both cases without any read.
  - **Runs:** all production facts are read with **keyset pagination** (started_at, run_id, oldest first), 1000 rows per page, at most 20 pages.
    - If the cap is reached, `data.complete` is false, each analysis gets `dataComplete:false`, the counts are lower bounds, and **no candidate is shown** (it becomes `unknown_attribution` with the reason `data_incomplete`).
  - **History:** `paperworld_skill_evolution_v1` is read by seq, with pagination. If the read fails, the answer says `historyUnavailable` and nothing is invented.
  - **Analyzer:** the Signal Analyzer runs over all of it. The answer holds, per skill:
    - the active version from Crow's real composition (manifest) and its `active_since` provenance;
    - one analysis per version × model × surface, with progress, the missing thresholds, the outcome, the `why`, and the candidate reasons;
    - the history.
    - Also included: the exclusions by reason, the thresholds, and the rules `noScores` / `ownerOnly` / `noProposals` / `readOnly`.
    - It contains aggregates only, with no fingerprints, request keys, run ids or notes.
  - **`active_since` provenance** (never guessed):
    1. `evolution_history`: the latest baseline / deployed / rolled_back event, if its version and content sha equal the active ones. Otherwise `history_mismatch` (unknown).
    2. `first_observed_run`: with no history, the first production run of the active version after the last run of any other version ("at least since"). This is used only when all runs were read; otherwise `runs_incomplete`.
    3. Otherwise `unknown`. Without `active_since` there is never a candidate.
  - **Today:** there are no history events yet, so the source will be `first_observed_run` once Crow has runs. Recording a `baseline` event would need a separate, approved write; it is not part of this PR.
- **Client and UI:**
  - `cloud.js` has `skillEvolution(id)` and verifies the rules; `cloud-ui.js` exposes it; `workspace.js` passes `loadEvolution`.
  - `js/skill-passport.js` adds `toEvolutionView` and a section **«Εξέλιξη skills»**, all-time and loaded once per Director (not per period). It shows:
    - the active version and since when, with the provenance in words;
    - per group: the status (the 4 outcomes in Greek; a candidate is shown as "Υποψήφιο για μελέτη (όχι πρόταση)"), the progress as "X από Y" with «λείπει» marked, the counts, the why, and the recurring reason with the same labels as the feedback buttons;
    - the evolution history, or "Κανένα γεγονός ακόμα";
    - «Τι δεν μετράει» (only the reasons with a count above zero);
    - «Τι χρειάζεται για μελέτη αλλαγής», and an incomplete-data warning.
    - There are no buttons and no scores. An error in this section does not break the rest of the Passport.
  - CSS is in `workspace.css`.
- **Tests:**
  - `tests/skill-evolution-view.test.cjs` (11): owner/GET-only, the pilot and exclusions, pagination across 3 pages, the cap giving incomplete with no candidate, `active_since` provenance, the connection to the analyzer, all 4 outcomes, failure handling, the real Crow manifest, view labels, and the wiring.
  - **The real mobile browser test** `tests/browser/skills-v2-evolution.browser.cjs` (Pixel 7, offline) has a new CI step in the skills-v11-browser job. It goes through Settings → Skill Passport and checks:
    - the progress and the missing marks;
    - the 4 states, the provenance, the history, the exclusions and the thresholds;
    - no buttons and no overflow;
    - the period change does not reload the evolution;
    - Dave and Luna;
    - the incomplete warning;
    - the error case.
  - The V1.1 browser test now counts the cards without the evolution section.
  - The isolation tests allow only this read-only view as the analyzer user, Crow-manifest reader and history reader. They check GET only, no RPC, no proposals, and no service role.
  - `npm test` passes 1147/1147, and the golden prompts are unchanged.
- **After merge:** deploy Render (new endpoint); GitHub Pages updates on its own. There is no SQL.
- **Review fixes for #355** (ChatGPT). Still read-only, with no SQL, no AI and no proposals:
  1. **Cache bust** in `index.html`: `cloud.js`, `cloud-ui.js`, `workspace.js` and `workspace.css` get `…-evo`, and `skill-passport.js` becomes `?v=2-evo`.
  2. **"Active" and "since when" are now separate facts.**
     - The view passes **every** active version to the analyzer, including those with an unknown `active_since`.
     - The analyzer (now `v2.2`) keeps `active:true` and adds `activeSinceKnown:false`. The reason given is `active_since_unknown`, not "old version", and there is still no candidate. `proposalGate` also blocks with `active_since_unknown`.
     - The Passport shows «παλιότερη» only for a version that is really not active. A version that is active but whose start date is unknown shows «ενεργή, άγνωστο από πότε».
  3. **Incomplete data:** every analysis becomes `undetermined`, shown as «Χωρίς συμπέρασμα: ελλιπή δεδομένα». This is a display state only and is never stored.
     - Absolute counts carry `lowerBound`/`met` and are shown as «τουλάχιστον X από Y».
     - **Shares are unknown** (`ratedShare.unknown`), because a share of partial data is not a lower bound.
     - Nothing is called «λείπει» (`missing:[]`, `undetermined:[…]`), `distinctBriefs` is null, and there is no candidate and no «δεν χρειάζεται αλλαγή».
  4. **Pagination detects a smaller server-side row limit** (PostgREST max-rows).
     - A read is complete **only when a page comes back empty**; a short page is never treated as the end.
     - A page larger than requested fails closed (503).
     - The same rule applies to the history read.
  - **Tests:** `tests/skill-evolution-view.test.cjs` now has 15 tests: cache bust, active vs date, incomplete data, and a 300-row server limit (all 750 rows read; capped → incomplete; history in pages of 7; an over-limit page → 503; the end proven by an empty page). The analyzer test covers an unknown date; the mobile browser test covers «ενεργή, άγνωστο από πότε» and the incomplete display. `npm test` passes 1151/1151.

## 2026-12-02 — Skills Engine V2 PR 5: Proposal Engine (Developer-authored, CLOSED by default)
- **State before this PR:** PR 4 is live. ChatGPT verified it on the phone, with 5 real runs (5/5 linked, 5/5 usage match), 2 ratings, and a confirmed brief fingerprint.
- **`server/skills/proposals/proposal-engine.cjs`** has `buildProposal()`. It is pure: it makes no AI call, no network request and no write, changes no skill, and nothing in the server uses it.
  - **Closed by default:** it runs only with `PAPERWORLD_SKILL_PROPOSALS=on` **and** `enabled:true`; otherwise it returns `proposals_disabled`. That switch stays off until Phase 0 is complete and the owner approves activation.
  - **Input:** one analysis (as returned by the Skill Evolution view), the owner's existing proposals, a **candidate skills folder written by the Developer**, the weakness `{reason, hypothesis}`, the expected improvement `{targetAtMost, text}`, extra risks, and optionally synthetic replies `{old, new}`.
  - **Everything is re-checked, whatever the analysis claims:**
    - the data is complete and the analysis is a candidate;
    - the version is active, active for at least 7 days, with a known start date (`proposalGate`);
    - every threshold is recomputed from the counts: ≥20 requests, ≥10 rated, ≥50% (exact), ≥2 weeks, ≥4 **and** ≥30% for the reason, ≥3 distinct briefs, and the reason not mainly shared with another skill;
    - **4-week cooldown** after a rejection, **one proposal per skill per week**, and no open proposal;
    - the reason is one of the analysis's reasons and explained by this skill; never `wrong_style` (preference-sensitive) or `other`;
    - the analysis is on the active version (same version and content sha);
    - the **Evaluation Framework** passes: `checkCandidate` (one skill and one segment, at most 5 lines and 800 characters, version bumped, scope and layout unchanged, privacy scan, no other-layer or authority wording, other prompts unchanged). When replies are given, `compareOutputs` must also reach `eligible_for_release` (no regression, no persistent failures, none missing);
    - **privacy of all Developer text**, because it goes into a public PR: no personal data, hashes or fingerprints, ids, links, references to notes or other private sources, and no text from project knowledge or owner defaults; with length limits.
  - **Output:** the proposal, the v4 row shape (`draft`, `skill_weakness`, `attributed`, aggregate evidence, `diff_sha256`) and a **document** for the PR body or Town Hall card. The document holds:
    - the weakness with its numbers;
    - the active version and its content sha256;
    - the **exact diff** of the one segment;
    - the Evaluation Framework result (stated as deterministic, not quality) and the next step, the owner's blind A/B (paid, separate permission);
    - the **expected improvement as a hypothesis** against the real baseline ("today X of Y, target at most Z", which must be below the baseline);
    - the risks: 3 standard ones plus the Developer's, each with a mitigation;
    - the **rollback**: a revert to the exact previous version and hash, plus the history row it would add (`rolled_back` with both hashes).
- **`scripts/skill-proposal.cjs <spec.json>`** is offline. It refuses (exit 2) without the switch and prints the document and the row. It writes nothing and opens no PR.
- **Tests:** `tests/skill-proposal-engine.test.cjs` has 14 tests, all on synthetic data: closed by default, a complete proposal, the row against the v4 table, every threshold (including a tampered analysis), only skill weaknesses, cooldowns and frequency, candidate checks, privacy of the text, the expectation below the baseline, the reply comparison, Crow only, the diff, inert, and the script.
- The isolation tests now allow the offline engine (not wired). `npm test` passes 1165/1165, and the golden prompts and skills are unchanged.
- **Not in this PR:** saving a proposal in the database, the Town Hall card and the "approve" action that opens a draft PR. Those are PR 6, after activation approval.
- **Review fixes for #356** (ChatGPT). Still offline: no AI, no database writes, no activation.
  1. **Both activation conditions are enforced inside `buildProposal`:** the caller passes `env`, and `PAPERWORLD_SKILL_PROPOSALS=on` **and** `enabled:true` are both required. Either alone gives `proposals_disabled` with the missing condition. The script passes `process.env`.
  2. **Integrity of the evidence:**
     - runs ≥ independent requests ≥ rated ≥ needs work ≥ attributed, and useful + needs work = rated;
     - weeks and briefs are at most the requests;
     - the model, surface (chat, delegation, Thursday), version and hash are valid;
     - per reason: attributed + shared + unexplained = needs work for that reason; it is at most the total needs work; briefs are at most attributed; unknown reasons are refused.
     - **Offline JSON is not verified production data.** The result says `verification:'unverified_offline'` and the row has `analysis_ids:[]`. `storageReadiness()` blocks storage (`not_server_verified`, `no_real_analysis_ids`) until the server recomputes the evidence from the owner-scoped Ledger and links real analysis ids.
  3. **Privacy:**
     - **every added line of the diff** is checked: personal data, hashes, ids, links, private-source wording, owner or project text;
     - all publishable Developer fields are checked;
     - **the whole public text is scanned again**: only the three known hashes are allowed, and no ids, links or personal data.
     - **Two separate documents:** `privateDocument` for the owner (Town Hall; full aggregate evidence, model, surface, risks) and `publicDraft` for a PR (general know-how and summary numbers only, headed "ΠΡΟΣΧΕΔΙΟ: απαιτεί ανθρώπινο έλεγχο πριν δημοσιευτεί"). The proposal records `publication:{requiresHumanReview:true, reviewed:false, published:false}`.
  4. **Expected improvement is measured as a share:** the share of the same reason over comparable rated independent requests (`reason_share_of_comparable_rated_independent_requests`).
     - The baseline is count, of and share; `targetShareAtMost` must be below the baseline share.
     - It is measured on the new version, with **the same model and surface**, and only with enough coverage (≥20 requests, ≥10 rated, ≥50% rated, complete data).
  5. **Static checks are not a complete evaluation:**
     - `evaluation.complete:false`, with `done` and an explicit `pending` list of `deterministic_reply_comparison` and `owner_blind_ab`;
     - the status is `partial:*`;
     - `releaseReadiness()` is always blocked offline (pending steps, incomplete evaluation, not server-verified, human review, owner approval).
  6. **A possible cause, not causality:** `causality:'possible_cause_not_proven'` on the weakness, the evidence and the row. The documents say «Πιθανή αδυναμία» and «Πιθανή αιτία (υπόθεση, όχι αποδεδειγμένη)», and that the ratings show a correlation, not the cause.
  - **Tests:** `tests/skill-proposal-engine.test.cjs` now has 18 tests: activation conditions, integrity, privacy of the diff and the public text, separate documents, the share-based expectation, pending evaluation and release, and causality wording. `npm test` passes 1169/1169.

## 2026-12-03 — Skills Engine V2 PR 6: Town Hall decisions (DISABLED by default)
- **Off in production** until Phase 0 is complete and the owner approves activation. There are two switches, and both must be on:
  - `PAPERWORLD_SKILL_PROPOSALS=on` on Render; without it the submit route answers 404;
  - `paperworld_skill_evolution_settings_v1.proposals_enabled`, which is **false** by default and can be changed only by the service role. While it is off, every v6 RPC answers `disabled` and the app shows no proposals button.
- **`sql/paperworld_skill_ledger_v6.sql`** (additive, safe to re-run; install after v5):
  - **Settings table:** one row, `proposals_enabled` false.
  - **History events:** `reclassified`, `ab_requested`, `public_text_approved`, `public_text_changes_requested` and `apply_approved` are added to the evolution history's event check.
  - **`proposals.revision`** for optimistic concurrency.
  - **`paperworld_skill_proposal_details_v1`**, owner-only through RLS. It holds the diff, the private document, the **public draft and its sha256**, the evaluation, expectation, risks and rollback, plus `ab_requested_at`, `public_text_status`, `evaluation_complete` (service role only) and `apply_status`.
    - `verification` must be `server_verified`.
    - Triggers make the content **immutable**, both in the details and in the proposal (versions, hashes, evidence, `analysis_ids`, week).
  - **`paperworld_skill_proposal_submit_v1`** (service role only) is **one transaction**:
    - it stores the server's recomputed analysis snapshot (a REAL analysis id), the proposal (`presented`, with `analysis_ids` linked), its details and the `proposed` event;
    - it checks the owner exists, the analysis is a candidate, the proposal matches the snapshot (director, skill, version, hash; new hash differs), the 4-week cooldown, no open proposal, and one per week (unique key);
    - a failure leaves nothing behind.
  - **`paperworld_skill_proposal_verified()`**: a proposal is decidable only if its details exist and every analysis id is a candidate snapshot of the same owner, Director, skill, version and hash.
  - **`paperworld_skill_proposal_decide_v2(id, decision, expected_revision, category)`** (owner):
    - `approve` approves **the proposal only**, not its application;
    - `reject` sets a 28-day cooldown;
    - `reclassify` to preference / missing knowledge / one-off / unknown withdraws it;
    - `request_ab` is only recorded; a paid A/B needs its own cost approval.
    - Every call takes `FOR UPDATE` and checks the revision (a stale screen gets `stale`) and the status (`already_decided`). Each decision is appended to the history.
  - **`paperworld_skill_public_text_decide_v1`**: separate human approval of the **exact public text**, by its sha256 (a different text gets `text_changed`). It works only after the proposal is approved, once.
  - **`paperworld_skill_apply_approve_v1`**: needs the approved proposal, the approved public text and **`evaluation_complete`** (otherwise `evaluation_incomplete`). It only records `apply_approved`, with next step `a_person_opens_a_draft_pr`. **Nothing merges, deploys or opens a PR.**
  - The unchecked v4 `paperworld_skill_proposal_decide` is no longer executable by owners.
- **`server/skills/proposals/proposal-submit.cjs`**, route `POST /skills/proposals/submit`, body `{directorId, skill, model, surface, candidateSkillMd, weakness, expected, risks}`. **No analysis is accepted from the request.**
  - It **recomputes the evidence server-side** from the owner-scoped Ledger: the Skill Evolution view, with the owner token, RLS and full pagination; data must be complete.
  - It reads the owner's proposals, and builds with the Proposal Engine (`serverRecomputed`) on a temporary copy of the skills, which is deleted afterwards.
  - It stores through one service-role RPC, with `p_owner` set to the authenticated user.
  - It answers with a state and an id only.
- **Client:**
  - `cloud.js` reads the flag first and returns nothing when it is off. When on, it reads the proposals with their embedded details (RLS) and calls the three owner RPCs with the revision.
  - **`js/skill-proposals.js`** shows the private card: evidence («Πιθανή αιτία, όχι αποδεδειγμένη»), diff, evaluation (done / pending), expected improvement, risks and rollback.
  - **Three separate steps:** 1) the proposal (Εγκρίνω / Όχι / Άλλαξε κατηγορία / Θέλω σύγκριση A/B); 2) the exact public text, before any PR; 3) the application, with no button while the evaluation is incomplete. Every decision takes **two taps**. A stale screen is reloaded with a message.
  - **Town Hall:** a «Προτάσεις skills (N)» button appears only when there are proposals, and opens a private sheet.
  - Cache bust: `town-hall.css`, `town-hall-interior.js`, `app.js`, `cloud.js`, `cloud-ui.js`, and the new `skill-proposals.js?v=1`.
- **Tests:**
  - The PostgreSQL test runs v6 twice. It covers:
    - off by default (submit and decide answer `disabled`); owners cannot submit, enable, call the old RPC, set `evaluation_complete` or write history;
    - an atomic submit with a real analysis id, mismatch, open, cooldown, unverified and immutable content;
    - another owner sees and decides nothing;
    - stale, already decided and already requested;
    - approve ≠ apply; the public text bound to its sha;
    - apply blocked until the evaluation is complete;
    - the history order `proposed,ab_requested,approved,public_text_approved,apply_approved`, with no `pr_number`;
    - reclassify and reject;
    - switched off again → `disabled`.
  - `tests/skill-proposal-decisions.test.cjs` (7): both switches, request checks (a client analysis is refused), server recompute with the owner token, one service-role write, temp cleanup, the answers from the database, refused candidates never stored, the card stages, and the wiring (no GitHub, merge, deploy or model).
  - **Real mobile browser test** `tests/browser/skills-v2-townhall.browser.cjs` (Pixel 7, offline; new CI step): no button while off; the card; A/B request; a stale refusal; the three steps; apply impossible until the evaluation is complete; reclassify; no overflow; no network.
  - `npm test` passes 1176/1176, and the golden prompts are unchanged.
- **After merge (ChatGPT):** install SQL v6 (the flag stays **false**) and deploy Render **without** `PAPERWORLD_SKILL_PROPOSALS`. Turning anything on needs Phase 0 plus explicit owner approval.
- **Review fixes for #357** (ChatGPT). Still disabled, with no real proposals, no AI and nothing published.
  1. **Submit writes nothing on a refusal:**
     - every refusal is checked **before the first write**: not a candidate, wrong week, integrity, cooldown, open proposal, already proposed this week, snapshot in use;
     - a trigger makes an analysis snapshot **immutable once a proposal links it** (`skill_analysis_snapshot_immutable`);
     - an existing unlinked snapshot for the same key is replaced, never a linked one.
  2. **A transaction-level advisory lock per owner × Director × skill** (`pg_advisory_xact_lock`), whatever the model, surface or week. The test sees the lock held inside the transaction and released after it.
  3. **Fail-closed activation:**
     - `paperworld_skill_proposals_enabled()` = `coalesce(flag, false)`, so it is false even when the settings row is **missing** (tested by deleting the row);
     - every v6 RPC uses it, and **the v5 A/B choice RPC now uses it too**;
     - the client and the server also require `proposals_enabled === true`.
  4. **"Changes requested" is not a dead end:**
     - the public text now lives in `paperworld_skill_public_text_versions_v1` (owner-only; v1 is the submitted draft);
     - after changes are requested, the server (`POST /skills/proposals/revise-public-text`, same two switches, an owner-token read of the proposal, then `checkRevisedPublicText`: draft header, personal data, ids, links, private-source wording, owner text, only the proposal's own hashes) stores **version n+1**, which needs a **new approval** by its own sha256;
     - the owner can **withdraw** at any time before an application approval (`decide_v2` `withdraw`, history event `withdrawn`).
  5. **Approval to apply is impossible in this PR:** `paperworld_skill_apply_approve_v1` always answers `evaluation_not_connected` and writes nothing. The `evaluation_complete` boolean was removed. PR 7 must replace this with a check of real evaluation records (a finished blind A/B, matching hashes, every owner choice). The card shows no apply button.
  6. **Hashes and evidence are checked by the database:**
     - the database computes `sha256` itself (`paperworld_sha256_text`, built-in `sha256()`): the diff hash must equal the stored diff, and the public text hash the stored text, in the submit RPC and in insert/update triggers;
     - the evidence must equal the immutable snapshot (rated, independent requests, runs, weeks, model, surface, attributed and distinct briefs for the reason), and the snapshot must be internally consistent;
     - `paperworld_skill_proposal_verified()` also re-checks the diff hash and the evidence against the snapshot before any decision;
     - the server compares the hashes too before storing.
  7. **Europe/Amsterdam:** the proposal week must be the current Amsterdam week (`bad_week` otherwise), and the cooldown is the Amsterdam date + 28 days (`paperworld_amsterdam_today()` / `_week()`). There is no `current_date` and no UTC interval.
  - **Tests:**
    - the PostgreSQL v6 section is rewritten: missing settings row, A/B choice off, refusals write nothing and leave the linked snapshot unchanged, another model still open, the lock, hash mismatches, the Amsterdam week and cooldown, changes → revised v2 → stale → re-approve, apply refused, withdraw, the full history order, reclassify, reject, weekly;
    - `tests/skill-proposal-decisions.test.cjs` now has 10 tests (hashes and evidence, SQL static checks, revise with privacy refusals);
    - the mobile browser test covers changes → v2 → new approval, no apply button, and withdraw.
    - `npm test` passes 1179/1179.

## 2026-12-04 — Skills Engine V2 PR 7: blind A/B (DISABLED by default; no real AI call)
- **State before this PR:** ChatGPT merged #357 and installed SQL v6. Both activation switches are off.
- **`sql/paperworld_skill_ledger_v7.sql`** (additive, safe to re-run; install after v6). Every new RPC uses the fail-closed `paperworld_skill_proposals_enabled()`.
  - **Evaluation lifecycle:**
    1. **prepare:** service-role RPC `paperworld_skill_ab_prepare_v1`. It needs an A/B requested on a presented or approved, verified proposal, with no open evaluation. The model and surface must equal the evidence. There are **exactly 4 synthetic cases** (`synthetic:*` with their brief) and a random `a_is_new` from the server seed. The evaluation starts as `planned` with `cost_max_calls=8`.
    2. **cost approval:** the owner's **separate** RPC `paperworld_skill_ab_cost_approve_v1(id, 8)`. The budget must be exactly 8. The status becomes `running`.
    3. **claim:** service-role `paperworld_skill_ab_claim_v1` claims **one** slot per item × version. A started or failed slot is never claimed again, and the database holds the budget.
    4. **record:** service-role `paperworld_skill_ab_record_v1`. It requires the same model and the side's **exact skill content hash**. It inserts an **evaluation run** (`run_purpose='evaluation'`, never production), links it to `run_a`/`run_b` by `a_is_new`, and stores an **A/B output** (side a/b; sha256 computed by the database; immutable). After 8 replies the status is `awaiting_owner`.
    5. **fail:** service-role `paperworld_skill_ab_fail_v1` sets the slot to failed and the evaluation to **cancelled**. Nothing is retried; a new A/B needs a new prepare and a new cost approval.
    6. **choices:** the owner uses `paperworld_skill_ab_choose`: A / B / tie / both insufficient, once per item. The order stays hidden: column grants hide it, and the call slots table cannot be read by the owner.
    7. **finish:** `paperworld_skill_ab_finalize_v1` needs all 4 choices. It sets the status to `done`, stores `result` (new / old wins, ties, both insufficient, and per item which side was new; the **reveal happens only now**), and adds the `evaluated` event.
    8. **cancel:** `paperworld_skill_ab_cancel_v1`, by the owner.
  - **Approval to apply:** `paperworld_skill_ab_verified()` now checks the real records: the A/B is done, the eval set is synthetic, the cost was approved, 8 succeeded and 0 failed, the old/new hashes equal the proposal's, the model and surface match, the settings sha is present, there are 4 items each with a choice, there are 8 succeeded evaluation runs of the owner with the right model **and the right skill hash on the right side**, and there are 8 outputs whose hashes match their text. The latest public text must be approved and the proposal approved. Then `apply_approved` is only recorded; **nothing merges or deploys**.
  - **Linked analysis snapshots cannot be DELETED** (trigger), except when the owner's account itself is deleted (cascade; tested).
  - **The evidence is verified field by field** against the snapshot (`paperworld_skill_evidence_matches`): no extra keys; reason, attributed, shared, distinct briefs, rated, independent requests, runs, weeks, model and surface equal; needs work between the reason's needs work and rated; causality and verification values. It is checked by a trigger on proposal insert and in `paperworld_skill_proposal_verified()`.
  - New history events: `ab_prepared`, `ab_cost_approved`, `ab_cancelled`.
- **`server/skills/evals/ab-runner.cjs`**, routes `POST /skills/ab/prepare` and `POST /skills/ab/next`.
  - **Switches:** both switches are required. The model function (`makeCopilotGenerate`) is created **only** when `PAPERWORLD_SKILL_PROPOSALS=on`. A call also needs `PAPERWORLD_COPILOT_BUDGET_VERIFIED=yes`, checked before any slot is claimed, and `PAPERWORLD_AB_SEED` (≥32 characters) for the order.
  - **Rebuilding the candidate:** it is rebuilt from the stored diff. The old side must be exactly today's segment, the active hash must equal `from`, and the candidate's `checkCandidate` must pass with exactly `to`.
  - **One model call per request:** claim → compose Crow's context from the active or candidate skills → check the manifest hash equals the slot's → `buildEvalPrompt` (the same frame and synthetic brief, no memory or history) → **one** `generate` → record. An error or empty reply calls fail: **no retry**.
  - **Same prompt for both versions:** the two prompts differ **only** in the skill segment (tested). Same model; same settings (`currentSettings`, recorded on the evaluation).
- **App:** the Town Hall card has a «Τυφλή σύγκριση A/B» section:
  - «Ετοίμασε τη σύγκριση»;
  - the cost, "έως 8 κλήσεις… Καμία κλήση πριν την έγκρισή σου. Καμία αυτόματη επανάληψη", approved with two taps;
  - «Ξεκίνα τις κλήσεις», one request per call, stopping at the first failure;
  - the blind choices (A / B / Ισοπαλία / Και τα δύο ανεπαρκή);
  - «Ολοκλήρωση σύγκρισης», then the reveal;
  - only then «Εγκρίνω την εφαρμογή».
  - The cloud client has the prepare, next, cost, choose, finish and cancel calls. Cache bust; `skill-proposals.js?v=2-ab`.
- **Tests:**
  - PostgreSQL v7 (run twice): evidence mismatch, extra key and needs work out of range; delete guard and account cascade; prepare rules; no claim before the cost; budget exactly 8; the owner cannot read the order or the slots or claim; 8 single claims and records with the model and hash checks; never in production facts; run_a has the right version; outputs immutable; finish needs all 4; the reveal; apply needs the public text, a done A/B and untampered runs; the history order; failure → cancelled, no retry, a new A/B needs a new cost approval; owner cancel; fail-closed.
  - `tests/skill-ab-runner.test.cjs` (8): the switches, seed, model and budget; rebuilding the candidate; the prepare plan and settings; 8 calls with identical prompts except the skill and the right hashes; failure not retried; no call unless running; the wiring; the card view.
  - The mobile browser test `tests/browser/skills-v2-ab.browser.cjs` (new CI step): the full flow plus a failed call with no retry.
  - `npm test` passes 1187/1187.
- **After merge (ChatGPT):** install SQL v7 and deploy Render, with the switches **off** and no `PAPERWORLD_AB_SEED` needed yet. A real A/B needs Phase 0, activation approval, `PAPERWORLD_AB_SEED`, and then the owner's own cost approval in the card.
- **Review fixes for #358** (ChatGPT). Still disabled; no real AI call, no Suno, no activation.
  - **Acceptance rule (the owner chose the conservative one):** the new version wins **at least 3 of 4**, loses **none**, gets **no** "both insufficient", and has **at most 1 tie**. In addition, the PR 3 deterministic checks pass for every new reply, with **no regression** against the old one.
  1. **A finished A/B is not an accepted A/B.** `finalize` computes `result.accepted` and `evaluations.accepted` with the rule above (also `result.rule`, `result.deterministic`, `result.usage`). Applying a non-accepted A/B is refused (`evaluation_not_accepted`). The card shows the verdict and offers «Νέα σύγκριση» (a new random mapping and a new cost approval).
  2. **Deterministic checks on the real replies:** the runner runs `validateOutput` (PR 3) on every reply and records the result in the call slot, **hidden** from the owner until the end. `finalize` counts the new version's required failures and its regressions (a check the old reply passed and the new one failed). Both must be 0.
  3. **The settings fingerprint is recomputed before every call** (`currentSettings`): a change aborts the evaluation without any call (`settings_changed`).
     - **Served model and usage come from the SDK:** `makeCopilotGenerate` returns the `assistant.usage` events (via `usageRow`) and the session metrics.
     - `verifyUsage` requires **exactly one** usage event, served by the evaluation's model, and metrics of 1 call when known. Otherwise the slot fails (`served_model_mismatch`, `usage_unverified`, `more_than_one_model_call`) with no retry.
     - The record RPC requires the same checks again (`servedModel`, `calls=1`, the settings sha).
  4. **Closing a proposal** (reject, withdraw, reclassify) cancels its open evaluations (trigger), and a claim on a closed proposal is refused.
     - **One active call per evaluation:** a unique partial index plus `call_in_progress`.
     - **Timeout** (180 s) and **empty or failed reply:** the slot fails and the evaluation is cancelled.
     - **Storage failure after a paid call:** the runner marks the slot failed if it can; otherwise the slot stays blocked. Either way there is **never a retry**, and the owner can cancel.
  5. **A new random A/B mapping on each attempt:** `crypto.randomBytes` (no fixed seed; `PAPERWORLD_AB_SEED` is no longer needed). The database refuses a mapping already used for that proposal (`mapping_reused`); the server draws again for free.
  6. **Old/new stays hidden** until the end everywhere the owner can read:
     - the slot order is random;
     - output `created_at` is not readable (column grant);
     - the checks live in the hidden slots table;
     - **evaluation runs are hidden by a restrictive RLS policy** until their evaluation is done or cancelled;
     - the API answers only `{state, done, of}`;
     - the result and the reveal come only at `finalize`.
  7. **Approval to apply names ONE evaluation:** `paperworld_skill_apply_approve_v1(id, revision, evaluation)`; the v6 two-argument stub is dropped. That evaluation must be:
     - the latest of the proposal, done and accepted;
     - with deterministic checks of 0 failures and 0 regressions;
     - with 8 succeeded slots, each served by the model with 1 call;
     - with the right skill hash on the right side, and outputs whose hashes match their text;
     - with its **`records_sha256` (items, choices, runs, outputs, checks), frozen at finalize, recomputed unchanged**.
     - A trigger also makes a done evaluation immutable.
  8. **Real usage:** per call (served model, calls, nano-AIU; known or unknown) in the slot, and per evaluation as known calls, nano-AIU and **unknown calls counted apart, never 0**. The card shows «Χρήση: N κλήσεις με γνωστό κόστος: X nano-AIU · M κλήσεις με άγνωστη χρήση (όχι μηδέν)».
  - **SQL safety fix found by the tests:** every JSON type check now uses `is distinct from` (fail-closed when NULL), not `<>`.
  - **Tests:**
    - PostgreSQL v7 rewritten. It covers: one active call; served model, call count and settings in the record; usage totals; evaluation runs, output timestamps and checks hidden before the end; finalize acceptance; a done evaluation immutable; a tampered run refused; apply naming the right id; not accepted after a loss, "both insufficient", two ties, required failures or regressions; a reused mapping refused; an accepted 4/4; a timeout kept as unknown usage with no retry; withdraw cancelling the open A/B and closed claims; fail-closed; account cascade.
    - `tests/skill-ab-runner.test.cjs` has 13 tests (served model and usage, settings recomputation, timeout and storage, checks, hiding).
    - The mobile browser test covers a not-accepted A/B → «Νέα σύγκριση» → an accepted A/B → apply naming that evaluation, plus real or unknown usage.
    - `npm test` passes 1192/1192.


## Dave Training Engine — V1 calendar foundation (review only)
- Added pure `server/dave-training-calendar.cjs` with configurable local-date anchor, cycle length, shift labels, training flags and optional local training times. No owner-specific schedule, medical information, credentials or production data in the repository.
- Calendar preview uses civil dates in the configured time zone (Amsterdam/UTC), not elapsed hours; handles negative offsets, wraparound, daylight saving and unknown training times. This is not yet a notification scheduler or a deployed feature.
- Existing `server/director-actions.cjs` only supports weekly reminders; existing `paperworld_routines_v1` stores weekday slots. Do not pretend these represent a rotating cycle or automatically migrate/disable them.
- Next PR: owner-scoped structured configuration (anchor, day mapping, time zone, optional session time, pause and explicit exceptions), private authenticated UI and server-derived current/next day context for Dave; no parsing of arbitrary memory prose as execution authorization. Missing config must fail closed.
- Subsequent PR: extend existing scheduler/heartbeat with idempotent local-day slots and neutral notifications; preview migration of selected old weekly reminders, require owner confirmation before disabling them; no new cron, no AI calls, no retrospective spam, no private health details in notifications or Matt. Unknown reminder time must remain unscheduled.
- Subsequent PR: owner-scoped session and 24h follow-up logs, actual vs planned activity, private progress dashboard and reassessment comparison. No automatic clinical prescription changes. Keep real user data out of source, tests, public PRs and logs.
- Added seven deterministic Node tests in `tests/dave-training-calendar.test.cjs`; full CI must be checked before merge. No database changes, runtime wiring, deployment or AI spend in this PR.

## Dave Training Engine V2 — private calendar storage and direct chat
- Owner-scoped, read-only authenticated calendar row; service-side provisioning only, no browser/agent writes. RLS and explicit grants; validated bounded day configuration. No real owner details in source.
- Direct Dave chat loads current/next civil dates using trusted clock and owner JWT; no other director gets calendar data. Missing, invalid or unavailable config is explicit. Paused plans and unset times do not imply reminders.
- Existing weekly routines unchanged. Dave is instructed not to substitute weekly reminders for rotating ones. Scheduler integration, owner edit/exception UI, training logs and dashboard remain separate work.
- Added four adapter tests. CI and SQL verification pending; after merge install SQL, provision private owner configuration, deploy and verify direct chat. No live change or spend in this PR.

## 2026-12-05 — Skills Engine V2 PR 8: monitoring and rollback (DISABLED by default; no AI call; no automatic apply or rollback)
- **State before this PR:** ChatGPT merged #358 and installed SQL v7. Both activation switches are off.
- **`sql/paperworld_skill_ledger_v8.sql`** (additive, safe to re-run; install after v7). Every new RPC uses the fail-closed `paperworld_skill_proposals_enabled()`.
  - **Apply approval bound for good to one evaluation:** `paperworld_skill_proposal_details_v1.apply_evaluation_id` (FK, `on delete restrict`). `apply_approve_v1` sets it. A trigger refuses an approval without it (`skill_apply_needs_evaluation`) and any later change of the binding or undoing of the approval (`skill_apply_binding_immutable`).
  - **Checks on the stored text only:** a trigger on the A/B call slots refuses a succeeded slot whose `checks.replySha256` is not the stored output's sha256 for that side (`skill_checks_not_on_stored_reply`).
  - **Deployment and rollback history:** `paperworld_skill_observe_active_v1` (service role, advisory lock, idempotent) records `deployed` (with the previous version and hash) when the RUNNING version and hash equal an apply-approved proposal's target, and `rolled_back` (closing the rollback as `done`) when an approved rollback's target is running again.
  - **Rollback proposals:** table `paperworld_skill_rollbacks_v1` (owner-only read; one open rollback per proposal). `paperworld_skill_rollback_propose_v1` (service role) requires a deployment, the new hash still running, not already rolled back, no open rollback, and evidence in the `regression` state whose hashes match. `paperworld_skill_rollback_decide_v1` (owner) only records `rollback_approved` / `rollback_rejected` and answers with the exact target and `next: a_person_opens_a_git_revert_pr`. New history events: `rollback_proposed`, `rollback_approved`, `rollback_rejected`.
- **`server/skills/monitoring/version-monitor.cjs`** (pure): new vs previous, per model × surface, each side by its exact content hash, on the Signal Analyzer's eligible data. **Minimum sample on both sides** (20 independent requests, 10 rated, ≥50% rated, complete data, nothing missing). States: `collecting`, `improved` (the targeted reason went down and needs-work did not worsen by ≥5 points), `no_clear_change`, `regression` (needs-work +15 points or more, or the targeted reason went up). Decisions use the rounded (0.1 point) differences: the tests found that an exact +15 / +5 points was lost to floating point. The rollback evidence holds aggregates only and `causality: possible_cause_not_proven`.
- **Server:** the evolution view adds `monitoring` per skill when the latest activation is a deployment of the running hash (the reason read is fail-soft). Route `POST /skills/monitor/observe` (404 while the switch is off; origin, owner token, Crow only, secret, database flag) calls observe for the running skill files and, for a regression, only **proposes** a rollback. It never applies, decides or reverts.
- **Exact return through Git:** `scripts/skill-rollback-check.cjs <skill> <version> <sha256>` proves the revert PR's working tree has exactly the previous version and content hash (exit 0 only on a match).
- **A/B runner:** a timeout now ends the SDK session for real (`session.abort()`, `disconnect()`, `client.stop()`, once). A reply over 12 000 characters fails the slot (no truncation). The checks run on exactly the stored text and carry its `replySha256`.
- **App:** the Town Hall button shows «⚠ N πρόβλημα/προβλήματα»; the rollback card comes first, with the evidence and the exact target, and two-tap «Εγκρίνω την επιστροφή» / «Κράτα τη νέα έκδοση». The Passport shows the monitoring section and the new history labels. Cache bust `-mon`.
- **Tests:** PostgreSQL v8 section; `tests/skill-version-monitor.test.cjs` (14); A/B runner timeout and stored-reply tests; the mobile browser test `tests/browser/skills-v2-monitoring.browser.cjs` (new CI step). Golden baseline unchanged (24 cases).
- **After merge (ChatGPT):** install SQL v8 and deploy Render with the switches **off**.
- **Review fixes for #362** (ChatGPT). Still disabled; no AI call, no automatic rollback, no change to the active skills.
  1. **Per deployment epoch, not a lifetime total per hash.** The new version counts only runs from its deployment (its first real production use) on. The previous version counts only runs during its own last activation (from that activation up to the deployment). After a rollback and a new deployment of the same hash, the older runs are never reused.
  2. **Fail-closed.** The monitor decides nothing in these cases: incomplete history (`history_incomplete`), a previous activation that does not match (`history_mismatch`), incomplete runs (`runs_incomplete`), or an unknown targeted reason (`reason_unknown`). The route proposes only for a complete epoch with the reason known. The database re-checks the evidence: the same deployment (`deployedSeq`), the proposal's own reason, the minimum sample on both sides and the regression rule.
  3. **The same metric as the Proposal Engine:** the reason's **attributed** count over the comparable rated requests. Decisions use exact integers (`(cN*pR - pN*cR)*100 >= 15*cR*pR`). Rounding is used only for display. The SQL recomputes the same rule.
  4. **A rejected rollback:** 28 days of cooldown (`rollback_cooldown`), and then at least 10 new rated requests in the same epoch (`no_new_evidence`). The same evidence never comes back.
  5. **Approval only for the version that really still runs.** The deployment must still be the latest activation, and the latest real production run must still use the new hash. Otherwise the proposal becomes `superseded` (`rollback_stale`, history `rollback_superseded`). A trigger makes the evidence, the identity and the epoch immutable and allows only forward status moves.
  6. **Loaded vs used.** The server manifest is recorded only as `loaded` ("not proof of use"). `deployed` and `rolled_back` are recorded only from a real succeeded production run (engine on) that used exactly that version and hash after the approval. Their time is that run's time, which starts the epoch. Evaluation, failed and engine-off runs never count.
  7. **Cadence.** The Town Hall observes again whenever it is used after 10 minutes, and every 10 minutes while open. This is shared by all room instances. The server refuses more than one observation per owner per 10 minutes (`too_soon`). No AI is involved.
  8. **SDK cleanup race.** Each resource (session, client) is closed once **whenever it exists**. An abort during the client factory, `start()` or `createSession` no longer skips the later cleanup, and a client created after an abort is never started. New tests cover all three moments; the old code fails them.
- **Review round 2 for #362:**
  - **Automatic baseline from real production runs.** `paperworld_skill_observe_active_v1` now first records each active skill's **baseline**, once, while the skill has no activation (baseline / deployed / rolled_back) yet. It uses the version of the latest succeeded production run (engine on) **before** any approved application. The baseline starts at the first run of that exact hash after the last run of any other hash. It is never the approved new version, and a manifest without a real run records nothing. Without this, a first deployment would have had no previous epoch and the monitor would have stayed at `history_incomplete`.
  - **Full-cycle regression tests:**
    - PostgreSQL: the baseline from real runs, its start after another hash, no baseline from the manifest alone, once only and not again after a rollback, then `baseline → deployed (previous = baseline) → rolled_back`.
    - JS: the real view and the real observe route go through baseline → first deployment (previous epoch = the baseline) → collecting → regression → one rollback proposal with that epoch's evidence → rolled back → nothing more.
  - **CI:** the PR had a merge conflict with main (PROJECT_NOTES only), so GitHub did not start the `pull_request` checks. I merged main and kept both sections.
  - **Tests:** the PostgreSQL v8 section was rewritten. `tests/skill-version-monitor.test.cjs` now has 18 tests (epochs, fail-closed, attributed metric, exact boundaries including the floating-point trap, cadence, Passport texts). The A/B runner has a new startup/createSession abort test. The mobile browser test covers the cadence and a stale proposal. Golden baseline unchanged.

## Dave Training Engine V3 — opt-in rotating notifications
- Reuses the existing paperworld-push minute cron by wrapping its existing wakeup (no new cron or model calls). Migration refuses unexpected cron drift; stage failure cannot suppress existing push. No automatic activation, no real owner data in Git.
- Private owner calendar + reminder settings; configurable lead minutes (proposed default 30), local civil-day arithmetic, DST via PostgreSQL, bounded 15-minute catch-up, activation cutoff, no guessed times, paused plans skipped. One immutable slot per owner and session local date; message and slot atomic. Existing Web Push delivery is at-most-once, not guaranteed device receipt.
- Neutral notification envelope in owner's Matt thread, no schedule labels or medical details exposed. Delivery opens Matt as in existing push implementation; no AI request. Owner-only reads and service-only staging/writes.
- Existing weekly routines are unchanged by this PR. After SQL verification and owner confirmation, pause only selected legacy training routines and enable the new settings atomically; preserve unrelated routines. Unknown session times require owner confirmation before an alert can be scheduled. No retroactive notification spam.
- Added isolated PostgreSQL tests for opt-in, RLS, DST, wraparound, missing time, midnight lead, deduplication, pause, activation cutoff, cron preservation and failure isolation. CI pending. No new Render code/deploy needed for this SQL-only change.

## Dave Training Engine V4 — private Training Log
- Owner-entered one session row per Amsterdam local day, status completed/partial/skipped, up to 24 actual exercise rows (side, sets, reps OR timed holds, kg, RPE), pain before/after/next day, next-day swelling and notes. Unknown remains null, no generated completions. No real owner data in Git.
- RLS owner-only access, limited insert/update grants, database validation, server-owned update timestamp; authenticated REST read/insert or optimistic update by timestamp. UI uses explicit save and no local health-data cache. Wellbeing project only; edit a saved session to add next-day response. Different weights/reps can be separate exercise rows. No AI needed for entry.
- Direct Dave chat reads up to seven recent owner-reported records when calendar configured, capped at whole rows, and actual reminder settings; distinguishes enabled from delivered and absence from skipped. No automatic clinical prescription changes or chat-driven writes. Only Dave's golden baseline changed for intended reminder wording (old hash reproduced before update).
- Added synthetic Node and PostgreSQL tests, wired SQL CI. Dashboard/charting, deletion UI, calendar exceptions and chat-assisted draft confirmation remain follow-up. No live database migration or deploy in this PR. After approval install SQL and deploy Render; test logged-in mobile form and chat. Existing V3 scheduling is unchanged.


## Dave Training Engine V5 — private dashboard and strength assessments
- One Wellbeing-only Training & Recovery center: current civil cycle and next planned session, reminder settings, upcoming days, actual 30-day log status counts, pain before/after/next day and per-exercise/side maximum recorded load. Missing data stays missing; no adherence claims from absent logs. Dashboard and server share the same pure calendar module.
- Owner-entered bilateral isometric peak strength in N, dated muscle/method, optional clinician target and protocol notes. RLS with explicit owner-only grants; no seed data in Git. Latest values, LSI and earliest available comparison by method; only VALD category gets a conditional change figure, never automatic clinical targets. Same method label alone is not proof of same protocol. Baseline to be provisioned privately from owner-approved report after migration, not generated from chat.
- Approved private rehabilitation notes rendered as text (no HTML/model instruction execution). Dave direct chat reads up to 12 recent strength rows along with actual log/reminder context. Other directors do not receive this data. No additional model calls or background jobs.
- Keep form mounted across incidental workspace repaints; discard on close/navigation/account changes. Owner-session-bound writes, explicit save, optimistic corrections, no silent write retries or persistent browser health cache.
- Added deterministic Node tests, synthetic PostgreSQL RLS integration and offline phone browser test; syntax checks and four pure dashboard tests passed in author-side check, full CI pending. Existing golden unconfigured prompt unchanged. After merge install `sql/paperworld_dave_strength_v1.sql`, seed verified baseline privately, deploy Render and verify actual UI. Chat-assisted draft/review, calendar exceptions and exact unset training times remain separate follow-up; no AI-driven writes.


## Dave Training Engine V6 — owner-confirmed conversational log
- Dave can prepare one strict training draft from reported actual exercise/session results, not planned activity; ask for missing required details and preserve unknown optional values. Dates validated against Amsterdam local date. Only direct Dave chat parses this action. Mixed automatic actions suppressed; invalid drafts do not write. No extra model turn, schema, cron or credits beyond the existing chat turn.
- Full text-only mobile confirmation dialog with separate cancel and approve. New entry checks exact date and refuses existing sessions; concurrent insert protected by existing primary key. Next-day follow-up checks a saved non-skipped session, presents old/new values and PATCHes only explicitly reported pain/swelling using the exact revision. Account and active chat checked before and after confirmation; no silent retry. Other corrections remain in manual Training Log. Success reported only after verified storage response. Drafts are ephemeral; chat history does not replay them.
- Updated only Dave's intended golden prompt after reproducing prior hash. Added five synthetic validation/authorization tests and extended offline mobile browser test with real modal cancellation and save. Syntax and five synthetic tests checked; full CI pending. After merge deploy Render and verify live owner chat; no DB migration needed.

## 2026-12-01 — Luna 2.0, L1: Listening Mirror inventory generator + drift test (offline; nothing activated)
- **Roadmap approved** (Luna 2.0, 17 PRs + the L0 safety PR). Only L1 in this PR: no schedule, no workflow added, no prompt change, no AI call, no cost. Crow stays the only active Skills pilot.
- **`server/project-knowledge/listening-inventory.cjs`** (pure; reads a LOCAL checkout only): `buildInventory({concerts:{dir,sha}, friends?:{dir,sha}})` describes the app's structure:
  - views/tabs (`panel-*`, `nav-*`, with the owner-facing labels Mirror, Realm, Live, Self, Archive, Tonight; an unknown tab stays unlabelled);
  - Settings (button, field ids);
  - modules and their relative imports;
  - workflows (name, triggers, schedules, permissions, secret NAMES);
  - data files (top-level and `meta` KEYS and timestamp field names; a map keyed by data, more than 40 keys or non-field names, keeps only its count; unreadable JSON = `parseError`);
  - external hosts (client vs scripts; tests and XML namespaces excluded);
  - Android parts;
  - the `.paperworld/project.json` trusted-verify contract (concerts only; Friends Edition has none: monitoring only).
  - **Privacy:** never a data value, a secret value, a user name, a count or a timestamp value.
- **`diffInventory(old,new)`:** drift as `{repo, area, change: added|removed|changed, id}`, sorted. New commit SHAs alone are not drift.
- **`scripts/listening-inventory.cjs build|check`:** `--concerts <dir> --concerts-sha <40hex> [--friends <dir> --friends-sha <40hex>]`. `check` exits 0 (no drift), 1 (drift listed: "Luna's knowledge is out of date") or 2 (bad input). The SHA is required: the inventory is always tied to a commit. It never fetches; the caller provides the checkouts. The automatic live check comes with L2 (Actions, approved separately).
- **`server/project-knowledge/listening-mirror.inventory.json`:** generated from concerts `dbeee9f5fc1e` and listening-mirror-friends `08bd68d8af68`. It has 5 tabs, Settings, 56 modules, 25 workflows and 24 data files (concerts), and 2 views, 14 workflows and 20 data files (Friends). It is not read by any prompt yet; that is L11, with the approved, separately reviewed golden refresh of Luna's 6 cases.
- **Tests:** `tests/listening-inventory.test.cjs` (8) on synthetic fixtures (`tests/fixtures/listening-inventory/`). They cover extraction, no value leaks, determinism, drift (new tab, schedule, workflow, data file or key, host, module, Android), the CLI exit codes, the workflow reader shapes, the invariants of the stored inventory, and no network/process/AI in the generator.
- `npm test` passes 1241/1241. Golden baseline unchanged (24 cases).
- **Review fixes for #366** (independent review). Still offline: no prompt change, no schedule, no activation.
  1. **Source provenance (CLI only; the pure generator stays usable with synthetic fixtures).** Before reading, `scripts/listening-inventory.cjs` proves each checkout with read-only git queries (`rev-parse`, `config --get`, `status`; any other git command is refused):
     - the directory is the repository root;
     - `HEAD` is exactly the given SHA;
     - `remote.origin.url` is `github.com/<owner>/<repo>` of the expected repository (https or ssh form; look-alike hosts refused);
     - the work tree is clean: no modified, staged, untracked or ignored file, except `node_modules/` and `.source/`, which are never read.
     - Otherwise the CLI stops with exit 2 (`unproven_checkout: <repo>: <reason>`).
  2. **Privacy by allowlist.** A reviewed per-repository, per-file schema allowlist (`server/project-knowledge/listening-data-schema.cjs`) replaces the 40-key heuristic. A field name is written only when it is listed for that exact repository and file. Unknown keys of a known file are only counted (`unknownKeyCount`, `unknownMetaKeyCount`). Unknown files keep only their shape (`schema: unknown`), whatever their size, so a small map keyed by names never leaks. Symlinks are never followed.
  3. **Incomplete is never empty.** Every read problem is recorded in `issues` and sets `complete:false`. That covers missing required files or folders (`index.html`, `js/app.js`, `.paperworld/project.json` for concerts; `js`, `data`, `.github/workflows`, `scripts`), unreadable files, symlinks, non-files, invalid JSON and an invalid contract.
     - `diffInventory` returns `{valid:false}` when either side is incomplete or of another schema.
     - `check` exits 2 (no result, never "no drift") on an incomplete current or stored inventory.
     - `build` refuses to write an incomplete one.
  - The workflow reader is documented and named as a LIMITED inventory parser: `declaredPermissions` holds top-level only, and it is not a permission or security validator (tested).
  - Inventory schema is now `paperworld-listening-inventory-v2`, regenerated through the proven CLI. It is complete, with no issues; every data file is known, with no unknown keys.
  - `tests/listening-inventory.test.cjs` now has 12 tests. New ones cover real local git checkouts for provenance (wrong HEAD, wrong origin, sub-folder, not git, modified/untracked/staged/ignored files, `node_modules` allowed), small data-keyed maps (known and unknown files), per-repo allowlist, symlinked files and folders, incomplete inventories in diff and CLI, and read-only git usage.

## 2026-12-01 — Luna 2.0, L2: Data Health Monitor (manual workflow only; nothing activated)
- **Scope:** deterministic data health for Listening Mirror and Friends Edition. No AI call, no prompt change, no schedule, no notification, no new secret, no cost.
- **`server/project-knowledge/listening-health.cjs`** (pure): `evaluateHealth({now, inventory, files, runs, drift, previous?})` returns checks with five states.
  - **States:**
    - `ok`: checked and fine.
    - `warning`: partly degraded, or one failed run.
    - `fail`: a verified failure, e.g. two consecutive failed runs, a FAILED run status, an empty profile or catalog, or most lookups failed.
    - `stale`: data or a schedule older than two of its own intervals.
    - `unknown`: not checked. A read problem is always `unknown`, never `fail`.
  - **Every check has evidence made of safe aggregates only:** counts, booleans, ISO times, workflow paths and fixed reason codes. `safeEvidence` enforces this and fails closed. Names, artists, venues, notes, users, tokens and raw output are refused.
  - **Freshness** is measured against the workflows' own crons, from the L1 inventory. The longest weekly gap is used, taking the union when two workflows feed one file (discovery: 12 h). Old data while the producer ran successfully recently is a `warning` ("nothing new committed"), not `stale`.
  - **Actions:** scheduled workflows plus data writers on push, judged from their recent `main` runs. Runs still in progress are not judged. A schedule under 1 hour (GitHub delays these) is a `warning` until a whole day passes without any run, then `stale`.
  - **Other checks:**
    - discovery run report (crawl and festival counts; an unknown status value becomes `OTHER`);
    - Last.fm/Self profile and history backfill;
    - TicketSwap: a paused budget is a warning, not a failure;
    - official offers: providers backing off are counted, not named;
    - setlists and warm-up setlists;
    - duplicates and completeness (duplicate ids, duplicate events over 2%, missing required fields, a declared total that does not match);
    - Friends coverage (empty catalog, a country without events, feed error as a boolean, audit vs catalog, an optional drop over 20% against a previous report);
    - L1 inventory drift.
- **`scripts/listening-health.cjs`** (collector):
  - It proves the two checkouts first (the L1 provenance) and reads data files without following symlinks.
  - It GETs recent runs from `api.github.com` only, with redirects refused and an optional read-only token.
  - It computes L1 drift against the stored inventory.
  - It writes the report and an optional Markdown summary. An unproven checkout makes its checks `unknown`; the report is still written.
- **`.github/workflows/luna-data-health.yml`:**
  - `workflow_dispatch` only, `permissions: contents: read`, the default `github.token` (no new secret);
  - fresh checkouts of both public repos with `persist-credentials: false`;
  - the report uploaded as an artifact for 7 days, aggregates only.
- **L1 follow-up:** a symlinked folder anywhere on a path (e.g. `.github`, `js`, or a folder inside `scripts/`) is reported once at that folder and nothing below it is read. The reader checks every path component.
- **First real run (local, 1 Dec 2026):** 31 ok, 2 warnings, 0 fail, 0 stale, 0 unknown.
  - `enrich-concert-schedules` declares a run every 30 minutes but actually runs about 3 times a day (latest scheduled runs 10:37 and 23:42 UTC).
  - `identity.meta.artistCountsComplete` is false.
- **Tests:** `tests/listening-health.test.cjs` (15) covers every check and every state with synthetic data:
  - cron gaps (unions, weekends, unsupported rules);
  - unreadable sources as unknown;
  - privacy (no names in reports, unsafe evidence refused);
  - the collector on real local git checkouts with a fake API (GET only, PR runs ignored, unproven checkout unknown);
  - API errors as unknown with a code, redirects refused;
  - the workflow is manual, read-only and has no secrets.
  - `tests/listening-inventory.test.cjs` has a new symlinked-folder test.
- `npm test` passes 1266/1266. Golden baseline unchanged (24 cases).
- **Review fixes for #368** (independent review). Still manual-only; no new permission, secret, AI call or schedule.
  1. **Schedules are judged on scheduled runs only.** Each scheduled producer now has two separate checks.
     - `.schedule` uses `event: schedule` runs only. A manual or push success never proves the schedule.
     - `.runs` covers any event.
     - Consecutive scheduled failures are reported as `fail` **before** any staleness, so a late schedule never hides them.
     - No scheduled runs at all is `stale` (`no_scheduled_runs`).
  2. **An explicit registry of data producers** (`PRODUCERS`, reviewed, frozen) replaces inference from workflow permissions.
     - `refresh-official-tickets.yml` (top-level `contents: read`, job-level write) is now watched.
     - Build and test workflows are not producers.
     - A registered producer missing from the app is `unknown` (`producer_not_in_inventory`), not skipped.
  3. **Malformed data is `unknown`** (`malformed_data` with `metadata_missing`, `wrong_type`, `timestamp_missing`, `timestamp_invalid` or `timestamp_in_future`), never a crash or a false `ok`.
     - Strict readers check counts, booleans, objects and arrays.
     - Times must be ISO-8601 with a zone or epoch milliseconds, after 2000 and not in the future. A budget pause may be in the future.
     - Impossible relations (errors over checked, missing days over total) are refused.
     - Malformed run rows are dropped.
  4. **Evidence:**
     - Verified findings keep `latestRunId`, `latestHeadSha`, `latestAt` and `latestEvent`.
     - The evidence is a strict ALLOWLIST of field names, each with its own validator or enum. Workflow paths must be registered producers, SHAs 40 hex, run ids positive integers, read problems and drift areas fixed lists. Anything else is refused, fail-closed.
  5. **Friends coverage history** is `coverageHistory: not_tested` unless a trusted previous snapshot is given. The collector never passes one; L4 will.
  6. **Schedules from the stored inventory are unverified:**
     - the report says `scheduleSource: stored_inventory` and each check says `scheduleVerified: false`;
     - freshness and schedule checks are `unknown` (`schedule_not_verified`), with the facts still shown;
     - run outcomes are still judged.
  - The CLI prints `health_failed: <code>` and exits 2 on an unexpected error. This surfaced a path-length bug in the workflow validator, which failed closed and is now fixed.
  - Report schema is now `paperworld-listening-health-v2`. Tests: `tests/listening-health.test.cjs` has 18, with regression tests for all six points, including an incomplete current inventory falling back to the stored one. `npm test` passes 1269/1269. Golden baseline unchanged (24 cases).

## 2026-12-01 — Luna 2.0, L3: Production Application Inspector (manual workflow only; read-only)
- **Scope:** Playwright inspection of the live Listening Mirror (`https://mr-tanq.github.io/concerts/`) and Friends Edition, on a Pixel 7 and a 1280×800 desktop. No AI call, no prompt change, no schedule, no new secret, no write to the apps, no cost.
- **Network policy** (`server/project-knowledge/inspector-policy.cjs`, pure, default deny):
  - Every browser request is decided before it is sent: exact host, path prefix, method (GET/HEAD only) and resource type. The app may use only its own base path on its Pages host. Fonts and listed image CDNs are images or fonts only.
  - Always denied: auth and write endpoints (GitHub API, github.com, Spotify, Supabase, even with GET), other methods, WebSockets, service workers, unknown hosts, other paths, redirects to anything not allowed.
  - **Redirects are followed by the Inspector, hop by hop, each hop decided; the browser never receives a 3xx.** The first version handed 3xx responses to the browser; the browser test showed the browser then requested the redirect target **outside** the policy. Fixed, and guarded by a bypass detector: every http(s) request the browser issues must have been decided, otherwise `inspector_error: policy_bypass_detected`.
- **Inspector** (`scripts/luna-inspector.cjs`):
  - **Clean context:** no credentials, storage or permissions; service workers blocked by the context and `register()` refused in the page; WebSockets answered locally and closed (never connected); popups closed; dialogs dismissed.
  - **Read-only clicks only:** tab buttons from the L1 inventory, the Settings button, Escape or the listed close button (`#set-close`). Nothing is typed, filled or saved.
  - **Measures** load, each view (shown, empty, stuck loading state, horizontal overflow, broken images among ALLOWED images), Settings open/close, Back, page errors and console errors. Console errors caused by the Inspector's own blocking are counted separately, not blamed on the app. Visible buttons are inventoried as counts only.
  - **Never keeps** a screenshot, page text, label, URL or console text.
- **Judging** (`server/project-knowledge/inspector-checks.cjs`):
  - **Statuses:** `pass`, `fail` (confirmed by a SECOND fresh run), `not_tested` (unreachable, behind onboarding, a failure not confirmed), `blocked` (stopped by the policy), `inspector_error` (the Inspector's own problem, never counted against the app).
  - A first-run failure that passes on re-check is `pass` (`passed_on_recheck`, `firstAttempt: fail`).
  - Evidence is a strict per-field allowlist.
- **Deployed vs latest main:** proven only by the newest GitHub Pages deployment whose latest status is `success` (deployments API, GET). Live-file vs main-blob content comparison is reported but proves no commit. Otherwise `deployment.<repo>` is `not_tested: deployed_version_unknown`.
- **One report contract with L2** (`luna-report-contract.cjs`):
  - every report has `kind` (`data_health` | `app_inspection`);
  - every check has its own `status` plus a shared `state` (ok/warning/fail/stale/unknown) from a fixed table, where anything unverified is `unknown`;
  - `validateReport` fails closed. L2 now also emits `kind` and `state` (additive).
- **`.github/workflows/luna-app-inspector.yml`:** `workflow_dispatch` only, `contents: read`, default token, fresh public checkouts without persisted credentials, Playwright 1.49.1 Chromium only. Artifact: JSON report only (no screenshots or traces), 7 days.
- **Local run (1 Dec 2026):** the deployments API proved the deployed commit equals the latest main for both repos (`dbeee9f5`, `08bd68d8`). `github.io` is not reachable from this sandbox, so the page checks are `not_tested: site_unreachable`, as designed. The real inspection runs in Actions.
- **Tests:**
  - `tests/luna-inspector.test.cjs` (9): the policy table, every status, double confirmation, deployment proof, evidence allowlist, the contract for L2 and L3, inventory views, read-only clicks only, the workflow.
  - `tests/browser/luna-inspector.browser.cjs` (new CI step): synthetic apps served by a recording transport. It proves that GitHub API PUT/GET, Spotify, Supabase, POST, `sendBeacon`, WebSocket, service worker, unknown hosts, other paths, an unapproved redirect and the Settings "Connect" button never reach the transport, and that no request bypassed the policy. It also covers confirmed failures, a non-repeating failure, an onboarding-blocked app, browser unavailable and an unreachable site.
- `npm test` passes 1278/1278. Golden baseline unchanged (24 cases).
- **Review fixes (PR #369, same branch):**
  1. **Network isolation, request-level.** The route handler marks every `Request` object FIRST (before any early return); the bypass detector compares the browser's Request objects with the marked ones (by object, never by URL). Browser-level guards close egress outside Playwright routing: all browser traffic goes to a closed local proxy port (`--proxy-server=127.0.0.1:9`, loopback included), no DNS by the browser (`--host-resolver-rules`), no direct WebRTC UDP (`--force-webrtc-ip-handling-policy`), and `RTCPeerConnection` is refused in every frame (`blockedRtc`). Real network tests with local TCP/UDP sinks: preconnect, DNS prefetch, prefetch, preload, speculation rules, iframe, worker, keepalive, EventSource, beacon and WebRTC reach nothing; a control run without guards shows WebRTC UDP does leak (so the sink would see it); a 3xx handed to the browser is caught by the detector. **Stated limits:** requests made by the browser process itself outside any page (updates, safe-browsing) are not page requests and are invisible to Playwright; they go to the same closed proxy port. Preconnect sockets in headless Chromium were not observed at all; they would also hit the closed port.
  2. **Double confirmation:** the re-check must fail the SAME check for the SAME reason with comparable evidence (same view, same HTTP status, …). A different reason → `not_tested: failure_reason_changed`; different evidence → `evidence_not_comparable`. An `inspector_error` (crash, policy bypass) or `blocked` in the re-check is always shown, never hidden behind the first result.
  3. **Navigation by each app's real conventions** (`inspector-conventions.cjs`, read from the apps' code). Listening Mirror: `setActiveTab` → `#panel-X.active` + `#nav-X[aria-current=page]`, history state without a hash, starting on the Live tab. Friends Edition: `go()` → `location.hash` + `#nav-X.active`, content in `#app` (`#listing`, `#archive-list`), onboarding hides `.bottom-nav`.
  4. **A click alone is never success:** the view must be active by the app's own markers (`view_not_opened`) and its own content present in its own container (`view_content_missing`), never the whole document. Friends behind its onboarding (always, in a clean browser): `onboarding` rendered is checked; tabs, Settings and Back are `not_tested: onboarding_required`.
  5. **Blocked dependencies:** a view that is not opened, empty or stuck loading, a Settings that does not open, or page/console errors, after the Inspector blocked a request the app needed (document, script, style, fetch/XHR, …) → `blocked: dependency_blocked`, never `fail`. Images partly blocked → `blocked`. A new `coverage` check per run: `full_coverage` only when every view, Settings and Back were tested; otherwise `not_tested: partial_coverage`.
  6. **Strict contract per kind:** exact envelope and check keys; areas, id patterns and repos per kind; evidence only from the kind's own allowlist with its validators; limits (400 checks, 40 evidence keys, 120-char strings, 20-item arrays, 512 KB); `sources` with an exact schema per kind (repository and URL fixed per app, SHAs or null) and provenance rules, cross-checked with the `deployment.*` checks.
  7. **Deployment provenance:** the deployed commit is read BEFORE and AFTER each app's browser runs. Changed → `deployment_changed_during_inspection`; a newer deployment still in progress → `deployment_in_progress`; differs from main → `deployed_differs_from_main`; differs from the inventory the views came from → `deployed_differs_from_inventory`; live content differs → `content_differs_from_main`. All are `not_tested` (state unknown); `pass` only when everything agrees. `sources.<app>.inspectedSha` is set only when the deployment was proven and stable.
  - Tests: `tests/luna-inspector.test.cjs` 11 tests; browser test 12 scenarios (all synthetic, real Chromium). `npm test` 1280/1280. Local CLI run: report valid; deployments API rate-limited in this sandbox → `deployments_unreadable`, inspected version unknown (as designed).
- **Final review fixes (PR #369):**
  1. **Network safety is always judged.** The `network` check is emitted even when the load fails (HTTP error, timeout, unreachable) and after an Inspector crash (the requests issued before it are still compared with the policy). A `policy_bypass_detected` can no longer be hidden by an early return, including when only the re-check saw it.
  2. **Inspected version.** `inspectedSha` is set only when the deployment was proven before and after, did not change, had no newer deployment in progress (`deploymentPending: false`), and the live content did not contradict it (`contentMatchesMain` not `false`). The contract enforces the same rule; `sources` now carries `deploymentPending` and `contentMatchesMain`, cross-checked with the `deployment.*` check.
  3. **Reason codes are fixed lists per kind** (`REASONS` in `listening-health.cjs` and `inspector-checks.cjs`). The producers refuse any other code, and so does the contract. An L2 reason in an L3 report, or the reverse, is rejected. `firstReason` / `recheckReason` evidence must come from the L3 list too.
  - Tests: 14 unit tests, browser test (+ a failed load still reports network). `npm test` 1283/1283.

## 2026-12-02 — Luna 2.0, L4: Storage & History (additive SQL + Edge Function; nothing activated)
- **Scope:** history of the L2/L3 reports in Supabase, with findings and their transitions. No cron, no notification, no Developer assignment, no AI call, no new secret, no cost. Ingestion runs only when the owner calls the function.
- **First real runs on main (`fa24dad`, before L4):** both workflows succeeded. Inspector: no app `fail`, no `inspector_error`, deployments proven; 12 `not_tested` are Friends behind its onboarding (expected); 2 `blocked` come from the Inspector's own policy, not from the app. Health: 2 `warning` (likely the known ones: enrich schedule less often than declared, `artistCountsComplete=false`) and 2 `stale`; their check ids are in the artifact (not downloadable from the sandbox).
- **`sql/paperworld_luna_health_v1.sql`** (additive; `create … if not exists`, no drop/alter of other tables). Tables:
  - `paperworld_luna_inspections_v1`: one row per verified report, with its run attempt and artifact provenance (artifact id, upload time, sha256, GitHub digest verified or not).
  - `paperworld_luna_checks_v1`: the ARTIFACT's checks as reported, each with `finding_use` and the reason when it may not move a finding.
  - `paperworld_luna_derived_checks_v1`: checks the database derives, kept apart from the artifact's checks. The inspection keeps the artifact `summary` as reported and a separate `derived_summary`.
  - `paperworld_luna_findings_v1`: identity = sha256(kind|check id|**reason**); `check_key` = sha256(kind|check id) groups the causes of one check, and `is_current_cause` marks the latest one.
  - `paperworld_luna_finding_transitions_v1` (status changes) and `paperworld_luna_cause_changes_v1` (from which cause to which).
  - `paperworld_luna_snapshots_v1`: Friends coverage, with `baseline_events`.
  - `paperworld_luna_watermarks_v1`: the newest applied report per kind.
  - `paperworld_luna_ingest_gate_v1`: rate limit.
- **RLS owner only:** `authenticated` may SELECT only its own rows (the gate table: nothing); no insert/update/delete. `anon` and `public` have nothing. Every SECURITY DEFINER function runs with an **empty `search_path`** and fully qualified names.
- **`paperworld_luna_ingest_v1(owner, meta, report)`**, `service_role` only. Strict validation:
  - meta: exact keys, no nulls, exact types (integers, booleans, ISO times), sizes, repository `mr-tanq/paperworld`, branch `main`, event `workflow_dispatch`, workflow ↔ kind ↔ schema;
  - times: artifact uploaded inside the run attempt (±2 min); report generated inside the attempt and before its artifact; not in the future; not older than 8 days;
  - report: exact top-level keys, no nulls, typed check fields, id/area/repo/reason patterns per kind, unique check ids, ≤400 checks, status → state table, and the **summary equal to the counts of the checks**.
- **Idempotent:** same run attempt and same digest → `duplicate`. Same run attempt with another digest → `luna_run_conflict`. Same digest under another run → `duplicate`.
- **Order:** a report older than the kind's **watermark** is stored (`stored_not_applied`) and changes nothing. The watermark is never removed by retention, so deleting old reports cannot bring back an older state.
- **Findings:**
  - `fail`/`warning`/`stale` opens the finding of that cause (or turns `resolved` into `regressed`). `unknown` never opens or closes anything. `acknowledged`/`in_progress` are kept while the problem persists.
  - A **different reason** for the same check is a different finding. The earlier cause stays as it is (not proven fixed), is no longer current, and the change is logged.
  - A trusted `ok` resolves every open cause of the check.
- **App inspection trust (per app + viewport):**
  - Nothing in the viewport opens or closes app findings when: the inspected version is unproven (`inspectedSha` null), the network policy was bypassed (`policy_bypass_detected`) or not judged, or there was an `inspector_error` in the viewport.
  - `passed_on_recheck` resolves nothing.
  - A pass resolves only when the app's deployment is **fully verified in that report** (`deployment.<app>` = pass: deployed = latest main = inventory); otherwise `deployment_unverified`.
  - Coverage is compared by **identity**: a finding keeps the ids of the checks the viewport actually tested (pass or fail) when the problem was last seen. A pass resolves only if the viewport tested at least all of them (`partial_coverage` otherwise). The same number of other checks does not count.
- **Owner triage:** `paperworld_luna_set_finding_status_v1(finding, status)`, only `acknowledged`/`in_progress`, only own rows, never on a resolved finding. Every change is logged as a transition.
- **Friends coverage:** each trusted snapshot is linked to the previous one. During a drop the **baseline from before the drop is held**: 100 → 70 → 70 stays `dropped` until events reach 80% of 100 (`recovered`). A gap over 14 days restarts the comparison, except while a drop is open. Derived check `friends.coverage_history`: `warning: coverage_dropped`, or `ok: coverage_stable` / `coverage_recovered`.
- **Retention (free plan, 500 MB), at every ingestion:** reports and checks 120 days, at most 1000 reports and at most 48 MiB of report bytes per owner (newest kept); resolved findings 365 days; transitions, cause changes and snapshots 400 days; watermarks are kept.
- **Rate limit:** `paperworld_luna_begin_ingest_v1(owner)`, `service_role` only: one ingestion per owner per 60 s, at most 12 per hour. It also returns the run attempts already stored in the last 8 days.
- **Edge Function `supabase/functions/paperworld-luna-health/`** (`index.mjs`, `zip.mjs`, `contract.mjs`):
  - **Owner authorization (server side, fail closed):** the existing `PAPERWORLD_OWNER_ID` is **required** for the function (missing or invalid → 503, nothing contacted). The verified Supabase session (`/auth/v1/user`) must be that user (otherwise 403). A signed-in session alone never authorizes use of the shared GitHub token.
  - **Order of a call:** POST `{action:'ingest'}` → owner → rate-limit gate (before any GitHub request) → for each approved workflow, the last 5 successful `workflow_dispatch` runs on main.
  - **Run attempt:** the run AND its exact attempt (`/actions/runs/{id}/attempts/{n}`) must match the workflow id/path, this repository by name and id (no fork), completed/success, and the same commit. The commit must be on main.
  - **Artifact:** exactly one unexpired artifact with the approved name, **created during that attempt** (artifacts of earlier attempts do not count), of the same run, commit, branch and repository ids.
  - **Download:** the redirect must go to GitHub storage, with no credentials sent there. The body is **streamed with a 1 MiB cap**. When GitHub gives an artifact digest, the downloaded bytes must match it.
  - **ZIP and report:** exactly one approved file, ≤512 KiB. Then the SAME shared contract as the producers, the workflow's kind, and generated inside the attempt and before the artifact.
  - **Bounded:** ONE 45 s deadline for everything (session check, database RPCs, GitHub, downloads); each workflow gets a fair share of what is left; runs that no longer fit are `deferred`; at most 50 GitHub requests. Run attempts already stored are skipped (`already_stored`) BEFORE any GitHub or download request, so old runs cannot starve newer ones. No database write after the deadline.
  - **Access:** GitHub is GET only. The only POSTs are the two database RPCs. Results carry codes only.
  - `contract.mjs` is GENERATED from `server/project-knowledge/` by `scripts/build-luna-contract-bundle.cjs` (byte-for-byte copies in a module registry). The test fails if it is out of date.
- **Deploy prerequisites (for ChatGPT, after approval and merge):**
  1. Apply `sql/paperworld_luna_health_v1.sql`.
  2. Deploy the 3 files `index.mjs`, `zip.mjs`, `contract.mjs` as `paperworld-luna-health`.
  3. Set the existing `PAPERWORLD_OWNER_ID` (the owner's auth user id) for this function: **required**; without it the function refuses every request.
  4. The function reuses the existing `GITHUB_COPILOT_USER_TOKEN` for GitHub reads only. It must be able to read Actions runs, run attempts, artifacts and contents of `mr-tanq/paperworld`.
  - Nothing calls it automatically.
- **Tests:**
  - `tests/sql/paperworld-luna-health.sql` (CI step, PostgreSQL 17, 14 sections): validation (nulls, types, attempt/artifact times, summary, duplicates), unknown never closes, untrusted viewports, coverage by check identity, deployment required for resolution, cause changes, held baseline and recovery, owner RLS and triage, watermark after retention, byte budget, rate limit and the list of stored runs, empty `search_path`.
  - `tests/luna-health-ingest.test.cjs` (14, synthetic GitHub/storage/database with real ZIP bytes): bundle current, exact provenance, required owner, the rate limit before GitHub, skipped stored runs (no starvation), one deadline with fair shares and RPCs inside it, run and attempt identity, artifact provenance (attempt window, digest, expiry, fork, streamed cap), report, ordering, no AI/notification/write.
  - Mutation checks: each fix was disabled in turn (12 in SQL, 12 in the function), and the tests failed every time.

## 2026-12-02 — Luna 2.0, L5: Luna Dashboard (frontend only; nothing activated)
- Where: the Listening Mirror project room (`workshop`), owner only — `js/luna-dashboard.js`, mounted by `renderLunaCenter()` in `js/workspace.js`, removed on close / owner change.
- Data: only the L4 Supabase tables via owner RLS (`lunaHealth()` in `js/cloud.js`, every query `owner_id=eq.<owner>` with a limit). No mock data in the app; the synthetic fixture lives in `tests/fixtures/luna-dashboard/` only.
- Shows: overall status per app (Listening Mirror / Friends Edition), every tab on mobile and desktop, Data Health per area, open findings by severity with reason, evidence and dates, each finding status separately (regressed, open, in_progress, acknowledged, resolved), inspection + transition + cause history, Friends coverage history, last verified version (inspected = latest main = inventory).
- Rule: only a check that may open/resolve a finding can be success or failure. not_tested, blocked, unknown, Inspector errors and unconfirmed results are a separate "Inspector limits" section, drawn dashed; partial coverage is never "ok".
- Empty state before the first real report: no status chips at all.
- Manual sync button → `paperworld-luna-health` (`{action:'ingest'}`); the server's limit (1/min, 12/h) is authoritative, the button also cools down 60 s. 429/503/403 shown plainly.
- Triage: acknowledged / in_progress through the existing owner RPC only.
- Tests: `tests/luna-dashboard.test.cjs` (model + cloud client, fake fetch), `tests/browser/luna-dashboard.browser.cjs` (Pixel 7 + 1366×900; empty, populated, rate-limited sync, reload, failed load, signed out; no overflow; no cloud request).
- Not done (by design): no cron, AI, notifications or automatic Developer tasks.
- Review fixes (same PR #371):
  1. Pagination: every read uses a total order + `limit/offset` pages until an EMPTY page (robust to the server's max-rows cap), bounded per table; hitting the bound = incomplete. Loaded checks must equal `checks_count` (and derived checks `derived_summary`), otherwise partial.
  2. Current report = exactly the watermark's inspection, fetched by id. Watermark present but report missing/unreadable → "unavailable"; never an older report in its place.
  3. A green verdict needs: both current reports, complete checks/findings, every tab passed, no Inspector limits, Friends coverage compared (derived check). A current confirmed failure or a coverage drop counts even without its finding loaded. Each gap is listed on the app card.
  4. Triage uses `daveOwnerWrite` (owner-bound, no retry after 401); sync is bound to the pressing owner, no retry; a load-generation guard drops older loads.
  5. Sync shows owner_not_configured / credentials_unavailable / ingest_unavailable separately, and one line per run (rejected and deferred first) with run id and reason code.

## 2026-12-02 — Safety before Luna L6: no automatic Listening Mirror Developer missions
- `supabase/functions/paperworld-watch/index.mjs`: initiatives run only for `INITIATIVE_PROJECTS=['pokemon']`. Luna (listening) no longer reads concerts runs for initiatives, creates missions, or posts "Η Luna είδε ότι απέτυχε…".
- Joey is unchanged (same limits: 1/day, 7-day cooldown, pause switch). Morning health check, Sunday meeting and Dave check-in are unchanged.
- Takes effect only after the owner redeploys `paperworld-watch`. No SQL, no cron change, no secret.

## 2026-12-02 — Luna 2.0, L6: Proactive Monitoring (built, NOT activated)
- Rules (`supabase/functions/paperworld-luna-monitor/monitor.mjs`, pure): compares the L4 findings with Luna's last snapshot → `new`, `worsened` (stale < warning < fail), `resolved`, `regressed`. Owner triage is not an event. Deterministic; no AI, no GitHub, no missions, no assignment.
- Edge Function `paperworld-luna-monitor`: existing trigger secret + `PAPERWORLD_OWNER_ID`; refuses to run until `PAPERWORLD_LUNA_LEGACY_MISSIONS_OFF=1` (set after the safety PR is deployed). Env kill switch `PAPERWORLD_LUNA_MONITOR_KILL=1` stops it before any read. Never judges on a partial read.
- SQL `sql/paperworld_luna_monitor_v1.sql` (additive): settings (mode off → dry_run → live), seen snapshot, events (unique dedupe key, supersede, 72 h expiry), notifications, runs; owner RLS read. Enforced in SQL: ≤3 notifications per Amsterdam day, quiet hours 22:00–08:00, pause, owner kill, mode match, dry run writes no chat message, live only after a 7-day dry run on 7 distinct days and a separate approval. Live writes ONE Matt chat message per notification (Matt thread, `listening-director`, kind `chat_notice` — no phone push), with exact evidence and run ids.
- First approved run is a baseline (records, announces nothing).
- Dashboard: "Παρακολούθηση" card — mode, dry-run countdown, today n/3, pending, what would be sent, runs; Pause/Resume and Kill (two presses). No activation control in the app.
- Activation (separate approvals, in order): safety PR merged + `paperworld-watch` redeployed → apply `paperworld_luna_monitor_v1.sql`, deploy the function with the env flag → owner `approve_dry_run` → apply `paperworld_luna_monitor_schedule_v1.ACTIVATION.sql` (every 2 h) → after 7 days, separate `approve_live`.
- Review fixes (same PR #373):
  1. Scope + freshness: the monitor only reads EXISTING L4 findings; L2/L3 workflows and ingestion stay manual — not an autonomous inspection (said in SQL, function, dashboard). Freshness guard (function + SQL `paperworld_luna_monitor_freshness_v1`): both current reports must be applied, digest-verified and ≤48 h old (not from the future), else `stale_reports` and nothing changes. Automatic generation + ingestion: design only, separate approval — `docs/LUNA_L6_REPORT_AUTOMATION_DESIGN.md`.
  2. Dry-run validity: `approve_live` also needs, per report kind, ≥3 NEW applied + digest-verified reports generated after the dry-run approval, on ≥3 distinct Amsterdam days, each judged by a dry-run run of this epoch (`paperworld_luna_monitor_evaluations_v1`, written only by successful records). `stale_reports` / `stale_run` runs never count as days.
  3. Concurrency: `settings.snapshot_revision`; `record_v1(owner, epoch, revision, …)` records only if the run read the current revision, else `stale_run` (no events, snapshot untouched). Mode changes bump it too.
  4. Restart safety: `approve_dry_run` starts a new `epoch`, clears the snapshot and requires a new baseline. Pending events are `retired` on off / kill / clear_kill / approve_dry_run / approve_live. Delivery accepts only current-epoch events; dedupe keys include the epoch.
  5. Evidence: per event `evidence_status` complete / missing / unavailable (bounded read: 100 reports, 200 check ids, 1000 checks, 100 derived; a full page proves nothing). Only `complete` stores and shows evidence + run id; others say "μη τεκμηριωμένο". SQL: complete requires report + run id.
  6. Retention (`paperworld_luna_monitor_log_v1`, every run): runs 60 days / max 1000, terminal events 120 days / max 5000 (pending never), notifications 120 days once unreferenced, evaluations 120 days; ≤500 deletes per table per call.
  7. Live = Matt CHAT message, NOT a phone push. Found while checking: `paperworld_push_wakeup()` pushes every `kind:"notification"` Matt message, so L6 now writes `kind:"chat_notice"` (ignored by `paperworld-push`, shown in chat by `js/matt-history.js`, kept out of Director context).

## 2026-12-02 — Luna 2.0, L6.1: Automatic Report Pipeline (built, NOT activated)
- Design + activation steps + limits: `docs/LUNA_L6_REPORT_AUTOMATION_DESIGN.md` (rewritten for the implementation).
- Workflows: L2 `17 5 * * *`, L3 `47 5 * * *` UTC; job runs on a schedule only if repo variable `LUNA_SCHEDULED_REPORTS == 'on'` (unset = skipped, no runner minutes). Manual dispatch, permissions, no secrets: unchanged.
- L4 (`sql/paperworld_luna_health_v1.sql`, must be re-applied, idempotent): accepts `event in (workflow_dispatch, schedule)` and stores it in `paperworld_luna_inspections_v1.event`.
- Edge `paperworld-luna-health`: same proofs for both events (attempt event must match the run); new scheduled entry `{"action":"ingest","source":"schedule"}` + existing trigger secret, owner = `PAPERWORLD_OWNER_ID`, off switch env `PAPERWORLD_LUNA_INGEST_CRON_OFF`, no browser origin. Claims via `paperworld_luna_pipeline_begin_v1`, reads TODAY's scheduled runs (`not_started/running/succeeded/skipped/failed`), ingests only completed successes, records with `paperworld_luna_pipeline_finish_v1`.
- New `sql/paperworld_luna_pipeline_v1.sql`: settings (off by default; owner enable/disable/kill/clear_kill), day rows (≤6 attempts, ≥25 min apart, 06:05–10:00 UTC, row-locked claims, stale finishes ignored, stored stays stored, done/failed/late), wake-up that calls HTTP only when due, 60-day retention, owner-read RLS.
- `sql/paperworld_luna_pipeline_schedule_v1.ACTIVATION.sql`: the only cron (`7,37 6-10 * * *`). DO NOT APPLY without the separate approval.
- Dashboard card "Αυτόματοι έλεγχοι": last automatic success per kind, next run (only when on), delays, two-press kill. The app can only `kill` (`cloud.js` `lunaPipeline` / `lunaPipelineControl`).
- Mutation check: 27 mutations, 26 killed; the survivor (killed check in `due_v1`) is equivalent because the settings check constraint forbids `killed` with `mode='on'`.
- Review fixes (before merge):
  1. Deploy `paperworld-luna-health` with `verify_jwt=false`; the function authenticates itself (owner JWT via `/auth/v1/user` for manual; trigger secret for scheduled; the secret is refused on the manual entry without being forwarded).
  2. Time limits: scheduled work 38 s + 7 s reserved for `finish_v1` (= 45 s) inside the wake-up's 60 s `net.http_post` timeout.
  3. `stored` only after `paperworld_luna_pipeline_stored_v1` shows L4 holds exactly this scheduled run attempt (and the same digests when just ingested); `usable` (applied + digest-verified + ≤48 h) recorded separately; dashboard counts only applied + verified scheduled reports.
  4. Settings `revision` (+1 on every control); claim carries it; `active_v1` checked before every ingestion; `finish_v1` records only if still on at that revision, else `cancelled`.
  5. Successful scheduled run without artifact → the attempt's real job conclusions decide skipped / failed / rejected.
  6. `paperworld_luna_pipeline_finalize_v1`: waiting days → `late` (attempts_exhausted / window_expired / day_ended, 5-minute grace), run by every wake-up (cron now `7,37 6-10`) and every claim.

## 2026-12-02 — Luna 2.0, L7: Sandbox Inspector (built, manual-only, NOT activated)

Functional tests of Listening Mirror and Friends Edition in an isolated sandbox. The apps run their REAL code from read-only checkouts. The data is synthetic fixtures, and Listening Mirror's GitHub commits go to an in-memory fake GitHub (only a synthetic repository and token exist there). Storage starts fresh for every attempt and is seeded only with synthetic state. The clock is fixed (2027-03-10, Europe/Amsterdam).

The network is default deny: every request is answered locally or aborted, never forwarded, and the browser also runs with the L3 closed-proxy and no-DNS flags. A request the route never saw is a harness error.

There are 20 scenarios — navigation, filters, deck and card decisions (Going/Interested/Set aside/Later/unplan/restore), the calendar, settings, persistence across reloads, and isolation between browsers — each run on a phone and on a desktop. Verdicts keep these apart: `app_failure` (only when two fresh attempts fail the same step with the same code), `not_confirmed`, `fixture_failure`, `blocked`, `unsupported` and `harness_error`. The report (`paperworld-luna-sandbox-v1`) carries coverage per app, area and viewport, plus reproducible evidence: commit, fixture digest, a reproduce command, request counts, fake-repository commits, storage keys, error counts, and screenshots of failed synthetic runs.

First local run (concerts 753c64e, friends 82906c3): Listening Mirror passes everything on both viewports. Friends Edition has one confirmed app failure: Back from Tonight to the initial (empty-hash) entry stays on Archive, because the `hashchange` handler ignores an empty hash. The calendar is unsupported in Friends Edition. These are reported only; nothing was fixed or filed. The workflow is `workflow_dispatch` only, with no secrets. Docs: `docs/LUNA_L7_SANDBOX_INSPECTOR.md`. No AI, no cost, no merge, no deploy.

## 2026-12-02 — Luna 2.0, L8: Finding to Developer Task (built, NOT applied)

A verified, active **Listening Mirror** finding can become ONE Developer task in the existing V5 Task Engine. The owner presses «Δημιουργία εργασίας», sees a deterministic preview (evidence, scope, reproduction steps, 5 acceptance criteria, repository/paths/tests), ticks an explicit confirmation and confirms. SQL inserts a `draft` mission (source `luna_finding`, 0 AI calls, no merge/deploy/assign) and calls `paperworld_v5_plan_task` → `planned`. It is **never queued**: no steps, no issue, no agent, no AI, no merge, no deploy.

- New `sql/paperworld_luna_finding_tasks_v1.sql` (additive): link table `paperworld_luna_finding_tasks_v1` (owner-read RLS), internal spec + eligibility helpers, `paperworld_luna_finding_task_preview_v1` (read-only) and `paperworld_luna_create_finding_task_v1` (needs the sha256 of the previewed spec; refuses a stale one). SECURITY DEFINER, empty search_path, `authenticated` only.
- Eligible: owner's own finding; status open/acknowledged/in_progress/regressed; current cause; provenance still on file (applied inspection from an approved workflow with a verified artifact digest, whose check row may open findings and shows the same state + reason); repo `concerts`. Friends Edition → `friends_monitor_only` (monitor-only until a separate approval); `*` → refused.
- One active task per finding (row lock + dedupe; finished/cancelled frees it). Evidence values are never copied into the task (codes, counts, times, ids only).
- L7 sandbox artifacts are NOT ingested; the smallest safe extension (a provenance-checked `sandbox_inspection` kind in the L4 Edge Function, confirmed `app_failure` only) is proposed in `docs/LUNA_L8_FINDING_TO_TASK.md`, not implemented.
- Pipeline (L6.1), dry run (L6), controller, cron, secrets: untouched (the SQL test checks the controller row is unchanged).
- Activation: merge → apply the migration → publish the app. Until applied, the dashboard shows "not available" and creates nothing.
- Review fixes (#376, before merge):
  1. Not executable at the V5 boundary: `paperworld_luna_task_guard_v1` triggers on missions and steps. A `luna_finding` mission may only be draft, planned or cancelled. Its source is locked, retry and redo copies are refused, and no steps are allowed. This covers queue_task, the simulation queue, retry, redo, the pilot and direct writes. The redo API and the auto-retry also refuse in code. Non-Luna queueing is unchanged, and the test proves it.
  2. The digest binds finding id, full fingerprint, inspection id, `updated_at` (µs, UTC) and the spec. A preview is stale after any triage, including a round trip.
  3. App Inspector findings get a `fix` task. Data Health findings get an `investigate` task (operational or unknown cause): cause, evidence and the exact owner change; no fix; at most 1 read-only check in `tests/` or `scripts/`.
  4. A lost create answer is `uncertain`. The dashboard checks `lunaFindingTasks` before offering anything. If the list is unreadable, no new attempt is offered.
- Final review fixes (#376):
  - Reconciliation uses an exact lookup per finding (`lunaFindingTaskFor`: active missions with `policy->>source=luna_finding` and `policy->>findingId=<id>`), never the bounded 200-row list.
  - The steps guard also covers `UPDATE OF mission_id`, so a step cannot be moved onto a Luna task.
  - A mission cannot be relabelled as a Luna task after insert.

## 2026-12-02 — Luna 2.0, L9: Trusted Verification & Finding Resolution (built, NOT applied, NOT deployed)

Chain: finding → L8 task (planned only) → PR in mr-tanq/concerts → merge into main with green CI on the exact head → a newer trusted report whose inspected commit contains the merge → resolution. Details: `docs/LUNA_L9_TRUSTED_RESOLUTION.md`.

- New `sql/paperworld_luna_resolution_v1.sql` (additive, idempotent).
  - **Resolution guard** on findings, for every writer. A move to `resolved` needs the current, digest-verified, newer report of the same kind, with the same check `ok` and trusted. App findings also need a verified deployment and recomputed coverage that is a superset. Anything else is refused and kept as history, and the finding is unchanged.
  - A finding is never created resolved. A resolved finding can only become `regressed`. Forged `resolved` transitions are dropped.
- **Append-only verification ledger**. Stages: `pr_unverified`, `merged_verified`, `deployed_verified`, `resolved_verified`, `resolved_unattributed`, `regressed`.
  - Service-role begin (rate limit and scope) and record calls. The database re-derives the task link, reports and commits; stale evidence is refused.
  - Recording never changes a finding or a task.
  - Owner chain read: `paperworld_luna_finding_chain_v1`.
- New Edge Function `paperworld-luna-verify` (NOT deployed): owner only; GitHub GET only on mr-tanq/concerts (PR, check runs of the exact head, compare); no writes, no AI.
- Dashboard:
  - «Επαλήθευση διόρθωσης» on findings with a task: chain steps, latest stage, history, refusals, regression call-out, PR number and «Επαλήθευση».
  - The pipeline kill switch is renamed «Διακοπή έκτακτης ανάγκης», with a warning box and two presses.
- L4 ingest unchanged. CI re-runs the full L4 test with L9 installed: 0 refusals, all resolved transitions kept.
  - Read-only production check: every stored inspection is digest-verified.
- Unchanged: L8 planned-only and its guards; Friends Edition monitor-only; no L7 ingestion. The pipeline, dry run, cron, secrets and controller are untouched.
- Activation: merge → apply the migration → deploy `paperworld-luna-verify` with `verify_jwt=false` (separate approval) → publish the app.
- Review #377 fixes (2026-12-03):
  1. **Retention conflict.** The ledger's `on delete set null` references to reports plus its append-only trigger made L4 retention fail (reproduced: `luna_verification_append_only`). Retention runs inside every ingestion, so this would have stopped ingestion. Fix: there are now no foreign keys to reports; evidence is kept by value (`evidence_*`, `resolution_*`). A real retention regression test covers 120 days, the storage budget, a direct delete, the 365-day finding cascade, and ingestion and verification afterwards.
  2. **Source vs deployed.** `evidence_kind` is `deployed_commit` (App Inspector) or `source_checkout` (Data Health). The new stage `source_verified` is for data; `deployed_verified` is app-only and enforced by a table check. The dashboard never calls a checkout «παραγωγή».
  3. **Attribution and CI.**
     - `owner_linked` (a candidate; stage `resolved_candidate`) vs `task_produced` (the mission's own succeeded await_agent + trusted verify steps for this PR and head; stage `resolved_verified`).
     - Required CI is the pinned `paperworld-verify.yml` run of the exact head only: blob pin, pull_request event, all jobs. It has reasons for missing / untrusted workflow / not exact head / failed / pending / unknown. Unrelated check runs are never read.
  4. **Emergency stop wording.** It stops ONLY the scheduled automatic ingestion. It does NOT stop the GitHub scheduled workflows (`LUNA_SCHEDULED_REPORTS`), the manual «Συγχρονισμός αποτελεσμάτων» or the monitoring dry run.

## 2026-12-03 — Luna 2.0, L11: Luna Capability Correction (prompt change only)
- **Audit** of every Luna prompt surface: direct chat, the Developer hand-off branch, Matt router / analysis / summary, the daily idea, the Worker investigation and task planning.
  - The direct chat had no product or operational knowledge.
  - Matt's scope claimed "scrobbling", which no module supports (the app reads Last.fm history).
  - Nothing stopped claims of inspection, reports read or fixes.
- **New `server/project-knowledge/luna-knowledge.cjs`** (pure; reads only the committed L1 inventory). It has three separate parts:
  1. Project knowledge, derived from the inventory:
     - tabs Mirror, Realm, Live, Self, Archive and Settings;
     - Android companion and web wrapper;
     - 24 data files, external services and scheduled vs on-demand workflows;
     - Friends Edition as a separate, monitor-only project.

     Tab descriptions and the architecture line are reviewed against the concerts README and `js/realm.js` at `dbeee9f5fc1e` (review round 1). A reviewed description map makes any new tab or host fail the test.
  2. Operational capabilities: Data Health and the Production Inspector, report storage vs trust, the Sandbox Inspector (not ingested), monitoring (dry run unless current evidence shows otherwise), automatic reports (no claim of a successful scheduled ingestion without a verified report), finding to task (planned only), verification (trusted evidence only), the separate owner-requested V5 hand-off with its real merge policy, and no autonomous execution, merge, deployment or spending. Runtime state is never stated as fact.
  3. The evidence rule, per claim (team snapshot = tasks only; notes and memory are never a production check).

  Owner preferences stay in approved memory.
- Used only for `listening-director`:
  - direct chat;
  - Matt's analysis prompt, with the corrected scope;
  - Matt's summary, as a one-sentence evidence rule;
  - the daily idea, in a brief version.
- **Golden:** the pre-L11 fixture is archived as `tests/fixtures/golden-archive/skills-golden-prompts.pre-l11.json` (sha256 pinned). Changed: `direct/workshop/general`, `idea/workshop`, `idea/workshop/past`, `matt/workshop/turn1`, `matt/workshop/turn2`. `matt/workshop/turn0` is unchanged, because it is the shared router. The other 18 cases and every Crow source hash are byte-identical (tested).
- **Tests:** `tests/luna-knowledge.test.cjs` (8). CI unit list 972/972. `npm test` 1404 pass (1 pre-existing e2e skip). Golden check passes, including with the Skills Engine off.
- **Not changed:** SQL, Edge Functions, pipeline, dry run, cron, secrets, permissions, L8 guards, L7 exclusion. No AI calls. L12 and L14 are not started.
- **Review round 1 (#378):** README- and realm.js-backed tab descriptions; architecture line (Pages PWA, repo JSON database, Actions backend, Supabase only the Android now-playing relay; the onrender.com host is not called a relay); storage vs trust; V5 hand-off separated from L8 planned-only tasks without promising a draft PR; evidence per claim. Golden: the same 5 Luna cases differ from the archive; turn0, the other 18 cases and every Crow hash are unchanged.
- **Activation:** merge, then redeploy Render. Details: `docs/LUNA_L11_CAPABILITY_CORRECTION.md`.

## 2026-12-03 — Luna 2.0, L11.1: Reliability Fix (built, not deployed)

**A. L9 verification.** The L9 verifier now follows the Task Engine's trusted contract.
- **Why:** concerts' `paperworld-verify.yml` runs only by `workflow_dispatch` on main, and L9 looked for `pull_request` runs of the PR head. It could never pass.
- **The run:** the verifier finds the ONE dispatched run titled `paperworld-verify <head> <mission>` (attempt 1), as `findDispatchedRun` does. None → `ci_missing`; several → `ci_ambiguous`.
- **Two commits kept apart:** the execution commit (run `head_sha`, main, where the pinned blob is read) and the tested commit (the PR head).
- **The artifact:** the `paperworld-result` artifact is validated by the Task Engine's own `extractTrustedJson` + `validateAttestation`, imported, not copied.
- **The database:** new reasons `ci_untrusted_run`, `ci_unattested` and `ci_mission_unknown`. The new `paperworld_luna_dispatch_mission_v1` requires the owner's Listening Mirror mission with exactly the attested test ids. The ledger keeps a compact CI record (≤512 bytes).
- **Unchanged:** nothing is dispatched; manual PRs stay candidates; L8 stays planned-only.

**B. The 3 Dec late day.** No scheduled run was OBSERVED for either Luna workflow during the attempts, nor listed by GitHub up to 18:13 UTC. This does not prove GitHub never created one later. It was the first day the schedules existed. The control `paperworld-v5-unattended.yml` fired 1 of its 4 slots that day, 89 minutes late.
- **Ruled out:**
  - the variable: it cannot cause a missing run, and it cannot be read from the session;
  - filters;
  - the Supabase cron and window.
- **Added:**
  - the dashboard `not_observed` wording;
  - `scripts/luna-schedule-diagnose.cjs` (read-only);
  - regression tests.
- **Not changed:** window, attempts, cron, dry run, schedules.
- **Proposed only:** a second cron slot per workflow.

**Review #379:**
- Run and artifact lists must be complete: `total_count` equal to the page returned, ≤ 100. Otherwise the verifier records `ci_incomplete` or `unavailable`.
- The artifact download is size-capped while streaming.
- The dashboard now says "not observed during the attempts".
- The diagnosis separates `incomplete_evidence`, `absent_at_observation` (with `whole_day_observed`) and `created_after_window`.

**Deploy (owner, after review):** re-apply `sql/paperworld_luna_resolution_v1.sql`, then deploy `paperworld-luna-verify` with `paperworld-task-dispatch/artifact.mjs`. Details: `docs/LUNA_L11_1_RELIABILITY_FIX.md`.

## 2026-12-03 — L12: Director Context Architecture (built, not deployed)

**What:** one shared, deterministic Director Context Composer (`server/director-context/`).
- Every Director prompt is now a list of parts. Each part has one of 7 layers: identity, project knowledge, owner-approved memory, trusted evidence, skills, permissions, conversation.
- The parts are concatenated in the exact pre-L12 order.
- Surfaces: chat, delegation, Matt summary, daily idea, Thursday song, weekly shop, daily research.

**Enforcement:** a source registry refuses another Director's or project's part (`context_source_denied`).
- Dave's and Mike's private context stays in their own chat.
- Matt carries Luna's rule only for Luna's report.

**Evidence layer:** only the existing reads (Dave's calendar, Mike's portfolio, team snapshot). No new retrieval, and L9 evidence is not wired.

**Manifest:** deterministic, for tests only. Layers, sources and bytes; a sha256 only for public code text; private parts give their length only.

**Proof:**
- The 24 golden cases are byte-identical, engine on and off. The fixture was not refreshed (sha pinned).
- An oracle copy of the pre-L12 builders matches over hundreds of input combinations.

**Unchanged:**
- Crow's skills, rollback and Outcome Ledger;
- the Matt router and task prompt;
- L8, L9.1, Friends, the pipeline and the dry run.

Details: `docs/DIRECTOR_CONTEXT_L12.md`.

## 2026-12-03 — Luna Intelligence Stage 1/3: L13 + L14 (built, OFF by default, not deployed)

**L13: behaviour baselines.**
- 33 synthetic scenarios and 72 turns over all of Luna's surfaces: chat, Matt delegation, daily idea, Developer task planning and the read-only investigation.
- They cover Greek, English, ambiguous requests, stale or absent evidence, false execution claims, Friends Edition, owner-approved memory and cross-project isolation.
- The fixture holds hashes only. The OFF turns were captured on main `2173b8a` and are byte-identical.

**L14: Luna Skills.**
- Three skills, `investigation-diagnosis`, `developer-task-planning` and `product-improvement` (v1.0), live in `.github/skills/`.
- They run through the existing loader, registry, policy and router. Code selects them from an explicit task (no model call), and ambiguous cases load nothing.
- They reach the prompt through the L12 composer's `skills` layer, which is Luna-only.

**Flags:**
- `PAPERWORLD_LUNA_SKILLS=on` is needed; OFF is the default.
- `PAPERWORLD_SKILLS_ENGINE=off` also disables Luna Skills.

**With the flag ON:**
- 11 Luna-only single-block additions, documented with offsets and hashes.
- The golden cases change only for Luna's two idea cases.
- Crow and the other Directors are unchanged.

**Autonomy interfaces:** contracts only (outcome, feedback, exception report), not wired in.

**Unchanged:** execution authority, L8 (planned-only), pipeline schedules, the dry run, verification trust, SQL, secrets.

Details: `docs/LUNA_INTELLIGENCE_STAGE1.md`.

## 2026-12-03 — Luna Intelligence Stage 2/3: L15 + L16 (built, OFF by default, not deployed)

**L15: Luna's executions in the existing Outcome Ledger.**
- One run per real Luna turn: chat reply, delegation report (result author Matt), daily idea, task planning, investigation scope and review.
- Matt, the Worker and the Developer are never recorded as Luna. Crow's rows are unchanged; Dave/Mike are not touched.
- Usage is deduplicated by SDK id and reconciled; a shared session uses a baseline so nothing is counted twice.
- Technical status, verified correctness and owner satisfaction are separate. Silence and praise are never success.
- Natural feedback gives tentative hints only. The database binds them by message identity and order (this request's stored reply → the owner's message → Luna's linked reply); anything else stores nothing. Deduplicated by an HMAC key and request id; no text.
- Explicit feedback takes Director-specific reasons at the DB boundary (Luna's own taxonomy, no note; Crow unchanged). Feedback on Matt's summary is kept apart from Luna's own quality and is never skill evidence.

**L16: deterministic validators** (zero AI calls): execution claim, production claim, repository, Friends Edition, scope, evidence, task spec. Verdicts: fail / no_violation_found / inconclusive. Ideas and specs are validated on their parsed fields; refusals, safety constraints and monitor-only notes are not violations; evidence is claim-specific. A rejected task spec is a skill-weakness hypothesis; Developer, test, budget and owner outcomes are not Luna's.

**Flag:** `PAPERWORLD_LUNA_OUTCOMES=on` on the Matt service, after `sql/paperworld_skill_ledger_v9.sql`. OFF by default. Prompts and replies are identical OFF and ON.

**Unchanged:** Luna Skills flag, Crow, the skills pipeline consumers, execution authority, L8, L9.1, the pipeline, schedules, the dry run, secrets.

A real-PostgreSQL integration test runs the real server code's ledger writes in CI.

Details: `docs/LUNA_INTELLIGENCE_STAGE2.md`.

## 2026-12-03 — Luna Intelligence Stage 3/3: L17 Skills Evolution (built, OFF by default, not deployed)

**Luna joins the existing V2 Skill Evolution pipeline.** The same Signal Analyzer, Proposal Engine, Submission, Evaluation, Version Monitor, Rollback and Passport are used; there is no parallel engine. The Crow-only pilot becomes a reviewed per-Director registry (`server/skills/evolution-registry.cjs`). Crow's output is byte-identical. Dave and Mike are excluded.

**Evidence adapter** (`server/luna/luna-evidence.cjs`) reads the trusted L15/L16 records through the v10 view.
- Technical success, validator findings, verified correctness and explicit owner satisfaction stay separate.
- `no_violation_found` is never a pass, and lexical findings are never a proven weakness.
- Tentative hints are never ratings. Natural feedback is not used until semantic linkage is proven.
- Matt's summaries, ambiguous result links, and operational or not-Luna failures are excluded.
- The V2 thresholds are unchanged.
- Categories: skill weakness, owner preference, missing knowledge, one-off, unknown.

**Gates (all OFF):**
- `PAPERWORLD_LUNA_EVOLUTION` controls the read-only view.
- Proposals also need `PAPERWORLD_SKILL_PROPOSALS`, the DB global switch, and Luna's own row in `paperworld_skill_evolution_directors_v1` (enforced by a DB trigger).
- Luna A/B is refused in code and in the DB until the owner approves the exact 8-call budget, so no Luna version can deploy from this work.
- `PAPERWORLD_SKILLS_ENGINE=off` is still the global rollback.

**SQL:** `sql/paperworld_skill_ledger_v10.sql`. It is additive and has its rollback in the header.

**Synthetic eval set:** 12 cases, 4 per Luna skill. No AI calls.

Details, activation sequence and rollback: `docs/LUNA_INTELLIGENCE_STAGE3.md`.

**Review fixes for #383 (2026-12-04):**
- **Feedback on Luna's real results.** `lunaRunsForResults` reads `paperworld_luna_outcomes_v1`. `skill-feedback.js` is Director-specific: Luna's eight reasons and no note. Controls appear on her chat replies, ideas, task plans and investigations, never on Matt's summary; the DB also refuses Luna's reasons there. Feedback is optional, with no prompts.
- **Evidence surfaces.** Only the production surfaces that select a Luna skill count: daily-idea, task-planning and investigation. Chat is excluded as `noSkillSurface`. The PostgreSQL integration test now uses the real handlers and the real owner-feedback path. It found a bug, fixed here: the Matt-summary counter.
- **Autonomy.** Objective verified outcomes and owner ratings are reported as separate columns. Thresholds are unchanged, and validators are never outcomes. Future trusted evaluations are listed in docs §3; none is enabled.
- **Gates at the DB boundary.** The Director gate is checked inside the observe, rollback-propose and submit RPCs (`director_disabled`, mapped to 403). This is tested with the gate closed mid-request. Crow is unchanged.
- **Evaluation integrity.** A fail that becomes inconclusive is unresolved, not fixed. An inconclusive required check blocks release review.
- **Daily-idea brief.** It is now a hash of the approved memory, not the week.

## L18 — Luna autonomy and execution safety

- Production read-only audit of `e952a859-603c-474f-920b-cd6aa8ece0c8` found `task_v1` in `working`, one Copilot session reserved, and verification and reporting still pending at the initial lookup. The effect ledger confirms [issue #78](https://github.com/mr-tanq/concerts/issues/78) was created and assigned to Copilot. GitHub confirms [draft PR #79](https://github.com/mr-tanq/concerts/pull/79), branch `copilot/investigation-listening-mirror`, and one commit at `758d773`, with zero changed files. No production state was changed during the audit.
- Before L18, Matt's semantic `build` route or Luna's `START_DEVELOPER_TASK` marker selected the task planner. Intake validated the repository and writable bounds, then `paperworld_v5_plan_task` and `paperworld_v5_queue_task` produced five leased steps. The dispatcher could create an issue, assign Copilot, wait for a PR, verify it, and report or merge under its existing controller. The contradictory fix promise came from hardcoded text in both Messenger handlers.
- Luna uses the existing standing owner authorization, semantic project routing, and task controller. An actionable fix request can go straight to the bounded Developer workflow. A maintenance check first reads the allowlisted source. The planner can hand off a fix when it identifies a concrete fault and quotes an exact source line the server verifies against the fetched blob. If the evidence does not establish a repair, the request stays read-only. Source evidence cannot establish a live incident. Opinions and ambiguous requests have no coding authority. No authorization phrase or additional owner confirmation is required.
- The server persists the execution mode and checks it against the original goal before dispatch, reconciliation, retries, or redo. Explicit read-only language and diagnostic requests override any model routing or marker. Legacy tasks with a clear repair request can continue, and historical CI repairs need verifiable watcher provenance. Ambiguous legacy rows, unconfirmed maintenance, and the audited mission and its retries or redos remain blocked. The watcher’s existing CI project allowlist and limits are unchanged. An already assigned external agent requires separate operator action.
- Read-only missions use their own persisted mode and never enter an execution engine. The investigative client reads allowlisted Listening Mirror files using token-free GitHub GETs and supplies bounded, untrusted excerpts and blob identities to the existing Luna turn. This evidence is static. A failed read or unconfirmed database write is reported without a Developer fallback. The Messenger uses persisted state for acknowledgements.
- One request can include Data Health and App Inspector. The mission stores the requested kinds and starts in `verifying`. A deferred L4 ingestion trigger reconciles applied, digest-verified evidence from the configured owner, including the report's stored checks. Partial evidence leaves the mission pending. The existing L6.1 attempt also looks for completed on-demand workflow runs when it has capacity, within the same revision, ingest gate and deadline. It does not change the cron or daily workflow states. An unresolved mission can expire after 36 hours at the next reconciliation.
- Verified evidence is available on the mission as soon as ingestion commits. Luna sees it on the next owner-authorized Luna turn in the same thread, or immediately if all reports were already available. No reconciliation step opens a model session. Luna reviews the evidence with the existing `investigation-diagnosis` skill when the skill flag allows it. The saved reply is linked as Luna's investigation review, including when Matt delivers her words. The ledger records technical outcome and validator codes. Artifact provenance never sets `verified_correctness` for Luna's analysis, and Matt summaries remain excluded from Luna's evolution evidence.
- Authorization audit. The existing configured owner session, L6.1 trigger credential, and GitHub read access for `GITHUB_COPILOT_USER_TOKEN` suffice for report lookup, scheduled collection and verified ingestion. No new credential is required for those operations. GitHub's workflow dispatch endpoint requires Actions write access to `mr-tanq/paperworld`. The documented ingestion grant establishes read access, and the task-engine permissions on other repositories do not establish this write grant. Deployments with a credential already approved for these workflows and their runner budget can configure it as `PAPERWORLD_LUNA_DIAGNOSTIC_ACTIONS_TOKEN`. There is no automatic fallback to the ingestion credential and no permission expansion. A new credential or additional runner spend needs separate approval. Without the optional credential, a pending mission waits for evidence from the existing scheduled or manual ingestion path.
- Deployment order after review and separate authorization. Pause v1 dispatch while replacing the task dispatcher and assess any already-started external agents. Apply `sql/paperworld_luna_execution_v1.sql` after the L4/L6.1 stack and `sql/paperworld_luna_execution_ledger_v1.sql` after skill ledger v10. Deploy `paperworld-task-dispatch` before restarting v1, then deploy `paperworld-luna-health` with its existing `verify_jwt=false` configuration and deploy Render/Messenger. Leave `PAPERWORLD_LUNA_DIAGNOSTICS` unset for initial deployment. Set it to `on` on the Health Edge Function for verified report reuse and existing-pipeline reconciliation. Keep Luna proposals and A/B locked.
- Rollback. Unset `PAPERWORLD_LUNA_DIAGNOSTICS` and remove its optional dispatch credential to stop new on-demand requests. Keep the write guard active or disable v1 dispatch before rolling back its code. To revert L18 diagnostics storage behavior, remove the deferred `paperworld_luna_reconcile_on_ingest_v1` trigger after disabling L18 delivery. The optional RPCs and receipts can remain inert. Keep the read-only mission trigger while read-only records exist. The ledger link change can remain in place for reviews already stored.

## 2026-12-04 — Shared Autonomy V1, stage A0: #384 stabilisation (built, not applied, not deployed)

The roadmap is approved: A0 hardening, A1 Shared Authority Contract, A2 Bounded Evidence Discovery, A3 Autonomous Execution Loop (Luna and Joey) and A4 village-wide integration. Only A0 is implemented, on the existing V5 Mission Engine. Dependencies, acceptance criteria, invariants, rollout and rollback for every stage are in `docs/SHARED_AUTONOMY_V1.md`.

**A durable decision.** `ownerAuthority()` in `supabase/functions/paperworld-task-dispatch/luna-mode.mjs` interprets the owner's current message once, at intake. The result is stored as `policy.authority`:

    {v:1, mode, writes, basis, protectedPaths[, finding]}

- `taskWritesAllowed()` enforces only stored decisions and provenance in the dispatcher, recovery, retry, redo and the mission API. It never re-reads the goal for new missions.
- `sql/paperworld_execution_authority_v1.sql` validates the decision and makes it immutable. It also prevents a non-write decision, or a protected path, from being planned into `engine='v1'`.

**Audit counterexamples fixed.**
- A whole-repository restriction is read-only: "leave the repository exactly as it is".
- A scoped restriction ("without touching the CI configuration") protects `.github/` and keeps the repair.
- "Get the Archive tab working again" is a repair request.
- Joey's "investigate … and fix it" reaches the Developer through direct chat and through Matt.
- Owner routines are accepted on their provenance after `queue_task` sets `task_v1`.
- Maintenance no longer depends on the three-file reader.
- A matching quote is recorded as provenance, with the diagnosis marked `unverified`. The task must include a reproducing test.
- Each case is tested in English, Greek and Greeklish.
- Joey's authority comes from the current message only. Earlier owner context may still appear in the brief.

**Kept from L18.** Immutable read-only missions, verified diagnostic receipts, Data Health and App Inspector reconciliation, acknowledgements, the legacy-mission block, budgets, permissions and project isolation. Skills, goldens, the Outcome Ledger and evolution are unchanged.

**Legacy rows.** Rows from before A0 have no stored decision. They get one conservative reading with the same intake rules; A1's reviewed backfill will remove this.

**Activation.** Pause v1 dispatch, apply the L18 SQL and then `paperworld_execution_authority_v1.sql`, deploy `paperworld-task-dispatch`, then Render. No flags, credentials or schedules are needed.

**Rollback.** Revert the code, or drop the trigger after disabling A0 intake. Stored decisions remain inert data.

**Final A0 review (restriction handling).** `requestRestrictions()` now parses each restriction's whole object (until the next instruction) and classifies every list item:
- the whole repository, or an unclear object → read-only;
- a known area → protected path;
- an exact path the owner named → protected exact path;
- a product requirement or engine guarantee → no restriction;
- anything else, or an unsafe path → fail closed and recorded as unresolved.

Results on the review's counterexamples:
- "without touching scripts and tests" protects both areas.
- "do not write any files" is read-only.
- Unknown targets such as "the database schema" no longer become unrestricted writes.

Exact protected files are enforced on the PR's changed files, and "do not merge" is stored as `noMerge` and overrides auto-merge. The systematic tests are in `tests/shared-autonomy-a0-restrictions.test.cjs`.

**Final targeted A0 review.**
- Protected paths now cover their descendants with or without a trailing slash. `js/vendor` covers `js/vendor/…`, while `js/vendor.js` stays writable. One shared rule, `pathCovers`, is used at intake, in `taskWritesAllowed`, in the SQL trigger and in the PR file check.
- Maintenance fixes always keep the regression-test criterion. Its slot is reserved, and owner criteria are folded rather than dropped. The plan is refused if they do not fit, and SQL refuses a finding without the criterion.

**A0 production hotfix (2026-12-04 16:29 UTC acceptance failure).** The exact owner request was classified as conversation, so no investigation was started.

Fix (classification only):
- `diagnosticKinds()` recognises «χρησιμοποιώντας», «μέσω», "using" and similar forms;
- «μην κάνεις αλλαγές» counts as a restriction;
- «μην ξεκινήσεις Developer task» makes the request read-only.

The request is pinned as a fixture with an end-to-end test (real intake and real Luna Health, synthetic DB):
- fresh reports produce a completed mission with evidence, and the reply comes from the investigation-review surface;
- with stale reports, the server requests each workflow once.

Found separately, not part of the hotfix:
- **Mike's daily notification in Luna's thread.** `mike-watch` and `paperworld-watch` pick "the thread of the latest engine-v1 mission", which can be a Luna finding task in Luna's thread. Confirmed on 3/12 22:37.
- **Duplicated reply text.** The stored reply is a single row with no repeated lines, so the duplication is client-side rendering.

**Shared Autonomy roadmap extended (owner decision, after the A0 merge).**

New sequence:
1. A0 rollout
2. A1: Shared Authority Contract and incremental Director Registry
3. K: Protected Kernel and independent verification
4. AL: Alex-lite, Paperworld as the third V5 project, PR-only at first
5. A2 and A3: discovery and the execution loop
6. D: trusted deployment and rollback
7. F: Director Factory and village-wide capability integration

Continuous improvement is a property, not a stage.

Platform facts verified read-only:
- the repo is public;
- `main` has no protection, rulesets or CODEOWNERS;
- one user token both assigns Copilot and merges, which K must resolve before relying on GitHub enforcement.

The A1 PR-by-PR plan is in `docs/SHARED_AUTONOMY_A1_PLAN.md` (approved after the A0 rollout was verified).

**A0 production acceptance verified (2026-12-04).** After the owner deployed `paperworld-task-dispatch` v14 and Render
from `main` 0efc4bd, the original request passed:
- investigation mission `0b109f10-…` completed;
- both diagnostics were verified and reviewed;
- no Developer spec was created.

Findings:
- **Luna still asked the owner to inspect GitHub logs.** No Director can read GitHub Actions yet. A1.1 registers it
  as a planned capability; A1.2 and A2 close the gap.
- **Ledger surface, not a defect.** The Outcome Ledger stores composer surface `investigation-review` as
  `surface='investigation'` with `turn_kind='investigation_review'`, by design (`luna-outcomes.cjs`, SQL v9
  constraint). The production run matches. The acceptance query was wrong. A test-only PR will correct the check and
  pin the mapping.
- **Separate work:** the Messenger duplicate paragraph (client rendering) and Mike's notification thread routing.

**Shared Autonomy A1.1: Capability Registry and Authority Contract v2 (implemented; no production callers).**
- `supabase/functions/paperworld-task-dispatch/capability-registry.mjs`:
  - Directors, engine projects (read from `projects.mjs`) and capabilities, each with a status (implemented, planned
    or unavailable) and an effect (read, execute, write or restricted);
  - a deterministic, fail-closed `check()`;
  - bounded read-only interfaces for `github.actions.list_runs`, `read_jobs` and `read_logs`. These are planned, have
    no executor, and are never executable.
- `authority-contract.mjs` adds the v2 contract:
  - scope, computed capabilities, id-only provenance, mode, protected paths and boundaries;
  - `validateContract`, `authorize`, `inheritContract`;
  - `toV1` and `dualWrite`, so v1 and v2 can never disagree.
- Nothing imports either module yet. `taskWritesAllowed` is unchanged and refuses a v2 object (fail closed). Dual-write
  persistence (`policy.contract`) starts in A1.4, after the A1.3 SQL guard.
- Tests: `tests/a1-capability-registry.test.cjs` (parity with every source, status, bounds, inertness) and
  `tests/a1-authority-contract.test.cjs` (dual-write over the A0 corpus in EN/EL/Greeklish, the production fixture,
  tampering, inheritance, A0 fail-closed).
- The plan and next steps (A1.2 structured intent, then the A1.3 SQL guard) are in
  `docs/SHARED_AUTONOMY_A1_PLAN.md`.

**Shared Autonomy A1.2: Structured Intent (implemented; no production callers).**
- The owner's review asked for real semantic intent extraction on the existing model turn, not a regex wrapper,
  with deterministic enforcement and no new cost. It also set four requirements before contract v2 is activated:
  - verified owner, mission and provenance binding;
  - separate retrieval and trigger capabilities;
  - no widening through model output;
  - explicit tests.
- `supabase/functions/paperworld-task-dispatch/intent.mjs`:
  - `readIntent` (deterministic): the A0 action and restrictions, unchanged, plus typed evidence (registry ids,
    retrieval apart from trigger) and typed gaps (for example `github.actions.read_logs`, planned) with a
    server-worded Greek `gapNotice`;
  - the model reader in the existing reply turn: `proposalInstruction`, a strictly parsed final line
    (`extractProposal`) and `reconcile`, which only records (agreement, a narrower action, suggestions,
    owner-required triggers, gaps) and never widens.
- Registry version 2:
  - `diagnostics.<kind>.read_report` (read) and `.run` (new effect `trigger`);
  - `github.actions.rerun` (an unavailable trigger).
- Contract:
  - `buildContract` takes the issued intent and `subject: {owner, mission}`;
  - trigger rules: read-only mode, owner_message basis, matching retrieval;
  - `verifyBinding` checks the contract against server-fetched mission and provenance records.
- Tests:
  - `tests/a1-structured-intent.test.cjs` (11 tests), with the A1.1 tests updated;
  - 10 mutations of the new safeguards, all caught;
  - goldens byte-identical.
- Nothing imports the modules and no prompt changed. Turning on the model reader is a later owner decision (a few
  output tokens, no new call).

**A1.2 review fixes (PR #387) and the Reflections benchmark.**
- Binding:
  - the intent carries its `request` id;
  - `decisionMismatch()` checks protected paths, noMerge, the repository restriction and the request, not only the
    action;
  - `buildContract` requires `intent.request` to equal the provenance `requestId`;
  - negative tests cover same-action pairs with different restrictions.
- `purpose` separates `discovery` from `maintenance`. Discovery never writes.
- `narrowDecision()` (inert) defines executed narrowing:
  - deterministic discovery → read_only before the reply turn (no task-planning turn);
  - a narrower model proposal → applied before any hand-off;
  - never wider.
- Reflections (owner benchmark, 2026-12-04):
  - A0 read the English request as maintenance with writes, which caused three unnecessary task-planning turns;
  - the read-only missions saw only the fixed 3-file sample, and two failed (`investigation_unavailable`);
  - registered as typed gaps: `repository.explore` (A2, bounded interface) and `project.coordinate` (A3, durable
    multi-stage projects);
  - the fixtures are paraphrased and contain no private owner text.

**Shared Autonomy A1.3: Database Authority Protection (implemented; SQL installed in production).**
- `sql/paperworld_capability_registry_v1.sql`: the registry in SQL, generated from the JS registry by
  `scripts/capability-registry-sql.cjs` (`--check` in CI). Read-only for authenticated users, no API writes.
- `sql/paperworld_execution_authority_v2.sql`: a second trigger beside A0's (A0's file is byte-identical and runs
  first). For rows with `policy.contract`: immutable; owner, mission and provenance bound to the row and the owner's
  own records; project scope; exact capability grant recomputed in SQL; protected paths and execution boundaries;
  v1/v2 consistency; exact inheritance on retry and redo. `SECURITY DEFINER`, empty `search_path`.
- Read-only contracts: SQL enforces the upper bound; the exact evidence comes from the deterministic intent.
- Tests: PostgreSQL integration (`tests/sql/paperworld-execution-authority-v2.sql`), JS↔SQL integration
  (`tests/integration/authority-contract-postgres.cjs`), offline parity (`tests/a1-sql-authority.test.cjs`), Phase 5
  routines with both files applied; 46 guard mutations caught (21 + 25 after review).
- The owner has installed both files in production (registry, then v2). Rows without a contract (all rows today)
  are untouched; nothing writes a contract until A1.4 is activated.
- Review of PR #388 (ac2df4a), fixed before merge:
  - provenance checks fail closed on SQL NULL (a CI contract with no initiative fields was accepted; reproduced, fixed,
    regression-tested); disabled routines, missing fields and mismatched CI runs/workflows are refused;
  - registry and attestations revoke service_role explicitly; tested with Supabase default grants and BYPASSRLS;
  - lineage and provenance fields of contract rows are immutable after INSERT;
  - structure (`paperworld_execution_contract_structure_v2`) is separated from authorization
    (`paperworld_execution_contract_attest_v2`, service role only, immutable attestations); no contract mission becomes
    executable without one; retries inherit it;
  - rollback (`sql/paperworld_execution_authority_v2_rollback.sql`) refuses while contract missions are executable
    and freezes contracts instead of removing protection.
- Guiding principle (owner): the owner defines objectives; Directors own execution, investigation, coordination and
  verification.
- Self benchmark (owner, production): Luna did not connect the owner's "yes" to the task she had just proposed.
  Before Structured Intent activates, a confirmation must authorize exactly that proposal: server-issued proposal id,
  bound to owner, thread, Director, source request and decision, with expiry, single use, never wider.

**Shared Autonomy A1.3.1: Final authority hardening (implemented; SQL installed in production).**
- Freeze: a retry or redo that omits its contract parent's contract is refused after rollback (and by the full guard).
- Attestations bound to goal (SHA-256), thread, project and source request; the goal of a contract row is immutable;
  retries and redos keep goal and thread; unbound or mismatching attestations authorize nothing.
- Engine and spec set once on contract rows; inert statuses never skip the engine checks.
- Adversarial PostgreSQL tests, writer shapes against PostgreSQL, 45 mutations caught. A0 byte-identical.
- Roadmap: a future Creative Studio inside the Director Factory (shared visual identity, reference assets, autonomous
  asset generation, validation, integration through the Factory PR; no paid API without the owner's budget).
- Installed in production with A1.3 (v2 applied with the binding columns). Inert until A1.4 writers are activated.

**Shared Autonomy A1.4: Director integration (status 2026-12-05: deployed, both flags on; read-only benchmark passed).**
- Luna and Joey owner messages (direct chat, Matt delegation, Luna's read-only investigations) dual-write
  `policy.authority` (v1, still enforced) and `policy.contract` (v2). A contract mission is inserted as a draft, the
  server checks the row it read back against the authenticated owner and the exact request id (`verifyBinding`), the
  database attests it (`paperworld_execution_contract_attest_v2`), and only then it is planned and queued.
- Discovery requests (Reflections) never write; maintenance checks without a named fault stay read-only investigations.
- Self benchmark: when a Director offers a code change and no work started, the server issues a proposal (random id,
  owner, thread, Director, source request, exact decision computed by the server, 30-minute expiry). Only a pure
  confirmation as the very next message ("ναι", "yes, go ahead", "κάν' το") consumes it once; a decline or any other
  message closes it. The owner never has to repeat the instruction; owner restrictions (protected paths, no merge) are
  carried; model output never widens the decision. Replaying the same confirmation request never makes a second task.
- Flags, all off by default: `PAPERWORLD_A1_CONTRACTS=on`, then `PAPERWORLD_A1_CONFIRMATIONS=on` (needs
  `sql/paperworld_owner_proposals_v1.sql`). Semantic activation (model intent reader) stays OFF.
- Routines, retries, redo and legacy execution unchanged (A1.5+). Budgets unchanged; no new model call.
- Tests: 13 offline unit tests, 12 real-PostgreSQL tests (EN/EL/Greeklish, Matt, Reflections, Self follow-up,
  ambiguous/late/declined, unauthorized execution, cross-request/thread/Director/owner replay, model widening).
- Review of #390 (fixed before merge):
  - a proposal is inserted 'pending' with the SHA-256 of the exact reply; the database arms it only after that reply
    is stored as the source request's agent message and no later turn or message exists (failed save: withdrawn);
  - next-message semantics on every path: Matt and Luna/Joey chats record each owner request as a turn first (early
    returns included); the database consumes only for the turn directly after the source, while it is the latest,
    with no agent message and no other owner message after the reply (concurrent and delayed requests refused);
  - the database sets the 30-minute lifetime; the service role has no UPDATE (state changes only via functions);
  - a confirmed mission carries {proposalId, sourceRequestId, goalSha256}; a trigger binds it to the consumed proposal
    (request, goal, decision, project), the server re-reads the proposal before attesting, and replays must match the
    exact stored authority, contract and confirmation;
  - diagnostics: a contract investigation names its mission; paperworld-luna-health and
    sql/paperworld_diagnostic_capability_v1.sql allow reading a report for read_report and a new workflow run only
    for run (paperworld_luna_diagnostic_claim_v2 re-checks before the dispatch);
  - retries, redo and CI initiatives tested with contract missions; the CI initiative no longer copies an owner's
    contract or confirmation.
- Final review of #390 (8bf2839), fixed before merge:
  - the notice ("Αν απαντήσεις «ναι»…") is truthful: it is added only after the proposal bound to exactly that reply
    is published (publication fails: no notice); a failed save withdraws the proposal and the reply has no notice; if
    the database refuses to arm it after the save, it is withdrawn, and a correction (`PROPOSAL_INACTIVE`) is shown
    live and stored as the next agent message (id derived from the request id). Direct chat and Matt; real-PostgreSQL
    regression tests for all three failures, plus unit tests; 4 mutations caught;
  - the confirmation trigger and `paperworld_luna_diagnostic_permission_v1` fail closed on SQL NULL (empty, JSON-null,
    partial or mistyped confirmation records; NULL kind; missing or JSON-null mission fields); both holes reproduced
    against the previous SQL and regression-tested. A retry/redo carrying a confirmation needs an existing parent of
    the same owner; retries without one are unchanged.
- Production state at merge time: A1.3 and A1.3.1 SQL installed; A1.4 not yet deployed. Current (owner,
  2026-12-05): A1.4 and A1.5 deployed, `PAPERWORLD_A1_CONTRACTS` and `PAPERWORLD_A1_CONFIRMATIONS` on.
- Deployment dependencies and activation order (owner only): the runbook "A1.4 deployment and activation runbook" in
  docs/SHARED_AUTONOMY_A1_PLAN.md. In short:
  1. prerequisites already in production: missions v5, agent messages, A0 v1 guard, A1.3/A1.3.1 registry and v2
     guard, paperworld_luna_execution_v1 (claim v1);
  2. SQL: sql/paperworld_owner_proposals_v1.sql, then sql/paperworld_diagnostic_capability_v1.sql (inert, flags off);
  3. deploy paperworld-watch and paperworld-luna-health (paperworld-task-dispatch optional: no behaviour change), then
     Render, all with flags off;
  4. gate: every flag stays off until retry/redo compatibility for contract missions is verified (A1.5 merged and
     deployed, plus the read-only post-deploy check);
  5. PAPERWORLD_A1_CONTRACTS=on on Render first, then on paperworld-luna-health (the reverse order breaks diagnostics
     with mission_required);
  6. PAPERWORLD_A1_CONFIRMATIONS=on on Render. Rollback: unset in reverse order.

**Shared Autonomy A1.4 hotfix: structured proposals in the existing model turn (PR #392; status 2026-12-05: deployed; Self benchmark passed).**
- Production acceptance 2026-12-05: Authority Contract v2 read-only checks passed. The Self benchmark failed: Luna
  wrote a detailed Developer task but said the owner must create it manually; owner turn recorded, zero proposals.
- Root cause: proposals needed a question-shaped regex match (detectOffer); the Director prompt said only what she
  cannot execute, never that the server can prepare a pending proposal.
- Fix (server/authority/owner-proposals.cjs): `mayPropose` (server decision exists, confirmations on) adds
  `offerLinePrompt` to the SAME turn (direct chat and Matt delegation); `readOfferLine` strips every
  `PAPERWORLD_OFFER` line and accepts exactly one final `{"task":"…"}` (12–300 chars, the installed offer constraint); `prepare({proposed})` uses it only
  as the description; the notice quotes the exact task. Decision, restrictions, binding, persistence, expiry, single
  use and next-message semantics unchanged. Distinct from the dormant A1.2 `PAPERWORLD_INTENT` reader (still unwired).
- Tests: tests/a1-director-integration.test.cjs (+4 offline); tests/integration/director-integration-postgres.cjs
  (+4 on PostgreSQL, including the exact production request and a production-shaped reply, synthetic text). The new
  PostgreSQL tests fail on the previous code; 14 mutations caught. No extra model call, no deployment, no migration.
- Review of #392: TASK_MAX aligned to the installed `offer` constraint (300). Reply + notice are fitted with the real
  persistence checks (`fitsReply` exported by director-reply-persistence.cjs (2000) and matt-conversation-persistence.cjs
  (Matt envelope: text 5500, stored 6000; encode would otherwise clip silently)): the notice and the exact proposal are
  never cut; a longer reply is shortened at a word boundary with a visible marker; if nothing fits, no proposal. Tests
  at both boundaries with the real persistence on PostgreSQL (300/301-character task; reply at the limit, one over and
  far over, direct and through Matt) and offline; 6 more mutations caught.

**Shared Autonomy A1.5: Retry and redo authority inheritance (merged #391; status 2026-12-05: deployed).**
- Status at start: A1.4 merged (PR #390); A1.3 and A1.3.1 SQL installed in production; A1.4 SQL not applied; all
  flags off.
- Audit: the automatic retry (`queueRetry` in paperworld-task-dispatch, from fail(), trusted verification, merge
  conflicts, missing PRs and the sweep), the owner redo (`redo` in server/v5-autonomous-mission-api.cjs) and the CI
  initiative (paperworld-watch, which copies the latest mission's policy). Nothing else copies lineage.
- One shared helper, `inheritPolicy` (authority-contract.mjs): authority, contract (via `inheritContract`) and
  confirmation carried verbatim, never rebuilt or widened; lineage can neither drop nor override them; a parent with
  an invalid contract or a v1/v2 disagreement is not retried (`not_retried`) or redone (`redo_authority_invalid`).
- Interrupted and concurrent requests: an existing row at the deterministic retry/redo id is planned or queued only if
  it is exactly the row the writer would write (`sameMissionRow`), otherwise `retry_conflict` / `redo_conflict`; a lost
  insert race re-reads and continues on the same row. One mission and one run per stop.
- Final review of #391 (3053b45), fixed: sameMissionRow is checked before a row is reported as already started
  (`already_queued`, `already:true`), also after the concurrent-insert recovery; an existing planned retry/redo is
  resumed only with exactly the expected engine (`v1`) and bounded spec (`resumableMission`), and a draft only without
  engine and spec; any mismatch is `retry_conflict` / `redo_conflict` and nothing is queued. Adversarial PostgreSQL
  regression tests for both paths (they fail on 3053b45); a resume with a different deterministic spec text is now
  refused instead of queued (the owner can redo).
- A1.4 activation blocker resolved: paperworld-watch copied `redoOf` into a CI initiative; from a redo of a contract
  mission the v2 guard refused it. It now drops `redoOf` like `retryOf`, contract and confirmation.
- Unchanged: two retries per original (the last narrowed to three files), budgets, protected paths, the Luna-finding
  refusal, the `ci_repair` mapping, trusted verification; a redo keeps the original's retryDepth. v1 and legacy rows
  keep their exact previous policy shapes. Known for A1.7: a CI initiative still copies other policy keys of the
  latest mission (e.g. a v1 authority, retryDepth).
- Production schema (read-only, 2026-12-05): the bodies of A0, guard v2, inheritance, attestation, plan_task,
  queue_task and both Luna guards are byte-identical to the repository; the five mission triggers match; 67 missions,
  none with a contract, confirmation, authority or attestation; 7 legacy retries and 1 legacy redo.
- Tests: tests/a1-retry-redo.test.cjs (7, offline); tests/integration/retry-redo-postgres.cjs (10, PostgreSQL with the
  production trigger set via tests/sql/paperworld-a1-5-retry-redo.sql): multi-generation retries and the limit,
  redo after needs_you, confirmed missions, v1/legacy shapes, tampering, duplicate execution, interrupted requests,
  the real paperworld-watch. Writer mutations all caught.
- Runbook (docs/SHARED_AUTONOMY_A1_PLAN.md, "A1.4 deployment and activation runbook") updated: deploy
  paperworld-task-dispatch, paperworld-watch and Render with the A1.5 code (flags off), run the read-only post-deploy
  check; only then the A1.4 flags (contracts, then confirmations).

**Verified production milestones (owner, 2026-12-05).** A1.4 and A1.5 deployed; `PAPERWORLD_A1_CONTRACTS` and
`PAPERWORLD_A1_CONFIRMATIONS` on; the read-only Authority Contract v2 benchmark passed; PR #392 (structured proposals)
deployed; the Self contextual-confirmation benchmark passed: the proposal was consumed and exactly one attested mission
was queued.

**Shared Autonomy A1.6: Routines write Authority Contract v2 (merged #393, `1fab627`; installed by the owner).**
- Production audit first (read-only, 2026-12-05): `routine_task_spec`, `review_due_routines` and `unified_tick` are
  byte-identical to the repository (md5); the installed `stage_routine_draft` is the Phase 5 writer (comments
  stripped). Registry v2; Listening and Pokémon Directors `max_files` 10. Controller: `routines_start_work` on, engine
  v1, dispatch on. 6 routines (1 enabled, 1 coding), 5 slots, 6 routine missions (none with a contract, none active).
- `sql/paperworld_routine_contracts_v1.sql`: new `paperworld_v1_routine_contract` (security definer, service_role
  only; trusted records only: locked routine, slot, mission id, SQL registry; never the goal) and a replaced
  `paperworld_v1_stage_routine_draft`. Listening/Pokémon routine missions store `policy.contract` with
  `provenance {basis: routine, ref: {routineId, scheduledAt}}`; `writes` = the existing `routines_start_work` standing
  decision (read once, never widened); engine set from the registry; `maxFiles` 6; `merge: owner_switch`;
  `deploy: never`; spend 0; checked with the guard's own structure check (fail closed: review-only draft).
- Order in one transaction: mission (draft) → slot → attest (`database_record`) → plan → queue. Any failure rolls back
  the attestation, plan and queue together and keeps the review-only draft (slot never lost).
- Paused, disabled or deleted routines stage nothing; `queueRetry` retries a routine mission only while its routine is
  enabled now (lookup failure = `retry_failed`). The owner's redo stays an explicit owner action.
- Duplicate slots: slot primary key, row lock, `next_review_at` check and the tick advisory lock (unchanged); a second
  mission for a slot can never be attested.
- Compatibility: legacy routine rows unchanged (`trustedRoutine` reads them as before; a contract must match the row's
  routine id, slot and project and grant writes); retries and redos inherit the contract and attestation (A1.5).
- Known, unchanged: a routine mission already queued or running when the routine is paused finishes.
- Tests: tests/sql/paperworld-a1-6-routine-contracts.sql (fails against the Phase 5 writer);
  tests/integration/routine-contracts-postgres.cjs (8: real writer and tick, JS/SQL contract parity, 8 concurrent
  stage calls and 6 concurrent ticks, rolled-back and killed transactions, retry/redo inheritance, paused/deleted
  routines, legacy rows, unauthorized attempts); tests/a1-routine-contracts.test.cjs. The A1.4/A1.5 PostgreSQL stacks
  now use the real routine tables and writers. Mutations of the new dispatch checks are caught.
- Rollout (owner): deploy `paperworld-task-dispatch`, apply the SQL, then a read-only check after the next routine slot.
  Rollback: `sql/paperworld_routine_contracts_v1_rollback.sql` (restores the Phase 5 writer byte for byte, removes the
  A1.6 objects, never changes the controller; re-applying the Phase 5 file would turn routines_start_work on).
- Review of #393: automatic routine retries now need routines_start_work too (dispatch early read), and the database
  enforces the standing decision at every later execution boundary (trigger `paperworld_routine_standing_v1`: routine
  enabled + switch on, controller locked FOR UPDATE at queue, routine FOR SHARE NOWAIT; busy = fail closed, the sweep
  tries again). A draft left by a failed staging cannot start under revoked standing, even attested. Owner redo and
  in-flight transitions unchanged; routine lineage immutable. PostgreSQL tests: switch-off and pause races in both
  orders (the losing revocation waits, measured in the database), stale dispatcher reads, a staging racing a
  revocation, redo under pause/switch-off, retries of redos, in-flight budget resume, the dedicated rollback.
  All 10 mutations of the new checks are caught.

**Verified production milestones (owner, 2026-12-05, after the A1.6 merge).** A1.4 contextual confirmation verified in
production; A1.5 deployed; A1.6 merged (#393, `1fab627`) and installed; `paperworld-task-dispatch` v17 verified, all 8
files against the merged commit; the 3 A1.6 SQL functions and the 7 mission triggers verified. The first scheduled
routine acceptance (the next due slot on a coding project) is still pending.

**Shared Autonomy A1.7: CI initiatives, Luna finding tasks and owner drafts write their own v2 contract (implemented; not applied, not deployed).**
- Production audit (read-only, 2026-12-05): guards, attest/inherit/structure, the finding writer and guard, the A1.6
  trigger, plan/queue/queue_mission match the repository (md5); 7 mission triggers; controller engine v1, dispatch on,
  initiatives not paused, routines_start_work on. 7 past CI initiatives (Listening, no authority, some with copied
  `retryOf`/`retryReason`), 4 finding tasks (planned, no contract), 0 owner drafts.
- CI (`paperworld-watch`): own budget + `ci_initiative` contract (`ref {initiativeKey, run}`, `.github/` protected,
  `merge: owner_switch`); the latest mission gives owner and thread only (its policy is never read); attest
  (`database_record`) before plan; duplicate prevention unchanged; the notice only for queued work.
- Initiative switch at the database boundary: trigger `paperworld_initiative_standing_v1` (initiatives_paused, engine
  v1, dispatch on; controller FOR UPDATE at queue; in-flight unchanged; initiative lineage immutable). `queueRetry`
  answers early while paused.
- Luna finding tasks: SQL writer = L8 writer + `paperworld_v1_finding_contract` (`luna_finding`, writes:false); v2 rule:
  a finding contract is a plan only (draft/planned/cancelled), never queued even attested.
- Owner drafts: mission API `create` stores an `owner_draft` contract (writes:false; Listening/Pokémon); never attested,
  planned, queued, simulated or piloted; real work = a separate mission from the normal intake.
- Dispatch: `trustedInitiativeContract` (exact key, run, project, writes) and `ownerScope` (protected paths and merge
  from the authority or the row's own contract).
- Review fix (interrupted initiatives): `paperworld-watch` reconciles before discovery, at most 4 rows from the last 24h
  (draft/planned/in flight): exact key, run, workflow, id, current owner, GitHub still confirms the failing run, exact
  row match; then the same attest → plan → queue path (database re-checks the switch). Never inserts, so limits and
  cooldown still govern new work. Notice only when queued/in flight, deterministic id (sent once). Legacy rows:
  `reconcile_legacy`. Tested: crash after insert, attest, plan and queue, each + a fresh run and a third idempotent run.
- A1.8 writer inventory: docs/SHARED_AUTONOMY_A1_PLAN.md (A1.8). Non-coding writers without a contract: mission API
  create and routines for Studio/Wellbeing; the Matt intake needs the contracts flag on before the cut-over.
- Tests: tests/sql/paperworld-a1-7-source-contracts.sql, tests/integration/source-contracts-postgres.cjs (13),
  tests/a1-source-contracts.test.cjs; A1.3–A1.6 suites updated where they asserted the old behaviour. 13 mutations
  of the new checks are caught.
- Rollout (owner): re-apply the v2 file, apply `sql/paperworld_source_contracts_v1.sql`, deploy
  `paperworld-task-dispatch`, `paperworld-watch`, Render. Rollback: redeploy the functions first, then
  `sql/paperworld_source_contracts_v1_rollback.sql` (L8 writer byte for byte; controller untouched).

**Shared Autonomy A1.8: authority cut-over (implemented; not applied, not deployed, not activated).**
- Production audit (read-only, 2026-12-05): 8 mission triggers, no authority columns, recent rows without contracts
  (the A1.4 contracts flag reads as off for those writers): the flag must be on before activation.
- SQL `paperworld_authority_cutover_v1.sql`: settings singleton (FOR SHARE in the guard, FOR UPDATE in activation, so
  inserts and activation are serialized); trusted `authority_inserted_at`/`authority_era` (NOT NULL, no default,
  immutable); guard `paperworld_authority_cutover_v1` (first by name); append-only events; owner-only activate and
  deactivate (refuse unless `paperworld_authority_cutover_prerequisites_v1()` is empty); service-role state RPC;
  read-only view `paperworld_authority_legacy_open_v1`; private contract builder; routine writer = A1.6 + private branch.
- v2 guard: a private contract (`repository:null`) only on an inert row, never attested or queued.
- Readers: `execution-authority.mjs` (`executionDecision`, `STEP_CAPABILITY`, `legacyDescendantAllowed`) at every
  boundary; legacy retries and redos only on the exact inactive answer.
- Tests: SQL (bypass, forgery, roles, disabled guard, missing settings, rollback), PostgreSQL integration (concurrent
  cut-over both orders, real writers/readers, fail closed), unit + writer registry. Earlier integrations now run with
  A1.8 installed (inactive), as in production. Install order: v2 re-apply → cut-over SQL → functions → Render.
- A1.8 review (PR #395): (1) while active the cut-over guard re-checks structure and attestation itself and refuses
  every INSERT/execution boundary unless `paperworld_authority_guards_intact_v1()` is empty (each authority trigger
  enabled and bound to its own function, no v2 freeze, every guard function and helper matching the digest recorded at
  installation); the v2 guard refuses inserts/boundaries while the cut-over trigger is disabled or rebound (found: a
  writer could otherwise send its own era). (2) Initiative standing classifies by `ci_initiative` contract provenance;
  only the owner's redo itself (redoOf without retryOf, same owner/project/thread/contract) is exempt; the dispatcher's
  early answer matches. Real PostgreSQL regressions for both; rollback restores the A1.7 standing guard byte for byte.

**Shared Autonomy A1.R1: registry consumers, engine project lists (implemented; no SQL, nothing deployed or activated).**
- Production context at start: A1.8 merged and installed, Render live on 3516478, cut-over inactive, 29 open legacy
  records (untouched; A1.9 stays gated on activation and on the legacy drain or explicit cancellation).
- `capability-registry.mjs` derives the engine lists once (`ENGINE_VIEWS`, `isEngineProject`, `engineProject`);
  `build()` is pure and checks the engine project shape; `projects.mjs` (both byte-identical copies) gained `testPaths`.
- Migrated, behaviour unchanged: `v5-autonomous-policy.cjs` `PROJECTS`/`RESTRICTED`, `v5-task-spec.cjs` `REGISTRY` and
  file limit (`MAX_FILES`, capped at 10), `github.mjs` `PROJECTS` and linked-issue repository pattern, mission API redo
  allowlist and both draft Director maps, dispatcher failed-task sweep, `trustedRoutine` project list. Permissions,
  repository boundaries and budgets are the same values, now from one source.
- Tests: `tests/a1-r1-registry-consumers.test.cjs` (snapshot parity from main 3516478; old policy/task-spec modules
  run side by side as fixtures; github/sweep/routine/redo boundaries; projects.mjs copies identical; ratchet; Alex-lite
  readiness through `deriveEngineViews()` without registering). Import test: consumers import only the views.
- Director-id literal ratchet: `scripts/director-literal-ratchet.cjs`, baseline 814 literals in 117 files (main: 824).
- Deploy note (when the owner chooses): edge functions `paperworld-task-dispatch` and `paperworld-watch` and the
  Render server pick this up on their next normal deploy; no SQL, no settings, no new secrets.

**Shared Autonomy A1.R2: plan_task reads the Capability Registry (built; not applied to production, nothing activated).**
- Context: R1 (#396, a0741a5) merged and deployed (dispatcher v20, watcher v15, Render). Cut-over inactive; legacy
  missions untouched.
- `sql/paperworld_v5_plan_task_registry_v1.sql`: new generated table `paperworld_engine_projects_v1` (roots, test ids,
  test paths; read-only for the API); `paperworld_v5_plan_task` takes Director, repository and file limit (capped at 10)
  from `paperworld_directors_v1` and the scope from the new table; fail closed on unknown projects, missing or damaged
  registry data; NULL hardening (specs without projectId/maxFiles or with null elements are refused now).
- Rollback re-creates the saved pre-R2 definition (digest-checked) and drops only what R2 added.
- A1.8: guard integrity and prerequisites unchanged (plan_task is not a recorded guard); cut-over stays inactive.
- Tests: SQL side-by-side parity (832 cases, 0 differences besides the hardening), fail closed, constraints, grants,
  rollback; integration with real writers (cut-over off and on); A1.4–A1.8 suites with R2 installed; offline unit test.
- Ratchet unchanged at 814 (no new literal). Install: apply the R2 file after the current registry SQL; no deploy.

**Roadmap principle: Shared Infrastructure, Specialized Directors (planning only; nothing implemented).**
- Recorded in `docs/SHARED_AUTONOMY_V1.md` (owner decision, December 2026).
- A3 becomes the **Universal Autonomous Project Engine**: one engine for every Director (coding and non-coding) with
  durable roadmaps, milestones, backlogs, dependencies, bounded standing authorisation, autonomous task selection,
  delegation, verification and recovery. A thin project layer on top of the V5 Mission Engine, Authority Contracts,
  Capability Registry, Memory and Skills; it creates ordinary missions. The owner approves roadmaps and their
  boundaries, not every task. Pokémon Echoes full-game development and Listening Mirror Reflections are acceptance
  benchmarks; no project-specific code paths.
- **Universal Skills & Evolution:** extend the Skills Engine, Outcome Ledger, Skill Passport and Evolution Engine to all
  Directors gradually (shared and specialised skills), keeping deterministic selection and evaluation, owner approval
  gates and privacy boundaries. Not a prerequisite for A3.
- **Focus:** finish the Authority System and Registry prerequisites (A1.R2 done; A1.8 activation once its prerequisites hold, including a review of the open legacy missions; A1.9
  after the legacy drain or explicit cancellation), then
  Protected Kernel and Alex-lite, then A2 and A3. Real end-to-end autonomous project work comes before more
  infrastructure. Deferred until needed: advanced dashboards, Director Factory, Creative Studio, full Skills/Evolution
  adoption. No duplicate engines or speculative abstractions; extend existing components.
- No security boundary, cut-over prerequisite, budget or permission changes.
- Status update (owner, December 2026): A1.R2 merged (#397), installed and verified in production; A1.R1 deployed;
  A1.8 installed and inactive (activation is an owner decision once its prerequisites hold, including a review of the
  open legacy missions; no drain needed); A1.6 and A1.7 live acceptance pending; A1.9 planned (requires the legacy
  drain or explicit cancellation).

**Shared Autonomy A1.R3: server chat and delegation registry views (merged #399; deployed, Render on 8654843).**
- Central registry declares explicit direct chat, Matt auto/manual routing, consultation, Worker and team status surfaces; registration alone does not enable a surface. All four server consumers use read-only CHAT_VIEWS. Existing prompts, privacy and authorization are preserved by design; synthetic Alex only.
- R3 parity and adversarial tests added; Director literal ratchet 814 → 770. No SQL, authority, Skills/Evolution, budget, permission, cut-over or production changes. CI pending.

**Shared Autonomy A1.R4: browser Director lists read the registry (merged #400; deployed, Render on ee07a04).**
- Context: R1, R2 and R3 deployed (#399 merged, Render live on 8654843). Cut-over inactive; legacy missions untouched.
- Registry: `BROWSER_VIEWS` (display roster: id, name, UI project, private flag; surfaces: direct chat, Matt targets,
  consent, replies, notifications, weekly ideas, skills week). Every surface is an explicit opt-in: the A1.R3 chat
  surfaces or `browser:{proposals,mattNotifications,skillsWeek}`; registration alone joins none (review fix).
  `deriveBrowserViews()` checks a proposed Director without registering it.
- `scripts/browser-director-registry.cjs` generates `js/director-registry.js` (`window.PaperworldDirectorRegistry`),
  loaded in `index.html` before every consumer. Membership only: no capability, project scope, repository, contract,
  profile, route line, alias, Worker or consent wording.
- Migrated: `js/cloud.js`, `js/agents.js` (Matt's delegation list), `js/agent-conversation-store.js`,
  `js/matt-history.js`, `js/skill-week.js`, `js/app.js`, `js/world-dialogue.js`. Character, artwork and workshop
  configuration and single-Director features stay in their own files (separate and optional).
- Behaviour unchanged (same members; Matt's delegation list is in registry order, used only with includes()). One
  shared membership check in all seven consumers: missing, malformed, unknown, duplicate or throwing entries empty the
  list (review fix). New `?v=` for all seven scripts in `index.html` (review fix). Matt's targets and consent rule
  are validated together in `js/cloud.js`; if consent requirements cannot be established, Matt delegates to nobody.
- Tests: `tests/a1-r4-browser-registry.test.cjs` (parity with the main 8654843 code, Node and browser paths; privacy;
  fail closed; Alex-lite synthetic). Ratchet 770 → 703. No SQL, authority, budget, permission, cut-over or production
  changes. Deploy: page with the merged `index.html`; Render on its next normal deploy.

**Shared Autonomy A1.R5: Director CHECK constraints become registry foreign keys, table 1 `paperworld_skill_runs_v1` (merged #401 at 9d9f8d4; installed and verified in production).**
- Context: R1–R4 deployed (#400 merged, Render live on ee07a04). Cut-over inactive; legacy missions untouched; Alex not
  registered. Production was only read (schema audit queries).
- Audit: 15 Director-id CHECKs, classified and ordered in `tests/fixtures/a1-r5-director-checks.json` (schema only).
  Order: skill_runs first; then the four skill evolution ledgers, proposals; agent lists with Matt/Workers,
  permission-bearing lists (evolution enablement, owner proposals) and composite/mission-engine checks last.
- Table 1: the CHECK is replaced by two RESTRICT foreign keys, to `paperworld_directors_v1` and to the table's own list
  `paperworld_skill_runs_directors_v1`, generated from an explicit registry opt-in (`tables`); registration alone adds
  no membership. RLS, policies, grants, triggers and other constraints unchanged; the new tables are readable by no
  API role. Migration refuses on unlisted rows; rollback restores the saved CHECK (digest-checked, literal-free).
- Review hardening: migration and rollback first verify every existing key, list table, saved copy and same-name
  CHECK by catalog definition (target, column, RESTRICT, validated, not deferrable; no extra keys), refuse anything
  else with `a1_r5_unexpected_*` / `a1_r5_rollback_*` and change nothing; PostgreSQL regression cases for conflicting
  same-name constraints and malformed pre-existing state, with exact error codes.
- Tests: `tests/sql/paperworld-a1-r5-skill-runs-registry.sql`, the real Luna ledger/evolution writers with R5
  installed, `tests/a1-r5-db-registry.test.cjs`. Ratchet stays 703 (generated list counted; historical literals
  remain in `sql/paperworld_skill_ledger_v1.sql`). Install: apply `sql/paperworld_skill_runs_director_registry_v1.sql`.

**Shared Autonomy A1.R6: skill analysis snapshots (`paperworld_skill_analysis_v1`, table 2) move to registry foreign keys (merged #402 at d0a2905; installed and verified in production).**
- Context: A1.R5 installed and verified in production (41 rows kept, keys validated, permissions unchanged, A1.8
  integrity and prerequisites clear). Production was only read: 0 snapshots, the four-Director CHECK validated.
- Same hardened pattern as A1.R5 (identical files apart from names and `a1_r6_` codes; a unit test compares them).
  Members: exactly Luna, Joey, Crow and James, by explicit registry opt-in; Dave and Mike remain skill-ledger members
  only. Privacy boundaries, RLS, grants, the Skills/Evolution triggers and submission RPC are unchanged; the evolution
  gate still decides first and is never opened by a listing.
- Tests: `tests/sql/paperworld-a1-r6-skill-analysis-registry.sql` (parity at the table rule and on the real path,
  Alex-lite, fail closed, rollback, malformed schema with exact codes), the real ledger and evolution writers with
  R5+R6 installed, `tests/a1-r6-skill-analysis-registry.test.cjs`. Ratchet 703. Install: apply
  `sql/paperworld_skill_analysis_director_registry_v1.sql`.

**Shared Autonomy A1.R7: skill proposals (`paperworld_skill_proposals_v1`, table 3) move to registry foreign keys (merged #403 at f48e12b; installed and verified in production).**
- Context: A1.R5 and A1.R6 installed and verified in production. Production was only read: 0 proposals, the
  four-Director CHECK validated, proposals referenced by id only, the Evolution switch and Luna's gate off.
- Same hardened pattern (identical files apart from names and `a1_r7_` codes). Members: exactly Luna, Joey, Crow and
  James by explicit opt-in. Owner approval, the proposal lifecycle, RLS, grants and the Evolution gates are unchanged.
- Membership is not authority: a Director listed in every migrated table still submits nothing, opens no gate, gets
  no capability, and an owner decision on its row is refused exactly like a member's; no function or runtime code
  reads a membership list.
- Tests: `tests/sql/paperworld-a1-r7-skill-proposals-registry.sql` (parity; owner-lifecycle traces identical before,
  after, after rollback and re-apply; Alex-lite; fail closed; rollback; malformed schema with exact codes), the real
  ledger and evolution writers with R5–R7 installed, `tests/a1-r7-skill-proposals-registry.test.cjs`. Ratchet 703.
  Install: apply `sql/paperworld_skill_proposals_director_registry_v1.sql`.

**Shared Autonomy A1.R8: the skill evolution history (`paperworld_skill_evolution_v1`, table 4) moves to registry foreign keys (implemented in PR; not applied).**
- Context: A1.R5–R7 installed and verified in production. Production was only read: 0 history rows, the four-Director
  CHECK validated, only the append-only trigger, nothing references the table, 16 writer RPCs.
- Same hardened pattern (identical files apart from names and `a1_r8_` codes). Members: exactly Luna, Joey, Crow and
  James by explicit opt-in. The list is `paperworld_skill_evolution_history_directors_v1`, because
  `paperworld_skill_evolution_directors_v1` is the existing evolution gate, which R8 never touches.
- Unchanged: Director membership, owner approval, the public-text and evaluation requirements, versioning (event,
  version and previous-version rules), the append-only history, the Evolution gates and rollback behaviour.
- Membership is not skill modification or execution authority: a Director listed in all four migrated tables gets no
  history through any writer, no apply approval, no rollback, no gate and no capability; no function or runtime code
  reads a membership list.
- Tests: `tests/sql/paperworld-a1-r8-skill-evolution-registry.sql` (parity; lifecycle traces through the real writers,
  including baseline, loaded, deployed, rollback and rolled back, identical before, after, after rollback and
  re-apply; Alex-lite; fail closed; rollback; malformed schema with exact codes), the real ledger and evolution writers
  with R5–R8 installed over the ledger suite's full history, `tests/a1-r8-skill-evolution-registry.test.cjs`.
  Ratchet 703. Install: apply `sql/paperworld_skill_evolution_director_registry_v1.sql`.
