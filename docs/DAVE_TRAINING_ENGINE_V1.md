# Dave Training Engine V1 — calendar foundation

Phase 1: a deterministic, side-effect-free ten-day calendar, generic configurable anchor and training slots, Amsterdam civil dates, explicit date-specific exceptions, night-shift/recovery flags, tests. An unspecified training time is not a notification time. No production integration yet.

Phase 2 (separate PR): owner-scoped database profile, plan, exceptions and session records with RLS; explicit owner confirmation of schedule frequency and times; integrate private Dave direct-chat context from server-derived today/next session, not model date arithmetic. Do not copy approved private memories or real owner dates to repository, logs or fixtures. No automatic medical progression. Keep clinical guidance and owner preferences distinct. Confirm actual schedule before enabling.

Phase 3: deterministic scheduler with local date/time and DST handling, unique owner/session/notification slots, atomic claims, retry/deduplication, bounded catch-up, neutral push message, no AI calls needed for reminders. Existing weekly routines remain unchanged until owner explicitly approves replacing relevant routines; unrelated reminders are preserved. No claim of delivery without evidence.

Phase 4: private mobile dashboard; actual set/reps/load/RPE and symptom entries, 24-hour check-in, measurements and comparison; user-controlled edit/skip/pause; avoid inventing completed sessions. End-to-end tests, privacy isolation, deploy after review.

No database changes, deployment, notification or credit consumption in this PR. No personal data in source. 
