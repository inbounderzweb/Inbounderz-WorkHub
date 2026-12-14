import { parseQuery, withAuth } from "@/lib/api";
import { pychardFilterSchema } from "@/lib/validations/pychard";
import { pychardOverview } from "@/services/pychard/analytics.service";
import { pychardScope } from "@/services/pychard/scope";

/** Dashboard totals, project health, department contributions and deadlines, within the viewer's scope. */
export const GET = withAuth(async (req, _ctx, user) => pychardOverview(await pychardScope(user), parseQuery(req, pychardFilterSchema)), { permission: "pychard:view", module: "pychard" });
