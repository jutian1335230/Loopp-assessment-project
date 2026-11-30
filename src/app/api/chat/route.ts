import { z } from "zod";
import { runTurn } from "@/lib/agent/orchestrator";
import type { ServerEvent } from "@/lib/types";

export const maxDuration = 60;

const Body = z.object({
  message: z.string().min(1).max(4000),
  channel: z.enum(["chat", "voice"]).default("chat"),
  history: z
    .array(z.object({ role: z.enum(["user", "assistant"]), content: z.string().max(8000) }))
    .max(50)
    .default([]),
  sessionToken: z.string().max(8000).optional(),
  chaos: z.array(z.enum(["llm_timeout", "rate_limit", "tool_failure"])).default([]),
});

export async function POST(req: Request) {
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json({ error: "Invalid request", issues: parsed.error.issues }, { status: 400 });
  }

  const encoder = new TextEncoder();
  // Client disconnects (e.g. voice barge-in aborting the fetch) cancel the agent loop.
  const abort = new AbortController();
  req.signal.addEventListener("abort", () => abort.abort());

  const stream = new ReadableStream({
    async start(controller) {
      const emit = (e: ServerEvent) => {
        if (abort.signal.aborted) return;
        try {
          controller.enqueue(encoder.encode(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`));
        } catch {
          abort.abort();
        }
      };
      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(": ping\n\n"));
        } catch {}
      }, 15_000);
      try {
        await runTurn(parsed.data, emit, abort.signal);
      } catch (err) {
        console.error("[chat] turn failed", err);
        emit({ type: "error", message: "Something went wrong on our side. Please try again." });
      } finally {
        clearInterval(heartbeat);
        try {
          controller.close();
        } catch {}
      }
    },
    cancel() {
      abort.abort();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
