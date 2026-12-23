import { parseQuery, withAuth } from "@/lib/api";
import { reviewQueueQuerySchema } from "@/lib/validations/ticket";
import { listTaskReviews } from "@/services/task.service";

/** Review queue (tasks): tasks submitted for review that the caller may approve or send back. */
export const GET = withAuth(async (req, _ctx, user) => listTaskReviews(user, parseQuery(req, reviewQueueQuerySchema)), { permission: "task:read" });
