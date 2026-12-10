import { withAuth } from "@/lib/api";
import { reportOptions, reportScope } from "@/services/report.service";

/** Filter choices and what the viewer's reports cover. Access is checked in reportScope (any report permission). */
export const GET = withAuth(async (_req, _ctx, user) => reportOptions(await reportScope(user)), { module: "reports" });
