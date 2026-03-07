# Backlog

## Structure

Tasks are numbered JSON files at the backlog root (e.g. `4-series-grouping.json`).
Features (epics) live in `features/` and group related tasks.
Completed tasks move to `Done/`.

### Task schema

```json
{
  "id": 7,
  "feature": "F2",
  "name": "Short title",
  "description": "What and why",
  "priority": 2,
  "effort": 1,
  "status": "Not started",
  "dependencies": [3],
  "architecture_notes": "Optional — client/server boundary considerations",
  "notes": []
}
```

### Feature schema

```json
{
  "id": "F1",
  "name": "Feature name",
  "description": "High-level goal",
  "tasks": [1, 2, 3],
  "architecture_notes": "Optional"
}
```

### Fields

- **priority**: 1 (low) – 3 (high)
- **effort**: 1 (small, < half day) – 2 (medium, 1–2 days) – 3 (large, 3+ days)
- **status**: `Not started` | `In progress` | `Done` | `Blocked`
- **dependencies**: list of task IDs that must complete first
- **architecture_notes**: how the task relates to the client/server boundary (see design doc)

### Design docs

- `.thoughts/designs/2026-03-05-mesh-viewer-architecture.md` — Three.js decision, library design
- `.thoughts/designs/2026-03-07-client-server-architecture.md` — client/server boundary, backend tech, migration path

## Features

| ID | Feature | Tasks | Backend needed? |
|----|---------|-------|-----------------|
| F1 | Robust DICOM pipeline | #1, #4, #5, #6 | No |
| F2 | Multi-planar viewing | #7, #8, #9 | No |
| F3 | Direct volume rendering | #10, #11, #12 | No |
| F4 | Advanced segmentation | #2, #13, #14 | No (ML seg via F9) |
| F5 | Measurement & annotation | #15, #16 | No |
| F6 | Application shell & UX | #3, #17, #18, #19 | No |
| F7 | Export & sharing | #20, #21 | No |
| F8 | Neuroscience tools | #22, #23, #24, #25, #26 | Partial (client-first, enhanced by F9) |
| F9 | Backend infrastructure | #27, #28, #29 | Yes (this IS the backend) |
