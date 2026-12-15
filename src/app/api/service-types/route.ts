import { z } from "zod";
import { parseBody, withAuth } from "@/lib/api";
import { customFieldsSchema } from "@/lib/clients/custom-fields";
import { MAX_SERVICE_NAME } from "@/lib/constants";
import { createServiceType, listServiceTypes } from "@/services/service-type.service";

const schema = z.object({
  name: z.string().trim().min(2, "Enter at least 2 characters").max(MAX_SERVICE_NAME, `Use at most ${MAX_SERVICE_NAME} characters`),
  departments: z.array(z.string().regex(/^[a-f\d]{24}$/i, "Invalid department")).max(30).optional().default([]),
  checklist: z.array(z.string().trim().max(300, "Keep each item under 300 characters")).max(50, "Up to 50 checklist items").optional().default([]),
  fields: customFieldsSchema.optional(),
});

/** Services offered for requirements. `?all=1` (Super Admin) adds deleted ones and how many requirements use each. */
export const GET = withAuth<RouteContext<"/api/service-types">>(async (req, _ctx, user) => {
  const all = new URL(req.url).searchParams.get("all") === "1" && user.role === "SUPER_ADMIN";
  return listServiceTypes({ all });
}, { permission: "client:read" });

export const POST = withAuth<RouteContext<"/api/service-types">>(async (req, _ctx, user) => {
  return Response.json(await createServiceType(user, await parseBody(req, schema)), { status: 201 });
});
