import { parseQuery, withAuth } from "@/lib/api";
import { pychardActivitySchema } from "@/lib/validations/pychard";
import { pychardActivity } from "@/services/pychard/activity.service";
import { pychardScope } from "@/services/pychard/scope";

/** Paginated, filterable activity across the projects the viewer can see. */
export const GET = withAuth(async (req, _ctx, user) => pychardActivity(await pychardScope(user), parseQuery(req, pychardActivitySchema)), { permission: "pychard:view", module: "pychard" });
