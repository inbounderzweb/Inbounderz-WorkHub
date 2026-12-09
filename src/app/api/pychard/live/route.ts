import { assertObjectId, withAuth } from "@/lib/api";
import { liveSignals } from "@/services/pychard/live.service";
import { assertProject, pychardScope } from "@/services/pychard/scope";
import { oid } from "@/services/scope";

const POLL_MS = 5_000;
const HEARTBEAT_MS = 20_000;
/** Connections end after this, and the browser reconnects with a fresh login and scope check. */
const LIFETIME_MS = 10 * 60_000;
/** Re-read a little of the past each time, so a write that lands while a check runs is never missed. */
const OVERLAP_MS = 2_000;

/**
 * Live updates (Server-Sent Events). Authenticated like every other API, and scoped once per connection.
 * It sends only "something changed in project X" signals; the page re-fetches through the normal APIs.
 * Runs on the existing Next.js server: no Socket.IO, no extra process.
 */
export const GET = withAuth(async (req, _ctx, user) => {
  const scope = await pychardScope(user);
  const projectParam = req.nextUrl.searchParams.get("project") ?? "";
  if (projectParam) {
    assertObjectId(projectParam, "project");
    assertProject(scope, projectParam);
  }
  const only = projectParam ? oid(projectParam) : null;
  const encoder = new TextEncoder();
  let since = new Date(Date.now() - OVERLAP_MS);
  let stop = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let busy = false;
      const send = (text: string) => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(text)); } catch { stop(); }
      };
      const poll = setInterval(async () => {
        if (busy || closed) return;
        busy = true;
        try {
          const startedAt = Date.now();
          const signal = await liveSignals(scope, since, only);
          since = new Date(startedAt - OVERLAP_MS);
          if (signal.projects.length || signal.workload) send(`event: change\ndata: ${JSON.stringify(signal)}\n\n`);
        } catch (err) {
          console.error("[pychard live] poll failed", err);
        } finally {
          busy = false;
        }
      }, POLL_MS);
      const heartbeat = setInterval(() => send(`: ping\n\n`), HEARTBEAT_MS);
      const lifetime = setTimeout(() => stop(), LIFETIME_MS);
      stop = () => {
        if (closed) return;
        closed = true;
        clearInterval(poll);
        clearInterval(heartbeat);
        clearTimeout(lifetime);
        req.signal.removeEventListener("abort", stop);
        try { controller.close(); } catch { /* already closed by the client */ }
      };
      req.signal.addEventListener("abort", stop);
      // `retry` tells the browser how soon to reconnect after the connection ends.
      send(`retry: 5000\nevent: ready\ndata: {}\n\n`);
    },
    cancel() { stop(); },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      // Stops reverse proxies such as nginx from buffering the stream.
      "X-Accel-Buffering": "no",
    },
  });
}, { permission: "pychard:view", module: "pychard" });
