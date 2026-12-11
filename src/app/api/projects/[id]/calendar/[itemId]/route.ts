import { assertObjectId, parseBody, withAuth } from "@/lib/api";
import { updateContentSchema } from "@/lib/validations/content-calendar";
import { deleteContent, updateContent } from "@/services/content-calendar.service";

type Ctx = RouteContext<"/api/projects/[id]/calendar/[itemId]">;

export const PATCH = withAuth<Ctx>(async (req, ctx, user) => {
  const { id, itemId } = await ctx.params;
  assertObjectId(id);
  assertObjectId(itemId, "itemId");
  await updateContent(user, id, itemId, await parseBody(req, updateContentSchema));
  return { ok: true };
}, { permission: "project:read", module: "projects" });

export const DELETE = withAuth<Ctx>(async (_req, ctx, user) => {
  const { id, itemId } = await ctx.params;
  assertObjectId(id);
  assertObjectId(itemId, "itemId");
  await deleteContent(user, id, itemId);
  return { ok: true };
}, { permission: "project:read", module: "projects" });
