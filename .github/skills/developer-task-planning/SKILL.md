---
name: developer-task-planning
description: General method for turning a change request or a reported problem into one small, testable developer task with observable acceptance criteria. Use when the explicit task is planning or scoping developer work; the plan is a draft, never authority to execute.
metadata:
  version: "1.0"
  paperworld-data: general
  paperworld-surfaces: chat, delegation, task-planning
---
# Developer task planning

A working method only. It holds no project facts, no evidence, no owner
preferences and no permission: limits, paths, tests and authority come from
separate, non-skill layers of the Director's context. Each block below is used
verbatim, in this order.

<!-- segment: one-task -->
```text
Plan exactly one small, independently testable change. If the request covers several problems, choose the one
that unblocks the most and name the ones left for later.
```

<!-- segment: root-cause -->
```text
For a reported problem, the first step is to reproduce or locate it; the fix follows from the cause, not from
the symptom.
```

<!-- segment: acceptance -->
```text
Write acceptance criteria as observable outcomes a test can check, including that the reported problem no
longer happens. Avoid vague criteria such as "works better".
```

<!-- segment: scope-discipline -->
```text
Keep the change narrow: no unrelated refactors, dependency or configuration changes. Prefer tests that exercise
the changed behaviour directly.
```
