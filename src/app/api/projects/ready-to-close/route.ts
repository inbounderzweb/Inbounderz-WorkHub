import { withAuth } from "@/lib/api";
import { projectsReadyToClose } from "@/services/project.service";

/** Finished projects the viewer manages that still need to be verified and closed. */
export const GET = withAuth(async (_req, _ctx, user) => projectsReadyToClose(user), { permission: "project:manage" });
