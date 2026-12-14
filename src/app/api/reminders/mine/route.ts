import { parseQuery, withAuth } from "@/lib/api";
import { remindersQuerySchema } from "@/lib/validations/content-calendar";
import { myPosts } from "@/services/content-calendar.service";

/** Every open calendar post the signed-in person is mentioned on. */
export const GET = withAuth(async (req, _ctx, user) => myPosts(user, parseQuery(req, remindersQuerySchema).today));
