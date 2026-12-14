import { PYCHARD_ENABLED } from "@/lib/features";

/** Modules shown on the access screens. Only areas that exist in the app (a hidden feature's permissions are kept, just not shown). */
export const PERMISSION_GROUPS: { label: string; prefix: string[] }[] = [
  { label: "Employee management", prefix: ["employee:"] },
  { label: "Department management", prefix: ["department:"] },
  { label: "Project management", prefix: ["project:", "workload:"] },
  { label: "Task & ticket management", prefix: ["task:", "ticket:", "daily-update:"] },
  { label: "Client management", prefix: ["client:"] },
  ...(PYCHARD_ENABLED ? [{ label: "Pychard 3D", prefix: ["pychard:"] }] : []),
  { label: "Reports", prefix: ["report:"] },
  { label: "Settings", prefix: ["audit:", "settings:"] },
];
