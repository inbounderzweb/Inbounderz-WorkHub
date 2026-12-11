import { withAuth } from "@/lib/api";
import { myCalendarMessages } from "@/services/content-calendar.service";

/** Unread calendar messages for the signed-in person: mentions, and changes others made to their posts. */
export const GET = withAuth(async (_req, _ctx, user) => myCalendarMessages(user));
