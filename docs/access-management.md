# Access management

## How access is decided (Phase 1)

1. The session identifies the user. Everything else is read from MongoDB on each request.
2. Inactive account or revoked session: rejected.
3. Role permissions = code defaults (`src/lib/permissions.ts`) plus the Super Admin's role edits (`roles.granted` / `roles.revoked`).
4. Individual overrides (`userpermissionoverrides`) are applied: expired ones are ignored, `allow` adds, `deny` removes, deny wins.
5. Anything not allowed is denied.
6. Scope rules in the services (departments headed, projects, owned clients) still apply.
7. Department module access (`src/lib/modules.ts`) can hide screens; it never grants.

Super Admin takes no overrides. `settings:manage` and `audit:read` cannot be set for a role or a person.

| Function | Where |
|---|---|
| `hasPermission(user, permission)` | `src/lib/permissions.ts`: `user` is the signed-in user, never a role |
| `applyOverrides(...)` | `src/lib/access-rules.ts`: the resolution rule |
| `getEffectivePermissions(userId)`, `userHasPermission(userId, permission)` | `src/services/user-access.service.ts` |

## Rules for changing individual access

- Super Admin only. Not on themselves, not on another Super Admin.
- A reason is required. The change and its audit entry are written in one transaction.
- Temporary settings expire on their own; the role setting then applies again.
- Changing someone's role removes their individual grants and keeps their restrictions.
- A non-Super-Admin with `employee:reset-password` can reset only accounts whose role they may assign.
- Audit entries are append-only through Mongoose. Raw database access can still change them.

## Data

New collection `userpermissionoverrides`: `user`, `permission`, `effect` (`allow`|`deny`), `reason`, `grantedBy`, `expiresAt`, timestamps. Unique on `(user, permission)`.

The permission catalogue stays in code and role defaults stay in `roles`, so there are no `permissions` or `role_permissions` collections to keep in step. History is in `auditlogs` with `entityType: "Access"` (individual) or `"Role"` (role).

## Migration and rollback

- No data migration. The collection starts empty, so effective permissions equal the role permissions (covered by `npm run test:user-access`).
- Take a database backup before deploying.
- Rollback: deploy the previous code. It ignores the new collection, so **individual restrictions stop applying**; review them first (`db.userpermissionoverrides.find({ effect: "deny" })`).

## Known limits

Some permissions are listed but never checked: `employee:assign-role`, `department:assign-head`, `daily-update:submit`, `report:*`. They cannot be set individually.

Some services decide by role name, so a grant to another role has limited or no effect. These are listed in `GRANT_LIMITS` and shown on the employee access page. The main files are `services/employee.service.ts`, `department.service.ts`, `client-access.ts`, `handover.service.ts` and `ticket.service.ts`.

## Remaining phases

**Phase 2: scopes.** `useraccessscopes` collection (departments, projects, teams, clients per person), `hasResourceAccess(userId, permission, resource)`, optional scope on an override, replacing the role-name checks above one service at a time, and the Department & Project Access screen. Each service needs old-versus-new comparison tests.

**Phase 3: roles and catalogue.** Custom roles (today the six role keys are fixed in `ROLE_KEYS` and referenced by name throughout, so this depends on phase 2), duplicate role templates, Role Management and Permission Catalogue screens, audit date-range filter.

Modules named in the request but not present in the app (attendance, leave, sales leads, finance) get permissions when the features exist.
