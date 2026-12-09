/**
 * Features that are built but switched off. Client-safe: NEXT_PUBLIC_ values are inlined at build time, so a
 * change needs a restart (dev) or a rebuild (production).
 *
 * Pychard 3D is hidden, not removed: its pages, API, data, permissions and code all stay. While it is off the
 * menu entry, search entry, module and permission options are hidden, and its pages and API answer "not found".
 * Set NEXT_PUBLIC_PYCHARD_ENABLED=true to bring it back exactly as it was.
 */
export const PYCHARD_ENABLED = process.env.NEXT_PUBLIC_PYCHARD_ENABLED === "true";

/**
 * "Send services to departments" on a client's requirements (the Project Manager re-entering department, checklist
 * and dates to create a task). Switched off: departments and requirements are already captured when the client and
 * the project are created, and each service type's related departments get its checklist automatically
 * (services/service-type.service.ts). Everything already sent stays visible. Server-only switch: set
 * REQUIREMENT_DISPATCH_ENABLED=true and restart to offer it again.
 */
export const REQUIREMENT_DISPATCH_ENABLED = process.env.REQUIREMENT_DISPATCH_ENABLED === "true";
