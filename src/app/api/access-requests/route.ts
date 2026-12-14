import { parseQuery, withAuth } from "@/lib/api";
import { accessListQuerySchema } from "@/lib/validations/access-request";
import { listAccessRequests } from "@/services/access-request.service";

export const GET = withAuth(
  async (req, _ctx, user) => listAccessRequests(user, parseQuery(req, accessListQuerySchema).status),
  { permission: "access:approve" }
);
