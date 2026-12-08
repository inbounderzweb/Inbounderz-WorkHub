/** Modules shown on the access screens. Only areas that exist in the app. */
export const PERMISSION_GROUPS: { label: string; prefix: string[] }[] = [
  { label: "Employee management", prefix: ["employee:"] },
  { label: "Department management", prefix: ["department:"] },
  { label: "Project management", prefix: ["project:", "workload:"] },
  { label: "Task & ticket management", prefix: ["task:", "ticket:", "daily-update:"] },
  { label: "Client management", prefix: ["client:"] },
  { label: "Reports", prefix: ["report:"] },
  { label: "Settings", prefix: ["audit:", "settings:"] },
];
