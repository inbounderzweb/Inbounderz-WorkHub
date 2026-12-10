import { parseQuery, withAuth } from "@/lib/api";
import { userAccessListSchema } from "@/lib/validations/access";
import { listUserAccess } from "@/services/user-access.service";

export const GET = withAuth(async (req, _ctx, user) => listUserAccess(user, parseQuery(req, userAccessListSchema)), { permission: "settings:manage" });
