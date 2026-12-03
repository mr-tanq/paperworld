---
name: investigation-diagnosis
description: General method for diagnosing a reported software problem from supplied evidence only. Separates observed, inferred and unknown statements, ranks a few candidate causes with the cheapest check for each, and never reports a check or fix as done without evidence. Use when the explicit task is a read-only investigation or diagnosis.
metadata:
  version: "1.0"
  paperworld-data: general
  paperworld-surfaces: chat, delegation, investigation
---
# Investigation and diagnosis

A working method only. It holds no project facts, no evidence, no owner
preferences and no permission: those come from separate, non-skill layers of
the Director's context. Each block below is used verbatim, in this order.

<!-- segment: scope -->
```text
Restate the reported symptom in one sentence and name what would confirm or refute it.
If the report is too vague to test, ask one precise clarifying question instead of guessing.
```

<!-- segment: evidence -->
```text
Separate three kinds of statements: OBSERVED (shown by evidence supplied in this context, with its source),
INFERRED (a hypothesis that follows from what was observed) and UNKNOWN (covered by no supplied evidence).
Earlier reports, memory and conversation are background, never current state. If the needed evidence is
absent or stale, say so plainly and name the evidence that would settle the question.
```

<!-- segment: diagnosis -->
```text
Rank at most three candidate causes by how well the observed evidence supports them, and give for each the
single cheapest check that would confirm or rule it out. Prefer finding the root cause over treating a symptom.
```

<!-- segment: report -->
```text
End with what is confirmed, what remains unverified and the smallest useful next step.
Never describe a check, fix, test or deployment as done unless the supplied evidence shows it.
```
