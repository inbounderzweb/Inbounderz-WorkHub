import { z } from "zod";
import { parseBody, withAuth } from "@/lib/api";
import { MAX_SERVICE_NAME } from "@/lib/constants";
import { createServiceType, listServiceTypes } from "@/services/service-type.service";

const schema = z.object({ name: z.string().trim().min(2, "Enter at least 2 characters").max(MAX_SERVICE_NAME, `Use at most ${MAX_SERVICE_NAME} characters`) });

export const GET = withAuth<RouteContext<"/api/service-types">>(async () => listServiceTypes(), { permission: "client:read" });

export const POST = withAuth<RouteContext<"/api/service-types">>(async (req, _ctx, user) => {
  const { name } = await parseBody(req, schema);
  return Response.json(await createServiceType(user, name), { status: 201 });
});
