import { parseBody, withAuth } from "@/lib/api";
import { quickWorkSchema } from "@/lib/validations/quick-work";
import { createQuickWork } from "@/services/quick-work.service";

/** Quick work: one task for a service, in an existing project or a new small one. */
export const POST = withAuth(async (req, _ctx, user) => Response.json(await createQuickWork(user, await parseBody(req, quickWorkSchema)), { status: 201 }), { permission: "task:create" });
