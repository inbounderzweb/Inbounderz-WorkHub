import { parseQuery, withAuth } from "@/lib/api";
import { pychardTimeSchema } from "@/lib/validations/pychard";
import { pychardScope } from "@/services/pychard/scope";
import { pychardTime } from "@/services/pychard/time.service";

/** Hours spent by project, department, employee, client and work type, within the viewer's scope. */
export const GET = withAuth(async (req, _ctx, user) => pychardTime(await pychardScope(user), parseQuery(req, pychardTimeSchema)), { permission: "pychard:view", module: "pychard" });
