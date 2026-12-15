import { z } from "zod";
import { assertObjectId, parseBody, withAuth } from "@/lib/api";
import { customFieldsSchema } from "@/lib/clients/custom-fields";
import { deleteServiceType, updateServiceType } from "@/services/service-type.service";

const patch = z.object({
  departments: z.array(z.string().regex(/^[a-f\d]{24}$/i, "Invalid department")).max(30).optional(),
  checklist: z.array(z.string().trim().max(300, "Keep each item under 300 characters")).max(50, "Up to 50 checklist items").optional(),
  fields: customFieldsSchema.optional(),
  /** true restores a deleted service. */
  isActive: z.boolean().optional(),
});

/** Super Admin: change the delivering departments, the checklist and the custom fields, or restore a deleted service. */
export const PATCH = withAuth<RouteContext<"/api/service-types/[id]">>(async (req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  return updateServiceType(user, id, await parseBody(req, patch));
});

/** Super Admin: stop offering it. Existing requirements and projects keep it. */
export const DELETE = withAuth<RouteContext<"/api/service-types/[id]">>(async (_req, ctx, user) => {
  const { id } = await ctx.params;
  assertObjectId(id);
  await deleteServiceType(user, id);
  return { ok: true };
});
