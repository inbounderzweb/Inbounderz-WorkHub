import { assertObjectId, parseBody, withAuth } from "@/lib/api";
import { dispatchRequirementSchema } from "@/lib/validations/requirement-dispatch";
import { dispatchRequirement } from "@/services/requirement-dispatch.service";

type Ctx = RouteContext<"/api/clients/[id]/requirements/[requirementId]/dispatch">;

/** Sends one service requirement to a department as a task. Project Manager / Admin only; the service re-checks. */
export const POST = withAuth<Ctx>(async (req, ctx, user) => {
  const { id, requirementId } = await ctx.params;
  assertObjectId(id);
  assertObjectId(requirementId);
  return Response.json(await dispatchRequirement(user, id, requirementId, await parseBody(req, dispatchRequirementSchema)), { status: 201 });
}, { permission: "task:manage" });
