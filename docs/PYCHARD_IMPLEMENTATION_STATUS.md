# Pychard 3D – implementation status

Branch: `feature/pychard-3d`. **Everything is still uncommitted** (nothing from Pychard is in Git history yet).
Last updated: 2026-12-09 (3D redesign and full screen, phase 12).

Statuses: NOT STARTED · IN PROGRESS · PARTIALLY COMPLETED · COMPLETED · BLOCKED

## Validation at last audit
| Check | Result |
|---|---|
| `npm run typecheck` | clean |
| eslint on Pychard files | clean |
| `npm run test:pychard` (in-memory MongoDB) | 16/16 pass |
| `test:user-access`, `test:department-modules`, `test:department-workflow`, `test:clients-rules`, `test:requirements-rules` | pass |
| `next build` (separate dist dir) | passes; `/pychard`, `/pychard/projects/[id]`, `/pychard/departments/[id]`, `/pychard/people/[id]` and `/api/pychard/*` built |
| Browser check of the UI / 3D scene | NOT DONE (no automated browser test exists) |

## Phases
| Phase | Feature | Status | Key files | Notes |
|---|---|---|---|---|
| 1 | Data model: `Project.stages`, `Task.stage`/`stageSource`, indexes | COMPLETED | models/Project.ts, Task.ts, Ticket.ts | Empty stages = defaults, so old data needs no migration |
| 2 | Workflow stages (suggest by department, configure, never delete, history kept) | COMPLETED | lib/stages.ts, services/stage-core.ts, task.service.ts, pychard/workspace.service.ts | Covered by tests |
| 3 | Optional backfill of old tasks | COMPLETED (not run on real data) | scripts/migrate-task-stages.ts, services/stage-migration.ts | Dry run by default; `--revert` supported. Never executed against the dev DB |
| 4 | RBAC (`pychard:*` permissions, overrides, department scope) | COMPLETED | lib/permissions.ts, access-rules.ts, modules.ts, services/pychard/scope.ts | Deny override and grant tested |
| 5 | Backend APIs | COMPLETED | app/api/pychard/** | overview, projects/[id], stages, impact, departments/[id], people/[id], workload, activity, reports, live |
| 6 | Dashboard and detail pages | COMPLETED | components/pychard/*, app/(dashboard)/pychard | Scoped dark theme in pychard.css |
| 7 | 3D scene | SUPERSEDED by phase 12 | | Stage-by-stage scene replaced; stages now appear as beads on the core |
| 8 | SSE live updates | COMPLETED (design note below) | api/pychard/live/route.ts, services/pychard/live.service.ts, components/pychard/use-live.tsx | Auth, heartbeat, retry, 10-min lifetime, cleanup |
| 9 | Contributions | COMPLETED | services/pychard/analytics.service.ts (`pychardContribution`) | No combined score. Complexity is shown by priority only |
| 10 | Dependency impact | COMPLETED | services/pychard/impact.service.ts, stage-panels.tsx | Reuses `Task.dependencies`. UI now labels confirmed vs estimated |
| 11 | Reports / CSV export | COMPLETED | services/pychard/reports.service.ts | Formula-injection safe. Contributions CSV has fewer columns than the screen |
| 12 | 3D redesign: one slowly turning core, a tower per department, cartoon avatars, cursor-driven focus; full screen with Exit | COMPLETED (see validation) | components/pychard/scene/workflow-scene.tsx, dept-card.tsx, workspace.tsx, services/pychard/workspace.service.ts (`departments`), types/pychard.ts | Browser-checked on a throwaway DB (headless Chrome, software WebGL): full screen on/off, hover left/right, click to pin, 0 console errors. Test added: "department towers" |

### Phase 12 notes
- **Core:** colour = project health, arc = overall progress, beads = workflow stages (hover for name and %). Turns about once a minute.
- **Towers:** filled height = that department's progress (same formula as everywhere). Avatars = people with tasks there; typing = working, shaking = blocked, swaying = waiting, waving = all done.
- **Cursor:** the nearest tower to the cursor (on screen) lights up and its card opens on the opposite side; click anywhere to pin, click again or the X to unpin. Touch: tap.
- **Full screen:** native Fullscreen API with a fallback that covers the page where the browser refuses. "Exit full screen" button (Esc also works). The department card lives inside the full-screen element, so it stays visible.
- **Labels** are canvas sprites, not drei `Html` (which makes React 19 warn in development).
- **Privacy:** task titles in the card are shown only for departments the viewer can see in detail.

## Decisions to confirm
- **SSE implementation:** the stream polls MongoDB every 5 s for changes instead of being pushed after each write. It works on several app instances with no shared state, but a change can take up to ~5 s to appear. Push-after-write would need an in-process bus, which breaks on multiple instances.
- **Task complexity** is represented by priority. There is no complexity field on tasks.

## Known gaps / remaining
1. Check on a real GPU and a phone: headless Chrome used software WebGL, and one WebGL context loss (it recovered by itself) was seen there. 2D fallback and reduced motion are only checked in code.
2. Contributions CSV: add verified, reopened and changes-requested columns to match the screen.
3. Run `npm run migrate:stages` (dry run first) on real data if older projects should show stages.
4. Review the whole diff, then commit (nothing has been committed).

## Next recommended step
Browser smoke test of `/pychard` and a project page, then commit the branch in logical pieces.
