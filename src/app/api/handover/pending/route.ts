import { withAuth } from "@/lib/api";
import { listPendingVerification } from "@/services/project-department.service";

/** Requests waiting for the signed-in Project Manager to verify (a Super Admin sees all). */
export const GET = withAuth(async (_req, _ctx, user) => listPendingVerification(user), { permission: "project:read" });
